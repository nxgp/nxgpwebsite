import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const missing = new Error('not found')
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  notFound: () => {
    throw missing
  },
}))

import ProfileError from '../app/(client)/talent/[handle]/error'
import NotFound from '../app/(client)/talent/[handle]/not-found'
import ProfilePage, { generateMetadata } from '../app/(client)/talent/[handle]/page'
import ListPage from '../app/(client)/talent/(list)/page'
import { findContactDetails } from '../lib/profiles/pre-checks'
import { ShellError } from '../shells/ShellStates'
import { count } from '../shells/testing'
import { storedList, storeList } from './BackToTalent'
import { clockText, longDate, monthDate, workingHoursText } from './dates'
import { NOW, sampleProfile } from './fixtures'
import { backPath, profilePath, type RawParams } from './query'
import { SAMPLE_PROFILES } from './sample-data'
import { SAMPLE_DETAILS, type SampleCredential, type SampleDetail } from './sample-details'
import { dayFrom } from './search'
import { applyLiveEvidence, createSampleSource, getTalentSource } from './source'
import { TalentProfileView } from './TalentProfileView'
import { TIME_ZONES, type TalentProfileDetail } from './types'

const handles = SAMPLE_PROFILES.map((p) => p.handle)

const props = (handle: string, params: RawParams = {}) => ({
  params: Promise.resolve({ handle }),
  searchParams: Promise.resolve(params),
})
const render = async (handle: string, params?: RawParams) =>
  renderToStaticMarkup(await ProfilePage(props(handle, params)))
const view = (detail: TalentProfileDetail) =>
  renderToStaticMarkup(
    <TalentProfileView detail={detail} today={dayFrom(NOW)} tz="America/New_York" overlapMinutes={420} />,
  )

const all = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map((m) => m[1])
const hrefs = (html: string) => all(html, /href="([^"]*)"/g)

// Nothing on the page may say or offer any of these.
const FORBIDDEN =
  /Scout|reviews\b|\bratings?\b|Request intro|\btrial\b|\bSave\b|Assurance|Also offers|\bPDF\b|ID[- ]verified|Location verified|Interviewed|Re-certified|engagements?\b|\blanguages\b|response time|\bfree\b|guarantee|\b(he|she|his|her|hers|him)\b/i

describe.each(handles)('profile page: %s', (handle) => {
  let html: string
  beforeAll(async () => {
    html = await render(handle)
  })

  it('has one h1, the sample notice, and no skipped heading levels', () => {
    expect(count(html, '<h1')).toBe(1)
    expect(html).toContain('Sample data. This person, their scores and their rate are invented.')
    const levels = all(html, /<h([1-6])[\s>]/g).map(Number)
    levels.forEach((level, i) => expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1))
  })

  it('has no forbidden words, buttons or outside links', () => {
    expect(html.replace(/<[^>]*>/g, ' ')).not.toMatch(FORBIDDEN)
    expect(html).not.toContain('<button')
    for (const href of hrefs(html)) expect(href).toMatch(/^(\/(?!\/)|#)/)
  })

  it('has a target for every fragment link and no duplicate ids', () => {
    const ids = all(html, /\sid="([^"]*)"/g)
    expect(new Set(ids).size).toBe(ids.length)
    const fragments = hrefs(html).filter((href) => href.startsWith('#'))
    expect(fragments.length).toBeGreaterThan(0)
    for (const fragment of fragments) expect(ids).toContain(fragment.slice(1))
  })

  it('shows every credential, and marks past work and outside certificates', () => {
    const { credentials, work, otherCredentials } = SAMPLE_DETAILS[handle]
    expect(count(html, 'See summary')).toBe(credentials.length)
    expect(count(html, '<article')).toBe(work.length)
    expect(html).toContain('Past work, as the developer describes it.')
    expect(html.includes('Listed by the developer, not checked by NXGP')).toBe(otherCredentials.length > 0)
  })
})

describe('sample integrity', () => {
  it('stores a unique, URL-safe handle for everyone, with details under it', () => {
    expect(new Set(handles).size).toBe(SAMPLE_PROFILES.length)
    for (const handle of handles) expect(handle).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    expect(Object.keys(SAMPLE_DETAILS).sort()).toEqual([...handles].sort())
  })

  it('has a live credential for every verified skill and badge, and nothing left over', async () => {
    for (const listed of SAMPLE_PROFILES) {
      const detail = (await getTalentSource().profile(listed.handle, NOW))!
      expect(detail.profile.skills).toEqual(listed.skills)
      expect(detail.profile.toolBadges).toEqual(listed.toolBadges)
      expect(detail.credentials).toHaveLength(SAMPLE_DETAILS[listed.handle].credentials.length)
      for (const c of detail.credentials) {
        if (c.kind === 'badge') expect(listed.toolBadges).toContain(c.badge)
        else expect(listed.skills.map((s) => s.evidence)).toContain(c.title)
        expect(c.score).toBeGreaterThanOrEqual(c.passLine)
      }
    }
  })

  it('splits the card credentials between work and outside certificates', () => {
    for (const { handle, credentials } of SAMPLE_PROFILES) {
      const { work, otherCredentials } = SAMPLE_DETAILS[handle]
      expect(work.length).toBeGreaterThan(0)
      expect(work.length).toBeLessThanOrEqual(2)
      const titles = [...work.map((w) => w.title), ...otherCredentials]
      // Renske's only card credential is a certificate, so their work entry is extra.
      const extra = handle === 'renske-oduya' ? ['Release pipeline for a small product team'] : []
      expect(titles.sort()).toEqual([...credentials, ...extra].sort())
    }
  })

  it('holds no contact details', () => {
    const strings = (value: unknown): string[] =>
      typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []
    for (const text of strings([SAMPLE_PROFILES, Object.values(SAMPLE_DETAILS)])) {
      expect(findContactDetails(text), text).toEqual([])
    }
  })
})

