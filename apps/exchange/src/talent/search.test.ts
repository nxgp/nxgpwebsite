import { describe, expect, it } from 'vitest'
import { NOW, profile, query } from './fixtures'
import { dayFrom, parseKeywords, searchTalent } from './search'
import { BADGES, SKILLS, TRACKS, type TalentProfile, type TalentQuery, type TalentSkill } from './types'

const yes = (id: TalentSkill['id']): TalentSkill => ({ id, evidence: 'Practical task' })
const no = (id: TalentSkill['id']): TalentSkill => ({ id, evidence: null })

const run = (profiles: TalentProfile[], patch: Partial<TalentQuery> = {}, now = NOW) =>
  searchTalent(profiles, query(patch), now)
const ids = (profiles: TalentProfile[], patch: Partial<TalentQuery> = {}, now = NOW) =>
  run(profiles, patch, now).matches.map((m) => m.profile.id)

const SENTENCE =
  'We need a lead React Native engineer with 6 years in healthcare, mornings on US time, max $95 per hour'

const people = [
  profile('a', {
    headline: 'Healthcare apps',
    track: 'mobile',
    tier: 'certified',
    skills: [yes('react-native'), yes('expo')],
    toolBadges: ['cursor', 'claude-code'],
    rate: { cents: 9000, currency: 'USD' },
  }),
  profile('b', {
    track: 'mobile',
    tier: 'core',
    skills: [no('react-native'), no('expo')],
    toolBadges: ['cursor'],
    rate: { cents: 12000, currency: 'USD' },
    availability: { hoursPerWeek: 20, from: '2026-01-29' },
    timeZone: 'Asia/Kolkata',
  }),
  profile('c', {
    headline: 'Healthcare dashboards',
    skills: [yes('react')],
    availability: { hoursPerWeek: 40, from: '2026-03-01' },
  }),
]

describe('hidden profiles', () => {
  const hidden = [
    profile('draft', { published: false }),
    profile('paused', { inMatching: false }),
    profile('verified-tier', { tier: 'verified' }),
    profile('shown'),
  ]

  it('never returns them, whatever is asked', () => {
    expect(ids(hidden)).toEqual(['shown'])
    expect(ids(hidden, { q: 'person' })).toEqual(['shown'])
    expect(run(hidden, { q: 'paused' }).total).toBe(0)
  })
})

describe('filters', () => {
  it('track and tier take any selected value', () => {
    expect(ids(people, { tracks: ['mobile'] })).toEqual(['a', 'b'])
    expect(ids(people, { tracks: ['mobile', 'full-stack'] })).toHaveLength(3)
    expect(ids(people, { tiers: ['core'] })).toEqual(['b'])
    expect(ids(people, { tiers: ['core', 'certified'] })).toHaveLength(3)
  })

  it('skill and badge need all selected values; a mentioned skill counts', () => {
    expect(ids(people, { skills: ['react-native', 'expo'] })).toEqual(['a', 'b'])
    expect(ids(people, { skills: ['react-native', 'react'] })).toEqual([])
    expect(ids(people, { badges: ['cursor'] })).toEqual(['a', 'b'])
    expect(ids(people, { badges: ['cursor', 'claude-code'] })).toEqual(['a'])
  })

  it('available compares the start date with today plus 0, 14 or 28 days', () => {
    expect(ids(people, { available: 'now' })).toEqual(['a'])
    expect(ids(people, { available: '2w' })).toEqual(['a', 'b'])
    expect(ids(people, { available: '4w' })).toEqual(['a', 'b'])
  })

  it('overlap needs the hours shared with the client day; the zone alone filters nothing', () => {
    expect(ids(people, { tz: 'Europe/London' })).toHaveLength(3)
    expect(ids(people, { overlap: 2 })).toEqual(['a', 'c'])
    expect(ids(people, { overlap: 2, tz: 'Europe/London' })).toEqual(['a', 'b', 'c'])
    expect(ids(people, { overlap: 4 })).toEqual(['a', 'c'])
    expect(ids(people, { overlap: 4, tz: 'Europe/London' })).toEqual([])
  })

  it('min and max are inclusive dollars', () => {
    expect(ids(people, { max: 90 })).toEqual(['a'])
    expect(ids(people, { min: 120 })).toEqual(['b'])
    expect(ids(people, { min: 90, max: 100 })).toEqual(['a', 'c'])
  })

  it('does not apply the rate when the minimum is above the maximum', () => {
    expect(ids(people, { min: 200, max: 50 })).toHaveLength(3)
    expect(run(people, { min: 200, max: 50 }).matches[0].matches).toEqual([])
  })

  it('combine with AND', () => {
    expect(ids(people, { tracks: ['mobile'], available: '4w', max: 100, badges: ['cursor'], overlap: 4 })).toEqual(['a'])
    expect(ids(people, { tracks: ['full-stack'], skills: ['expo'] })).toEqual([])
  })
})

