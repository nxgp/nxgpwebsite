import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

import TalentError from '../app/(client)/talent/(list)/error'
import Loading from '../app/(client)/talent/(list)/loading'
import Page, { metadata } from '../app/(client)/talent/(list)/page'
import { count } from '../shells/testing'
import { ShellError } from '../shells/ShellStates'
import { NOW, profile, query } from './fixtures'
import type { RawParams } from './query'
import { parseKeywords } from './search'
import { getTalentSource } from './source'
import { availabilityText, overlapText, rateText, TalentCard } from './TalentCard'
import { countText } from './TalentControls'

const render = async (params: RawParams = {}) =>
  renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }))

describe('talent page', () => {
  it('has one h1, the sample data notice, a count and 12 cards', async () => {
    const html = await render()
    expect(metadata.title).toBe('Talent · Nx Exchange')
    expect(count(html, '<h1')).toBe(1)
    expect(html).toContain('Sample data. These people and their rates are invented')
    expect(html).toMatch(/<p[^>]*role="status"[^>]*>12 developers match<\/p>/)
    expect(count(html, '<article')).toBe(12)
    expect(count(html, '<h2')).toBe(12)
    expect(html).not.toContain('Matches:')
  })

  it('has a GET form that works without scripts', async () => {
    const html = await render()
    const form = html.match(/<form[^>]*>/)![0]
    expect(form).toContain('method="get"')
    expect(form).toContain('action="/exchange/talent"')
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Search<\/button>/)
  })

  it('has exactly one link per card, to its profile', async () => {
    const html = await render()
    const cards = html.split('<article').slice(1).map((card) => card.split('</article>')[0])
    for (const card of cards) {
      expect(count(card, '<a ')).toBe(1)
      expect(card).toMatch(/<h2[^>]*><a [^>]*href="\/exchange\/talent\/[a-z0-9-]+"/)
    }
    expect(count(html, '<a ')).toBe(cards.length)
  })

  it('has no save or intro actions, ratings or claims about checks', async () => {
    const html = await render({ q: 'react' })
    expect(html).not.toMatch(/Save|Request intro|Scout|rating|score|ID-verified|interviewed/i)
  })

  it('reflects the URL in the controls and the cards', async () => {
    const html = await render({ q: 'react native', track: 'mobile', min: '50' })
    expect(html).toMatch(/name="q"[^>]*value="react native"/)
    const mobile = html.match(/<input[^>]*value="mobile"[^>]*>/)![0]
    expect(mobile).toContain('checked=""')
    expect(count(html, 'checked=""')).toBe(1)
    expect(html).toMatch(/name="min"[^>]*value="50"/)
    expect(html).toContain('Matches: React Native (')
    expect(html.replace(/<!-- -->|<[^>]*>/g, '')).toContain('Filters (2 active)')
    expect(html).toContain('Clear filters')
  })

  it('shows the field error when the minimum is above the maximum', async () => {
    const html = await render({ min: '200', max: '50' })
    expect(html.match(/<input[^>]*name="max"[^>]*>/)![0]).toContain('aria-invalid="true"')
    expect(html).toContain('Set the maximum at or above the minimum.')
    expect(html).toContain('Clear filters')
    expect(html).not.toContain('> active<')
    // The filters start open, so the error is visible below lg too.
    expect(html).toMatch(/aria-expanded="true" aria-controls="talent-filters"/)
    expect(count(html, '<article')).toBe(12)
  })

  it('shows one working next step when nobody matches', async () => {
    const html = await render({ q: 'blockchain' })
    expect(html).toContain('No one matches all of that')
    expect(html).toContain('0 developers match')
    expect(html).toContain('Nothing in these profiles mentions “blockchain”.')
    expect(html).toMatch(/<a [^>]*href="\/exchange\/talent"[^>]*>Show all developers<\/a>/)
    expect(count(html, '<article')).toBe(0)
  })

  it('notes a search with nothing specific in it', async () => {
    const html = await render({ q: 'senior developer' })
    expect(html).toContain('nothing specific to match on')
    expect(count(html, '<article')).toBe(12)
  })
})