const credential = (patch: Partial<SampleCredential>): SampleCredential => ({
  id: 'x-task',
  kind: 'assessment',
  title: 'Task',
  subtitle: 'A task',
  score: 80,
  passLine: 70,
  issuedDaysAgo: 30,
  summary: { tested: 'Tested.', checked: 'Checked.' },
  ...patch,
})

const person = sampleProfile('x', {
  skills: [{ id: 'react', evidence: 'Task' }],
  toolBadges: ['cursor'],
})
const badge = credential({ id: 'x-cursor', kind: 'badge', badge: 'cursor', title: 'Cursor tool badge' })
const fixtureSource = (credentials: SampleCredential[]) => {
  const details: Record<string, SampleDetail> = { [person.handle]: { credentials, work: [], otherCredentials: [] } }
  return createSampleSource([person], details)
}

describe('expired or missing evidence', () => {
  it('drops the row, the summary and the badge, and leaves the skill mentioned', async () => {
    for (const credentials of [[], [credential({ issuedDaysAgo: 400 }), { ...badge, issuedDaysAgo: 400 }]]) {
      const detail = (await fixtureSource(credentials).profile(person.handle, NOW))!
      expect(detail.credentials).toEqual([])
      expect(detail.profile.skills).toEqual([{ id: 'react', evidence: null }])
      expect(detail.profile.toolBadges).toEqual([])
      const html = view(detail)
      expect(html).not.toMatch(/Skill Passport|Evidence summaries|\(verified\)|Cursor|See summary/)
      expect(html).toContain('>React<')
    }
  })

  it('counts a credential up to the day before it expires', async () => {
    // Issued 2025-12-16, so it expires 2026-12-16.
    const source = fixtureSource([credential({})])
    const issued = (await source.profile(person.handle, NOW))!.credentials[0]
    expect([issued.issuedAt, issued.expiresAt]).toEqual(['2025-12-16', '2026-12-16'])
    const live = (today: string) => applyLiveEvidence(person as never, [issued], today).credentials.length
    expect(live('2026-12-15')).toBe(1)
    expect(live('2026-12-16')).toBe(0)
  })

  it('expires a Feb 29 credential on Feb 28', async () => {
    const source = fixtureSource([credential({ issuedDaysAgo: 0 })])
    const detail = (await source.profile(person.handle, new Date('2028-02-29T12:00:00Z')))!
    expect(detail.credentials[0].expiresAt).toBe('2029-02-28')
  })

  it('still renders a profile with no details', async () => {
    const detail = (await createSampleSource([person], {}).profile(person.handle, NOW))!
    expect(view(detail)).toContain('<h1')
    expect(view(detail)).not.toContain('>Work<')
  })
})

describe('profile not available', () => {
  it('answers null for unknown, unpublished, paused and unlisted tier, and for the wrong case', async () => {
    const source = createSampleSource(
      [
        sampleProfile('ok'),
        sampleProfile('a', { published: false }),
        sampleProfile('b', { inMatching: false }),
        sampleProfile('c', { tier: 'verified' }),
      ],
      {},
    )
    expect(await source.profile('person-ok', NOW)).not.toBeNull()
    for (const handle of ['nobody', 'person-a', 'person-b', 'person-c', 'Person-ok', 'ok', '']) {
      expect(await source.profile(handle, NOW), handle).toBeNull()
    }
  })

  it('calls notFound, with a title that names nobody', async () => {
    await expect(ProfilePage(props('nobody-here'))).rejects.toBe(missing)
    expect((await generateMetadata(props('nobody-here'))).title).toBe('Profile not available · Nx Exchange')
    expect((await generateMetadata(props('ilse-varnholt'))).title).toBe('Ilse Varnholt · Nx Exchange')
  })

  it('has one h1, a neutral sentence and one way on', () => {
    const html = renderToStaticMarkup(<NotFound />)
    expect(count(html, '<h1')).toBe(1)
    expect(html).toContain('This profile isn&#x27;t available')
    expect(html).toContain('It may have moved or been taken down.')
    expect(hrefs(html)).toEqual(['/exchange/talent'])
  })

  it('error offers retry and never shows the message', () => {
    const retry = vi.fn()
    const tree = ProfileError({ error: new Error('internal detail'), retry })
    const state = tree.props.children
    expect(state.type).toBe(ShellError)
    expect(state.props.onRetry).toBe(retry)
    expect(renderToStaticMarkup(tree)).not.toContain('internal detail')
  })
})