describe('keywords', () => {
  it('reads known skills, badges and tracks as phrases, longest first', () => {
    expect(parseKeywords('React Native').terms).toEqual([{ kind: 'skill', id: 'react-native' }])
    expect(parseKeywords('react and Claude Code on mobile').terms).toEqual([
      { kind: 'skill', id: 'react' },
      { kind: 'badge', id: 'claude-code' },
      { kind: 'track', id: 'mobile' },
    ])
    expect(parseKeywords('k8s, Node.js, full-stack').terms.map((t) => t.id)).toEqual(['kubernetes', 'nodejs', 'full-stack'])
  })

  it('drops role words, filler, numbers and money', () => {
    expect(parseKeywords(SENTENCE)).toEqual({
      terms: [{ kind: 'skill', id: 'react-native' }],
      rest: ['healthcare'],
      nothingSpecific: false,
    })
    expect(parseKeywords('senior developer, 5+ years, $90-$120/hr').nothingSpecific).toBe(true)
    expect(parseKeywords('').nothingSpecific).toBe(false)
  })

  it('in a full sentence shows only React Native people, the healthcare one first', () => {
    expect(ids(people, { q: SENTENCE })).toEqual(['a', 'b'])
  })

  it('in a sentence of filler around one word shows only that word’s matches', () => {
    expect(ids(people, { q: 'I am looking for a senior developer who has done healthcare for 5 years' })).toEqual(['a', 'c'])
  })

  it('treats a search with nothing specific as no search', () => {
    const result = run(people, { q: 'senior developer' })
    expect(result.total).toBe(3)
    expect(result.matches.every((m) => m.matches.length === 0)).toBe(true)
  })

  it('shows nobody when the leftover words match nobody', () => {
    expect(run(people, { q: 'blockchain' }).total).toBe(0)
  })

  it.each([
    'I am looking for a senior developer',
    'senior software engineer',
    'software developer',
    'web developer',
    'I need a developer for 3 months',
    'Looking for a developer who can start next week',
    'senior dev, 10+ yrs, $90-120/hr, 40h/week',
    'developer under 100 dollars an hour',
    'a developer for our new project',
    'no agencies please',
    'engineer who led a team',
  ])('finds nothing specific in "%s", so shows everyone', (q) => {
    expect(parseKeywords(q)).toEqual({ terms: [], rest: [], nothingSpecific: true })
    expect(run(people, { q }).total).toBe(3)
  })

  it.each([
    "We're looking for a senior developer",
    "we've got a project for a developer",
    "We'll need a developer in January",
    "I'm looking for a developer",
    "I'd like to hire a developer",
    "We don't want an agency, can't use one",
    "it's for our client's app",
    "We won't need someone who isn't senior",
    'a skilled developer',
    'I need a really talented engineer',
    'US-based developer',
    'U.S. based developer, e.g. in the UK',
    'developer based in Europe',
    'developer to start on Monday',
    'senior developer starting January',
    'developer with 10yrs experience',
    'developer from 9am to 5pm',
    'tech lead',
    'I’m after a senior engineer',
    'an experienced programmer for a small business',
  ])('finds nothing specific in "%s", with straight or curly apostrophes', (q) => {
    for (const typed of [q.replaceAll('’', "'"), q.replaceAll("'", '’')]) {
      expect(parseKeywords(typed), typed).toEqual({ terms: [], rest: [], nothingSpecific: true })
    }
  })

  it('keeps names with an apostrophe, and drops a possessive from them', () => {
    const list = [profile('x', { name: 'Sam O’Brien' })]
    for (const q of ["O'Brien", 'O’Brien', "O'Brien's", 'obrien']) expect(ids(list, { q }), q).toEqual(['x'])
    expect(run(list, { q: "o'brien" }).matches[0].matches).toEqual(["“O'Brien” in profile"])
    expect(parseKeywords("healthcare's needs").rest).toEqual(['healthcare'])
  })

  it.each([
    ['llm', 'skill', 'llm-agents'],
    ['LLMs', 'skill', 'llm-agents'],
    ['AI agents', 'skill', 'llm-agents'],
    ['LLM agents', 'skill', 'llm-agents'],
    ['AI', 'track', 'agent'],
    ['AI engineers', 'track', 'agent'],
    ['agent', 'track', 'agent'],
    ['agents', 'track', 'agent'],
    ['AI SDK', 'badge', 'vercel-ai-sdk'],
    ['Vercel', 'badge', 'vercel-ai-sdk'],
    ['Vercel AI SDK', 'badge', 'vercel-ai-sdk'],
    ['Claude', 'badge', 'claude-code'],
    ['vector', 'skill', 'vector-search'],
    ['vector databases', 'skill', 'vector-search'],
    ['iOS', 'track', 'mobile'],
    ['Android', 'track', 'mobile'],
    ['frontend', 'track', 'full-stack'],
    ['front-end', 'track', 'full-stack'],
    ['front end', 'track', 'full-stack'],
    ['backend', 'track', 'full-stack'],
    ['back-end', 'track', 'full-stack'],
  ])('reads "%s" as one known term', (q, kind, id) => {
    expect(parseKeywords(q)).toMatchObject({ terms: [{ kind, id }], rest: [] })
  })

  it('finds a word in the labels the card prints, and names the label', () => {
    const list = [
      profile('x', {
        tier: 'core',
        track: 'data',
        skills: [yes('data-pipelines'), no('vector-search')],
        toolBadges: ['mcp-author'],
      }),
    ]
    const line = (q: string) => run(list, { q }).matches[0]?.matches
    expect(line('pipelines')).toEqual(['Data pipelines (verified)'])
    expect(line('search')).toEqual(['Vector search (mentioned)'])
    expect(line('author')).toEqual(['MCP server author tool badge'])
    expect(line('knowledge')).toBeUndefined()
    expect(line('data')).toEqual(['Data pipelines (verified)', 'Data engineering track'])
    expect(line('core')).toEqual(['Nx Core tier'])
    expect(run(list, { q: 'data', tracks: ['data'], skills: ['data-pipelines'] }).matches[0].matches).toEqual([
      'Data pipelines (verified)',
      'Data engineering track',
    ])
  })

  it('ranks a verified skill reached through its label above one only mentioned', () => {
    const list = [
      profile('a', { headline: 'pipelines', skills: [no('data-pipelines')] }),
      profile('b', { skills: [yes('data-pipelines')], availability: { hoursPerWeek: 10, from: '2026-04-01' } }),
    ]
    expect(ids(list, { q: 'pipelines' })).toEqual(['b', 'a'])
  })

  it.each(['urgent', 'sort', 'Q1', 'existing', 'ownership', 'fluent English'])('reads "%s" as filler', (q) => {
    expect(parseKeywords(q).nothingSpecific).toBe(true)
  })

  it('searches the city', () => {
    const list = [profile('x', { location: 'Leeds' }), profile('y')]
    expect(ids(list, { q: 'leeds' })).toEqual(['x'])
    expect(run(list, { q: 'leeds' }).matches[0].matches).toEqual(['“Leeds” in profile'])
  })

  it.each(['best developer', 'anyone good', 'top people, anybody will do'])('reads "%s" as filler', (q) => {
    expect(parseKeywords(q).nothingSpecific).toBe(true)
  })

  it.each(['tester', 'testers', 'testing'])('reads "%s" as the QA track', (q) => {
    expect(parseKeywords(q)).toMatchObject({ terms: [{ kind: 'track', id: 'qa' }], rest: [] })
  })

  it('keeps words that describe the work', () => {
    expect(parseKeywords('healthcare billing for a clinic').rest).toEqual(['healthcare', 'billing', 'clinic'])
  })

  it('never lets filler swallow a skill, badge or track', () => {
    for (const [kind, options] of [['skill', SKILLS], ['badge', BADGES], ['track', TRACKS]] as const) {
      for (const { id, label } of options) {
        expect(parseKeywords(`a senior ${label} developer`).terms, label).toEqual([{ kind, id }])
      }
    }
  })

  it.each([
    ['platform engineers', 'platform'],
    ['data engineers', 'data'],
    ['agent engineers', 'agent'],
    ['QA engineers', 'qa'],
    ['QAs', 'qa'],
    ['mobile engineers', 'mobile'],
    ['full stack engineers', 'full-stack'],
    ['fullstacks', 'full-stack'],
  ])('reads "%s" as a track', (q, id) => {
    expect(parseKeywords(q)).toMatchObject({ terms: [{ kind: 'track', id }], rest: [] })
  })

  it('does not join a phrase across punctuation', () => {
    for (const q of ['We use React. Native English speaker', 'React, native speaker', 'React - native speaker']) {
      expect(parseKeywords(q).terms, q).toEqual([{ kind: 'skill', id: 'react' }])
    }
    expect(parseKeywords('Node.js. Next.js, CI/CD.').terms.map((t) => t.id)).toEqual(['nodejs', 'nextjs', 'ci-cd'])
  })

  it('matches whole words and simple plurals, never part of a word', () => {
    const list = [
      profile('x', { headline: 'Internal portal in JavaScript' }),
      profile('y', { headline: 'Dashboards and searches' }),
    ]
    for (const q of ['intern', 'port', 'java', 'dashb']) expect(ids(list, { q }), q).toEqual([])
    expect(ids(list, { q: 'dashboard' })).toEqual(['y'])
    expect(ids(list, { q: 'search' })).toEqual(['y'])
    expect(ids(list, { q: 'portals' })).toEqual(['x'])
  })

  it('quotes the profile’s own word', () => {
    const list = [profile('x', { headline: 'Internal Dashboards' })]
    expect(run(list, { q: 'dashboard internal' }).matches[0].matches).toEqual([
      '“Dashboards” in profile',
      '“Internal” in profile',
    ])
  })

  it('looks in the name and credentials too', () => {
    const list = [profile('x', { name: 'Zed Marlow' }), profile('y', { credentials: ['Warehouse migration'] })]
    expect(ids(list, { q: 'marlow' })).toEqual(['x'])
    expect(ids(list, { q: 'warehouse' })).toEqual(['y'])
  })

  it('takes any known term, fuller matches first', () => {
    const list = [profile('one', { skills: [yes('python')] }), profile('two', { skills: [yes('python'), yes('aws')] })]
    expect(ids(list, { q: 'python aws' })).toEqual(['two', 'one'])
  })
})

