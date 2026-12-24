import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import {
  MAX_COMPARE,
  MAX_NOTE_LENGTH,
  MAX_SKILLS,
  SCOUT,
  addToShortlist,
  approveNote,
  assignBrief,
  briefQueue,
  checkNote,
  checkSettings,
  compareProfiles,
  draftNote,
  editNote,
  matchReasons,
  medianTimeToShortlist,
  moveInShortlist,
  newShortlist,
  overlapMinutes,
  rankCandidates,
  readProfile,
  removeFromShortlist,
  sendShortlist,
  validateRequirements,
  type Brief,
  type CandidateProfile,
  type Citation,
  type MatchingActor,
  type MatchingSettings,
  type NoteDraft,
  type Ranking,
  type Requirements,
  type Shortlist,
} from './rules'

// Invented values throughout.
const usr = (n: number) => `usr_${String(n).padStart(26, '0')}` as UserId
const org = (n: number) => `org_${String(n).padStart(26, '0')}` as OrganizationId

const STAFF = usr(1)
const OTHER_STAFF = usr(2)
const CLIENT = usr(3)
const BUYER = org(7)
const OTHER_ORG = org(8)

const staff: MatchingActor = { role: 'staff', userId: STAFF }
const otherStaff: MatchingActor = { role: 'staff', userId: OTHER_STAFF }
const scout: MatchingActor = { role: 'system', id: SCOUT }
const client: MatchingActor = { role: 'client', userId: CLIENT, orgId: BUYER }

const NOW = '2027-03-10T12:00:00.000Z'
const HOUR = 60 * 60 * 1000
const hoursBefore = (h: number, from = NOW) => new Date(Date.parse(from) - h * HOUR).toISOString()

const settings: MatchingSettings = {
  promiseHours: 36,
  minShortlist: 2,
  maxShortlist: 4,
  maxSuggestions: 6,
  weights: { similarity: 3, niceToHave: 2, overlap: 1, availability: 1 },
}

const requirements = (over: Partial<Requirements> = {}): Requirements => ({
  mustHave: ['flutter'],
  niceToHave: ['graphql', 'payments'],
  tiers: null,
  hoursPerWeek: 25,
  startBy: '2027-04-01',
  teamHours: { start: 14 * 60, end: 22 * 60 },
  minOverlapHours: 3,
  maxRate: { cents: 9000, currency: 'EUR' },
  ...over,
})

const profile = (n: number, over: Partial<CandidateProfile> = {}): CandidateProfile => ({
  profileId: `prf_${n}`,
  userId: usr(100 + n),
  tier: 'certified',
  published: true,
  inMatching: true,
  rate: { cents: 7000, currency: 'EUR' },
  availability: { hoursPerWeek: 30, from: '2027-03-15' },
  workingHours: { start: 13 * 60, end: 21 * 60 },
  evidence: [
    { id: `ev_${n}_a`, kind: 'credential', skills: ['flutter'], label: 'Mobile screen', score: 81 },
    {
      id: `ev_${n}_b`,
      kind: 'work',
      skills: ['flutter', 'graphql'],
      label: 'Ride app',
      score: null,
    },
  ],
  ...over,
})

const brief = (over: Partial<Brief> = {}): Brief => ({
  id: 'brf_1',
  buyerOrgId: BUYER,
  status: 'shortlisting',
  receivedAt: hoursBefore(10),
  assignee: STAFF,
  requirements: requirements(),
  sentAt: null,
  timeToShortlistMs: null,
  ...over,
})