describe('profile links never carry the search or filters', () => {
  const search = {
    q: 'react budget $95 an hour for project Bluebird',
    track: ['mobile', 'full-stack'],
    skill: 'react',
    tier: ['certified', 'core'],
    badge: 'claude-code',
    available: '4w',
    overlap: '2',
    min: '50',
    max: '200',
    sort: 'soonest',
  }

  it.each([undefined, 'Europe/London'])('in card links, time zone %s', async (tz) => {
    const html = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({ ...search, tz }) }))
    const links = hrefs(html)
    expect(links.length).toBeGreaterThan(0)
    const suffix = tz ? '\\?tz=Europe%2FLondon' : ''
    for (const link of links) expect(link).toMatch(new RegExp(`^/exchange/talent/[a-z0-9-]+${suffix}$`))
  })

  it('builds a profile path from the handle and time zone only', () => {
    expect(profilePath('ilse-varnholt', TIME_ZONES[0].id)).toBe('/exchange/talent/ilse-varnholt')
    expect(profilePath('ilse-varnholt', 'Asia/Kolkata')).toBe('/exchange/talent/ilse-varnholt?tz=Asia%2FKolkata')
  })

  it('does not show other params in the page content, and reads only tz', async () => {
    const html = await render('ilse-varnholt', { q: 'Bluebird', max: '4321', tz: 'Europe/London' })
    expect(html).not.toMatch(/Bluebird|4321/)
    expect(html).toContain('overlap with UK')
    expect(await render('ilse-varnholt', { tz: 'Mars/Base' })).toContain('US Eastern')
  })
})

describe('back to talent', () => {
  it('is the plain list in the server render', async () => {
    expect(await render('ilse-varnholt')).toMatch(/<a [^>]*href="\/exchange\/talent"[^>]*>.{0,60}Back to talent<\/a>/)
  })

  it('accepts a stored list path and keeps only the list params', () => {
    expect(backPath('/exchange/talent')).toBe('/exchange/talent')
    expect(backPath('/exchange/talent?q=react+native&track=mobile&max=95')).toBe(
      '/exchange/talent?q=react+native&track=mobile&max=95',
    )
    expect(backPath('/exchange/talent?next=%2F%2Fevil.test&utm=1&tz=Europe%2FLondon')).toBe('/exchange/talent?tz=Europe%2FLondon')
  })

  it.each([
    '',
    '/',
    '/talent',
    '/talent?q=react',
    '/exchange',
    '/exchange/talents',
    '/exchange/talent/',
    '/exchange/talent/ilse-varnholt',
    '/exchange/talent/..',
    '/exchange/talent/../sign-in',
    '//exchange/talent',
    '//evil.example/exchange/talent',
    'https://nxgp.io/exchange/talent',
    'javascript:alert(1)',
    '\\exchange\\talent',
    '/exchange/talent\\x',
    '/exchange/talent?q=a\\b',
    '/exchange/talent#x',
    '/exchange/talent?q=a#x',
    '/exchange/talent?q=a b',
    '/exchange/talent\n',
    '/exchange/talent?q=a\u0000',
  ])('refuses %j', (value) => {
    expect(backPath(value)).toBeNull()
  })

  it('refuses anything that is not a string', () => {
    for (const value of [null, undefined, 1, {}, ['/exchange/talent']]) expect(backPath(value)).toBeNull()
  })

  it('stores and reads the list path, and copes with storage that throws', () => {
    const data = new Map<string, string>()
    const storage = () => ({
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    })
    expect(storedList(storage)).toBeNull()
    storeList('/talent?q=react', storage)
    expect([...data.values()]).toEqual(['/exchange/talent?q=react'])
    expect(storedList(storage)).toBe('/exchange/talent?q=react')
    storeList('/talent', storage)
    expect([...data.values()]).toEqual(['/exchange/talent'])
    expect(storedList(storage)).toBe('/exchange/talent')

    const blocked = () => {
      throw new Error('SecurityError')
    }
    expect(() => storeList('/talent', blocked)).not.toThrow()
    expect(storedList(blocked)).toBeNull()
    // With no window at all, too.
    expect(storedList()).toBeNull()
  })
})

describe('dates and hours', () => {
  it('words dates and clock times the US way', () => {
    expect(longDate('2026-09-04')).toBe('Sep 4, 2026')
    expect(monthDate('2027-09-04')).toBe('Sep 2027')
    expect([0, 540, 720, 1020, 1440].map(clockText)).toEqual(['12:00 AM', '9:00 AM', '12:00 PM', '5:00 PM', '12:00 AM'])
    expect(workingHoursText({ start: 540, end: 1020 }, 'Madison')).toBe('Works 9:00 AM to 5:00 PM in Madison')
  })

  it('shows hours that run past midnight', async () => {
    expect(await render('lucan-meridew')).toContain('Works 5:00 PM to 1:00 AM in Pasig')
  })
})