describe('ranking', () => {
  it('puts a verified skill above the same skill only mentioned, whatever else matches', () => {
    const list = [
      profile('a-mentioned', { headline: 'healthcare', tier: 'core', skills: [no('react')] }),
      profile('b-verified', { availability: { hoursPerWeek: 10, from: '2026-04-01' }, skills: [yes('react')] }),
    ]
    expect(ids(list, { q: 'react healthcare' })).toEqual(['b-verified', 'a-mentioned'])
    expect(ids(list, { skills: ['react'] })).toEqual(['b-verified', 'a-mentioned'])
  })

  it('then orders by who is free soonest, then id; tier never matters', () => {
    const list = [
      profile('c', { tier: 'core', availability: { hoursPerWeek: 10, from: '2026-02-01' } }),
      profile('b', { availability: { hoursPerWeek: 10, from: '2026-01-01' } }),
      profile('a'),
    ]
    expect(ids(list)).toEqual(['a', 'b', 'c'])
  })

  it('soonest orders by start date first, then best match', () => {
    expect(ids(people, { q: 'react native', sort: 'soonest' })).toEqual(['a', 'b'])
    const list = [
      profile('later', { skills: [yes('react')], availability: { hoursPerWeek: 10, from: '2026-02-01' } }),
      profile('free-mentioned', { skills: [no('react')] }),
      profile('free-verified', { skills: [yes('react')], availability: { hoursPerWeek: 10, from: '2025-12-01' } }),
    ]
    expect(ids(list, { q: 'react', sort: 'soonest' })).toEqual(['free-verified', 'free-mentioned', 'later'])
  })
})