describe('filters', () => {
  const hidden = (html: string, value: string) =>
    /<label hidden=""/.test(html.match(new RegExp(`<label[^>]*><input[^>]*value="${value}"`))![0])

  it('are in the order Track, Tier, Skills, Tool badges, Availability, Working hours, Hourly rate', async () => {
    const legends = [...(await render()).matchAll(/<legend[^>]*>([^<]*)</g)].map((m) => m[1])
    expect(legends).toEqual([
      'Track',
      'Tier',
      'Skills',
      'Tool badges',
      'Availability',
      'Working hours',
      'Hourly rate (US dollars)',
    ])
  })

  it('show six skills and tool badges, with a button for the rest', async () => {
    const html = await render()
    expect(hidden(html, 'typescript')).toBe(false)
    expect(hidden(html, 'playwright')).toBe(true)
    expect(hidden(html, 'dbt')).toBe(true)
    expect(count(html, '<label hidden=""')).toBe(19 - 6 + (8 - 6))
    const buttons = [...html.matchAll(/<button[^>]*aria-expanded="false" aria-controls="[^"]+"[^>]*>(.*?)<\/button>/g)]
    expect(buttons.map((b) => b[1].replace(/<[^>]*>/g, '')).slice(1)).toEqual(['Show all skills', 'Show all tool badges'])
  })

  it('always show a ticked option, from the first server render', async () => {
    const html = await render({ skill: 'playwright', badge: 'dbt' })
    expect(hidden(html, 'playwright')).toBe(false)
    expect(hidden(html, 'dbt')).toBe(false)
    expect(hidden(html, 'ci-cd')).toBe(true)
  })
})

describe('note about details the search does not apply', () => {
  const note = 'Rates, dates and hours in your search aren&#x27;t applied yet. Use the filters.'

  it('shows for a price, also with nothing else specific or nobody found', async () => {
    for (const q of ['react under $100 an hour', 'developer asap', 'cobol, US hours']) {
      expect(await render({ q }), q).toContain(note)
    }
  })

  it('stays away otherwise', async () => {
    for (const q of ['', 'react', 'senior developer', '10 years']) expect(await render({ q }), q).not.toContain(note)
  })
})

describe('messages about the search', () => {
  const region = (html: string) => html.match(/<div role="status"[^>]*>(.*?)<\/div>/)![1]

  it('sit in their own status region, which is there even when empty', async () => {
    expect(region(await render())).toBe('')
    const html = await render({ q: 'best developer, asap' })
    expect(region(html)).toContain('nothing specific to match on')
    expect(region(html)).toContain('applied yet')
    expect(count(html, 'nothing specific to match on')).toBe(1)
  })
})

describe('talent card', () => {
  const person = profile('x', {
    name: 'Ada Example',
    skills: [
      { id: 'react', evidence: 'Task' },
      { id: 'expo', evidence: null },
    ],
    toolBadges: ['cursor'],
    credentials: ['First', 'Second', 'Third'],
  })
  const html = renderToStaticMarkup(<TalentCard match={{ profile: person, matches: [], overlapMinutes: 450 }} today="2026-01-15" tz="America/New_York" />)

  it('marks only a skill with evidence as verified, in words for screen readers', () => {
    expect(count(html, '(verified)')).toBe(1)
    expect(html.indexOf('(verified)')).toBeLessThan(html.indexOf('>Expo<'))
  })

  it('shows the name, a decorative avatar, two credentials, rate and availability', () => {
    expect(html).toMatch(/<h2[^>]*><a [^>]*href="\/exchange\/talent\/person-x"[^>]*>Ada Example<\/a><\/h2>/)
    expect(html).toMatch(/<span aria-hidden="true"[^>]*><span aria-hidden="true">AE<\/span>/)
    expect(html).toContain('Second')
    expect(html).not.toContain('Third')
    expect(html).toContain('$100 an hour')
    expect(html).toContain('Available now · 30 h/week')
    expect(html).not.toContain('Matches:')
  })

  it('shows the city and overlap', () => {
    expect(html).toContain('Springfield · 7.5 h overlap with US Eastern')
  })

  it('words overlap without claiming more than there is', () => {
    expect(overlapText(0, 'America/New_York')).toBe('No overlap with US Eastern')
    expect(overlapText(45, 'Europe/London')).toBe('Under 1 h overlap with UK')
    expect(overlapText(60, 'Europe/London')).toBe('1 h overlap with UK')
    expect(overlapText(449, 'Asia/Kolkata')).toBe('7 h overlap with India')
    expect(overlapText(450, 'Asia/Kolkata')).toBe('7.5 h overlap with India')
  })

  it('words dates, rates and counts', () => {
    expect(availabilityText({ from: '2027-01-12', hoursPerWeek: 20 }, '2026-12-30')).toBe('From Jan 12 · 20 h/week')
    expect(availabilityText({ from: dateBefore, hoursPerWeek: 20 }, '2026-01-15')).toBe('Available now · 20 h/week')
    expect(rateText({ cents: 9250, currency: 'USD' })).toBe('$92.50 an hour')
    expect(countText(1)).toBe('1 developer matches')
    expect(countText(0)).toBe('0 developers match')
  })
})

const dateBefore = new Date(NOW.getTime() - 86_400_000).toISOString().slice(0, 10)

describe('every word on a sample card', () => {
  it('can be searched without being reported missing, and finds that card unless it is filler or a known term', async () => {
    const source = getTalentSource()
    const { matches } = await source.search(query(), NOW)
    expect(matches).toHaveLength(12)
    for (const match of matches) {
      const card = renderToStaticMarkup(<TalentCard match={match} today="2026-01-15" tz="America/New_York" />)
      // The avatar's initials are decoration, not words.
      const printed = card
        .replace(/<span aria-hidden="true"[^>]*><span aria-hidden="true">[^<]*<\/span><\/span>/, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replaceAll('&#x27;', "'")
      for (const word of new Set(printed.split(/[\s,:;/()$·✓-]+/).filter(Boolean))) {
        const found = await source.search(query({ q: word }), NOW)
        const keywords = parseKeywords(word)
        if (keywords.nothingSpecific || keywords.terms.length) continue
        expect(found.matches.map((m) => m.profile.id), `"${word}" on ${match.profile.name}`).toContain(match.profile.id)
      }
    }
  })
})

describe('loading and error', () => {
  it('loading shows the skeleton with a status region', () => {
    const html = renderToStaticMarkup(<Loading />)
    expect(html).toContain('role="status"')
    expect(html).toContain('animate-pulse')
  })

  it('error offers retry and never shows the message', () => {
    const retry = vi.fn()
    const tree = TalentError({ error: new Error('internal detail'), retry })
    const state = tree.props.children
    expect(state.type).toBe(ShellError)
    expect(state.props.onRetry).toBe(retry)
    expect(renderToStaticMarkup(tree)).not.toContain('internal detail')
  })
})