const ok = <T>(result: { ok: true; value: T } | { ok: false; problems: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.problems)}`)
  return result.value
}

const problems = (result: { ok: boolean; problems?: { field: string; message: string }[] }) => {
  if (result.ok) throw new Error('expected problems')
  return result.problems ?? []
}

const fields = (result: { ok: boolean; problems?: { field: string }[] }) =>
  problems(result as never).map((p) => p.field)

const rank = (b: Brief, profiles: CandidateProfile[], sims?: number[]) =>
  ok(
    rankCandidates(
      b,
      profiles.map((p, i) => ({ profile: p, similarity: sims?.[i] ?? 0.5 })),
      settings,
    ),
  )

const cite = (id: string): Citation => ({ kind: 'evidence', id })

/** A shortlist with these profiles on it, in order, each with a note checked by staff. */
function builtShortlist(b: Brief, profiles: CandidateProfile[], checked = true): Shortlist {
  const ranking = rank(b, profiles)
  let list = newShortlist(b.id)
  for (const p of profiles) {
    list = ok(
      addToShortlist(b, list, ranking, p.profileId, { actor: staff, now: NOW, settings }),
    ).shortlist
    list = ok(
      draftNote(
        b,
        list,
        p.profileId,
        { text: 'Built a ride app in Flutter.', cites: [cite(`ev_${p.profileId.slice(4)}_b`)] },
        p,
        { actor: scout, now: NOW },
      ),
    ).shortlist
    if (checked) {
      list = ok(approveNote(b, list, p.profileId, p, { actor: staff, now: NOW })).shortlist
    }
  }
  return list
}

describe('checkSettings', () => {
  it('accepts sound settings', () => {
    expect(() => checkSettings(settings)).not.toThrow()
  })

  it.each([
    ['null', null],
    ['promise 0', { ...settings, promiseHours: 0 }],
    ['promise fraction', { ...settings, promiseHours: 1.5 }],
    ['promise too long', { ...settings, promiseHours: 721 }],
    ['min 0', { ...settings, minShortlist: 0 }],
    ['max below min', { ...settings, minShortlist: 3, maxShortlist: 2 }],
    ['max too big', { ...settings, maxShortlist: 51, maxSuggestions: 60 }],
    ['min too big', { ...settings, minShortlist: 51, maxShortlist: 51, maxSuggestions: 60 }],
    ['suggestions below max', { ...settings, maxSuggestions: 3 }],
    ['suggestions too many', { ...settings, maxSuggestions: 201 }],
    ['no weights', { ...settings, weights: null }],
    ['negative weight', { ...settings, weights: { ...settings.weights, overlap: -1 } }],
    ['NaN weight', { ...settings, weights: { ...settings.weights, overlap: Number.NaN } }],
    ['missing weight', { ...settings, weights: { similarity: 1, niceToHave: 1, overlap: 1 } }],
    ['weight too big', { ...settings, weights: { ...settings.weights, similarity: 101 } }],
    [
      'all weights 0',
      { ...settings, weights: { similarity: 0, niceToHave: 0, overlap: 0, availability: 0 } },
    ],
    ['promise as text', { ...settings, promiseHours: '36' }],
  ])('throws for %s', (_name, value) => {
    expect(() => checkSettings(value as MatchingSettings)).toThrow(RangeError)
  })
})

describe('validateRequirements', () => {
  it('accepts full requirements and returns a copy', () => {
    const input = requirements({ tiers: ['core'] })
    const value = ok(validateRequirements(input))
    expect(value).toEqual(input)
    expect(value).not.toBe(input)
    expect(value.teamHours).not.toBe(input.teamHours)
    expect(value.mustHave).not.toBe(input.mustHave)
  })

  it('accepts null for everything that is not asked for', () => {
    const value = ok(
      validateRequirements({
        mustHave: [],
        niceToHave: [],
        tiers: null,
        hoursPerWeek: null,
        startBy: null,
        teamHours: null,
        minOverlapHours: null,
        maxRate: null,
      }),
    )
    expect(value.mustHave).toEqual([])
  })

  it.each([null, undefined, 'text', [], 4])('refuses %s', (input) => {
    expect(fields(validateRequirements(input))).toEqual(['requirements'])
  })

  it('names a missing field rather than reading it as anything goes', () => {
    const { maxRate: _gone, ...rest } = requirements()
    expect(problems(validateRequirements(rest))).toEqual([
      { field: 'maxRate', message: "maxRate is missing. Use null when it isn't asked for." },
    ])
    expect(fields(validateRequirements({ ...requirements(), startBy: undefined }))).toEqual([
      'startBy',
    ])
  })

  it('refuses a field the brief does not have', () => {
    expect(fields(validateRequirements({ ...requirements(), budget: 1 }))).toEqual(['requirements'])
  })

  it.each([
    [{ mustHave: 'flutter' }, 'mustHave'],
    [{ mustHave: ['Flutter'] }, 'mustHave[0]'],
    [{ mustHave: ['flutter', ''] }, 'mustHave[1]'],
    [{ mustHave: ['a b'] }, 'mustHave[0]'],
    [{ mustHave: ['x'.repeat(61)] }, 'mustHave[0]'],
    [{ niceToHave: ['graphql', 'graphql'] }, 'niceToHave[1]'],
    [{ niceToHave: ['flutter'] }, 'niceToHave[0]'],
    [{ niceToHave: null }, 'niceToHave'],
    [{ tiers: [] }, 'tiers'],
    [{ tiers: 'core' }, 'tiers'],
    [{ tiers: ['verified'] }, 'tiers[0]'],
    [{ tiers: ['core', 'core'] }, 'tiers[1]'],
    [{ hoursPerWeek: 0 }, 'hoursPerWeek'],
    [{ hoursPerWeek: 81 }, 'hoursPerWeek'],
    [{ hoursPerWeek: 20.5 }, 'hoursPerWeek'],
    [{ startBy: '2027-02-30' }, 'startBy'],
    [{ startBy: '2027-04-01T00:00:00Z' }, 'startBy'],
    [{ teamHours: { start: 60, end: 60 } }, 'teamHours'],
    [{ teamHours: { start: -1, end: 60 } }, 'teamHours'],
    [{ teamHours: { start: 0, end: 1440 } }, 'teamHours'],
    [{ teamHours: { start: 0.5, end: 60 } }, 'teamHours'],
    [{ minOverlapHours: 0 }, 'minOverlapHours'],
    [{ minOverlapHours: 0.25 }, 'minOverlapHours'],
    [{ minOverlapHours: 24 }, 'minOverlapHours'],
    [{ minOverlapHours: 9 }, 'minOverlapHours'],
    [{ teamHours: null }, 'minOverlapHours'],
    [{ maxRate: { cents: 0, currency: 'EUR' } }, 'maxRate'],
    [{ maxRate: { cents: 10.5, currency: 'EUR' } }, 'maxRate'],
    [{ maxRate: { cents: 100, currency: 'eur' } }, 'maxRate'],
    [{ maxRate: { cents: 100 } }, 'maxRate'],
  ])('names the field for %j', (over, field) => {
    expect(fields(validateRequirements({ ...requirements(), ...over }))).toEqual([field])
  })

  it('lists every problem at once', () => {
    const result = validateRequirements({
      ...requirements(),
      hoursPerWeek: 0,
      startBy: 'soon',
      maxRate: null,
      tiers: ['verified'],
    })
    expect(fields(result)).toEqual(['tiers[0]', 'hoursPerWeek', 'startBy'])
  })

  it('says why a Verified tier is refused', () => {
    expect(problems(validateRequirements(requirements({ tiers: ['verified'] })))[0]?.message).toBe(
      'must be "certified" or "core". Verified developers are not listed.',
    )
  })

  it('limits the number of skills in all', () => {
    const many = Array.from({ length: MAX_SKILLS }, (_, i) => `s${i}`)
    expect(validateRequirements(requirements({ mustHave: many, niceToHave: [] })).ok).toBe(true)
    expect(
      fields(validateRequirements(requirements({ mustHave: many, niceToHave: ['x'] }))),
    ).toEqual(['mustHave'])
  })

  it('accepts overlap as long as the team day, and team hours past midnight', () => {
    expect(
      validateRequirements(
        requirements({ teamHours: { start: 22 * 60, end: 6 * 60 }, minOverlapHours: 8 }),
      ).ok,
    ).toBe(true)
    expect(validateRequirements(requirements({ minOverlapHours: 8 })).ok).toBe(true)
    expect(validateRequirements(requirements({ minOverlapHours: 8.5 })).ok).toBe(false)
  })
})

describe('overlapMinutes', () => {
  const w = (start: number, end: number) => ({ start: start * 60, end: end * 60 })

  it.each([
    [w(9, 17), w(13, 21), 4 * 60],
    [w(9, 17), w(9, 17), 8 * 60],
    [w(9, 17), w(17, 23), 0],
    [w(9, 17), w(18, 23), 0],
    [w(9, 17), w(10, 12), 2 * 60],
    [w(22, 6), w(4, 12), 2 * 60],
    [w(22, 6), w(20, 2), 4 * 60],
    [w(22, 6), w(23, 5), 6 * 60],
    [w(20, 4), w(2, 22), 4 * 60],
    [w(1, 0), w(0, 23), 22 * 60],
  ])('%j and %j share %i minutes', (a, b, minutes) => {
    expect(overlapMinutes(a, b)).toBe(minutes)
    expect(overlapMinutes(b, a)).toBe(minutes)
  })

  it('counts minutes, not only hours', () => {
    expect(overlapMinutes({ start: 540, end: 1020 }, { start: 990, end: 1200 })).toBe(30)
  })

  it.each([
    [{ start: 60, end: 60 }, w(1, 2)],
    [null, w(1, 2)],
    [{ start: 0, end: 1440 }, w(1, 2)],
  ])('throws when hours do not read: %j', (a, b) => {
    expect(() => overlapMinutes(a as never, b)).toThrow(RangeError)
  })
})

describe('readProfile', () => {
  it('reads a profile, ignores other fields, and returns a copy', () => {
    const input = { ...profile(1), headline: 'Not read', email: 'not read' }
    const read = readProfile(input) as CandidateProfile
    expect(read).toEqual(profile(1))
    expect(read).not.toHaveProperty('email')
    expect(read.evidence[0]).not.toBe(input.evidence[0])
    expect(read.rate).not.toBe(input.rate)
  })

  it('accepts null rate, availability and hours', () => {
    expect(
      readProfile(profile(1, { rate: null, availability: null, workingHours: null })),
    ).not.toBe(null)
  })

  it.each([
    ['not a record', null],
    ['bad profile id', { ...profile(1), profileId: 'has space' }],
    ['bad user id', { ...profile(1), userId: 'usr_x' }],
    ['bad tier', { ...profile(1), tier: 'gold' }],
    ['published missing', { ...profile(1), published: undefined }],
    ['inMatching as text', { ...profile(1), inMatching: 'true' }],
    ['rate in floats', { ...profile(1), rate: { cents: 1.5, currency: 'EUR' } }],
    ['rate undefined', { ...profile(1), rate: undefined }],
    [
      'availability hours 0',
      { ...profile(1), availability: { hoursPerWeek: 0, from: '2027-01-01' } },
    ],
    [
      'availability bad day',
      { ...profile(1), availability: { hoursPerWeek: 5, from: '2027-13-01' } },
    ],
    ['hours equal', { ...profile(1), workingHours: { start: 5, end: 5 } }],
    ['evidence null', { ...profile(1), evidence: null }],
    [
      'evidence ids repeated',
      {
        ...profile(1),
        evidence: [profile(1).evidence[0], { ...profile(1).evidence[1], id: 'ev_1_a' }],
      },
    ],
    ['evidence kind', { ...profile(1), evidence: [{ ...profile(1).evidence[0], kind: 'claim' }] }],
    [
      'evidence score 101',
      { ...profile(1), evidence: [{ ...profile(1).evidence[0], score: 101 }] },
    ],
    [
      'evidence label empty',
      { ...profile(1), evidence: [{ ...profile(1).evidence[0], label: ' ' }] },
    ],
    [
      'evidence label on two lines',
      { ...profile(1), evidence: [{ ...profile(1).evidence[0], label: 'a\nb' }] },
    ],
    [
      'evidence label hidden',
      { ...profile(1), evidence: [{ ...profile(1).evidence[0], label: 'a\u202eb' }] },
    ],
    [
      'evidence skills repeated',
      { ...profile(1), evidence: [{ ...profile(1).evidence[0], skills: ['go', 'go'] }] },
    ],
    [
      'evidence score missing',
      { ...profile(1), evidence: [{ ...profile(1).evidence[0], score: undefined }] },
    ],
  ])('refuses a profile with %s', (_name, value) => {
    expect(readProfile(value)).toBe(null)
  })
})

describe('matchReasons', () => {
  it('gives reasons that cite the profile, and gaps', () => {
    const value = ok(matchReasons(requirements(), profile(1)))
    expect(value.eligible).toBe(true)
    expect(value.reasons).toEqual([
      { kind: 'skill', skill: 'flutter', required: true, cites: [cite('ev_1_a'), cite('ev_1_b')] },
      { kind: 'overlap', minutes: 7 * 60, cites: [{ kind: 'field', field: 'workingHours' }] },
      {
        kind: 'rate',
        rate: { cents: 7000, currency: 'EUR' },
        cites: [{ kind: 'field', field: 'rate' }],
      },
      { kind: 'skill', skill: 'graphql', required: false, cites: [cite('ev_1_b')] },
      {
        kind: 'availability',
        from: '2027-03-15',
        hoursPerWeek: 30,
        cites: [{ kind: 'field', field: 'availability' }],
      },
    ])
    expect(value.gaps).toEqual([{ kind: 'skill_missing', skill: 'payments' }])
  })

  it.each([
    ['not published', profile(1, { published: false }), 'not_listed'],
    ['out of matching', profile(1, { inMatching: false }), 'not_listed'],
    ['Verified', profile(1, { tier: 'verified' }), 'not_listed'],
    ['no must-have evidence', profile(1, { evidence: [] }), 'must_have'],
    ['too little overlap', profile(1, { workingHours: { start: 0, end: 16 * 60 } }), 'overlap'],
    ['no hours when overlap is asked', profile(1, { workingHours: null }), 'overlap'],
    ['rate above', profile(1, { rate: { cents: 9001, currency: 'EUR' } }), 'rate'],
    ['other currency', profile(1, { rate: { cents: 10, currency: 'USD' } }), 'rate'],
    ['no rate', profile(1, { rate: null }), 'rate'],
    ['unreadable', { ...profile(1), tier: 'x' }, 'unreadable'],
  ])('leaves out a developer who is %s', (_name, p, why) => {
    const value = ok(matchReasons(requirements(), p))
    expect(value).toEqual({ eligible: false, excluded: why, reasons: [], gaps: [] })
  })

  it('keeps exactly the overlap asked for, and a rate equal to the most', () => {
    const p = profile(1, {
      workingHours: { start: 11 * 60, end: 17 * 60 },
      rate: { cents: 9000, currency: 'EUR' },
    })
    expect(ok(matchReasons(requirements(), p)).eligible).toBe(true)
  })

  it('leaves out a tier the client did not ask for', () => {
    expect(ok(matchReasons(requirements({ tiers: ['core'] }), profile(1))).excluded).toBe('tier')
    expect(
      ok(matchReasons(requirements({ tiers: ['core'] }), profile(1, { tier: 'core' }))).eligible,
    ).toBe(true)
  })

  it('shows availability as gaps, not as a reason to leave out', () => {
    const late = profile(1, { availability: { hoursPerWeek: 10, from: '2027-05-01' } })
    const value = ok(matchReasons(requirements(), late))
    expect(value.eligible).toBe(true)
    expect(value.gaps).toEqual([
      { kind: 'skill_missing', skill: 'payments' },
      {
        kind: 'starts_later',
        from: '2027-05-01',
        cites: [{ kind: 'field', field: 'availability' }],
      },
      { kind: 'fewer_hours', hoursPerWeek: 10, cites: [{ kind: 'field', field: 'availability' }] },
    ])
    expect(value.reasons.some((r) => r.kind === 'availability')).toBe(false)
  })

  it('shows no availability on record as a gap', () => {
    const value = ok(matchReasons(requirements(), profile(1, { availability: null })))
    expect(value.gaps).toContainEqual({ kind: 'no_availability' })
  })

  it('counts a start on the day asked for as on time', () => {
    const p = profile(1, { availability: { hoursPerWeek: 25, from: '2027-04-01' } })
    expect(ok(matchReasons(requirements(), p)).reasons.map((r) => r.kind)).toContain('availability')
  })

  it('without a minimum overlap, shows missing hours or no overlap as gaps', () => {
    const req = requirements({ minOverlapHours: null })
    expect(ok(matchReasons(req, profile(1, { workingHours: null }))).gaps).toContainEqual({
      kind: 'no_working_hours',
    })
    const apart = profile(1, { workingHours: { start: 0, end: 6 * 60 } })
    expect(ok(matchReasons(req, apart)).gaps).toContainEqual({
      kind: 'no_overlap',
      cites: [{ kind: 'field', field: 'workingHours' }],
    })
  })

  it('without team hours, rate or availability asked, gives no reasons about them', () => {
    const req = requirements({
      teamHours: null,
      minOverlapHours: null,
      maxRate: null,
      hoursPerWeek: null,
      startBy: null,
      niceToHave: [],
    })
    const value = ok(matchReasons(req, profile(1, { rate: null, availability: null })))
    expect(value.reasons.map((r) => r.kind)).toEqual(['skill'])
    expect(value.gaps).toEqual([])
  })

  it('cites at most ten pieces of evidence for a skill', () => {
    const evidence = Array.from({ length: 12 }, (_, i) => ({
      id: `ev_${i}`,
      kind: 'work' as const,
      skills: ['flutter'],
      label: `App ${i}`,
      score: null,
    }))
    const value = ok(matchReasons(requirements(), profile(1, { evidence })))
    expect(value.reasons[0]?.cites).toHaveLength(10)
  })

  it('refuses requirements that do not read', () => {
    expect(fields(matchReasons({ ...requirements(), hoursPerWeek: -1 }, profile(1)))).toEqual([
      'hoursPerWeek',
    ])
  })
})

describe('rankCandidates', () => {
  it('ranks by score, best first, and says how many were looked at', () => {
    const b = brief()
    const strong = profile(1, {
      evidence: [
        {
          id: 'ev_1_a',
          kind: 'work',
          skills: ['flutter', 'graphql', 'payments'],
          label: 'A',
          score: null,
        },
      ],
    })
    const value = rank(b, [profile(2), strong, profile(3, { published: false })], [0.5, 0.5, 0.9])
    expect(value.briefId).toBe('brf_1')
    expect(value.checked).toBe(3)
    expect(value.suggestions.map((s) => [s.rank, s.profileId])).toEqual([
      [1, 'prf_1'],
      [2, 'prf_2'],
    ])
    expect(value.excluded.not_listed).toBe(1)
    expect(value.suggestions[0]?.score).toBeGreaterThan(value.suggestions[1]?.score ?? 1)
  })

  it('weighs similarity by the settings', () => {
    const b = brief({ requirements: requirements({ niceToHave: [] }) })
    const value = ok(
      rankCandidates(
        b,
        [
          { profile: profile(1), similarity: 0.9 },
          { profile: profile(2), similarity: 0.2 },
        ],
        { ...settings, weights: { similarity: 1, niceToHave: 0, overlap: 0, availability: 0 } },
      ),
    )
    expect(value.suggestions.map((s) => s.score)).toEqual([0.9, 0.2])
  })

  it('counts a negative similarity as 0, never below', () => {
    const value = ok(
      rankCandidates(brief(), [{ profile: profile(1), similarity: -0.8 }], {
        ...settings,
        weights: { similarity: 1, niceToHave: 0, overlap: 0, availability: 0 },
      }),
    )
    expect(value.suggestions[0]?.score).toBe(0)
  })

  it('orders ties by profile id, the same every time', () => {
    const ps = [profile(3), profile(1), profile(2)]
    const a = rank(brief(), ps)
    const b = rank(brief(), [...ps].reverse())
    expect(a.suggestions.map((s) => s.profileId)).toEqual(['prf_1', 'prf_2', 'prf_3'])
    expect(b).toEqual(a)
  })

  it('shows at most the suggestions the settings allow', () => {
    const ps = Array.from({ length: 9 }, (_, i) => profile(i + 1))
    const value = rank(brief(), ps)
    expect(value.suggestions).toHaveLength(settings.maxSuggestions)
    expect(value.checked).toBe(9)
    expect(value.suggestions.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('leaves out every row of a profile that comes twice', () => {
    const value = rank(brief(), [profile(1), profile(1), profile(2)])
    expect(value.suggestions.map((s) => s.profileId)).toEqual(['prf_2'])
    expect(value.excluded.duplicate).toBe(2)
  })

  it.each([
    ['similarity missing', { profile: profile(1) }],
    ['similarity as text', { profile: profile(1), similarity: '0.5' }],
    ['similarity NaN', { profile: profile(1), similarity: Number.NaN }],
    ['similarity above 1', { profile: profile(1), similarity: 1.01 }],
    ['similarity below -1', { profile: profile(1), similarity: -1.01 }],
    ['profile odd', { profile: { ...profile(1), evidence: 'x' }, similarity: 0.5 }],
    ['row null', null],
  ])('counts a row with %s as unreadable', (_name, row) => {
    const value = ok(
      rankCandidates(brief(), [row as never, { profile: profile(2), similarity: 0.1 }], settings),
    )
    expect(value.excluded.unreadable).toBe(1)
    expect(value.suggestions.map((s) => s.profileId)).toEqual(['prf_2'])
  })

  it('fails closed when the list could not be read', () => {
    expect(fields(rankCandidates(brief(), null as never, settings))).toEqual(['candidates'])
  })

  it('refuses a brief whose requirements do not read', () => {
    const b = brief({ requirements: { ...requirements(), tiers: ['verified'] } })
    expect(fields(rankCandidates(b, [], settings))).toEqual(['tiers[0]'])
    expect(fields(rankCandidates(null as never, [], settings))).toEqual(['brief'])
  })

  it('throws for bad settings', () => {
    expect(() => rankCandidates(brief(), [], { ...settings, promiseHours: 0 })).toThrow(RangeError)
  })

  it('cites in every reason only what is on that profile', () => {
    const ps = Array.from({ length: 6 }, (_, i) => profile(i + 1))
    for (const s of rank(brief(), ps).suggestions) {
      const p = ps.find((x) => x.profileId === s.profileId) as CandidateProfile
      for (const reason of s.reasons) {
        expect(reason.cites.length).toBeGreaterThan(0)
        expect(checkNote({ text: 'x', cites: reason.cites }, p)).toEqual([])
      }
    }
  })

  it('returns an empty list, with counts, when nobody fits', () => {
    const value = rank(brief(), [profile(1, { evidence: [] })])
    expect(value.suggestions).toEqual([])
    expect(value.excluded).toEqual({
      unreadable: 0,
      duplicate: 0,
      not_listed: 0,
      tier: 0,
      must_have: 1,
      overlap: 0,
      rate: 0,
      no_reason: 0,
    })
  })
})

describe('briefQueue', () => {
  const sent = (id: string, received: number, took: number): Brief =>
    brief({
      id,
      status: 'sent',
      receivedAt: hoursBefore(received),
      sentAt: hoursBefore(received - took),
      timeToShortlistMs: took * HOUR,
    })

  it('puts open briefs first, least time left at the top, then sent ones, latest first', () => {
    const { entries, failures } = briefQueue(
      [
        brief({ id: 'b_new', status: 'new', assignee: null, receivedAt: hoursBefore(2) }),
        sent('b_sent_old', 100, 30),
        brief({ id: 'b_urgent', receivedAt: hoursBefore(30) }),
        sent('b_sent_new', 50, 20),
        brief({ id: 'b_late', receivedAt: hoursBefore(40) }),
      ],
      NOW,
      settings,
    )
    expect(failures).toEqual([])
    expect(entries.map((e) => e.briefId)).toEqual([
      'b_late',
      'b_urgent',
      'b_new',
      'b_sent_new',
      'b_sent_old',
    ])
  })

  it('works out the time left, overdue and past halfway', () => {
    const { entries } = briefQueue(
      [
        brief({ id: 'a', receivedAt: hoursBefore(10) }),
        brief({ id: 'b', receivedAt: hoursBefore(20) }),
        brief({ id: 'c', receivedAt: hoursBefore(40) }),
        brief({ id: 'd', receivedAt: hoursBefore(18) }),
      ],
      NOW,
      settings,
    )
    const by = Object.fromEntries(entries.map((e) => [e.briefId, e]))
    expect(by.a).toMatchObject({
      msLeft: 26 * HOUR,
      overdue: false,
      pastHalfway: false,
      dueAt: new Date(Date.parse(NOW) + 26 * HOUR).toISOString(),
      timeToShortlistMs: null,
      withinPromise: null,
    })
    expect(by.b).toMatchObject({ msLeft: 16 * HOUR, overdue: false, pastHalfway: true })
    expect(by.c).toMatchObject({ msLeft: -4 * HOUR, overdue: true, pastHalfway: true })
    // Exactly half is not past it.
    expect(by.d).toMatchObject({ pastHalfway: false })
  })

  it('is not overdue at the very moment the promise runs out', () => {
    const { entries } = briefQueue([brief({ receivedAt: hoursBefore(36) })], NOW, settings)
    expect(entries[0]).toMatchObject({ msLeft: 0, overdue: false })
  })

  it('records for sent briefs how long they took and whether that was within the promise', () => {
    const { entries } = briefQueue([sent('x', 50, 20), sent('y', 90, 37)], NOW, settings)
    expect(entries.map((e) => [e.briefId, e.msLeft, e.overdue, e.withinPromise])).toEqual([
      ['x', null, false, true],
      ['y', null, false, false],
    ])
    expect(entries[0]?.timeToShortlistMs).toBe(20 * HOUR)
  })

  it('lists rows that do not read in failures and keeps the rest', () => {
    const { entries, failures } = briefQueue(
      [
        brief({ id: 'fine' }),
        brief({ id: 'future', receivedAt: hoursBefore(-1) }),
        { id: 'odd' } as never,
        null as never,
        brief({ id: 'twice' }),
        brief({ id: 'no_assignee', assignee: null }),
        { ...sent('bad_sent', 50, 20), timeToShortlistMs: 1 },
        { ...sent('sent_before', 50, 20), sentAt: hoursBefore(60) },
        { ...brief({ id: 'half_sent' }), sentAt: hoursBefore(1) },
        { ...brief({ id: 'odd_req' }), requirements: { ...requirements(), maxRate: 'x' as never } },
        brief({ id: 'twice' }),
      ],
      NOW,
      settings,
    )
    expect(entries.map((e) => e.briefId)).toEqual(['fine'])
    expect(failures).toEqual([
      { index: 1, briefId: 'future' },
      { index: 2, briefId: 'odd' },
      { index: 3, briefId: null },
      { index: 4, briefId: 'twice' },
      { index: 5, briefId: 'no_assignee' },
      { index: 6, briefId: 'bad_sent' },
      { index: 7, briefId: 'sent_before' },
      { index: 8, briefId: 'half_sent' },
      { index: 9, briefId: 'odd_req' },
      { index: 10, briefId: 'twice' },
    ])
  })

  it('accepts a received time a little ahead from clock drift', () => {
    const { entries } = briefQueue(
      [brief({ receivedAt: new Date(Date.parse(NOW) + 60_000).toISOString() })],
      NOW,
      settings,
    )
    expect(entries).toHaveLength(1)
  })

  it('reads times with other time zones', () => {
    const { entries } = briefQueue(
      [brief({ receivedAt: '2027-03-10T13:00:00+05:30' })],
      NOW,
      settings,
    )
    expect(entries[0]?.msLeft).toBe(36 * HOUR - 4.5 * HOUR + 0)
  })

  it('throws for a bad now, settings or list', () => {
    expect(() => briefQueue([], '2027-03-10', settings)).toThrow(RangeError)
    expect(() => briefQueue([], NOW, { ...settings, maxShortlist: 0 })).toThrow(RangeError)
    expect(() => briefQueue(null as never, NOW, settings)).toThrow(RangeError)
  })
})

describe('assignBrief', () => {
  it('assigns a new brief and moves it to shortlisting', () => {
    const b = { ...brief({ status: 'new', assignee: null }), extra: 1 }
    const value = ok(assignBrief(b, OTHER_STAFF, { actor: staff, now: NOW }))
    expect(value.brief).toEqual({ ...b, status: 'shortlisting', assignee: OTHER_STAFF })
    expect(value.event).toEqual({ type: 'brief.assigned', briefId: 'brf_1', buyerOrgId: BUYER })
    expect(b.status).toBe('new')
  })

  it('reassigns a brief being shortlisted', () => {
    expect(ok(assignBrief(brief(), OTHER_STAFF, { actor: staff, now: NOW })).brief.assignee).toBe(
      OTHER_STAFF,
    )
  })

  it('refuses to assign to the same person again', () => {
    expect(problems(assignBrief(brief(), STAFF, { actor: staff, now: NOW }))).toEqual([
      { field: 'assignee', message: 'The brief is already assigned to them.' },
    ])
  })

  it.each([
    ['Scout', scout, "Scout and other automated jobs can't do this. A staff member does."],
    ['a client', client, 'Only NXGP staff can do this.'],
    ['a staff actor without an id', { role: 'staff', userId: 'x' }, 'Only NXGP staff can do this.'],
    ['nobody', null, 'Only NXGP staff can do this.'],
  ])('refuses %s', (_name, actor, message) => {
    expect(
      problems(assignBrief(brief(), OTHER_STAFF, { actor: actor as never, now: NOW })),
    ).toEqual([{ field: 'actor', message }])
  })

  it('refuses a sent brief, one from the future, a bad brief and a bad assignee', () => {
    const sentBrief = brief({
      status: 'sent',
      sentAt: hoursBefore(1),
      timeToShortlistMs: 9 * HOUR,
    })
    expect(fields(assignBrief(sentBrief, OTHER_STAFF, { actor: staff, now: NOW }))).toEqual([
      'brief',
    ])
    expect(
      fields(
        assignBrief(brief({ receivedAt: hoursBefore(-2) }), OTHER_STAFF, {
          actor: staff,
          now: NOW,
        }),
      ),
    ).toEqual(['brief'])
    expect(
      fields(assignBrief({ id: 'x' } as never, OTHER_STAFF, { actor: staff, now: NOW })),
    ).toEqual(['brief'])
    expect(fields(assignBrief(brief(), 'usr_1' as UserId, { actor: staff, now: NOW }))).toEqual([
      'assignee',
    ])
  })

  it('throws without options or with a bad now', () => {
    expect(() => assignBrief(brief(), OTHER_STAFF, null as never)).toThrow(RangeError)
    expect(() => assignBrief(brief(), OTHER_STAFF, { actor: staff, now: 'now' })).toThrow(
      RangeError,
    )
  })
})

describe('building the shortlist', () => {
  const b = brief()
  const ps = [profile(1), profile(2), profile(3), profile(4), profile(5)]
  const ranking = rank(b, ps)
  const opts = { actor: staff, now: NOW, settings }

  it('adds from Scout’s list, in order, with an empty note', () => {
    const one = ok(addToShortlist(b, newShortlist(b.id), ranking, 'prf_2', opts))
    expect(one.shortlist.entries).toEqual([
      { profileId: 'prf_2', userId: usr(102), addedBy: STAFF, addedAt: NOW, note: null },
    ])
    expect(one.event).toEqual({
      type: 'shortlist.updated',
      briefId: 'brf_1',
      buyerOrgId: BUYER,
      profileId: 'prf_2',
      change: 'added',
    })
    const two = ok(addToShortlist(b, one.shortlist, ranking, 'prf_1', opts))
    expect(two.shortlist.entries.map((e) => e.profileId)).toEqual(['prf_2', 'prf_1'])
    expect(one.shortlist.entries).toHaveLength(1)
  })

  it('refuses someone not in Scout’s list for this brief', () => {
    expect(problems(addToShortlist(b, newShortlist(b.id), ranking, 'prf_99', opts))).toEqual([
      { field: 'profileId', message: 'Add developers from Scout’s list for this brief.' },
    ])
    const other = { ...ranking, briefId: 'brf_2' }
    expect(fields(addToShortlist(b, newShortlist(b.id), other, 'prf_1', opts))).toEqual(['ranking'])
    expect(fields(addToShortlist(b, newShortlist(b.id), null as never, 'prf_1', opts))).toEqual([
      'ranking',
    ])
    const broken = { ...ranking, suggestions: [{ profileId: 'prf_1', userId: 'x' }] } as never
    expect(fields(addToShortlist(b, newShortlist(b.id), broken, 'prf_1', opts))).toEqual([
      'profileId',
    ])
  })

  it('refuses someone already on it, and more than the most', () => {
    let list = newShortlist(b.id)
    for (const id of ['prf_1', 'prf_2', 'prf_3', 'prf_4']) {
      list = ok(addToShortlist(b, list, ranking, id, opts)).shortlist
    }
    expect(problems(addToShortlist(b, list, ranking, 'prf_1', opts))).toEqual([
      { field: 'profileId', message: 'This developer is already on the shortlist.' },
    ])
    expect(problems(addToShortlist(b, list, ranking, 'prf_5', opts))).toEqual([
      { field: 'shortlist', message: 'A shortlist holds 4 people at most. Remove someone first.' },
    ])
  })

  it('refuses Scout and clients', () => {
    expect(
      fields(addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', { ...opts, actor: scout })),
    ).toEqual(['actor'])
    expect(
      fields(addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', { ...opts, actor: client })),
    ).toEqual(['actor'])
  })

  it('needs the brief assigned, and not yet sent', () => {
    const fresh = brief({ status: 'new', assignee: null })
    expect(problems(addToShortlist(fresh, newShortlist(b.id), ranking, 'prf_1', opts))).toEqual([
      { field: 'brief', message: 'Assign the brief to a staff member first.' },
    ])
    const sentList = { ...newShortlist(b.id), sentAt: hoursBefore(1), sentBy: STAFF }
    expect(problems(addToShortlist(b, sentList, ranking, 'prf_1', opts))).toEqual([
      { field: 'shortlist', message: 'The shortlist was sent, so it can no longer change.' },
    ])
  })

  it('refuses a shortlist that does not read or is for another brief', () => {
    for (const list of [
      null,
      newShortlist('brf_2'),
      { ...newShortlist(b.id), entries: [{ profileId: 'prf_1' }] },
      { ...newShortlist(b.id), sentAt: null, sentBy: STAFF },
      {
        ...newShortlist(b.id),
        entries: [
          { profileId: 'prf_1', userId: usr(101), addedBy: STAFF, addedAt: NOW, note: null },
          { profileId: 'prf_1', userId: usr(101), addedBy: STAFF, addedAt: NOW, note: null },
        ],
      },
    ]) {
      expect(fields(addToShortlist(b, list as never, ranking, 'prf_1', opts))).toEqual([
        'shortlist',
      ])
    }
  })

  it('removes and reorders', () => {
    let list = newShortlist(b.id)
    for (const id of ['prf_1', 'prf_2', 'prf_3'])
      list = ok(addToShortlist(b, list, ranking, id, opts)).shortlist
    const moved = ok(moveInShortlist(b, list, 'prf_3', 1, { actor: otherStaff, now: NOW }))
    expect(moved.shortlist.entries.map((e) => e.profileId)).toEqual(['prf_3', 'prf_1', 'prf_2'])
    expect(moved.event.change).toBe('moved')
    const last = ok(moveInShortlist(b, list, 'prf_1', 3, { actor: staff, now: NOW }))
    expect(last.shortlist.entries.map((e) => e.profileId)).toEqual(['prf_2', 'prf_3', 'prf_1'])
    const removed = ok(removeFromShortlist(b, moved.shortlist, 'prf_1', { actor: staff, now: NOW }))
    expect(removed.shortlist.entries.map((e) => e.profileId)).toEqual(['prf_3', 'prf_2'])
    expect(removed.event).toMatchObject({ change: 'removed', profileId: 'prf_1' })
    expect(list.entries.map((e) => e.profileId)).toEqual(['prf_1', 'prf_2', 'prf_3'])
  })

  it('refuses a bad move or removal', () => {
    let list = newShortlist(b.id)
    for (const id of ['prf_1', 'prf_2'])
      list = ok(addToShortlist(b, list, ranking, id, opts)).shortlist
    const w = { actor: staff, now: NOW }
    expect(fields(moveInShortlist(b, list, 'prf_9', 1, w))).toEqual(['profileId'])
    expect(problems(moveInShortlist(b, list, 'prf_1', 3, w))).toEqual([
      { field: 'position', message: 'position must be from 1 to 2.' },
    ])
    expect(fields(moveInShortlist(b, list, 'prf_1', 0, w))).toEqual(['position'])
    expect(fields(moveInShortlist(b, list, 'prf_1', 1.5, w))).toEqual(['position'])
    expect(problems(moveInShortlist(b, list, 'prf_1', 1, w))).toEqual([
      { field: 'position', message: 'This developer is already in that place.' },
    ])
    expect(fields(removeFromShortlist(b, list, 'prf_9', w))).toEqual(['profileId'])
    expect(fields(removeFromShortlist(b, list, 'prf_1', { actor: scout, now: NOW }))).toEqual([
      'actor',
    ])
    expect(fields(moveInShortlist(b, list, 'prf_1', 2, { actor: scout, now: NOW }))).toEqual([
      'actor',
    ])
  })

  it('throws without options or settings', () => {
    expect(() => addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', null as never)).toThrow(
      RangeError,
    )
    expect(() =>
      addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', { actor: staff, now: NOW } as never),
    ).toThrow(RangeError)
    expect(() => removeFromShortlist(b, newShortlist(b.id), 'prf_1', null as never)).toThrow(
      RangeError,
    )
    expect(() => moveInShortlist(b, newShortlist(b.id), 'prf_1', 1, null as never)).toThrow(
      RangeError,
    )
    expect(() => newShortlist('a b')).toThrow(RangeError)
  })
})

describe('notes', () => {
  const b = brief()
  const p = profile(1)
  const ranking = rank(b, [p, profile(2)])
  const added = ok(
    addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', { actor: staff, now: NOW, settings }),
  ).shortlist
  const draft = { text: 'Shipped a ride app in Flutter.', cites: [cite('ev_1_b')] }
  const scoutOpts = { actor: scout, now: NOW }
  const staffOpts = { actor: staff, now: NOW }

  it('saves Scout’s draft, unchecked, as a copy', () => {
    const value = ok(draftNote(b, added, 'prf_1', draft, p, scoutOpts))
    const note = value.shortlist.entries[0]?.note
    expect(note).toEqual({
      ...draft,
      writtenBy: SCOUT,
      scoutDrafted: true,
      writtenAt: NOW,
      checkedBy: null,
      checkedAt: null,
    })
    expect(note?.cites).not.toBe(draft.cites)
    expect(value.event).toMatchObject({ change: 'note_drafted', profileId: 'prf_1' })
  })

  it('only Scout drafts', () => {
    expect(problems(draftNote(b, added, 'prf_1', draft, p, staffOpts))).toEqual([
      { field: 'actor', message: 'Only Scout drafts a note. Staff edit it.' },
    ])
    expect(
      fields(
        draftNote(b, added, 'prf_1', draft, p, { actor: { role: 'system', id: 'job' }, now: NOW }),
      ),
    ).toEqual(['actor'])
  })

  it('lets Scout redraft its own unchecked draft, never a staff note', () => {
    const first = ok(draftNote(b, added, 'prf_1', draft, p, scoutOpts)).shortlist
    const again = ok(draftNote(b, first, 'prf_1', { ...draft, text: 'Again.' }, p, scoutOpts))
    expect(again.shortlist.entries[0]?.note?.text).toBe('Again.')
    const checked = ok(approveNote(b, first, 'prf_1', p, staffOpts)).shortlist
    expect(problems(draftNote(b, checked, 'prf_1', draft, p, scoutOpts))).toEqual([
      {
        field: 'note',
        message: 'A staff member wrote or checked this note. Scout doesn’t replace it.',
      },
    ])
    const edited = ok(editNote(b, added, 'prf_1', draft, p, staffOpts)).shortlist
    expect(fields(draftNote(b, edited, 'prf_1', draft, p, scoutOpts))).toEqual(['note'])
  })

  it('refuses a note citing what is not on the profile', () => {
    const result = draftNote(
      b,
      added,
      'prf_1',
      { text: 'Fine.', cites: [cite('ev_2_b'), { kind: 'field', field: 'rate' }] },
      profile(1, { rate: null }),
      scoutOpts,
    )
    expect(problems(result)).toEqual([
      { field: 'note.cites[0]', message: 'is not on the developer’s profile.' },
      { field: 'note.cites[1]', message: 'is not on the developer’s profile.' },
    ])
  })

  it.each([
    ['no citations', { text: 'Fine.', cites: [] }, 'note.cites'],
    ['citations missing', { text: 'Fine.' }, 'note.cites'],
    ['an odd citation', { text: 'Fine.', cites: [{ kind: 'evidence' }] }, 'note.cites[0]'],
    [
      'a field that does not exist',
      { text: 'Fine.', cites: [{ kind: 'field', field: 'email' }] },
      'note.cites[0]',
    ],
    [
      'a citation with more in it',
      { text: 'Fine.', cites: [{ kind: 'evidence', id: 'ev_1_a', note: 'x' }] },
      'note.cites[0]',
    ],
    [
      'a repeated citation',
      { text: 'Fine.', cites: [cite('ev_1_a'), cite('ev_1_a')] },
      'note.cites[1]',
    ],
    [
      'too many citations',
      {
        text: 'Fine.',
        cites: Array.from({ length: 11 }, () => ({ kind: 'field', field: 'tier' })),
      },
      'note.cites',
    ],
    ['empty text', { text: '  ', cites: [cite('ev_1_a')] }, 'note.text'],
    ['filler text', { text: '\u3164\u2800', cites: [cite('ev_1_a')] }, 'note.text'],
    [
      'text too long',
      { text: 'a'.repeat(MAX_NOTE_LENGTH + 1), cites: [cite('ev_1_a')] },
      'note.text',
    ],
    ['hidden characters', { text: 'Fine\u202e.', cites: [cite('ev_1_a')] }, 'note.text'],
    ['a tab', { text: 'Fine\t.', cites: [cite('ev_1_a')] }, 'note.text'],
    ['text not text', { text: 4, cites: [cite('ev_1_a')] }, 'note.text'],
    [
      'an email address',
      { text: 'Write to dev@mail.example.org', cites: [cite('ev_1_a')] },
      'note.text',
    ],
    [
      'a phone number',
      { text: 'Call +1 415 555 0134 today', cites: [cite('ev_1_a')] },
      'note.text',
    ],
  ])('refuses a note with %s', (_name, value, field) => {
    const result = draftNote(b, added, 'prf_1', value as never, p, scoutOpts)
    expect(fields(result)[0]).toBe(field)
  })

  it('says what contact detail it found, without repeating it', () => {
    const message = problems(
      draftNote(
        b,
        added,
        'prf_1',
        { text: 'Mail dev@mail.example.org', cites: [cite('ev_1_a')] },
        p,
        scoutOpts,
      ),
    )[0]?.message
    expect(message).toBe(
      'The note seems to hold an email address. Clients don’t get contact details before an intro.',
    )
  })

  it('accepts a note as long as the limit, with line breaks, citing fields that are set', () => {
    const text = `${'a'.repeat(MAX_NOTE_LENGTH - 2)}\nb`
    const cites: Citation[] = [
      { kind: 'field', field: 'tier' },
      { kind: 'field', field: 'availability' },
      { kind: 'field', field: 'workingHours' },
      { kind: 'field', field: 'rate' },
    ]
    expect(draftNote(b, added, 'prf_1', { text, cites }, p, scoutOpts).ok).toBe(true)
  })

  it('refuses a profile that is not the one on the shortlist', () => {
    expect(fields(draftNote(b, added, 'prf_1', draft, profile(2), scoutOpts))).toEqual(['profile'])
    expect(
      fields(draftNote(b, added, 'prf_1', draft, { ...p, userId: usr(999) }, scoutOpts)),
    ).toEqual(['profile'])
    expect(fields(draftNote(b, added, 'prf_1', draft, null, scoutOpts))).toEqual(['profile'])
    expect(fields(draftNote(b, added, 'prf_2', draft, profile(2), scoutOpts))).toEqual([
      'profileId',
    ])
  })

  it('saves a staff member’s own wording as checked by them', () => {
    const value = ok(editNote(b, added, 'prf_1', draft, p, staffOpts))
    expect(value.shortlist.entries[0]?.note).toEqual({
      ...draft,
      writtenBy: STAFF,
      scoutDrafted: false,
      writtenAt: NOW,
      checkedBy: STAFF,
      checkedAt: NOW,
    })
    expect(value.event.change).toBe('note_edited')
    expect(problems(editNote(b, value.shortlist, 'prf_1', draft, p, staffOpts))).toEqual([
      { field: 'note', message: 'Nothing in the note changed.' },
    ])
    // Another staff member saving the same words takes it on as theirs.
    expect(
      editNote(b, value.shortlist, 'prf_1', draft, p, { actor: otherStaff, now: NOW }).ok,
    ).toBe(true)
    expect(
      editNote(b, value.shortlist, 'prf_1', { ...draft, cites: [cite('ev_1_a')] }, p, staffOpts).ok,
    ).toBe(true)
  })

  it('refuses a staff edit from Scout or a client, and checks the edit', () => {
    expect(fields(editNote(b, added, 'prf_1', draft, p, scoutOpts))).toEqual(['actor'])
    expect(fields(editNote(b, added, 'prf_1', draft, p, { actor: client, now: NOW }))).toEqual([
      'actor',
    ])
    expect(
      fields(editNote(b, added, 'prf_1', { text: 'x', cites: [cite('nope')] }, p, staffOpts)),
    ).toEqual(['note.cites[0]'])
  })

  it('checks Scout’s draft as it is, against the profile as it is now', () => {
    const drafted = ok(draftNote(b, added, 'prf_1', draft, p, scoutOpts)).shortlist
    const value = ok(approveNote(b, drafted, 'prf_1', p, { actor: otherStaff, now: NOW }))
    expect(value.shortlist.entries[0]?.note).toMatchObject({
      text: draft.text,
      writtenBy: SCOUT,
      checkedBy: OTHER_STAFF,
      checkedAt: NOW,
    })
    expect(value.event.change).toBe('note_checked')
    expect(problems(approveNote(b, value.shortlist, 'prf_1', p, staffOpts))).toEqual([
      { field: 'note', message: 'This note is already checked.' },
    ])
    // The evidence it cited is gone from the profile.
    const changed = profile(1, { evidence: [p.evidence[0] as never] })
    expect(fields(approveNote(b, drafted, 'prf_1', changed, staffOpts))).toEqual(['note.cites[0]'])
  })

  it('has nothing to check before Scout drafts, and refuses Scout checking', () => {
    expect(problems(approveNote(b, added, 'prf_1', p, staffOpts))).toEqual([
      { field: 'note', message: 'There is no note to check yet.' },
    ])
    const drafted = ok(draftNote(b, added, 'prf_1', draft, p, scoutOpts)).shortlist
    expect(fields(approveNote(b, drafted, 'prf_1', p, scoutOpts))).toEqual(['actor'])
  })

  it('throws without options', () => {
    expect(() => draftNote(b, added, 'prf_1', draft, p, null as never)).toThrow(RangeError)
    expect(() => editNote(b, added, 'prf_1', draft, p, null as never)).toThrow(RangeError)
    expect(() => approveNote(b, added, 'prf_1', p, null as never)).toThrow(RangeError)
  })

  it('refuses a stored note that does not read', () => {
    const odd = {
      ...added,
      entries: [
        {
          ...added.entries[0],
          note: { text: 'x', cites: [], writtenBy: 'someone', writtenAt: NOW },
        },
      ],
    } as never
    expect(fields(draftNote(b, odd, 'prf_1', draft, p, scoutOpts))).toEqual(['shortlist'])
  })
})

describe('sendShortlist', () => {
  const b = brief({ receivedAt: hoursBefore(20) })
  const ps = [profile(1), profile(2), profile(3)]
  const opts = { actor: staff, now: NOW, settings }

  it('sends a checked shortlist and records the time from the brief', () => {
    const list = builtShortlist(b, ps)
    const extra = { ...b, extra: true }
    const value = ok(sendShortlist(extra, list, ps, opts))
    expect(value.brief).toEqual({
      ...extra,
      status: 'sent',
      sentAt: NOW,
      timeToShortlistMs: 20 * HOUR,
    })
    expect(value.shortlist).toEqual({ ...list, sentAt: NOW, sentBy: STAFF })
    expect(value.timeToShortlist).toEqual({
      receivedAt: b.receivedAt,
      sentAt: NOW,
      ms: 20 * HOUR,
      withinPromise: true,
    })
    expect(value.event).toEqual({ type: 'shortlist.ready', briefId: 'brf_1', buyerOrgId: BUYER })
    expect(list.sentAt).toBe(null)
  })

  it('says when it took longer than the promise', () => {
    const late = brief({ receivedAt: hoursBefore(37) })
    const value = ok(sendShortlist(late, builtShortlist(late, ps), ps, opts))
    expect(value.timeToShortlist.withinPromise).toBe(false)
    const onTime = brief({ receivedAt: hoursBefore(36) })
    expect(
      ok(sendShortlist(onTime, builtShortlist(onTime, ps), ps, opts)).timeToShortlist.withinPromise,
    ).toBe(true)
  })

  it('makes the sent shortlist read back in the queue', () => {
    const value = ok(sendShortlist(b, builtShortlist(b, ps), ps, opts))
    const { entries, failures } = briefQueue([value.brief], NOW, settings)
    expect(failures).toEqual([])
    expect(entries[0]).toMatchObject({
      status: 'sent',
      timeToShortlistMs: 20 * HOUR,
      withinPromise: true,
    })
  })

  it('needs every note checked by staff', () => {
    const list = builtShortlist(b, ps, false)
    expect(problems(sendShortlist(b, list, ps, opts))).toEqual([
      { field: 'entries[0].note', message: 'Scout’s draft has not been checked by staff.' },
      { field: 'entries[1].note', message: 'Scout’s draft has not been checked by staff.' },
      { field: 'entries[2].note', message: 'Scout’s draft has not been checked by staff.' },
    ])
  })

  it('needs a note for everyone', () => {
    const ranking = rank(b, ps)
    let list = builtShortlist(b, ps.slice(0, 2))
    list = ok(
      addToShortlist(b, list, ranking, 'prf_3', { actor: staff, now: NOW, settings }),
    ).shortlist
    expect(problems(sendShortlist(b, list, ps, opts))).toEqual([
      { field: 'entries[2].note', message: 'This developer has no "why they fit" note.' },
    ])
  })

  it('checks the size of the shortlist', () => {
    expect(problems(sendShortlist(b, builtShortlist(b, ps.slice(0, 1)), ps, opts))).toEqual([
      {
        field: 'shortlist',
        message: 'A shortlist that is sent holds 2 to 4 people. This one has 1.',
      },
    ])
    expect(fields(sendShortlist(b, newShortlist(b.id), ps, opts))).toEqual(['shortlist'])
    const list = builtShortlist(b, ps)
    expect(
      fields(sendShortlist(b, list, ps, { ...opts, settings: { ...settings, maxShortlist: 2 } })),
    ).toEqual(['shortlist'])
  })

  it('refuses someone no longer listed, or whose evidence is gone', () => {
    const list = builtShortlist(b, ps)
    const now = [
      profile(1, { inMatching: false }),
      profile(2, { evidence: [profile(2).evidence[0] as never] }),
      profile(3, { tier: 'verified' }),
    ]
    expect(problems(sendShortlist(b, list, now, opts))).toEqual([
      { field: 'entries[0]', message: 'This developer is no longer listed for this brief.' },
      { field: 'entries[1].note.cites[0]', message: 'is not on the developer’s profile.' },
      { field: 'entries[2]', message: 'This developer is no longer listed for this brief.' },
    ])
  })

  it('refuses someone in a tier the client no longer wants', () => {
    const list = builtShortlist(b, ps)
    const narrowed = { ...b, requirements: requirements({ tiers: ['core'] }) }
    expect(fields(sendShortlist(narrowed, list, ps, opts))).toEqual([
      'entries[0]',
      'entries[1]',
      'entries[2]',
    ])
  })

  it('refuses when a profile is missing, odd, someone else’s or there twice', () => {
    const list = builtShortlist(b, ps)
    const message = 'The developer’s profile could not be read.'
    expect(problems(sendShortlist(b, list, ps.slice(0, 2), opts))).toEqual([
      { field: 'entries[2]', message },
    ])
    expect(problems(sendShortlist(b, list, [...ps, profile(3)], opts))).toEqual([
      { field: 'entries[2]', message },
    ])
    expect(
      problems(sendShortlist(b, list, [ps[0], ps[1], { ...profile(3), tier: 'x' }], opts)),
    ).toEqual([{ field: 'entries[2]', message }])
    expect(
      problems(sendShortlist(b, list, [ps[0], ps[1], { ...profile(3), userId: usr(5) }], opts)),
    ).toEqual([{ field: 'entries[2]', message }])
    expect(fields(sendShortlist(b, list, null as never, opts))).toEqual(['profiles'])
  })

  it('only staff send', () => {
    const list = builtShortlist(b, ps)
    expect(problems(sendShortlist(b, list, ps, { ...opts, actor: scout }))).toEqual([
      {
        field: 'actor',
        message: "Scout and other automated jobs can't do this. A staff member does.",
      },
    ])
    expect(fields(sendShortlist(b, list, ps, { ...opts, actor: client }))).toEqual(['actor'])
  })

  it('sends once', () => {
    const value = ok(sendShortlist(b, builtShortlist(b, ps), ps, opts))
    expect(fields(sendShortlist(value.brief, value.shortlist, ps, opts))).toEqual(['shortlist'])
    expect(fields(sendShortlist(b, value.shortlist, ps, opts))).toEqual(['shortlist'])
  })

  it('throws without options or settings', () => {
    const list = builtShortlist(b, ps)
    expect(() => sendShortlist(b, list, ps, null as never)).toThrow(RangeError)
    expect(() => sendShortlist(b, list, ps, { actor: staff, now: NOW } as never)).toThrow(
      RangeError,
    )
  })
})

describe('compareProfiles', () => {
  const b = brief()
  const ps = [
    profile(1, { tier: 'core' }),
    profile(2, { workingHours: null, availability: null }),
    profile(3),
    profile(4),
  ]
  const req = requirements({ minOverlapHours: null })
  const bb = { ...b, requirements: req }
  const list = builtShortlist(bb, ps)
  const sent = ok(sendShortlist(bb, list, ps, { actor: staff, now: NOW, settings }))

  it('shows the client up to four people side by side', () => {
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_2', 'prf_1'], ps, client))
    expect(cols.map((c) => [c.profileId, c.position, c.tier, c.listed])).toEqual([
      ['prf_2', 2, 'certified', true],
      ['prf_1', 1, 'core', true],
    ])
    expect(cols[1]).toMatchObject({
      rate: { cents: 7000, currency: 'EUR' },
      availability: { hoursPerWeek: 30, from: '2027-03-15' },
      overlapMinutes: 7 * 60,
      scores: [{ evidenceId: 'ev_1_a', label: 'Mobile screen', score: 81 }],
      note: { text: 'Built a ride app in Flutter.', cites: [cite('ev_1_b')] },
    })
    expect(cols[0]?.overlapMinutes).toBe(null)
    expect(cols[0]?.gaps).toContainEqual({ kind: 'no_working_hours' })
    expect(cols[1]?.reasons.map((r) => r.kind)).toContain('overlap')
    expect(
      ok(
        compareProfiles(
          sent.brief,
          sent.shortlist,
          ['prf_1', 'prf_2', 'prf_3', 'prf_4'],
          ps,
          client,
        ),
      ),
    ).toHaveLength(MAX_COMPARE)
  })

  it('keeps only credential scores, never other evidence', () => {
    const p = profile(1, {
      tier: 'core',
      evidence: [
        ...profile(1).evidence,
        { id: 'ev_r', kind: 'review', skills: [], label: 'Client review', score: 90 },
        { id: 'ev_c', kind: 'credential', skills: ['go'], label: 'Badge', score: null },
      ],
    })
    const cols = ok(
      compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], [p, ...ps.slice(1)], client),
    )
    expect(cols[0]?.scores).toEqual([{ evidenceId: 'ev_1_a', label: 'Mobile screen', score: 81 }])
  })

  it('shows someone no longer listed as such, without reasons', () => {
    const now = [profile(1, { tier: 'core', inMatching: false }), ...ps.slice(1)]
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, client))
    expect(cols[0]).toMatchObject({ listed: false, reasons: [], gaps: [] })
  })

  it('hides a note whose evidence is gone', () => {
    const now = [
      profile(1, { tier: 'core', evidence: [profile(1).evidence[0] as never] }),
      ...ps.slice(1),
    ]
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, client))
    expect(cols[0]?.note).toBe(null)
  })

  it('is only for the client who sent the brief, once the shortlist is sent', () => {
    expect(problems(compareProfiles(bb, list, ['prf_1', 'prf_2'], ps, client))).toEqual([
      { field: 'shortlist', message: 'The shortlist has not been sent yet.' },
    ])
    const outsider = { role: 'client', userId: CLIENT, orgId: OTHER_ORG } as MatchingActor
    expect(
      problems(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], ps, outsider)),
    ).toEqual([
      { field: 'viewer', message: 'Only the client who sent the brief can see its shortlist.' },
    ])
    expect(
      fields(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], ps, scout)),
    ).toEqual(['viewer'])
    expect(
      fields(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], ps, null as never)),
    ).toEqual(['viewer'])
  })

  it('lets staff compare while building, with unchecked notes left out', () => {
    const unchecked = builtShortlist(bb, ps, false)
    const cols = ok(compareProfiles(bb, unchecked, ['prf_1', 'prf_2'], ps, staff))
    expect(cols.map((c) => c.note)).toEqual([null, null])
  })

  it.each([
    [['prf_1'], 'profileIds'],
    [['prf_1', 'prf_2', 'prf_3', 'prf_4', 'prf_1'], 'profileIds'],
    [['prf_1', 'prf_1'], 'profileIds'],
    [['prf_1', 'prf_9'], 'profileIds[1]'],
    [null, 'profileIds'],
  ])('refuses the picks %j', (ids, field) => {
    expect(fields(compareProfiles(sent.brief, sent.shortlist, ids as never, ps, client))).toEqual([
      field,
    ])
  })

  it('refuses staff profiles that are missing, odd or there twice, and shows a client them as unlisted', () => {
    for (const now of [ps.slice(1), [{ ...ps[0], tier: 'x' }, ...ps.slice(1)], [...ps, ps[0]]]) {
      expect(
        fields(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, staff)),
      ).toEqual(['profileIds[0]'])
      const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, client))
      expect(cols[0]).toMatchObject({
        profileId: 'prf_1',
        position: 1,
        listed: false,
        tier: null,
        rate: null,
      })
      expect(cols[1]?.listed).toBe(true)
    }
    expect(
      fields(
        compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], null as never, client),
      ),
    ).toEqual(['profiles'])
  })

  it('refuses a brief or shortlist that does not read', () => {
    expect(
      fields(compareProfiles(null as never, sent.shortlist, ['prf_1', 'prf_2'], ps, client)),
    ).toEqual(['brief'])
    expect(
      fields(compareProfiles(sent.brief, newShortlist('other'), ['prf_1', 'prf_2'], ps, client)),
    ).toEqual(['shortlist'])
  })
})

describe('the whole flow', () => {
  it('goes from a new brief to a shortlist the client compares', () => {
    const ps = [profile(1), profile(2), profile(3, { evidence: [] })]
    let b = brief({ status: 'new', assignee: null, receivedAt: hoursBefore(5) })
    b = ok(assignBrief(b, STAFF, { actor: staff, now: NOW })).brief
    const ranking = ok(
      rankCandidates(
        b,
        ps.map((p, i) => ({ profile: p, similarity: 0.9 - i / 10 })),
        settings,
      ),
    ) satisfies Ranking
    expect(ranking.suggestions.map((s) => s.profileId)).toEqual(['prf_1', 'prf_2'])
    let list = newShortlist(b.id)
    for (const s of ranking.suggestions) {
      list = ok(
        addToShortlist(b, list, ranking, s.profileId, { actor: staff, now: NOW, settings }),
      ).shortlist
      const p = ps.find((x) => x.profileId === s.profileId) as CandidateProfile
      // Scout drafts from the reasons it gave, citing what they cite.
      const cites = s.reasons[0]?.cites ?? []
      list = ok(
        draftNote(b, list, s.profileId, { text: 'Strong on Flutter.', cites }, p, {
          actor: scout,
          now: NOW,
        }),
      ).shortlist
    }
    list = ok(moveInShortlist(b, list, 'prf_2', 1, { actor: staff, now: NOW })).shortlist
    expect(sendShortlist(b, list, ps, { actor: staff, now: NOW, settings }).ok).toBe(false)
    for (const id of ['prf_1', 'prf_2']) {
      const p = ps.find((x) => x.profileId === id)
      list = ok(approveNote(b, list, id, p, { actor: staff, now: NOW })).shortlist
    }
    const sent = ok(sendShortlist(b, list, ps, { actor: staff, now: NOW, settings }))
    expect(sent.timeToShortlist.ms).toBe(5 * HOUR)
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_2', 'prf_1'], ps, client))
    expect(cols.map((c) => c.position)).toEqual([1, 2])
  })
})

describe('the score', () => {
  // Weights 3, 2, 1 and 1 out of 7. profile(1) against requirements(): half the nice-to-have
  // skills, 7 of the team's 8 hours, free in time for enough hours.
  const score = (p: CandidateProfile, similarity: number, req = requirements()) =>
    ok(rankCandidates(brief({ requirements: req }), [{ profile: p, similarity }], settings))
      .suggestions[0]?.score

  it('mixes every part by its weight', () => {
    expect(score(profile(1), 0.5)).toBe(0.625)
  })

  it('rounds to six places, to the nearest', () => {
    const late = profile(1, { availability: { hoursPerWeek: 10, from: '2027-05-01' } })
    expect(score(late, 0.4)).toBe(0.439286)
  })

  it('counts half the availability when only one of two asks is met', () => {
    const fewer = profile(1, { availability: { hoursPerWeek: 10, from: '2027-03-15' } })
    expect(score(fewer, 0.4)).toBe(0.510714)
  })

  it('counts a part that is not asked for, or not known, as 0 for everyone', () => {
    expect(score(profile(1), 0.5, requirements({ teamHours: null, minOverlapHours: null }))).toBe(
      0.5,
    )
    expect(score(profile(1, { availability: null }), 0.5)).toBe(0.482143)
    expect(score(profile(1), 0.5, requirements({ startBy: null, hoursPerWeek: null }))).toBe(
      0.482143,
    )
    expect(score(profile(1), 0.5, requirements({ niceToHave: [] }))).toBe(0.482143)
  })

  it('accepts a similarity of exactly -1 and 1', () => {
    expect(score(profile(1), 1)).toBe(0.839286)
    expect(score(profile(1), -1)).toBe(0.410714)
  })

  it('orders any number of ties by profile id, whatever the input order', () => {
    const ps = [5, 2, 6, 1, 4, 3].map((n) => profile(n))
    const orders = [
      ps,
      [...ps].reverse(),
      [...ps.slice(3), ...ps.slice(0, 3)],
      [ps[1], ps[3], ps[5], ps[0], ps[2], ps[4]],
    ]
    for (const order of orders) {
      const value = rank(brief(), order as CandidateProfile[])
      expect(value.suggestions.map((s) => s.profileId)).toEqual([
        'prf_1',
        'prf_2',
        'prf_3',
        'prf_4',
        'prf_5',
        'prf_6',
      ])
    }
  })

  it('puts a higher score first whatever the ids', () => {
    const value = rank(brief(), [profile(1), profile(2)], [0.2, 0.9])
    expect(value.suggestions.map((s) => s.profileId)).toEqual(['prf_2', 'prf_1'])
  })
})

describe('limits', () => {
  it('pins the limits that are exported', () => {
    expect([MAX_NOTE_LENGTH, MAX_SKILLS, MAX_COMPARE, SCOUT]).toEqual([1000, 30, 4, 'scout'])
  })

  it('accepts settings at their edges', () => {
    for (const s of [
      { ...settings, promiseHours: 1 },
      { ...settings, promiseHours: 720 },
      { ...settings, minShortlist: 50, maxShortlist: 50, maxSuggestions: 50 },
      { ...settings, maxSuggestions: 200 },
      { ...settings, maxSuggestions: settings.maxShortlist },
      { ...settings, weights: { similarity: 100, niceToHave: 0, overlap: 0, availability: 0 } },
    ]) {
      expect(() => checkSettings(s)).not.toThrow()
    }
  })

  it.each([
    ['similarity', { niceToHave: 1, overlap: 1, availability: 1 }],
    ['niceToHave', { similarity: 1, overlap: 1, availability: 1 }],
    ['overlap', { similarity: 1, niceToHave: 1, availability: 1 }],
    ['infinite', { similarity: Infinity, niceToHave: 1, overlap: 1, availability: 1 }],
    ['as text', { similarity: '1', niceToHave: 1, overlap: 1, availability: 1 }],
    ['as text weights', 'weights'],
  ])('throws for weights with %s', (_name, weights) => {
    expect(() => checkSettings({ ...settings, weights } as never)).toThrow(RangeError)
  })

  it('says what is wrong with the settings', () => {
    const t = (s: unknown) => () => checkSettings(s as MatchingSettings)
    expect(t(null)).toThrow('settings are required: the promise, the shortlist size and weights')
    expect(t({ ...settings, promiseHours: 0 })).toThrow(
      'promiseHours must be a whole number of hours from 1 to 720',
    )
    expect(t({ ...settings, maxShortlist: 0 })).toThrow(
      'minShortlist and maxShortlist must be whole numbers, min <= max <= 50',
    )
    expect(t({ ...settings, maxSuggestions: 0 })).toThrow(
      'maxSuggestions must be a whole number from maxShortlist to 200',
    )
    expect(t({ ...settings, weights: null })).toThrow('weights are required')
    expect(t({ ...settings, weights: { ...settings.weights, overlap: 101 } })).toThrow(
      'each weight must be a number from 0 to 100',
    )
    expect(
      t({ ...settings, weights: { similarity: 0, niceToHave: 0, overlap: 0, availability: 0 } }),
    ).toThrow('at least one weight must be above 0')
  })

  it('reads a skill id of up to 60 characters', () => {
    expect(validateRequirements(requirements({ mustHave: ['x'.repeat(60)] })).ok).toBe(true)
  })

  it('reads requirements at their edges', () => {
    for (const over of [
      { hoursPerWeek: 1 },
      { hoursPerWeek: 80 },
      { teamHours: { start: 0, end: 1439 }, minOverlapHours: 23.5 },
      { teamHours: { start: 1410, end: 0 }, minOverlapHours: 0.5 },
      { maxRate: { cents: 1, currency: 'EUR' } },
      { maxRate: { cents: 2_147_483_647, currency: 'EUR' } },
    ]) {
      expect(validateRequirements(requirements(over as Partial<Requirements>)).ok).toBe(true)
    }
    for (const over of [
      { maxRate: { cents: 2_147_483_648, currency: 'EUR' } },
      { maxRate: { cents: 100, currency: 'XEUR' } },
      { maxRate: { cents: 100, currency: 'EURX' } },
      // Longer than 8 h 25 min.
      { teamHours: { start: 0, end: 505 }, minOverlapHours: 8.5 },
    ]) {
      expect(validateRequirements(requirements(over as Partial<Requirements>)).ok).toBe(false)
    }
  })

  it('reads profiles at their edges', () => {
    const evidence = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `e${i}`,
        kind: 'work' as const,
        skills: i === 0 ? ['flutter'] : [],
        label: 'W',
        score: null,
      }))
    expect(readProfile(profile(1, { evidence: evidence(200) }))).not.toBe(null)
    expect(readProfile(profile(1, { evidence: evidence(201) }))).toBe(null)
    const one = (over: object) =>
      profile(1, { evidence: [{ ...profile(1).evidence[0], ...over } as never] })
    expect(readProfile(one({ label: 'x'.repeat(120) }))).not.toBe(null)
    expect(readProfile(one({ label: 'x'.repeat(121) }))).toBe(null)
    expect(readProfile(one({ score: 0 }))).not.toBe(null)
    expect(readProfile(one({ score: 100 }))).not.toBe(null)
    const skills = Array.from({ length: 30 }, (_, i) => `s${i}`)
    expect(readProfile(one({ skills }))).not.toBe(null)
    expect(readProfile(one({ skills: [...skills, 'x'] }))).toBe(null)
    expect(readProfile(one({ skills: ['Bad'] }))).toBe(null)
    expect(readProfile(one({ skills: 'flutter' }))).toBe(null)
    expect(readProfile(one({ id: 'a b' }))).toBe(null)
    expect(
      readProfile(profile(1, { availability: { hoursPerWeek: 1, from: '2027-01-01' } })),
    ).not.toBe(null)
    expect(
      readProfile(profile(1, { availability: { hoursPerWeek: 80, from: '2027-01-01' } })),
    ).not.toBe(null)
    expect(
      readProfile(profile(1, { availability: { hoursPerWeek: 81, from: '2027-01-01' } })),
    ).toBe(null)
    expect(readProfile({ ...profile(1), availability: 'soon' })).toBe(null)
    expect(readProfile(profile(1, { rate: { cents: 2_147_483_647, currency: 'EUR' } }))).not.toBe(
      null,
    )
  })

  it('keeps an overlap exactly at the minimum and leaves out one a minute short', () => {
    const at = profile(1, { workingHours: { start: 11 * 60, end: 17 * 60 } })
    const short = profile(1, { workingHours: { start: 11 * 60 - 1, end: 17 * 60 - 1 } })
    expect(ok(matchReasons(requirements(), at)).eligible).toBe(true)
    expect(ok(matchReasons(requirements(), short)).excluded).toBe('overlap')
  })

  it('gives a reason for an overlap of one minute', () => {
    const req = requirements({ minOverlapHours: null })
    const p = profile(1, { workingHours: { start: 21 * 60 + 59, end: 23 * 60 } })
    expect(ok(matchReasons(req, p)).reasons).toContainEqual({
      kind: 'overlap',
      minutes: 1,
      cites: [{ kind: 'field', field: 'workingHours' }],
    })
  })

  it('throws when the second set of hours does not read', () => {
    expect(() => overlapMinutes({ start: 1, end: 2 }, { start: 5, end: 5 })).toThrow(
      'working hours do not read',
    )
  })

  it('accepts a note citing ten things and refuses eleven', () => {
    const evidence = Array.from({ length: 11 }, (_, i) => ({
      id: `e${i}`,
      kind: 'work' as const,
      skills: ['flutter'],
      label: 'W',
      score: null,
    }))
    const p = profile(1, { evidence })
    const cites = evidence.map((e) => cite(e.id))
    expect(checkNote({ text: 'Fine.', cites: cites.slice(0, 10) }, p)).toEqual([])
    expect(checkNote({ text: 'Fine.', cites }, p)).toEqual([
      { field: 'note.cites', message: 'Cite 10 things or fewer.' },
    ])
  })
})

describe('times', () => {
  const at = (receivedAt: string) => briefQueue([brief({ receivedAt })], NOW, settings)

  it('reads offsets with and without a colon, ahead of and behind UTC', () => {
    expect(at('2027-03-10T07:00:00+0500').entries[0]?.msLeft).toBe(26 * HOUR)
    expect(at('2027-03-09T21:00:00-05:00').entries[0]?.msLeft).toBe(26 * HOUR)
  })

  it.each([
    '2027-02-30T00:00:00Z',
    '2027-03-10T25:00:00Z',
    'x2027-03-10T02:00:00Z',
    '2027-03-10T02:00:00',
    '2027-03-10 02:00:00+00',
    '2027-03-10T02:00:00Zx',
  ])('does not read %s', (receivedAt) => {
    expect(at(receivedAt).failures).toHaveLength(1)
  })

  it('allows five minutes of clock drift, and no more', () => {
    const ahead = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString()
    expect(at(ahead(5 * 60 * 1000)).entries).toHaveLength(1)
    expect(at(ahead(5 * 60 * 1000 + 1)).failures).toHaveLength(1)
  })

  it('records 0 for a shortlist sent the moment its brief came in', () => {
    const b = brief({ receivedAt: NOW })
    const ps = [profile(1), profile(2)]
    const value = ok(
      sendShortlist(b, builtShortlist(b, ps), ps, { actor: staff, now: NOW, settings }),
    )
    expect(value.timeToShortlist.ms).toBe(0)
  })

  it('throws a clear error for a bad now', () => {
    expect(() => briefQueue([], 'later', settings)).toThrow(
      'now must be an ISO timestamp string with a time zone, got later',
    )
    expect(() => briefQueue(null as never, NOW, settings)).toThrow('briefs must be a list')
    expect(() => newShortlist('a b')).toThrow('briefId does not read')
    expect(() => assignBrief(brief(), OTHER_STAFF, null as never)).toThrow(
      'options are required: the actor and now',
    )
  })
})

describe('the queue, further', () => {
  const sent = (id: string, received: number, took: number): Brief =>
    brief({
      id,
      status: 'sent',
      receivedAt: hoursBefore(received),
      sentAt: hoursBefore(received - took),
      timeToShortlistMs: took * HOUR,
    })

  it('orders ties by brief id, and keeps open briefs above sent ones whatever the input', () => {
    const same = hoursBefore(5)
    const input = [
      sent('y', 50, 20),
      brief({ id: 'c', receivedAt: same }),
      sent('x', 50, 20),
      brief({ id: 'a', receivedAt: same }),
      brief({ id: 'b', receivedAt: same }),
    ]
    for (const order of [input, [...input].reverse()]) {
      expect(briefQueue(order, NOW, settings).entries.map((e) => e.briefId)).toEqual([
        'a',
        'b',
        'c',
        'x',
        'y',
      ])
    }
  })

  it('never shows a sent brief as past halfway or overdue', () => {
    const entry = briefQueue([sent('x', 100, 20)], NOW, settings).entries[0]
    expect(entry).toMatchObject({ pastHalfway: false, overdue: false, msLeft: null })
  })

  it('counts exactly the promise as within it', () => {
    expect(briefQueue([sent('x', 50, 36)], NOW, settings).entries[0]?.withinPromise).toBe(true)
  })

  it.each([
    ['a bad buyer', { buyerOrgId: 'org_x' }],
    ['a bad status', { status: 'open' }],
    ['a bad assignee', { assignee: 'usr_x' }],
    ['a bad id', { id: 'a b' }],
    ['no received time', { receivedAt: null }],
    ['a time taken on an open brief', { timeToShortlistMs: 5 }],
    ['a sent time on an open brief', { sentAt: NOW }],
  ])('fails a brief with %s', (_name, over) => {
    expect(briefQueue([{ ...brief(), ...over } as never], NOW, settings).failures).toHaveLength(1)
  })

  it.each([
    ['no sent time', { sentAt: null }],
    ['a sent time that does not read', { sentAt: 'yesterday' }],
    ['no time taken', { timeToShortlistMs: null }],
    ['a negative time taken', { timeToShortlistMs: -1 }],
    ['a time taken in fractions', { timeToShortlistMs: 1.5 }],
    ['a sent time in the future', { sentAt: hoursBefore(-1), timeToShortlistMs: 51 * HOUR }],
  ])('fails a sent brief with %s', (_name, over) => {
    expect(
      briefQueue([{ ...sent('s', 50, 20), ...over } as never], NOW, settings).failures,
    ).toHaveLength(1)
  })
})

describe('stored shortlists that do not read', () => {
  const b = brief()
  const ps = [profile(1), profile(2)]
  const list = builtShortlist(b, ps)
  const entry = list.entries[0] as Shortlist['entries'][number]
  const note = entry.note as NonNullable<typeof entry.note>
  const w = { actor: staff, now: NOW }

  it.each([
    ['an entry that is not a record', null],
    ['a bad profile id', { ...entry, profileId: 'a b' }],
    ['a bad user id', { ...entry, userId: 'usr_x' }],
    ['a bad adder', { ...entry, addedBy: 'usr_x' }],
    ['a bad added time', { ...entry, addedAt: 'now' }],
    ['a note that is not a record', { ...entry, note: 'x' }],
    ['a note without text', { ...entry, note: { ...note, text: 4 } }],
    ['a note without citations', { ...entry, note: { ...note, cites: null } }],
    [
      'a note with an odd citation',
      { ...entry, note: { ...note, cites: [{ kind: 'evidence', id: 'a b' }] } },
    ],
    [
      'a note citing an odd field',
      { ...entry, note: { ...note, cites: [{ kind: 'field', field: 'email' }] } },
    ],
    [
      'a note citing a field with more in it',
      { ...entry, note: { ...note, cites: [{ kind: 'field', field: 'rate', id: 'x' }] } },
    ],
    ['a note by someone odd', { ...entry, note: { ...note, writtenBy: 'bot' } }],
    ['a note with a bad time', { ...entry, note: { ...note, writtenAt: 'now' } }],
    ['a note checked by someone odd', { ...entry, note: { ...note, checkedBy: 'usr_x' } }],
    ['a note checked with no time', { ...entry, note: { ...note, checkedAt: null } }],
    ['a note with a check time but nobody', { ...entry, note: { ...note, checkedBy: null } }],
  ])('refuses %s', (_name, bad) => {
    const broken = { ...list, entries: [bad, list.entries[1]] } as never
    expect(problems(removeFromShortlist(b, broken, 'prf_2', w))).toEqual([
      { field: 'shortlist', message: 'The shortlist could not be read.' },
    ])
  })

  it.each([
    ['entries that are not a list', { ...list, entries: null }],
    ['a sent time with nobody', { ...list, sentAt: NOW, sentBy: null }],
    ['a sender with no time', { ...list, sentAt: null, sentBy: STAFF }],
    ['a sent time that does not read', { ...list, sentAt: 'now', sentBy: STAFF }],
    ['a sender who does not read', { ...list, sentAt: NOW, sentBy: 'usr_x' }],
  ])('refuses a shortlist with %s', (_name, broken) => {
    expect(problems(removeFromShortlist(b, broken as never, 'prf_2', w))).toEqual([
      { field: 'shortlist', message: 'The shortlist could not be read.' },
    ])
  })

  it('refuses a brief that was sent when the shortlist was not, and one from the future', () => {
    const sentBrief = brief({ status: 'sent', sentAt: hoursBefore(1), timeToShortlistMs: 9 * HOUR })
    expect(problems(removeFromShortlist(sentBrief, list, 'prf_2', w))).toEqual([
      { field: 'shortlist', message: 'The shortlist was sent, so it can no longer change.' },
    ])
    expect(
      problems(removeFromShortlist(brief({ receivedAt: hoursBefore(-1) }), list, 'prf_2', w)),
    ).toEqual([{ field: 'brief', message: 'The brief could not be read.' }])
  })
})

describe('messages and awkward callers', () => {
  const b = brief()
  const ps = [profile(1), profile(2)]
  const ranking = rank(b, ps)
  const opts = { actor: staff, now: NOW, settings }
  const empty = newShortlist(b.id)

  it('names each problem in plain words', () => {
    expect(problems(validateRequirements(null))[0]?.message).toBe(
      'The requirements could not be read.',
    )
    expect(problems(validateRequirements({ ...requirements(), x: 1 }))[0]?.message).toBe(
      'There is a field the brief does not have.',
    )
    expect(
      problems(validateRequirements({ ...requirements(), startBy: undefined }))[0]?.message,
    ).toBe("startBy is missing. Use null when it isn't asked for.")
    const msg = (over: object) =>
      problems(validateRequirements({ ...requirements(), ...over }))[0]?.message
    expect(msg({ mustHave: 'x' })).toBe('mustHave must be a list of skills.')
    expect(msg({ mustHave: ['X'] })).toBe('must be a skill id, such as "sql".')
    expect(msg({ niceToHave: ['go', 'go'] })).toBe('"go" is already listed.')
    expect(msg({ mustHave: Array.from({ length: 31 }, (_, i) => `s${i}`), niceToHave: [] })).toBe(
      'List 30 skills or fewer in all.',
    )
    expect(msg({ tiers: [] })).toBe('tiers must list at least one tier, or be null.')
    expect(msg({ tiers: ['core', 'core'] })).toBe('"core" is already listed.')
    expect(msg({ hoursPerWeek: 0 })).toBe(
      'hoursPerWeek must be a whole number from 1 to 80, or null.',
    )
    expect(msg({ startBy: 'x' })).toBe('startBy must be a day such as 2027-01-04.')
    expect(msg({ teamHours: { start: 1, end: 1 } })).toBe(
      'teamHours must be a start and an end in minutes after midnight UTC, not equal.',
    )
    expect(msg({ minOverlapHours: 0 })).toBe(
      'minOverlapHours must be from 0.5 to 23.5, in half hours, or null.',
    )
    expect(msg({ teamHours: null })).toBe(
      'Set the team’s working hours to ask for overlap with them.',
    )
    expect(msg({ minOverlapHours: 9 })).toBe(
      'minOverlapHours is longer than the team’s working hours.',
    )
    expect(msg({ maxRate: { cents: 0, currency: 'EUR' } })).toBe(
      'maxRate must be whole cents above 0 and a currency such as "USD", or null.',
    )
  })

  it('names problems with ranking and assigning', () => {
    expect(problems(rankCandidates({ ...b, id: 'a b' }, [], settings))).toEqual([
      { field: 'brief', message: 'The brief could not be read.' },
    ])
    expect(problems(rankCandidates(b, null as never, settings))).toEqual([
      { field: 'candidates', message: 'The developers to rank could not be read.' },
    ])
    expect(
      problems(assignBrief({ ...b, id: 'a b' }, OTHER_STAFF, { actor: staff, now: NOW })),
    ).toEqual([{ field: 'brief', message: 'The brief could not be read.' }])
    const sentBrief = brief({ status: 'sent', sentAt: hoursBefore(1), timeToShortlistMs: 9 * HOUR })
    expect(problems(assignBrief(sentBrief, OTHER_STAFF, { actor: staff, now: NOW }))).toEqual([
      { field: 'brief', message: 'The shortlist for this brief was sent.' },
    ])
    expect(problems(assignBrief(b, 'x' as UserId, { actor: staff, now: NOW }))).toEqual([
      { field: 'assignee', message: 'Who to assign could not be read.' },
    ])
  })

  it('refuses rankings that do not read, without crashing', () => {
    const message = 'Scout’s suggestions for this brief could not be read.'
    expect(
      problems(addToShortlist(b, empty, { ...ranking, suggestions: null } as never, 'prf_1', opts)),
    ).toEqual([{ field: 'ranking', message }])
    const withNull = { ...ranking, suggestions: [null, ...ranking.suggestions] } as never
    expect(addToShortlist(b, empty, withNull, 'prf_1', opts).ok).toBe(true)
    const twice = {
      ...ranking,
      suggestions: [...ranking.suggestions, { ...ranking.suggestions[0], userId: usr(9) }],
    }
    expect(fields(addToShortlist(b, empty, twice as never, 'prf_1', opts))).toEqual(['profileId'])
    const odd = { ...ranking, suggestions: [{ ...ranking.suggestions[0], profileId: 'a b' }] }
    expect(fields(addToShortlist(b, empty, odd as never, 'a b', opts))).toEqual(['profileId'])
  })

  it('says when someone is not on the shortlist', () => {
    const message = 'This developer is not on the shortlist.'
    const w = { actor: staff, now: NOW }
    expect(problems(removeFromShortlist(b, empty, 'prf_1', w))).toEqual([
      { field: 'profileId', message },
    ])
    expect(problems(moveInShortlist(b, empty, 'prf_1', 1, w))).toEqual([
      { field: 'profileId', message },
    ])
    expect(problems(editNote(b, empty, 'prf_1', { text: 'x', cites: [] }, ps[0], w))).toEqual([
      { field: 'profileId', message },
    ])
  })

  it('names each note problem', () => {
    const p = profile(1)
    const m = (draft: unknown, prof: unknown = p) => checkNote(draft as never, prof)
    expect(m(null)).toEqual([{ field: 'note', message: 'The note could not be read.' }])
    expect(m({ text: 'x', cites: [cite('ev_1_a')] }, null)).toEqual([
      { field: 'profile', message: 'The developer’s profile could not be read.' },
    ])
    expect(m({ text: 4, cites: [cite('ev_1_a')] })[0]?.message).toBe('The note must be text.')
    expect(m({ text: 'a'.repeat(1001), cites: [cite('ev_1_a')] })[0]?.message).toBe(
      'The note must be 1000 characters or fewer.',
    )
    expect(m({ text: 'a\u200bb', cites: [cite('ev_1_a')] })[0]?.message).toBe(
      'The note holds characters that are hidden or that change how the text reads.',
    )
    expect(m({ text: ' ', cites: [cite('ev_1_a')] })[0]?.message).toBe('The note is empty.')
    expect(m({ text: 'x', cites: [] })).toEqual([
      { field: 'note.cites', message: 'The note must cite something on the profile.' },
    ])
    expect(m({ text: 'x', cites: [{ kind: 'x' }] })).toEqual([
      { field: 'note.cites[0]', message: 'must be a piece of evidence or a profile field.' },
    ])
    expect(m({ text: 'x', cites: [cite('ev_1_a'), cite('ev_1_a')] })).toEqual([
      { field: 'note.cites[1]', message: 'is already cited.' },
    ])
    expect(m({ text: 'x', cites: [{ kind: 'field', field: 'tier' }] })).toEqual([])
    expect(m({ text: 'x', cites: [{ kind: 'evidence', id: 'ev_1_a', extra: 1 }] })[0]?.field).toBe(
      'note.cites[0]',
    )
    expect(m({ text: 'x', cites: [{ kind: 'evidence', id: 'a b' }] })[0]?.field).toBe(
      'note.cites[0]',
    )
    expect(m({ text: 'x', cites: [{ kind: 'field', field: 'rate', extra: 1 }] })[0]?.field).toBe(
      'note.cites[0]',
    )
  })

  it.each([
    ['Call +1 415 555 0134', 'a phone number'],
    ['See https://dev.example.org/me', 'a link'],
    ['On telegram: @devname', 'a messaging handle'],
  ])('names the contact detail in %j', (text, what) => {
    expect(checkNote({ text, cites: [cite('ev_1_a')] }, profile(1))[0]?.message).toBe(
      `The note seems to hold ${what}. Clients don’t get contact details before an intro.`,
    )
  })

  it('refuses a profile with the right user but the wrong profile id', () => {
    const list = ok(addToShortlist(b, empty, ranking, 'prf_1', opts)).shortlist
    const wrong = { ...profile(1), profileId: 'prf_x' }
    expect(
      problems(
        editNote(b, list, 'prf_1', { text: 'x', cites: [cite('ev_1_a')] }, wrong, {
          actor: staff,
          now: NOW,
        }),
      ),
    ).toEqual([{ field: 'profile', message: 'The developer’s profile could not be read.' }])
  })

  it('refuses Scout as nobody, and a staff note left unchecked', () => {
    const list = ok(addToShortlist(b, empty, ranking, 'prf_1', opts)).shortlist
    const draft = { text: 'x', cites: [cite('ev_1_a')] }
    expect(
      fields(draftNote(b, list, 'prf_1', draft, ps[0], { actor: null as never, now: NOW })),
    ).toEqual(['actor'])
    const staffNote = {
      ...list,
      entries: [
        {
          ...list.entries[0],
          note: {
            ...draft,
            writtenBy: STAFF,
            scoutDrafted: false,
            writtenAt: NOW,
            checkedBy: null,
            checkedAt: null,
          },
        },
      ],
    } as Shortlist
    expect(
      fields(draftNote(b, staffNote, 'prf_1', draft, ps[0], { actor: scout, now: NOW })),
    ).toEqual(['note'])
  })

  it('lets the same staff member change only the words of their note', () => {
    const list = ok(addToShortlist(b, empty, ranking, 'prf_1', opts)).shortlist
    const draft = { text: 'x', cites: [cite('ev_1_a')] }
    const mine = ok(editNote(b, list, 'prf_1', draft, ps[0], { actor: staff, now: NOW })).shortlist
    expect(
      editNote(b, mine, 'prf_1', { ...draft, text: 'y' }, ps[0], { actor: staff, now: NOW }).ok,
    ).toBe(true)
  })

  it('refuses the profile list when sending if it does not read', () => {
    const list = builtShortlist(b, ps)
    expect(problems(sendShortlist(b, list, null as never, opts))).toEqual([
      { field: 'profiles', message: 'The profiles could not be read.' },
    ])
    // A row for the person that does not read, next to one that does: neither is used.
    expect(
      fields(sendShortlist(b, list, [ps[0], { ...profile(2), tier: 'x' }, ps[1]], opts)),
    ).toEqual(['entries[1]'])
    // Rows that are not profiles of anyone on the shortlist are ignored.
    expect(sendShortlist(b, list, [ps[0], ps[1], 'x', null, { profileId: 'a b' }], opts).ok).toBe(
      true,
    )
  })

  it('refuses sending someone whose profile is no longer published', () => {
    const list = builtShortlist(b, ps)
    expect(fields(sendShortlist(b, list, [ps[0], profile(2, { published: false })], opts))).toEqual(
      ['entries[1]'],
    )
  })
})

describe('compare, further', () => {
  const b = { ...brief(), requirements: requirements({ minOverlapHours: null }) }
  const ps = [profile(1), profile(2), profile(3), profile(4), profile(5)]
  const list = builtShortlist(b, ps.slice(0, 4))
  const sent = ok(sendShortlist(b, list, ps, { actor: staff, now: NOW, settings }))
  const cmp = (ids: unknown, viewer: unknown = client, profiles: unknown = ps) =>
    compareProfiles(sent.brief, sent.shortlist, ids as never, profiles as never, viewer as never)

  it('names each problem', () => {
    expect(problems(cmp(['prf_1', 'prf_2'], scout))).toEqual([
      { field: 'viewer', message: 'Compare is for the client and NXGP staff.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_2'], { role: 'staff', userId: 'usr_x' }))).toEqual([
      { field: 'viewer', message: 'Compare is for the client and NXGP staff.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_2'], { role: 'buyer', userId: CLIENT }))).toEqual([
      { field: 'viewer', message: 'Compare is for the client and NXGP staff.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_2'], { ...client, userId: 'usr_x' }))).toEqual([
      { field: 'viewer', message: 'Only the client who sent the brief can see its shortlist.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_2', 'prf_3', 'prf_4', 'prf_5']))).toEqual([
      { field: 'profileIds', message: 'Pick 2 to 4 people to compare.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_1']))).toEqual([
      { field: 'profileIds', message: 'Each person can be picked once.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_5']))).toEqual([
      { field: 'profileIds[1]', message: 'This person is not on the shortlist.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_2'], client, null))).toEqual([
      { field: 'profiles', message: 'The profiles could not be read.' },
    ])
    expect(problems(cmp(['prf_1', 'prf_2'], staff, [ps[0], { ...ps[1], userId: usr(9) }]))).toEqual(
      [{ field: 'profileIds[1]', message: 'The profile could not be read.' }],
    )
    expect(
      problems(
        compareProfiles(
          { ...sent.brief, id: 'a b' },
          sent.shortlist,
          ['prf_1', 'prf_2'],
          ps,
          client,
        ),
      ),
    ).toEqual([{ field: 'brief', message: 'The brief could not be read.' }])
    expect(
      problems(compareProfiles(sent.brief, null as never, ['prf_1', 'prf_2'], ps, client)),
    ).toEqual([{ field: 'shortlist', message: 'The shortlist could not be read.' }])
  })

  it('gives the first person on the shortlist position 1', () => {
    const cols = ok(cmp(['prf_4', 'prf_1']))
    expect(cols.map((c) => c.position)).toEqual([4, 1])
  })

  it('shows as not listed someone unpublished, or in a tier no longer asked for', () => {
    const unpublished = [profile(1, { published: false }), ...ps.slice(1)]
    expect(ok(cmp(['prf_1', 'prf_2'], client, unpublished))[0]?.listed).toBe(false)
    const narrowed = {
      ...sent.brief,
      requirements: requirements({ minOverlapHours: null, tiers: ['core'] }),
    }
    const cols = ok(compareProfiles(narrowed, sent.shortlist, ['prf_1', 'prf_2'], ps, client))
    expect(cols.map((c) => c.listed)).toEqual([false, false])
  })

  it('gives no overlap when the brief has no team hours', () => {
    const noHours = {
      ...sent.brief,
      requirements: requirements({ teamHours: null, minOverlapHours: null }),
    }
    const cols = ok(compareProfiles(noHours, sent.shortlist, ['prf_1', 'prf_2'], ps, client))
    expect(cols.map((c) => c.overlapMinutes)).toEqual([null, null])
  })
})

describe('a reason for every suggestion', () => {
  const bare = requirements({
    mustHave: [],
    niceToHave: ['graphql'],
    teamHours: null,
    minOverlapHours: null,
    maxRate: null,
    hoursPerWeek: null,
    startBy: null,
  })

  it('leaves out someone nothing on the profile gives a reason for, however similar', () => {
    const none = profile(1, { evidence: [] })
    expect(ok(matchReasons(bare, none))).toEqual({
      eligible: false,
      excluded: 'no_reason',
      reasons: [],
      gaps: [],
    })
    const value = rank(brief({ requirements: bare }), [none, profile(2)], [1, 0.1])
    expect(value.suggestions.map((s) => s.profileId)).toEqual(['prf_2'])
    expect(value.excluded.no_reason).toBe(1)
  })

  it('suggests someone with a single reason that cites the profile', () => {
    const value = ok(matchReasons(bare, profile(1)))
    expect(value.eligible).toBe(true)
    expect(value.reasons).toEqual([
      { kind: 'skill', skill: 'graphql', required: false, cites: [cite('ev_1_b')] },
    ])
  })

  it('gives every suggestion at least one reason, across many briefs', () => {
    const shapes: Partial<Requirements>[] = [
      {},
      { mustHave: [] },
      { mustHave: [], niceToHave: [] },
      { mustHave: [], niceToHave: [], teamHours: null, minOverlapHours: null },
      { mustHave: [], niceToHave: [], teamHours: null, minOverlapHours: null, maxRate: null },
      {
        mustHave: [],
        niceToHave: [],
        teamHours: null,
        minOverlapHours: null,
        maxRate: null,
        startBy: null,
        hoursPerWeek: null,
      },
    ]
    const ps = [
      profile(1),
      profile(2, { evidence: [] }),
      profile(3, { availability: null, workingHours: null }),
      profile(4, { availability: { hoursPerWeek: 5, from: '2028-01-01' } }),
    ]
    for (const shape of shapes) {
      for (const s of rank(brief({ requirements: requirements(shape) }), ps).suggestions) {
        expect(s.reasons.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('medianTimeToShortlist', () => {
  const entry = (ms: number | null) => ({ timeToShortlistMs: ms }) as never

  it('gives the median of the sent briefs, in whole milliseconds', () => {
    expect(medianTimeToShortlist([entry(30), entry(10), entry(20)])).toBe(20)
    expect(medianTimeToShortlist([entry(40), entry(10), entry(20), entry(30)])).toBe(25)
    expect(medianTimeToShortlist([entry(1), entry(2)])).toBe(1)
    expect(medianTimeToShortlist([entry(5)])).toBe(5)
  })

  it('leaves out open briefs and anything that does not read', () => {
    expect(
      medianTimeToShortlist([entry(null), entry(10), entry(-1), entry(1.5), null as never]),
    ).toBe(10)
    expect(medianTimeToShortlist([entry(null)])).toBe(null)
    expect(medianTimeToShortlist([])).toBe(null)
  })

  it('works on the queue as it comes back', () => {
    const sent = (id: string, took: number): Brief =>
      brief({
        id,
        status: 'sent',
        receivedAt: hoursBefore(60),
        sentAt: hoursBefore(60 - took),
        timeToShortlistMs: took * HOUR,
      })
    const { entries } = briefQueue(
      [sent('a', 30), sent('b', 10), brief({ id: 'c' })],
      NOW,
      settings,
    )
    expect(medianTimeToShortlist(entries)).toBe(20 * HOUR)
  })

  it('throws for a list that is not one', () => {
    expect(() => medianTimeToShortlist(null as never)).toThrow('entries must be a list')
  })
})

describe('edges the mutation run found', () => {
  it('reads working hours from 0 to 1439 minutes, and no further', () => {
    const at = (teamHours: object) =>
      validateRequirements(requirements({ teamHours: teamHours as never, minOverlapHours: null }))
        .ok
    expect(at({ start: 1439, end: 1 })).toBe(true)
    expect(at({ start: 1, end: 1439 })).toBe(true)
    expect(at({ start: 1440, end: 1 })).toBe(false)
    expect(at({ start: 1, end: 1440 })).toBe(false)
    expect(at({ start: 1438, end: 1439 })).toBe(true)
  })

  it('says the overlap asked for is too long before checking the team hours', () => {
    const long = { start: 0, end: 1439 }
    for (const minOverlapHours of [24, 24.5]) {
      expect(
        problems(validateRequirements(requirements({ teamHours: long, minOverlapHours }))),
      ).toEqual([
        {
          field: 'minOverlapHours',
          message: 'minOverlapHours must be from 0.5 to 23.5, in half hours, or null.',
        },
      ])
    }
  })

  it('gives an availability reason when only the start is asked for', () => {
    const req = requirements({ hoursPerWeek: null })
    const value = ok(matchReasons(req, profile(1)))
    expect(value.reasons).toContainEqual({
      kind: 'availability',
      from: '2027-03-15',
      hoursPerWeek: 30,
      cites: [{ kind: 'field', field: 'availability' }],
    })
    const late = ok(
      matchReasons(req, profile(1, { availability: { hoursPerWeek: 30, from: '2027-06-01' } })),
    )
    expect(late.gaps).toContainEqual({
      kind: 'starts_later',
      from: '2027-06-01',
      cites: [{ kind: 'field', field: 'availability' }],
    })
  })

  it('sends and compares people in the one tier the client asked for', () => {
    const b = brief({ requirements: requirements({ tiers: ['certified'] }) })
    const ps = [profile(1), profile(2)]
    const sent = ok(
      sendShortlist(b, builtShortlist(b, ps), ps, { actor: staff, now: NOW, settings }),
    )
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], ps, client))
    expect(cols.map((c) => c.listed)).toEqual([true, true])
    const both = { ...sent.brief, requirements: requirements({ tiers: ['core', 'certified'] }) }
    expect(
      ok(compareProfiles(both, sent.shortlist, ['prf_1', 'prf_2'], ps, client)).map(
        (c) => c.listed,
      ),
    ).toEqual([true, true])
  })

  it('refuses to compare for a brief whose times do not read', () => {
    const b = brief()
    const ps = [profile(1), profile(2)]
    const sent = ok(
      sendShortlist(b, builtShortlist(b, ps), ps, { actor: staff, now: NOW, settings }),
    )
    for (const over of [
      { receivedAt: 'x' },
      { sentAt: 'x' },
      { timeToShortlistMs: 1.5 },
      { timeToShortlistMs: -1 },
    ]) {
      expect(
        fields(
          compareProfiles(
            { ...sent.brief, ...over },
            sent.shortlist,
            ['prf_1', 'prf_2'],
            ps,
            client,
          ),
        ),
      ).toEqual(['brief'])
    }
  })

  it('counts a shortlist sent at once in the median', () => {
    expect(medianTimeToShortlist([{ timeToShortlistMs: 0 } as never])).toBe(0)
  })

  it('refuses a citation that mixes the two kinds', () => {
    const p = profile(1)
    expect(
      checkNote({ text: 'x', cites: [{ kind: 'field', id: 'ev_1_a' } as never] }, p)[0]?.field,
    ).toBe('note.cites[0]')
    expect(
      checkNote({ text: 'x', cites: [{ kind: 'evidence', field: 'rate' } as never] }, p)[0]?.field,
    ).toBe('note.cites[0]')
  })

  it('refuses a stored note with one odd citation among good ones', () => {
    const b = brief()
    const ps = [profile(1), profile(2)]
    const list = builtShortlist(b, ps)
    const entry = list.entries[0] as Shortlist['entries'][number]
    const note = { ...entry.note, cites: [cite('ev_1_b'), { kind: 'evidence', id: 'a b' }] }
    const broken = { ...list, entries: [{ ...entry, note }, list.entries[1]] } as never
    expect(fields(removeFromShortlist(b, broken, 'prf_2', { actor: staff, now: NOW }))).toEqual([
      'shortlist',
    ])
  })
})

describe('fixes from review', () => {
  const ps = [profile(1), profile(2)]
  const opts = { actor: staff, now: NOW, settings }

  it('sends a brief stamped a little ahead by clock drift, and it reads back in the queue', () => {
    const ahead = new Date(Date.parse(NOW) + 2 * 60 * 1000).toISOString()
    const b = brief({ receivedAt: ahead })
    const value = ok(sendShortlist(b, builtShortlist(b, ps), ps, opts))
    expect(value.timeToShortlist).toMatchObject({ sentAt: ahead, ms: 0, withinPromise: true })
    expect(value.shortlist.sentAt).toBe(ahead)
    const queue = briefQueue([value.brief], NOW, settings)
    expect(queue.failures).toEqual([])
    expect(queue.entries[0]?.timeToShortlistMs).toBe(0)
  })

  it('keeps a note marked as Scout’s draft after staff change it', () => {
    const b = brief()
    const drafted = builtShortlist(b, ps, false)
    const p = ps[0] as CandidateProfile
    const same = drafted.entries[0]?.note as NoteDraft
    const edited = ok(editNote(b, drafted, 'prf_1', same, p, { actor: staff, now: NOW })).shortlist
    expect(edited.entries[0]?.note).toMatchObject({ writtenBy: STAFF, scoutDrafted: true })
    const again = ok(
      editNote(b, edited, 'prf_1', { ...same, text: 'Other words.' }, p, {
        actor: otherStaff,
        now: NOW,
      }),
    ).shortlist
    expect(again.entries[0]?.note).toMatchObject({ writtenBy: OTHER_STAFF, scoutDrafted: true })
    const checked = ok(approveNote(b, again, 'prf_2', ps[1], { actor: staff, now: NOW })).shortlist
    const sent = ok(sendShortlist(b, checked, ps, opts))
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], ps, client))
    expect(cols.map((c) => c.note?.scoutDrafted)).toEqual([true, true])
  })

  it('marks a note staff wrote from the start as not Scout’s', () => {
    const b = brief()
    const ranking = rank(b, ps)
    const list = ok(addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', opts)).shortlist
    const draft = { text: 'Mine.', cites: [cite('ev_1_a')] }
    const value = ok(editNote(b, list, 'prf_1', draft, ps[0], { actor: staff, now: NOW }))
    expect(value.shortlist.entries[0]?.note?.scoutDrafted).toBe(false)
  })

  it('refuses a stored note whose Scout mark does not read', () => {
    const b = brief()
    const list = builtShortlist(b, ps, false)
    const entry = list.entries[0] as Shortlist['entries'][number]
    for (const scoutDrafted of [false, undefined, 'yes']) {
      const broken = {
        ...list,
        entries: [{ ...entry, note: { ...entry.note, scoutDrafted } }, list.entries[1]],
      } as never
      expect(fields(removeFromShortlist(b, broken, 'prf_2', { actor: staff, now: NOW }))).toEqual([
        'shortlist',
      ])
    }
  })

  it('takes line breaks from a form as plain line breaks', () => {
    const b = brief()
    const ranking = rank(b, ps)
    const list = ok(addToShortlist(b, newShortlist(b.id), ranking, 'prf_1', opts)).shortlist
    for (const text of ['Line one.\r\nLine two.', 'Line one.\rLine two.']) {
      const value = ok(
        draftNote(b, list, 'prf_1', { text, cites: [cite('ev_1_a')] }, ps[0], {
          actor: scout,
          now: NOW,
        }),
      )
      expect(value.shortlist.entries[0]?.note?.text).toBe('Line one.\nLine two.')
    }
    const mine = ok(
      editNote(b, list, 'prf_1', { text: 'A\nB', cites: [cite('ev_1_a')] }, ps[0], {
        actor: staff,
        now: NOW,
      }),
    ).shortlist
    expect(
      problems(
        editNote(b, mine, 'prf_1', { text: 'A\r\nB', cites: [cite('ev_1_a')] }, ps[0], {
          actor: staff,
          now: NOW,
        }),
      ),
    ).toEqual([{ field: 'note', message: 'Nothing in the note changed.' }])
    expect(checkNote({ text: 'A\r\nB', cites: [cite('ev_1_a')] }, ps[0])).toEqual([])
  })

  it.each([
    ['a tag character', 'Fine\u{e0041}.'],
    ['a left-to-right mark', 'Fine\u200e.'],
    ['a right-to-left mark', 'Fine\u200f.'],
    ['an Arabic letter mark', 'Fine\u061c.'],
    ['a zero-width non-joiner', 'Fine\u200c.'],
    ['a zero-width joiner', 'Fine\u200d.'],
    ['a soft hyphen', 'Fi\u00adne.'],
    ['an invisible times', 'Fine\u2062.'],
  ])('refuses a note with %s', (_name, text) => {
    expect(checkNote({ text, cites: [cite('ev_1_a')] }, profile(1))[0]).toEqual({
      field: 'note.text',
      message: 'The note holds characters that are hidden or that change how the text reads.',
    })
  })

  it.each([
    ['a direction override', 'Screen\u202e'],
    ['a direction isolate', 'Screen\u2067'],
    ['a tag character', 'Screen\u{e0041}'],
    ['a line separator', 'Screen\u2028'],
  ])('refuses an evidence label with %s', (_name, label) => {
    const p = profile(1, { evidence: [{ ...profile(1).evidence[0], label } as never] })
    expect(readProfile(p)).toBe(null)
  })

  it.each([
    ['an emoji sequence', 'Dev portal \u{1f469}\u200d\u{1f4bb}'],
    ['Hindi', 'Hindi site \u0915\u094d\u200d\u0937'],
    ['Persian', 'Persian app \u0645\u06cc\u200c\u062e\u0648\u0627\u0645'],
    ['a soft hyphen', 'Multi\u00adtenant billing'],
    ['a direction mark', 'Screen\u200e'],
  ])('still ranks someone whose label holds %s', (_name, label) => {
    const p = profile(1, { evidence: [{ ...profile(1).evidence[0], label } as never] })
    expect(readProfile(p)?.evidence[0]?.label).toBe(label)
    expect(rank(brief(), [p]).suggestions.map((s) => s.profileId)).toEqual(['prf_1'])
  })

  it('shows a client nothing more of someone no longer listed, and staff all of it', () => {
    const b = brief()
    const sent = ok(sendShortlist(b, builtShortlist(b, ps), ps, opts))
    const now = [ps[0], profile(2, { published: false, inMatching: false })]
    const forClient = ok(
      compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, client),
    )
    expect(forClient[1]).toEqual({
      profileId: 'prf_2',
      position: 2,
      tier: null,
      listed: false,
      rate: null,
      availability: null,
      overlapMinutes: null,
      scores: [],
      reasons: [],
      gaps: [],
      note: null,
    })
    expect(forClient[0]?.listed).toBe(true)
    const forStaff = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, staff))
    expect(forStaff[1]).toMatchObject({
      listed: false,
      tier: 'certified',
      rate: { cents: 7000, currency: 'EUR' },
      scores: [{ evidenceId: 'ev_2_a', label: 'Mobile screen', score: 81 }],
    })
  })

  it('reads a new brief as unassigned, and one being shortlisted as assigned', () => {
    const queue = briefQueue(
      [brief({ id: 'new_but_assigned', status: 'new', assignee: STAFF })],
      NOW,
      settings,
    )
    expect(queue.failures).toEqual([{ index: 0, briefId: 'new_but_assigned' }])
    expect(
      fields(
        assignBrief(brief({ status: 'new', assignee: STAFF }), STAFF, { actor: staff, now: NOW }),
      ),
    ).toEqual(['brief'])
  })

  it('refuses to send someone who no longer meets the brief, whatever the note cites', () => {
    const b = brief()
    const list = builtShortlist(b, ps)
    // The note cites ev_2_b, which still shows Flutter; the rate has gone above the most.
    const pricier = [ps[0], profile(2, { rate: { cents: 9500, currency: 'EUR' } })]
    expect(problems(sendShortlist(b, list, pricier, opts))).toEqual([
      {
        field: 'entries[1]',
        message: 'This developer’s rate is now above the brief’s maximum rate.',
      },
    ])
    const fewerHours = [ps[0], profile(2, { workingHours: { start: 0, end: 15 * 60 } })]
    expect(problems(sendShortlist(b, list, fewerHours, opts))).toEqual([
      {
        field: 'entries[1]',
        message: 'This developer no longer overlaps the team’s hours enough.',
      },
    ])
    // ev_2_a and ev_2_b both show Flutter; with both gone the note's citation goes too.
    const noFlutter = [
      ps[0],
      profile(2, { evidence: [{ ...profile(2).evidence[1], skills: ['graphql'] } as never] }),
    ]
    expect(problems(sendShortlist(b, list, noFlutter, opts))).toEqual([
      {
        field: 'entries[1]',
        message: 'This developer no longer has evidence for every must-have skill.',
      },
    ])
    const bare = requirements({
      mustHave: [],
      niceToHave: ['graphql'],
      teamHours: null,
      minOverlapHours: null,
      maxRate: null,
      hoursPerWeek: null,
      startBy: null,
    })
    const bb = brief({ requirements: bare })
    const bareList = builtShortlist(bb, ps)
    const nothing = [
      ps[0],
      profile(2, { evidence: [{ ...profile(2).evidence[1], skills: ['flutter'] } as never] }),
    ]
    expect(problems(sendShortlist(bb, bareList, nothing, opts))).toEqual([
      {
        field: 'entries[1]',
        message: 'Nothing on this developer’s profile gives a reason for this brief any more.',
      },
    ])
  })

  it('counts the developers who fit but were not shown', () => {
    const many = Array.from({ length: 9 }, (_, i) => profile(i + 1))
    const value = rank(brief(), [...many, profile(20, { evidence: [] })])
    expect(value.notShown).toBe(3)
    const left = Object.values(value.excluded).reduce((sum, n) => sum + n, 0)
    expect(left + value.notShown + value.suggestions.length).toBe(value.checked)
    expect(rank(brief(), ps).notShown).toBe(0)
  })

  it.each(['2027-03-09T24:00:00Z', '2027-03-09T23:60:00Z', '2027-03-09T23:59:60Z'])(
    'does not read the time %s',
    (receivedAt) => {
      expect(briefQueue([brief({ receivedAt })], NOW, settings).failures).toHaveLength(1)
    },
  )

  it('reads the last second of a day', () => {
    expect(
      briefQueue([brief({ receivedAt: '2027-03-09T23:59:59Z' })], NOW, settings).entries,
    ).toHaveLength(1)
  })
})

describe('last edges', () => {
  it('says a mixed citation is not a citation', () => {
    expect(
      checkNote({ text: 'x', cites: [{ kind: 'evidence', field: 'rate' } as never] }, profile(1)),
    ).toEqual([
      { field: 'note.cites[0]', message: 'must be a piece of evidence or a profile field.' },
    ])
  })

  it('says someone in a tier the client no longer wants is no longer listed', () => {
    const b = brief()
    const ps = [profile(1), profile(2)]
    const list = builtShortlist(b, ps)
    const narrowed = { ...b, requirements: requirements({ tiers: ['core'] }) }
    expect(
      problems(sendShortlist(narrowed, list, ps, { actor: staff, now: NOW, settings })),
    ).toEqual([
      { field: 'entries[0]', message: 'This developer is no longer listed for this brief.' },
      { field: 'entries[1]', message: 'This developer is no longer listed for this brief.' },
    ])
  })

  it('shows a Verified developer as not listed in compare, and refuses nobody as viewer', () => {
    const b = brief()
    const ps = [profile(1), profile(2)]
    const sent = ok(
      sendShortlist(b, builtShortlist(b, ps), ps, { actor: staff, now: NOW, settings }),
    )
    const now = [ps[0], profile(2, { tier: 'verified' })]
    const cols = ok(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], now, staff))
    expect(cols.map((c) => c.listed)).toEqual([true, false])
    expect(
      problems(compareProfiles(sent.brief, sent.shortlist, ['prf_1', 'prf_2'], ps, null as never)),
    ).toEqual([{ field: 'viewer', message: 'Compare is for the client and NXGP staff.' }])
  })
})