describe('matches line', () => {
  const first = (patch: Partial<TalentQuery>) => run(people, patch).matches[0].matches

  it('is empty when nothing is searched or filtered', () => {
    expect(first({})).toEqual([])
    expect(first({ tz: 'Europe/London', sort: 'soonest' })).toEqual([])
  })

  it('says what was searched and filtered, and whether a skill is verified', () => {
    expect(first({ q: 'react native healthcare', skills: ['expo'], overlap: 4, max: 100 })).toEqual([
      'React Native (verified)',
      'Expo (verified)',
      '“Healthcare” in profile',
      'within your rate',
    ])
    expect(run(people, { q: 'expo', tiers: ['core'] }).matches[0].matches).toEqual(['Expo (mentioned)', 'Nx Core tier'])
  })

  it('claims nothing that is not on the profile', () => {
    const [second] = run(people, { q: 'react native claude code' }).matches.slice(1)
    expect(second.profile.id).toBe('b')
    expect(second.matches).toEqual(['React Native (mentioned)'])
  })
})

describe('overlap on each match', () => {
  const overlaps = (patch: Partial<TalentQuery>, now = NOW) =>
    run(people, patch, now).matches.map((m) => [m.profile.id, m.overlapMinutes])

  it('is always there, from the client zone, and follows it', () => {
    expect(overlaps({})).toEqual([['a', 480], ['b', 0], ['c', 480]])
    expect(overlaps({ tz: 'Europe/London' })).toEqual([['a', 180], ['b', 150], ['c', 180]])
  })

  it('is right across daylight saving', () => {
    // London moves its clocks and Kolkata doesn't, so their shared time grows.
    expect(overlaps({ tz: 'Europe/London' }, new Date('2026-07-15T12:00:00Z'))).toContainEqual(['b', 210])
    expect(overlaps({ tz: 'America/Los_Angeles' })[0]).toEqual(['a', 300])
  })

  it('is never repeated in the matches line', () => {
    expect(run(people, { overlap: 4 }).matches.every((m) => m.matches.length === 0)).toBe(true)
  })
})

describe('dates', () => {
  it('counts days from now in UTC', () => {
    expect(dayFrom(NOW)).toBe('2026-01-15')
    expect(dayFrom(NOW, 28)).toBe('2026-02-12')
  })
})
