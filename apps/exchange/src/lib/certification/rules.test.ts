import { describe, expect, it } from 'vitest'
import type { UserId } from '../../server/ids'
import * as rules from './rules'
import {
  type CertificationActor,
  type CertificationPolicy,
  COMPLETION_JOBS,
  checkPolicy,
  coreEligibility,
  coreReviewList,
  decideTier,
  developerView,
  isInSearchAndMatching,
  lapsedSteps,
  lapsesToFlag,
  MAX_REASON_LENGTH,
  pauseListing,
  type RatedEngagement,
  recordCompletion,
  remindersDue,
  resumeListing,
  type RuleResult,
  type Standing,
  searchBlockers,
  type Step,
  stepDueAt,
  type TrackRecord,
  type Tier,
  reviewTriggers,
} from './rules'

// Invented ids and data only.
const DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as UserId
const OTHER_DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as UserId
const STAFF = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Y' as UserId
const OTHER_STAFF = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Z' as UserId

const staff = { role: 'staff', userId: STAFF } as const
const developer = { role: 'developer', userId: DEV } as const
const scout = { role: 'system', id: 'scout' } as const
const skillsJob = { role: 'system', id: COMPLETION_JOBS.skills } as const
const livenessJob = { role: 'system', id: COMPLETION_JOBS.liveness } as const

// Example settings: the real figures are the caller's to choose.
const policy: CertificationPolicy = {
  remindAtDays: [60, 14],
  reviewBelow: 4.1,
  reviewWindow: 2,
  coreMinEngagements: 4,
  coreMinAverage: 4.6,
}

const NOW = '2027-03-01T09:00:00.000Z'
const TRACK = 'Mobile'
const SKILLS_DONE = '2026-09-15T10:00:00.000Z'
const SKILLS_DUE = '2027-09-15T10:00:00.000Z'
const LIVENESS_DONE = '2026-12-15T10:00:00.000Z'
const LIVENESS_DUE = '2027-06-15T10:00:00.000Z'

const standing = (over: Partial<Standing> = {}): Standing => ({
  developerUserId: DEV,
  tier: 'certified',
  primaryTrack: TRACK,
  completedAt: { skills: SKILLS_DONE, liveness: LIVENESS_DONE },
  deliveryStandardsSigned: true,
  paused: null,
  remindedAt: { skills: null, liveness: null },
  lapseFlaggedFor: { skills: null, liveness: null },
  ...over,
})

const engagement = (id: string, day: number, scores: number[]): RatedEngagement => ({
  engagementId: id,
  completedAt: `2026-11-${String(day).padStart(2, '0')}T12:00:00.000Z`,
  scores,
  revealed: true,
  hidden: false,
})
/** Engagements e1, e2, ... completed on later days, each with the same four scores. */
const rated = (...averages: number[][]) =>
  averages.map((scores, i) => engagement(`e${i + 1}`, i + 1, scores))
const record = (engagements: RatedEngagement[] = [], upheldDisputeIds: string[] = []) => ({
  developerUserId: DEV,
  engagements,
  upheldDisputeIds,
})
/** Five engagements, each with four scores of 5: eligible on ratings. */
const strong = () => record(rated(...Array.from({ length: 5 }, () => [5, 5, 5, 5])))

const refused = (field: string, message: string) => ({ ok: false, problems: [{ field, message }] })
type Result = { ok: boolean; problems?: { field: string; message: string }[] }
const fieldsOf = (result: Result) => (result.problems ?? []).map((p) => p.field)

/** What a write returns when it must be accepted. */
function accepted<T>(result: RuleResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.value
}

/** Every order of a list: a sorted answer has to be the same for each. */
const orders = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) => orders(items.toSpliced(i, 1)).map((rest) => [item, ...rest]))

describe('names', () => {
  it('names the jobs that read each step the way the audit log accepts a job name', () => {
    expect(COMPLETION_JOBS).toEqual({ skills: 'assessment-results', liveness: 'identity-results' })
    for (const job of Object.values(COMPLETION_JOBS)) {
      expect(job).toMatch(/^[a-z][a-z0-9_.:-]{0,63}$/)
    }
  })

  it('has the three tiers, and two steps that last a year and six months', () => {
    expect(rules.TIERS).toEqual(['verified', 'certified', 'core'])
    expect(rules.STEPS).toEqual(['skills', 'liveness'])
    expect(rules.STEP_MONTHS).toEqual({ skills: 12, liveness: 6 })
  })
})

describe('when a step is due', () => {
  it('lasts a year for the skills refresh and six months for the liveness check', () => {
    expect(stepDueAt(standing(), 'skills')).toBe(SKILLS_DUE)
    expect(stepDueAt(standing(), 'liveness')).toBe(LIVENESS_DUE)
  })

  it.each([
    ['skills', '2028-02-29T12:00:00.000Z', '2029-02-28T12:00:00.000Z'],
    ['skills', '2027-12-31T23:59:59.999Z', '2028-12-31T23:59:59.999Z'],
    ['liveness', '2026-08-31T09:00:00.000Z', '2027-02-28T09:00:00.000Z'],
    ['liveness', '2027-08-31T09:00:00.000Z', '2028-02-29T09:00:00.000Z'],
    ['liveness', '2027-03-31T22:00:00.000-05:00', '2027-10-01T03:00:00.000Z'],
    ['liveness', '2026-07-01T00:00:00.123456+05:30', '2026-12-30T18:30:00.123Z'],
  ] as [Step, string, string][])('is a %s step done at %s due at %s', (step, done, due) => {
    const completedAt = { skills: null, liveness: null, [step]: done }

    expect(stepDueAt(standing({ completedAt }), step)).toBe(due)
  })

  it('is null for a step with no record', () => {
    const completedAt = { skills: null, liveness: LIVENESS_DONE }

    expect(stepDueAt(standing({ completedAt }), 'skills')).toBeNull()
    expect(stepDueAt(standing({ completedAt: null as never }), 'skills')).toBeNull()
  })

  it.each(['', 'yesterday', '2027-03-01', '2027-03-01T09:00:00', '2027-02-30T09:00:00Z'])(
    'throws on a stored time of %j rather than guess',
    (bad) => {
      const completedAt = { skills: bad, liveness: LIVENESS_DONE }

      expect(() => stepDueAt(standing({ completedAt }), 'skills')).toThrow(
        new RangeError(
          'completedAt.skills must be an ISO timestamp string with a time zone, ' +
            `got ${JSON.stringify(bad)}`,
        ),
      )
    },
  )
})

describe('lapsed steps and search', () => {
  it('lapses the moment a step is due, to the millisecond', () => {
    expect(lapsedSteps(standing(), '2027-06-15T09:59:59.999Z')).toEqual([])
    expect(lapsedSteps(standing(), LIVENESS_DUE)).toEqual(['liveness'])
    expect(lapsedSteps(standing(), '2027-09-15T09:59:59.999Z')).toEqual(['liveness'])
    expect(lapsedSteps(standing(), SKILLS_DUE)).toEqual(['skills', 'liveness'])
    expect(lapsedSteps(standing(), '2027-06-15T05:00:00.000-05:00')).toEqual(['liveness'])
  })

  it('counts a step with no record as lapsed, since it is not known to be current', () => {
    const completedAt = { skills: SKILLS_DONE, liveness: null }

    expect(lapsedSteps(standing({ completedAt }), NOW)).toEqual(['liveness'])
    expect(lapsedSteps(standing({ completedAt: null as never }), NOW)).toEqual([
      'skills',
      'liveness',
    ])
  })

  it.each(['verified', null] as const)('gives a %s developer no steps to keep', (tier) => {
    const completedAt = { skills: null, liveness: null }

    expect(lapsedSteps(standing({ tier, completedAt }), NOW)).toEqual([])
  })

  it('keeps a developer in search while both steps are current and nobody paused it', () => {
    for (const tier of ['certified', 'core'] as const) {
      expect(searchBlockers(standing({ tier }), NOW)).toEqual([])
      expect(isInSearchAndMatching(standing({ tier }), NOW)).toBe(true)
    }
  })

  it('takes a lapsed developer out of search, and brings them back on completion', () => {
    const lapsed = standing({
      completedAt: { skills: SKILLS_DONE, liveness: '2026-01-01T00:00:00Z' },
    })
    const back = recordCompletion(lapsed, 'liveness', {
      actor: livenessJob,
      resultFor: DEV,
      now: NOW,
    })

    expect(searchBlockers(lapsed, NOW)).toEqual(['liveness_lapsed'])
    expect(isInSearchAndMatching(lapsed, NOW)).toBe(false)
    expect(isInSearchAndMatching(accepted(back).standing, NOW)).toBe(true)
  })

  it('names every reason at once, in a fixed order', () => {
    const lapsed = standing({
      tier: null,
      completedAt: { skills: null, liveness: null },
      paused: { byUserId: STAFF, reason: 'Checking.', at: NOW },
    })

    expect(searchBlockers(lapsed, NOW)).toEqual(['not_listed', 'paused'])
    const listed = { ...lapsed, tier: 'certified' } as const
    expect(searchBlockers(listed, NOW)).toEqual(['skills_lapsed', 'liveness_lapsed', 'paused'])
  })

  it('keeps a paused developer out even when both steps are current', () => {
    const paused = standing({ paused: { byUserId: STAFF, reason: 'Checking.', at: NOW } })

    expect(searchBlockers(paused, NOW)).toEqual(['paused'])
  })

  it.each([undefined, 0, '', false])('treats a paused value of %j as paused', (paused) => {
    const unknown = standing({ paused: paused as never })
    const resumed = resumeListing(unknown, { actor: staff, reason: 'x', now: NOW })

    expect(searchBlockers(unknown, NOW)).toEqual(['paused'])
    expect(isInSearchAndMatching(unknown, NOW)).toBe(false)
    expect(developerView(unknown, NOW, policy)).toMatchObject({ paused: true, inSearch: false })
    expect(coreEligibility(unknown, strong(), { now: NOW, policy }).reasons).toEqual([
      'The listing is paused.',
    ])
    expect(pauseListing(unknown, { actor: staff, reason: 'x', now: NOW })).toEqual(
      refused('listing', 'This listing is already paused.'),
    )
    expect(accepted(resumed).standing.paused).toBeNull()
  })

  it('does not search a developer who is only verified', () => {
    expect(isInSearchAndMatching(standing({ tier: 'verified' }), NOW)).toBe(false)
  })
})

describe('a stored step time that does not read', () => {
  const corrupt = standing({ completedAt: { skills: 'bad', liveness: LIVENESS_DONE } })

  it('takes the developer out of search and counts the step as lapsed, without throwing', () => {
    expect(lapsedSteps(corrupt, NOW)).toEqual(['skills'])
    expect(searchBlockers(corrupt, NOW)).toEqual(['skills_lapsed'])
    expect(isInSearchAndMatching(corrupt, NOW)).toBe(false)
    expect(developerView(corrupt, NOW, policy)).toMatchObject({
      inSearch: false,
      steps: [{ step: 'skills', dueAt: null, status: 'lapsed' }, { step: 'liveness' }],
    })
    expect(() => stepDueAt(corrupt, 'skills')).toThrow(/^completedAt\.skills must/)
  })

  it('makes the developer ineligible and refuses a promotion', () => {
    expect(coreEligibility(corrupt, strong(), { now: NOW, policy }).reasons).toEqual([
      'The yearly skills refresh has lapsed.',
    ])
    expect(
      decideTier(corrupt, 'core', { actor: staff, reason: 'x', record: strong(), now: NOW, policy })
        .ok,
    ).toBe(false)
  })

  it('is reported by the batch functions, which cannot flag or remind it', () => {
    expect(lapsesToFlag([corrupt], { now: NOW }).failures).toHaveLength(1)
    expect(remindersDue([corrupt], { now: NOW, policy }).failures).toHaveLength(1)
  })

  it('only catches a bad time, not a bug: a row that is not an object still throws', () => {
    expect(() => lapsesToFlag([null as never], { now: NOW })).toThrow(TypeError)
    expect(() => remindersDue([undefined as never], { now: NOW, policy })).toThrow(TypeError)
  })
})

describe('the timestamps it reads', () => {
  const at = (skills: string) => standing({ completedAt: { skills, liveness: LIVENESS_DONE } })

  it.each([
    '2026-09-15T10:00:00Z',
    '2026-09-15T10:00:00+00:00',
    '2026-09-15T10:00:00.000000+00:00',
    '2026-09-15T15:30:00+05:30',
    '2026-09-15T15:30:00+0530',
  ])('reads %s as the same moment', (skills) => {
    expect(stepDueAt(at(skills), 'skills')).toBe(SKILLS_DUE)
  })

  it.each([
    'on 2026-09-15T10:00:00Z',
    '(x)2026-09-15T10:00:00Z',
    '2026-09-15T10:00:00Z (x)',
    '2026-09-15T10:00:00+00:00 x',
    '2026-09-15T10:00:00',
    '2026-09-15 10:00:00+00',
    '2026-09-15',
  ])('refuses %s', (skills) => {
    expect(() => stepDueAt(at(skills), 'skills')).toThrow(/^completedAt\.skills must be an ISO/)
    expect(isInSearchAndMatching(at(skills), NOW)).toBe(false)
  })
})

describe('a completion dated in the future', () => {
  const FAR = '2099-01-01T00:00:00.000Z'
  const future = standing({ completedAt: { skills: SKILLS_DONE, liveness: FAR } })

  it('is not known to be current: out of search, ineligible, and shown as lapsed', () => {
    expect(lapsedSteps(future, NOW)).toEqual(['liveness'])
    expect(isInSearchAndMatching(future, NOW)).toBe(false)
    expect(coreEligibility(future, strong(), { now: NOW, policy }).eligible).toBe(false)
    expect(developerView(future, NOW, policy).steps[1]).toEqual({
      step: 'liveness',
      dueAt: null,
      status: 'lapsed',
    })
  })

  it('is reported by the batch functions, with the field and the value', () => {
    const failure = {
      developerUserId: DEV,
      message: `completedAt.liveness must not be after now, got "${FAR}"`,
    }

    expect(lapsesToFlag([future], { now: NOW })).toEqual({ lapses: [], failures: [failure] })
    expect(remindersDue([future], { now: NOW, policy })).toEqual({
      reminders: [],
      failures: [failure],
    })
  })

  it('allows for server clocks that are up to five minutes apart', () => {
    const at = (liveness: string) => standing({ completedAt: { skills: SKILLS_DONE, liveness } })

    expect(isInSearchAndMatching(at('2027-03-01T09:05:00.000Z'), NOW)).toBe(true)
    expect(isInSearchAndMatching(at('2027-03-01T09:05:00.001Z'), NOW)).toBe(false)
  })

  it('can be corrected by staff, with a reason, and not by the job', () => {
    const record1 = (actor: CertificationActor, reason?: string, from = future) =>
      recordCompletion(from, 'liveness', { actor, now: NOW, resultFor: DEV, reason })
    const later = refused('step', 'A later completion of this step is already recorded.')

    expect(record1(livenessJob)).toEqual(later)
    expect(record1(staff)).toEqual(refused('reason', 'Say why.'))
    const fixed = accepted(record1(staff, 'The date was wrong.'))
    expect(fixed.standing.completedAt.liveness).toBe(NOW)
    expect(fixed.decision?.reason).toBe('The date was wrong.')
    expect(isInSearchAndMatching(fixed.standing, NOW)).toBe(true)
    // Within the drift of the clocks it is a real, later completion, for staff as well.
    const drift = standing({
      completedAt: { skills: SKILLS_DONE, liveness: '2027-03-01T09:05:00.000Z' },
    })
    expect(record1(staff, 'x', drift)).toEqual(later)
  })

  it('reports a reminder dated in the future, which would silence every later one', () => {
    const silenced = standing({ remindedAt: { skills: null, liveness: FAR } })
    const result = remindersDue([silenced], { now: '2027-06-01T10:00:00.000Z', policy })

    expect(result.reminders).toEqual([])
    expect(result.failures[0]?.message).toBe(`remindedAt must not be after now, got "${FAR}"`)
  })
})

describe('a standing without the id of its developer', () => {
  it.each([undefined, null, '', 'usr_1', DEV.toLowerCase()])(
    'is not decided by staff, since it could be about them: %j',
    (developerUserId) => {
      const nobody = standing({ developerUserId: developerUserId as never })
      const core = { ...nobody, tier: 'core' as const }
      const paused = { ...nobody, paused: { byUserId: STAFF, reason: 'x', at: NOW } }
      const by = { actor: staff, reason: 'x', now: NOW }
      const unknown = refused('listing', 'Whose listing this is could not be read.')

      expect(recordCompletion(nobody, 'liveness', by)).toEqual(unknown)
      expect(pauseListing(nobody, by)).toEqual(unknown)
      expect(resumeListing(paused, by)).toEqual(unknown)
      expect(decideTier(nobody, 'core', { ...by, record: strong(), policy })).toEqual(unknown)
      expect(decideTier(core, 'certified', { ...by, record: strong(), policy })).toEqual(unknown)
    },
  )
})

describe('a developer listed twice, or without an id, in a batch', () => {
  const twice = { developerUserId: DEV, message: 'this developer is listed twice' }

  it('gets one reminder and one lapse, and is reported for the rest', () => {
    const now = '2027-04-16T10:00:00.000Z'
    const reminded = remindersDue([standing(), standing(), standing()], { now, policy })
    const lapsed = lapsesToFlag([standing(), standing()], { now: LIVENESS_DUE })

    expect(reminded.reminders).toHaveLength(1)
    expect(reminded.failures).toEqual([twice, twice])
    expect(lapsed.lapses).toHaveLength(1)
    expect(lapsed.failures).toEqual([twice])
  })

  it('is on the staff list once', () => {
    const row = { standing: standing(), record: strong() }
    const { list, failures } = coreReviewList([row, row], { now: NOW, policy })

    expect(list).toHaveLength(1)
    expect(failures).toEqual([twice])
  })

  it.each([undefined, null, '', 'usr_1'])('is reported when the id is %j', (id) => {
    const row = standing({ developerUserId: id as never })
    const failure = { developerUserId: id ?? null, message: 'developerUserId must be a user id' }

    expect(lapsesToFlag([row, standing()], { now: LIVENESS_DUE })).toMatchObject({
      lapses: [{ standing: { developerUserId: DEV } }],
      failures: [failure],
    })
    expect(remindersDue([row], { now: NOW, policy }).failures).toEqual([failure])
  })
})

describe('a result that is not this developer’s', () => {
  it.each([OTHER_DEV, undefined, null, '', DEV.toLowerCase()])(
    'is not recorded by the job: %j',
    (id) => {
      const by = { now: NOW, track: TRACK, resultFor: id as never }
      const not = refused('step', "This result is not known to be this developer's.")

      expect(recordCompletion(standing(), 'liveness', { ...by, actor: livenessJob })).toEqual(not)
      expect(recordCompletion(standing(), 'skills', { ...by, actor: skillsJob })).toEqual(not)
      const nobody = standing({ developerUserId: id as never })
      const ok = recordCompletion(nobody, 'liveness', { ...by, actor: livenessJob }).ok
      expect(ok).toBe(id === OTHER_DEV)
    },
  )

  it('is not asked of staff, who give a reason instead', () => {
    const by = { actor: staff, now: NOW, reason: 'Seen on a call.' }

    expect(recordCompletion(standing(), 'liveness', by).ok).toBe(true)
  })
})

describe('recordCompletion', () => {
  const record1 = (step: Step, actor: CertificationActor, over: Partial<Standing> = {}) =>
    recordCompletion(standing(over), step, {
      actor,
      now: NOW,
      resultFor: DEV,
      track: TRACK,
      reason: 'Checked.',
    })

  it('starts the step again from now, and says so in an event', () => {
    const stored = { ...standing(), id: 'dev_1' }
    const result = recordCompletion(stored, 'skills', {
      track: TRACK,
      actor: skillsJob,
      resultFor: DEV,
      now: NOW,
    })

    expect(result).toEqual({
      ok: true,
      value: {
        standing: {
          ...stored,
          completedAt: { skills: NOW, liveness: LIVENESS_DONE },
        },
        decision: null,
        event: { type: 'recertification.completed', developerUserId: DEV, step: 'skills' },
      },
    })
    expect(accepted(result).standing.id).toBe('dev_1')
    expect(stepDueAt(accepted(result).standing, 'skills')).toBe('2028-03-01T09:00:00.000Z')
  })

  it('gives up the days an early step had left', () => {
    const early = accepted(record1('skills', skillsJob)).standing

    expect(stepDueAt(early, 'skills')).toBe('2028-03-01T09:00:00.000Z')
    expect(Date.parse(stepDueAt(early, 'skills') ?? '')).toBeLessThan(
      Date.parse(SKILLS_DUE) + 366 * 24 * 3600 * 1000,
    )
  })

  it('is recorded by the job for that step, or by a named staff member', () => {
    expect(record1('skills', skillsJob).ok).toBe(true)
    expect(record1('liveness', livenessJob).ok).toBe(true)
    expect(record1('skills', staff).ok).toBe(true)
    expect(record1('liveness', { role: 'staff', userId: OTHER_STAFF }).ok).toBe(true)
  })

  it('is never recorded by the developer, Scout, another job, or by themself as staff', () => {
    const job = 'Only the job that reads the result of this step can record it.'
    const other = 'Only the job that reads the result, or NXGP staff, can record a step.'

    expect(record1('skills', developer)).toEqual(refused('actor', other))
    expect(record1('skills', { role: 'staff', userId: 'usr_x' as UserId })).toEqual(
      refused('actor', other),
    )
    for (const actor of [scout, livenessJob, { role: 'system', id: '' }] as const) {
      expect(record1('skills', actor)).toEqual(refused('actor', job))
    }
    expect(record1('skills', { role: 'staff', userId: DEV })).toEqual(
      refused('actor', 'This is about you. Another staff member decides.'),
    )
    expect(record1('liveness', skillsJob)).toEqual(refused('actor', job))
  })

  it('gives staff a trail: a reason is needed, and it comes back as a decision to log', () => {
    const done = recordCompletion(standing(), 'liveness', {
      actor: staff,
      now: NOW,
      reason: ' Checked by hand. ',
    })

    expect(accepted(done).decision).toEqual({
      byUserId: STAFF,
      reason: 'Checked by hand.',
      at: NOW,
    })
    for (const reason of [undefined, null, '', ' \u200b ', '\u2800\u3164', 7]) {
      expect(recordCompletion(standing(), 'liveness', { actor: staff, now: NOW, reason })).toEqual(
        refused('reason', 'Say why.'),
      )
    }
    expect(accepted(record1('liveness', livenessJob)).decision).toBeNull()
  })

  it('needs the skills refresh to be in the primary track', () => {
    const refresh = (
      track: unknown,
      over: Partial<Standing> = {},
      actor: CertificationActor = skillsJob,
    ) =>
      recordCompletion(standing(over), 'skills', {
        actor,
        now: NOW,
        resultFor: DEV,
        track: track as string,
        reason: 'x',
      })
    const message = "The skills refresh has to be in the developer's primary track."

    expect(refresh(TRACK).ok).toBe(true)
    for (const track of ['Agents', 'mobile', ' Mobile', '', undefined, null, 5]) {
      expect(refresh(track)).toEqual(refused('step', message))
      expect(refresh(track, {}, staff)).toEqual(refused('step', message))
    }
    for (const primaryTrack of [null, '', '  ', undefined]) {
      expect(refresh(TRACK, { primaryTrack: primaryTrack as never })).toEqual(
        refused('listing', 'This developer has no primary track to refresh.'),
      )
    }
    // The liveness check has no track.
    expect(record1('liveness', livenessJob, { primaryTrack: null }).ok).toBe(true)
  })

  it('records a first completion when the column is empty or missing', () => {
    for (const completedAt of [null, undefined, { skills: null, liveness: null }]) {
      const done = recordCompletion(standing({ completedAt: completedAt as never }), 'liveness', {
        actor: livenessJob,
        resultFor: DEV,
        now: NOW,
      })

      expect(accepted(done).standing.completedAt.liveness).toBe(NOW)
    }
  })

  it('repairs a stored time that does not read, by recording over it', () => {
    const completedAt = { skills: SKILLS_DONE, liveness: 'yesterday' }
    const done = recordCompletion(standing({ completedAt }), 'liveness', {
      actor: livenessJob,
      resultFor: DEV,
      now: NOW,
    })

    expect(accepted(done).standing.completedAt.liveness).toBe(NOW)
    expect(isInSearchAndMatching(accepted(done).standing, NOW)).toBe(true)
  })

  it('stores the time of a staff decision in UTC, whatever zone now comes in', () => {
    const now = '2027-03-01T14:30:00.000+05:30'
    const done = recordCompletion(standing(), 'liveness', { actor: staff, now, reason: 'Seen.' })

    expect(accepted(done).decision).toEqual({ byUserId: STAFF, reason: 'Seen.', at: NOW })
    for (const decision of [
      pauseListing(standing(), { actor: staff, reason: 'x', now }),
      resumeListing(standing({ paused: { byUserId: STAFF, reason: 'x', at: NOW } }), {
        actor: staff,
        reason: 'x',
        now,
      }),
    ]) {
      expect(accepted(decision).decision.at).toBe(NOW)
    }
  })

  it('does not take a completion dated before one that is recorded', () => {
    const completedAt = { skills: SKILLS_DONE, liveness: '2027-03-02T00:00:00.000Z' }
    const done = (now: string) =>
      recordCompletion(standing({ completedAt }), 'liveness', {
        actor: livenessJob,
        resultFor: DEV,
        now,
      })
    const message = 'A later completion of this step is already recorded.'

    expect(done('2027-03-01T09:00:00.000Z')).toEqual(refused('step', message))
    expect(done('2027-03-02T00:00:00.000Z').ok).toBe(true)
    expect(done('2027-03-02T00:00:00.001Z').ok).toBe(true)
    expect(done('2027-03-01T22:00:00.000-05:00').ok).toBe(true)
  })

  it('is only for a listed developer, and only for a step it knows', () => {
    for (const tier of ['verified', null] as const) {
      expect(record1('skills', skillsJob, { tier })).toEqual(
        refused('listing', 'Only a certified developer has steps to keep current.'),
      )
    }
    expect(record1('refresh' as Step, skillsJob)).toEqual(
      refused('step', 'Choose the skills refresh or the liveness check.'),
    )
  })

  it('does not change what it was given', () => {
    const given = Object.freeze({
      ...standing(),
      completedAt: Object.freeze({ skills: SKILLS_DONE, liveness: LIVENESS_DONE }),
    })

    expect(
      recordCompletion(given, 'skills', {
        track: TRACK,
        actor: skillsJob,
        resultFor: DEV,
        now: NOW,
      }).ok,
    ).toBe(true)
    expect(given.completedAt.skills).toBe(SKILLS_DONE)
  })

  it('stores the time in UTC when it comes in another zone', () => {
    const now = '2027-03-01T14:30:00.000+05:30'

    expect(
      accepted(
        recordCompletion(standing(), 'skills', {
          track: TRACK,
          actor: skillsJob,
          resultFor: DEV,
          now,
        }),
      ).standing.completedAt.skills,
    ).toBe(NOW)
  })
})

describe('remindersDue', () => {
  const remind = (standings: Standing[], now: string, over: Partial<CertificationPolicy> = {}) =>
    remindersDue(standings, { now, policy: { ...policy, ...over } }).reminders
  const LIVENESS_60 = '2027-04-16T10:00:00.000Z'
  const LIVENESS_14 = '2027-06-01T10:00:00.000Z'

  it('goes out on the day, to the millisecond, with the standing to save', () => {
    const stored = { ...standing(), id: 'dev_1' }
    const [due] = remindersDue([stored], { now: LIVENESS_60, policy }).reminders

    expect(remind([stored], '2027-04-16T09:59:59.999Z')).toEqual([])
    expect(due).toEqual({
      standing: { ...stored, remindedAt: { skills: null, liveness: LIVENESS_60 } },
      steps: [{ step: 'liveness', dueAt: LIVENESS_DUE }],
      events: [{ type: 'recertification.reminder', developerUserId: DEV, step: 'liveness' }],
    })
    expect(due?.standing.id).toBe('dev_1')
    expect(stored.remindedAt.liveness).toBeNull()
  })

  it.each([[[60, 14]], [[14, 60]]])('goes out once for each of the days %j', (remindAtDays) => {
    const first = standing({ remindedAt: { skills: null, liveness: LIVENESS_60 } })
    const second = standing({ remindedAt: { skills: null, liveness: LIVENESS_14 } })

    expect(remind([first], '2027-06-01T09:59:59.999Z', { remindAtDays })).toEqual([])
    expect(remind([first], LIVENESS_14, { remindAtDays })).toHaveLength(1)
    expect(remind([second], '2027-06-15T09:59:59.999Z', { remindAtDays })).toEqual([])
  })

  it('sends one after a gap, not one for each day missed', () => {
    const [sent] = remind([standing()], '2027-06-10T00:00:00.000Z')

    expect(sent?.standing.remindedAt.liveness).toBe('2027-06-10T00:00:00.000Z')
    expect(remind(sent ? [sent.standing] : [], '2027-06-10T00:00:00.001Z')).toEqual([])
  })

  it('reminds about both steps at once, in one entry for the developer', () => {
    // Both are due on 17 June 2027, so the 60-day reminder falls on the same day.
    const completedAt = { skills: '2026-06-17T10:00:00.000Z', liveness: '2026-12-17T10:00:00.000Z' }
    const due = remind([standing({ completedAt })], '2027-04-18T10:00:00.000Z')

    expect(due).toHaveLength(1)
    expect(due[0]?.steps).toEqual([
      { step: 'skills', dueAt: '2027-06-17T10:00:00.000Z' },
      { step: 'liveness', dueAt: '2027-06-17T10:00:00.000Z' },
    ])
    expect(due[0]?.standing.remindedAt).toEqual({
      skills: '2027-04-18T10:00:00.000Z',
      liveness: '2027-04-18T10:00:00.000Z',
    })
    expect(due[0]?.events.map((e) => e.step)).toEqual(['skills', 'liveness'])
  })

  it('sends none once a step has lapsed, or for a developer who is not listed', () => {
    expect(remind([standing()], LIVENESS_DUE)).toEqual([])
    expect(remind([standing({ tier: 'verified' })], LIVENESS_60)).toEqual([])
    expect(remind([standing({ completedAt: { skills: null, liveness: null } })], NOW)).toEqual([])
  })

  it('sends none for a step that was just completed again', () => {
    const [due] = remind([standing()], LIVENESS_14)
    const done = accepted(
      recordCompletion(due?.standing ?? standing(), 'liveness', {
        actor: livenessJob,
        resultFor: DEV,
        now: LIVENESS_14,
      }),
    ).standing

    expect(remind([done], '2027-06-02T00:00:00.000Z')).toEqual([])
  })

  it('works for any number of developers, in the order given', () => {
    const others = [
      standing({ developerUserId: OTHER_DEV }),
      standing(),
      standing({ developerUserId: STAFF, tier: 'core' }),
    ]

    expect(remind(others, LIVENESS_60).map((d) => d.standing.developerUserId)).toEqual([
      OTHER_DEV,
      DEV,
      STAFF,
    ])
  })

  it('reports a row with a stored time that does not read, and still reminds the others', () => {
    const bad = standing({
      developerUserId: OTHER_DEV,
      remindedAt: { skills: null, liveness: 'x' },
    })
    const result = remindersDue([bad, standing()], { now: LIVENESS_60, policy })

    expect(result.reminders.map((r) => r.standing.developerUserId)).toEqual([DEV])
    expect(result.failures).toEqual([
      {
        developerUserId: OTHER_DEV,
        message: 'remindedAt must be an ISO timestamp string with a time zone, got "x"',
      },
    ])
  })

  it('still reminds about the other step of a developer whose first step does not read', () => {
    const half = standing({ completedAt: { skills: 'bad', liveness: LIVENESS_DONE } })
    const badReminder = standing({ remindedAt: { skills: 'bad', liveness: null } })

    for (const row of [half, badReminder]) {
      const result = remindersDue([row], { now: LIVENESS_60, policy })

      expect(result.reminders.map((r) => r.steps.map((s) => s.step))).toEqual([['liveness']])
      expect(result.reminders[0]?.standing.remindedAt.liveness).toBe(LIVENESS_60)
      expect(result.failures).toHaveLength(1)
    }
  })

  it('leaves out a developer who is not listed, whatever their row holds', () => {
    const row = standing({ tier: 'verified', completedAt: { skills: 'bad', liveness: null } })

    expect(remindersDue([row], { now: LIVENESS_60, policy })).toEqual({
      reminders: [],
      failures: [],
    })
    expect(lapsesToFlag([row], { now: LIVENESS_60 })).toEqual({ lapses: [], failures: [] })
  })

  it('still throws on a bad now, which would fail for every row', () => {
    expect(() => remindersDue([standing()], { now: 'x', policy })).toThrow(/^now must be/)
  })

  it('reads a missing remindedAt column as no reminder yet', () => {
    expect(remind([standing({ remindedAt: null as never })], LIVENESS_60)).toHaveLength(1)
  })
})

describe('lapsesToFlag', () => {
  const lapsedLiveness = () =>
    standing({ completedAt: { skills: SKILLS_DONE, liveness: '2026-12-15T10:00:00Z' } })

  it('flags a lapse once, with the due date it is for, and says nothing is paused', () => {
    const stored = { ...standing(), id: 'dev_1' }
    const [flag] = lapsesToFlag([stored], { now: LIVENESS_DUE }).lapses

    expect(flag).toEqual({
      standing: { ...stored, lapseFlaggedFor: { skills: null, liveness: LIVENESS_DUE } },
      lapsed: [{ step: 'liveness', dueAt: LIVENESS_DUE }],
      events: [{ type: 'recertification.lapsed', developerUserId: DEV, step: 'liveness' }],
    })
    expect(flag?.standing.paused).toBeNull()
    expect(
      lapsesToFlag(flag ? [flag.standing] : [], { now: '2027-07-01T00:00:00Z' }).lapses,
    ).toEqual([])
    expect(lapsesToFlag([stored], { now: '2027-06-15T09:59:59.999Z' }).lapses).toEqual([])
  })

  it('reads a missing lapse record as nothing flagged yet', () => {
    const none = standing({ lapseFlaggedFor: null as never })

    expect(lapsesToFlag([none], { now: LIVENESS_DUE }).lapses).toHaveLength(1)
  })

  it.each([
    '2027-06-15T10:00:00+00:00',
    '2027-06-15T10:00:00.000000+00:00',
    '2027-06-15T15:30:00+05:30',
  ])('does not flag a lapse again when the database writes its date as %s', (liveness) => {
    const flagged = standing({ lapseFlaggedFor: { skills: null, liveness } })

    expect(lapsesToFlag([flagged], { now: '2027-07-01T00:00:00Z' })).toEqual({
      lapses: [],
      failures: [],
    })
  })

  it.each(['2027-06-15T10:00:00.001Z', 'never', 'x', '', 5])(
    'flags a lapse when what was flagged before is another one, or does not read: %j',
    (liveness) => {
      const other = standing({ lapseFlaggedFor: { skills: null, liveness: liveness as string } })

      expect(lapsesToFlag([other], { now: '2027-07-01T00:00:00Z' }).lapses).toHaveLength(1)
    },
  )

  it('flags a step whose record is gone, though an earlier lapse of it was flagged', () => {
    const gone = standing({
      completedAt: { skills: SKILLS_DONE, liveness: null },
      lapseFlaggedFor: { skills: null, liveness: LIVENESS_DUE },
    })

    expect(lapsesToFlag([gone], { now: NOW }).lapses).toHaveLength(1)
  })

  it('flags a step with no record, once', () => {
    const none = standing({ completedAt: { skills: SKILLS_DONE, liveness: null } })
    const [flag] = lapsesToFlag([none], { now: NOW }).lapses

    expect(flag?.lapsed).toEqual([{ step: 'liveness', dueAt: null }])
    expect(flag?.standing.lapseFlaggedFor.liveness).toBe('never')
    expect(lapsesToFlag(flag ? [flag.standing] : [], { now: NOW }).lapses).toEqual([])
  })

  it('flags the next lapse of the same step again, after it was completed', () => {
    const [flag] = lapsesToFlag([lapsedLiveness()], { now: LIVENESS_DUE }).lapses
    const done = accepted(
      recordCompletion(flag?.standing ?? standing(), 'liveness', {
        actor: livenessJob,
        resultFor: DEV,
        now: '2027-06-20T00:00:00Z',
      }),
    ).standing
    const next = lapsesToFlag([done], { now: '2027-12-20T00:00:00.000Z' }).lapses

    // The skills step lapsed too, and was never flagged before.
    expect(next[0]?.lapsed).toEqual([
      { step: 'skills', dueAt: SKILLS_DUE },
      { step: 'liveness', dueAt: '2027-12-20T00:00:00.000Z' },
    ])
  })

  it('flags both steps when both lapsed, and no one who is not listed', () => {
    const [both] = lapsesToFlag([standing()], { now: '2028-01-01T00:00:00Z' }).lapses

    expect(both?.lapsed.map((l) => l.step)).toEqual(['skills', 'liveness'])
    expect(
      lapsesToFlag([standing({ tier: 'verified' })], { now: '2028-01-01T00:00:00Z' }).lapses,
    ).toEqual([])
  })

  it.each(['bad', '2099-01-01T00:00:00.000Z'])(
    'still flags the other step of a developer whose first step does not read: %s',
    (skills) => {
      const half = standing({ completedAt: { skills, liveness: LIVENESS_DONE } })
      const result = lapsesToFlag([half], { now: LIVENESS_DUE })
      const [flag] = result.lapses

      expect(flag?.lapsed).toEqual([{ step: 'liveness', dueAt: LIVENESS_DUE }])
      expect(flag?.events.map((e) => e.step)).toEqual(['liveness'])
      expect(flag?.standing.lapseFlaggedFor).toEqual({ skills: null, liveness: LIVENESS_DUE })
      expect(result.failures).toHaveLength(1)
      expect(result.failures[0]?.message).toMatch(/^completedAt\.skills must/)
      // The next run reports the bad step again, and does not flag the other one twice.
      const next = lapsesToFlag(flag ? [flag.standing] : [], { now: LIVENESS_DUE })
      expect(next.lapses).toEqual([])
      expect(next.failures).toHaveLength(1)
    },
  )

  it('reports both steps when neither reads', () => {
    const none = standing({ completedAt: { skills: 'bad', liveness: 'worse' } })
    const { lapses, failures } = lapsesToFlag([none], { now: NOW })

    expect(lapses).toEqual([])
    expect(failures.map((f) => f.message.split(' ')[0])).toEqual([
      'completedAt.skills',
      'completedAt.liveness',
    ])
  })

  it('reports a row with a stored time that does not read, and still flags the others', () => {
    const completedAt = { skills: 'bad', liveness: LIVENESS_DONE }
    const bad = standing({ developerUserId: OTHER_DEV, completedAt })
    const lapsed = standing({ completedAt: { skills: null, liveness: LIVENESS_DONE } })
    const other = { ...bad, developerUserId: STAFF }
    const result = lapsesToFlag([bad, lapsed, other], { now: NOW })

    expect(result.lapses.map((l) => l.standing.developerUserId)).toEqual([DEV])
    expect(result.failures).toHaveLength(2)
    expect(result.failures[0]).toEqual({
      developerUserId: OTHER_DEV,
      message: 'completedAt.skills must be an ISO timestamp string with a time zone, got "bad"',
    })
    expect(() => lapsesToFlag([bad], { now: 'x' })).toThrow(/^now must be/)
  })

  it('does not change what it was given', () => {
    const given = Object.freeze(standing())

    expect(lapsesToFlag([given], { now: '2028-01-01T00:00:00Z' }).lapses).toHaveLength(1)
    expect(given.lapseFlaggedFor.skills).toBeNull()
  })
})

describe('reviewTriggers', () => {
  const triggers = (rec: TrackRecord, openedKeys: string[] = [], over: Partial<Standing> = {}) =>
    reviewTriggers(standing(over), rec, { policy, openedKeys })
  const event = { type: 'tier_review.requested', developerUserId: DEV }

  it('opens a review when the latest engagements average below the bar', () => {
    const low = record(rated([4, 4, 4, 4], [4, 4, 4, 4]))

    expect(triggers(low)).toEqual([{ key: 'rating:e1,e2', reason: 'rating', event }])
  })

  it('compares whole scores, so a bar of 4.1 is not below it, and 4.09 is', () => {
    // Two engagements with 7 + 3 scores: 41 of 10 is exactly 4.1, and 40 of 10 is below.
    const at = (last: number[]) => record(rated([4, 4, 4, 4, 4, 4, 4], last))

    expect(triggers(at([4, 4, 5]))).toEqual([])
    expect(triggers(at([4, 4, 4]))).toEqual([{ key: 'rating:e1,e2', reason: 'rating', event }])
  })

  it('does not round the bar: 409 of 100 scores is 4.09, below 4.1', () => {
    const run = (sum: number) => {
      const scores = Array.from({ length: 100 }, (_, i) => (i < sum - 400 ? 5 : 4))
      const one = { ...policy, reviewWindow: 1 }

      return reviewTriggers(standing(), record(rated(scores)), { policy: one, openedKeys: [] })
    }

    expect(run(409)).toHaveLength(1)
    expect(run(410)).toEqual([])
    expect(run(411)).toEqual([])
  })

  it('needs the full window of rated engagements, and uses the latest ones', () => {
    expect(triggers(record(rated([1, 1])))).toEqual([])
    const old = [engagement('old', 1, [1, 1, 1, 1])]
    const recent = [5, 6].map((day) => engagement(`r${day}`, day, [5, 5, 5, 5]))

    expect(triggers(record([...old, ...recent]))).toEqual([])
    expect(triggers(record([...recent, ...old]))).toEqual([])
  })

  it('leaves out an engagement without a usable score, and counts one engagement once', () => {
    const bad = [engagement('bad', 20, [0, 6, 4.5, Number.NaN, '5' as never])]
    const twice = [engagement('e1', 1, [1, 1, 1, 1]), engagement('e1', 1, [1, 1, 1, 1])]

    expect(triggers(record([...bad, ...twice]))).toEqual([])
    expect(triggers(record([...bad, ...rated([1, 1], [1, 1])]))).toEqual([
      { key: 'rating:e1,e2', reason: 'rating', event },
    ])
    expect(
      triggers(
        record([
          {
            engagementId: 'x',
            completedAt: NOW,
            scores: null as never,
            revealed: true,
            hidden: false,
          },
        ]),
      ),
    ).toEqual([])
  })

  it('takes the latest by completion time, not by id', () => {
    // a1 is the latest, and sorts before the others by id: the window is a1 and z3.
    const mixed = [
      engagement('z1', 1, [1, 1]),
      engagement('z2', 2, [1, 1]),
      engagement('z3', 3, [1, 1]),
      engagement('a1', 10, [1, 1]),
    ]

    for (const order of orders(mixed)) {
      expect(triggers(record(order)).map((t) => t.key)).toEqual(['rating:a1,z3'])
    }
  })

  it('breaks a tie on the completion time by the id, the later id counting as the latest', () => {
    const same = ['a', 'b', 'c', 'd'].map((id, i) => ({
      engagementId: id,
      completedAt: '2026-11-05T12:00:00.000Z',
      scores: i < 2 ? [5, 5] : [1, 1],
      revealed: true,
      hidden: false,
    }))

    // The latest two are d and c, the low ones. a and b would not open a review.
    for (const order of orders(same)) {
      expect(triggers(record(order)).map((t) => t.key)).toEqual(['rating:c,d'])
    }
  })

  it('counts an engagement listed twice once, the first time it is listed', () => {
    const rest = [engagement('e2', 2, [5, 5])]
    const low = [engagement('e1', 1, [1, 1]), engagement('e1', 1, [5, 5])]

    expect(triggers(record([...low, ...rest]))).toHaveLength(1)
    expect(triggers(record([...low.toReversed(), ...rest]))).toEqual([])
  })

  it('throws on a record that was not read, rather than find nothing in it', () => {
    const { engagements, upheldDisputeIds } = strong()

    for (const unread of [null, undefined, 'd1', {}]) {
      expect(() => triggers({ engagements: unread, upheldDisputeIds } as never)).toThrow(
        /^engagements must be a list/,
      )
      expect(() => triggers({ engagements, upheldDisputeIds: unread } as never)).toThrow(
        /^upheldDisputeIds must be a list/,
      )
    }
    for (const id of [null, undefined, '', 5]) {
      const upheld = [...upheldDisputeIds, id]
      const rows = [...engagements, { ...engagements[0], engagementId: id }]

      expect(() => triggers({ engagements, upheldDisputeIds: upheld } as never)).toThrow(
        /^upheldDisputeIds must be a list of ids/,
      )
      expect(() => triggers({ ...strong(), engagements: rows } as never)).toThrow(
        /^engagements must each have an engagementId/,
      )
    }
    expect(() => triggers(null as never)).toThrow(RangeError)
    expect(triggers(record([]))).toEqual([])
  })

  it('is the same for the same cause, whatever order the engagements come in', () => {
    const low = rated([1, 1], [1, 1], [1, 1], [5, 5])

    for (const order of orders(low)) {
      expect(triggers(record(order)).map((t) => t.key)).toEqual(['rating:e3,e4'])
    }
  })

  it('opens a review for each upheld dispute, once, in a fixed order', () => {
    expect(triggers(record([], ['d2', 'd1', 'd2']))).toEqual([
      { key: 'dispute:d1', reason: 'dispute', event },
      { key: 'dispute:d2', reason: 'dispute', event },
    ])
  })

  it('does not report a cause again once its review is open', () => {
    const rec = record(rated([1, 1], [1, 1]), ['d1'])

    expect(triggers(rec, ['rating:e1,e2'])).toEqual([
      { key: 'dispute:d1', reason: 'dispute', event },
    ])
    expect(triggers(rec, ['rating:e1,e2', 'dispute:d1'])).toEqual([])
    expect(triggers(rec, null as never)).toHaveLength(2)
  })

  it('asks for a new review when a newer engagement changes the window', () => {
    const rec = record(rated([1, 1], [1, 1], [1, 1]))

    expect(triggers(rec, ['rating:e1,e2']).map((t) => t.key)).toEqual(['rating:e2,e3'])
  })

  it('only looks at a listed developer, and changes nothing', () => {
    const rec = record(rated([1, 1], [1, 1], [1, 1]), ['d1'])

    for (const tier of ['verified', null] as const) {
      expect(triggers(rec, [], { tier })).toEqual([])
    }
    expect(triggers(rec, [], { tier: 'core' })).toHaveLength(2)
    expect(triggers(rec, [], { paused: { byUserId: STAFF, reason: 'x', at: NOW } })).toHaveLength(2)
  })
})

describe('coreEligibility', () => {
  const check = (rec: TrackRecord = strong(), over: Partial<Standing> = {}, now = NOW) =>
    coreEligibility(standing(over), rec, { now, policy })

  it('is eligible when every bar is met, and says how many engagements and what average', () => {
    expect(check()).toEqual({ eligible: true, reasons: [], ratedEngagements: 5, averageScore: 5 })
  })

  it('compares whole scores to the bar: exactly the bar is eligible, a point less is not', () => {
    // Three engagements of five 5s, and a fourth with five scores that sum to `last`.
    const withLast = (last: number[]) =>
      record(rated([5, 5, 5, 5, 5], [5, 5, 5, 5, 5], [5, 5, 5, 5, 5], last))

    // 75 + 17 = 92 of 20 scores is exactly 4.6.
    expect(check(withLast([5, 5, 5, 1, 1]))).toMatchObject({ eligible: true, averageScore: 4.6 })
    // 75 + 16 = 91 of 20 is 4.55: below the bar, and it shows as 4.55, not as 4.6.
    expect(check(withLast([5, 5, 4, 1, 1]))).toEqual({
      eligible: false,
      reasons: ['The average is below 4.6.'],
      ratedEngagements: 4,
      averageScore: 4.55,
    })
  })

  it('names each bar that is not met', () => {
    const thin = check(record(rated([5, 5], [5, 5])), { deliveryStandardsSigned: false })

    expect(thin).toEqual({
      eligible: false,
      reasons: ['Needs 4 rated engagements, has 2.', 'The delivery standards are not signed.'],
      ratedEngagements: 2,
      averageScore: 5,
    })
    expect(check(record(strong().engagements, ['d1'])).reasons).toEqual(['A dispute was upheld.'])
    expect(check(strong(), { paused: { byUserId: STAFF, reason: 'x', at: NOW } }).reasons).toEqual([
      'The listing is paused.',
    ])
  })

  it('is not eligible while a step has lapsed', () => {
    expect(check(strong(), {}, LIVENESS_DUE).reasons).toEqual(['The liveness re-check has lapsed.'])
    expect(check(strong(), {}, SKILLS_DUE).reasons).toEqual([
      'The yearly skills refresh has lapsed.',
      'The liveness re-check has lapsed.',
    ])
  })

  it('is only for a certified developer', () => {
    for (const tier of ['core', 'verified', null] as const) {
      expect(check(strong(), { tier }).reasons).toContain(
        'Only a certified developer can be put forward.',
      )
    }
  })

  it.each([null, undefined, 'd1', 5, {}])(
    'is not eligible when the disputes were not read: %j',
    (upheldDisputeIds) => {
      const unread = { ...strong(), upheldDisputeIds } as unknown as TrackRecord
      const promote = decideTier(standing(), 'core', {
        actor: staff,
        reason: 'x',
        record: unread,
        now: NOW,
        policy,
      })

      expect(check(unread)).toMatchObject({
        eligible: false,
        reasons: ['The disputes could not be read.'],
      })
      expect(promote).toEqual(
        refused('tier', 'Not eligible for Nx Core. The disputes could not be read.'),
      )
      expect(check({ ...strong(), upheldDisputeIds: [] }).eligible).toBe(true)
    },
  )

  it.each([null, undefined, '', 5])('does not pass over an entry whose id is %j', (id) => {
    const { engagements } = strong()
    const low = { ...engagements[0], engagementId: id, scores: [1, 1] }

    // Left out without a word, the low scores would make the developer eligible.
    expect(() => check(record([...engagements, low as never]))).toThrow(
      /^engagements must each have an engagementId/,
    )
    expect(() => check(record([...engagements, null as never]))).toThrow(RangeError)
    expect(check(record(engagements, [id as never])).reasons).toEqual([
      'The disputes could not be read.',
    ])
    const result = coreReviewList(
      [
        { standing: standing(), record: record([null as never]) },
        {
          standing: standing({ developerUserId: OTHER_DEV }),
          record: { ...strong(), developerUserId: OTHER_DEV },
        },
      ],
      { now: NOW, policy },
    )
    expect(result.list.map((e) => e.standing.developerUserId)).toEqual([OTHER_DEV])
    expect(result.failures.map((f) => f.developerUserId)).toEqual([DEV])
  })

  it('is not eligible when the whole record was not read', () => {
    expect(check(null as never)).toMatchObject({ eligible: false, ratedEngagements: 0 })
    const none = coreEligibility(standing(), undefined as never, { now: NOW, policy })

    expect(none.reasons).toContain('The disputes could not be read.')
  })

  it('is not eligible when the engagements were not read', () => {
    const unread = { ...strong(), engagements: null } as unknown as TrackRecord

    expect(check(unread)).toMatchObject({
      eligible: false,
      ratedEngagements: 0,
      averageScore: null,
    })
  })

  it('shows the average to two decimals, rounded down, never up', () => {
    const one = { ...policy, coreMinEngagements: 1, coreMinAverage: 1 }
    const average = (...scores: number[]) =>
      coreEligibility(standing(), record(rated(scores)), { now: NOW, policy: one }).averageScore

    expect(average(5, 5, 4)).toBe(4.66)
    expect(average(5, 4, 4)).toBe(4.33)
    expect(average(5, 5, 5, 4)).toBe(4.75)
    expect(average(4, 4, 4)).toBe(4)
  })

  it('counts an engagement listed twice once, and not at all if a copy is sealed or hidden', () => {
    const first = strong().engagements[0] as RatedEngagement
    const rest = strong().engagements.slice(1)

    expect(check(record([first, first, ...rest])).ratedEngagements).toBe(5)
    for (const copy of [
      { ...first, revealed: false },
      { ...first, hidden: true },
    ]) {
      expect(check(record([first, copy, ...rest])).ratedEngagements).toBe(4)
      expect(check(record([copy, first, ...rest])).ratedEngagements).toBe(4)
    }
  })

  it('does not count a delivery standards value that is only truthy', () => {
    expect(check(strong(), { deliveryStandardsSigned: 'yes' as never }).eligible).toBe(false)
    expect(check(strong(), { deliveryStandardsSigned: 1 as never }).eligible).toBe(false)
  })

  it('counts only revealed reviews that staff did not hide, and fails closed on the flags', () => {
    // Five engagements, two of them flagged: three are left, and four are needed.
    const flagged = (over: object) =>
      strong().engagements.map((e, i) => (i < 2 ? { ...e, ...over } : e))

    expect(check(record(strong().engagements)).eligible).toBe(true)
    for (const over of [
      { revealed: false },
      { hidden: true },
      { revealed: undefined },
      { hidden: undefined },
      { revealed: 'true' },
      { hidden: 0 },
      { revealed: 1 },
    ]) {
      expect(check(record(flagged(over)))).toMatchObject({
        eligible: false,
        reasons: ['Needs 4 rated engagements, has 3.'],
        ratedEngagements: 3,
      })
    }
  })

  it('does not let a sealed or hidden low review open a review of the developer either', () => {
    const low = rated([1, 1], [1, 1])
    const trigger = (engagements: RatedEngagement[]) =>
      reviewTriggers(standing(), record(engagements), { policy, openedKeys: [] })

    expect(trigger(low)).toHaveLength(1)
    expect(trigger(low.map((e, i) => (i === 0 ? { ...e, revealed: false } : e)))).toEqual([])
    expect(trigger(low.map((e, i) => (i === 0 ? { ...e, hidden: true } : e)))).toEqual([])
  })

  it('counts only rated engagements, each once', () => {
    const none = [engagement('x', 1, []), engagement('y', 2, [0, 9])]
    const doubled = [...strong().engagements, ...strong().engagements]

    expect(check(record(none)).ratedEngagements).toBe(0)
    expect(check(record(none)).averageScore).toBeNull()
    expect(check(record(doubled)).ratedEngagements).toBe(5)
  })

  it('does not change what it was given', () => {
    const given = Object.freeze({
      developerUserId: DEV,
      engagements: Object.freeze(strong().engagements.map((e) => Object.freeze(e))),
      upheldDisputeIds: Object.freeze([] as string[]),
    })

    expect(check(given).eligible).toBe(true)
  })
})

describe('a track record that is not this developer’s', () => {
  it.each([OTHER_DEV, undefined, null, '', DEV.toLowerCase()])(
    'does not make them eligible, or open a review of them: %j',
    (developerUserId) => {
      const other = { ...strong(), developerUserId: developerUserId as never }
      const reason = 'The track record is not known to be theirs.'
      const promote = { actor: staff, reason: 'x', record: other, now: NOW, policy }
      const low = { ...record(rated([1, 1], [1, 1]), ['d1']), developerUserId } as TrackRecord

      expect(coreEligibility(standing(), other, { now: NOW, policy })).toMatchObject({
        eligible: false,
        reasons: [reason],
      })
      expect(decideTier(standing(), 'core', promote)).toEqual(
        refused('tier', `Not eligible for Nx Core. ${reason}`),
      )
      expect(() => reviewTriggers(standing(), low, { policy, openedKeys: [] })).toThrow(
        /^the track record must belong to this developer/,
      )
      expect(
        coreReviewList([{ standing: standing(), record: other }], { now: NOW, policy }),
      ).toEqual({
        list: [],
        failures: [
          { developerUserId: DEV, message: 'the track record must belong to this developer' },
        ],
      })
    },
  )

  it('is not theirs either when neither has an id', () => {
    const nobody = standing({ developerUserId: undefined as never })
    const none = { ...strong(), developerUserId: undefined as never }

    expect(coreEligibility(nobody, none, { now: NOW, policy }).eligible).toBe(false)
    expect(() => reviewTriggers(nobody, none, { policy, openedKeys: [] })).toThrow(RangeError)
  })
})

describe('coreReviewList failures', () => {
  it('reports a developer whose record was not read, rather than leave them off unseen', () => {
    const unread = [
      { standing: standing(), record: { ...strong(), upheldDisputeIds: null as never } },
      {
        standing: standing({ developerUserId: OTHER_DEV }),
        record: { ...strong(), engagements: undefined as never },
      },
      { standing: standing({ developerUserId: STAFF }), record: null as never },
    ]
    const result = coreReviewList(unread, { now: NOW, policy })

    expect(result.list).toEqual([])
    expect(result.failures).toEqual([
      {
        developerUserId: DEV,
        message: 'upheldDisputeIds must be a list of ids: it was not read',
      },
      { developerUserId: OTHER_DEV, message: 'engagements must be a list: it was not read' },
      { developerUserId: STAFF, message: 'engagements must be a list: it was not read' },
    ])
  })

  it('checks the settings even when there is nobody to list', () => {
    const bad = { ...policy, reviewWindow: 0 }

    expect(() => coreReviewList([], { now: NOW, policy: bad })).toThrow(RangeError)
    expect(coreReviewList([], { now: NOW, policy })).toEqual({ list: [], failures: [] })
  })

  it('reports a row that does not read, and lists the others', () => {
    const good = { standing: standing(), record: strong() }
    const bad = {
      standing: standing({ developerUserId: OTHER_DEV }),
      record: {
        ...record([
          { engagementId: 'x', completedAt: 'bad', scores: [5], revealed: true, hidden: false },
        ]),
        developerUserId: OTHER_DEV,
      },
    }
    const corrupt = {
      standing: standing({ developerUserId: STAFF, completedAt: { skills: 'x', liveness: null } }),
      record: { ...strong(), developerUserId: STAFF },
    }
    const result = coreReviewList([bad, good, corrupt], { now: NOW, policy })

    // A corrupt stored step time is not a failure of the list: it counts as lapsed.
    expect(result.list.map((e) => e.standing.developerUserId)).toEqual([DEV])
    expect(result.failures.map((f) => f.developerUserId)).toEqual([OTHER_DEV])
    expect(result.failures[0]?.message).toMatch(/^completedAt must/)
    expect(() => coreReviewList([good], { now: 'x', policy })).toThrow(/^now must be/)
  })
})

describe('coreReviewList', () => {
  const entry = (userId: UserId, engagements: number, over: Partial<Standing> = {}) => ({
    standing: standing({ developerUserId: userId, ...over }),
    record: {
      ...record(rated(...Array.from({ length: engagements }, () => [5, 5, 5, 5]))),
      developerUserId: userId,
    },
  })

  it('lists the eligible developers, most engagements first, then by user id', () => {
    const entries = [
      entry(STAFF, 4),
      entry(OTHER_DEV, 6),
      entry(DEV, 4),
      entry(OTHER_STAFF, 3),
      entry('usr_01JF6Y8X2K9Q4M7V3T5R1N0P9A', 9, { tier: 'core' }),
    ]

    for (const order of orders(entries)) {
      const list = coreReviewList(order, { now: NOW, policy }).list

      expect(list.map((e) => [e.standing.developerUserId, e.eligibility.ratedEngagements])).toEqual(
        [
          [OTHER_DEV, 6],
          [DEV, 4],
          [STAFF, 4],
        ],
      )
    }
  })

  it('keeps the extra fields of an entry and promotes nobody', () => {
    const [first] = coreReviewList([{ ...entry(DEV, 5), note: 'n' }], { now: NOW, policy }).list

    expect(first?.note).toBe('n')
    expect(first?.standing.tier).toBe('certified')
  })
})

describe('decideTier', () => {
  const decide = (
    to: Tier,
    over: {
      standing?: Partial<Standing>
      actor?: CertificationActor
      reason?: unknown
      record?: TrackRecord
    } = {},
  ) =>
    decideTier(standing(over.standing), to, {
      actor: over.actor ?? staff,
      reason: 'reason' in over ? over.reason : ' Checked the record. ',
      record: over.record ?? strong(),
      now: NOW,
      policy,
    })

  it('promotes an eligible developer when a named staff member confirms, with a reason', () => {
    const stored = { ...standing(), id: 'dev_1' }
    const result = decideTier(stored, 'core', {
      actor: staff,
      reason: ' Checked the record. ',
      record: strong(),
      now: NOW,
      policy,
    })

    expect(result).toEqual({
      ok: true,
      value: {
        standing: { ...stored, tier: 'core' },
        decision: {
          byUserId: STAFF,
          reason: 'Checked the record.',
          at: NOW,
          from: 'certified',
          to: 'core',
        },
        event: { type: 'tier.changed', developerUserId: DEV, tier: 'core', from: 'certified' },
      },
    })
    expect(accepted(result).standing.id).toBe('dev_1')
  })

  it('does not promote someone who is not eligible, and says why', () => {
    expect(decide('core', { record: record(rated([5, 5], [5, 5])) })).toEqual(
      refused('tier', 'Not eligible for Nx Core. Needs 4 rated engagements, has 2.'),
    )
    expect(decide('core', { standing: { deliveryStandardsSigned: false } }).ok).toBe(false)
    expect(decide('core', { record: record(strong().engagements, ['d1']) }).ok).toBe(false)
  })

  it('lets staff downgrade a Nx Core developer with a reason, whatever the record says', () => {
    const result = decide('certified', { standing: { tier: 'core' }, record: record() })

    expect(accepted(result).standing.tier).toBe('certified')
    expect(accepted(result).event).toEqual({
      type: 'tier.changed',
      developerUserId: DEV,
      tier: 'certified',
      from: 'core',
    })
  })

  it.each([
    ['certified', 'certified'],
    ['core', 'core'],
    ['certified', 'verified'],
    ['verified', 'certified'],
    ['verified', 'core'],
    ['core', 'verified'],
    [null, 'certified'],
    [null, 'core'],
  ] as [Tier | null, Tier][])('does not move %s to %s: vetting decides that', (tier, to) => {
    expect(decide(to, { standing: { tier } })).toEqual(
      refused(
        'tier',
        'A tier moves between certified and Nx Core here. Vetting decides the others.',
      ),
    )
  })

  it.each([
    ['the developer', developer],
    ['Scout', scout],
    ['staff without a valid user id', { role: 'staff', userId: 'usr_x' as UserId }],
  ] as [string, CertificationActor][])('refuses %s', (_, actor) => {
    expect(fieldsOf(decide('core', { actor }))).toEqual(['actor'])
    expect(fieldsOf(decide('certified', { standing: { tier: 'core' }, actor }))).toEqual(['actor'])
  })

  it('tells Scout in its own words, and staff who are the developer to ask another', () => {
    expect(decide('core', { actor: scout })).toEqual(
      refused(
        'actor',
        "Scout and other automated jobs can't decide this. A named staff member does.",
      ),
    )
    expect(decide('core', { actor: { role: 'staff', userId: DEV } })).toEqual(
      refused('actor', 'This is about you. Another staff member decides.'),
    )
  })

  it('tells a developer or a person without a valid id that only staff change a tier', () => {
    const message = 'Only NXGP staff can change a tier.'

    expect(decide('core', { actor: developer })).toEqual(refused('actor', message))
    expect(decide('core', { actor: { role: 'staff', userId: 'usr_x' as UserId } })).toEqual(
      refused('actor', message),
    )
  })

  it('names every bar that is not met when it refuses a promotion', () => {
    const none = record(rated([5, 5]), ['d1'])

    expect(decide('core', { record: none, standing: { deliveryStandardsSigned: false } })).toEqual(
      refused(
        'tier',
        'Not eligible for Nx Core. Needs 4 rated engagements, has 1. ' +
          'A dispute was upheld. The delivery standards are not signed.',
      ),
    )
  })

  it.each([
    '\u034f',
    '\u115f',
    '\u1160',
    '\u17b4',
    '\u180e',
    '\u2800',
    '\u3164',
    '\uffa0',
    '\ufe0f',
    '\u{e0100}',
    '\u2065',
    '\ue000',
  ])('does not take a reason made only of the character U+%s that draws nothing', (mark) => {
    expect(decide('core', { reason: mark })).toEqual(refused('reason', 'Say why.'))
    expect(decide('core', { reason: ` ${mark}${mark} ` })).toEqual(refused('reason', 'Say why.'))
  })

  it('keeps a reason that has such characters among real ones, unchanged', () => {
    for (const reason of ['a\u034fb', 'ℹ\ufe0f', '❤\ufe0f', '👩\u200d💻', 'Ünï']) {
      expect(accepted(decide('core', { reason })).decision.reason).toBe(reason)
    }
  })

  it.each([undefined, null, '', ' \u200b\n ', '\u0000\ud800', '\u0007\u0008', 7, {}])(
    'needs a reason, not %j',
    (reason) => {
      expect(decide('core', { reason })).toEqual(refused('reason', 'Say why.'))
    },
  )

  it('limits the reason, and keeps one in any script, minus what a database rejects', () => {
    expect(decide('core', { reason: 'x'.repeat(MAX_REASON_LENGTH) }).ok).toBe(true)
    expect(decide('core', { reason: 'x'.repeat(MAX_REASON_LENGTH + 1) })).toEqual(
      refused('reason', 'Keep it to 1000 characters. It has 1001.'),
    )
    const reason = 'می\u200cشود\u0000\ud800 👩\u200d💻'

    const kept = accepted(decide('core', { reason })).decision.reason

    expect(kept).toBe('می\u200cشود 👩\u200d💻')
  })

  it('does not change what it was given', () => {
    const given = Object.freeze(standing())

    expect(
      decideTier(given, 'core', { actor: staff, reason: 'x', record: strong(), now: NOW, policy })
        .ok,
    ).toBe(true)
    expect(given.tier).toBe('certified')
  })
})

describe('pauseListing and resumeListing', () => {
  const pause = (actor: CertificationActor, reason: unknown, over: Partial<Standing> = {}) =>
    pauseListing(standing(over), { actor, reason, now: NOW })
  const pauseOk = () => pause(staff, ' Looking into it. ')
  const decision = { byUserId: STAFF, reason: 'Looking into it.', at: NOW }

  it('pauses a listed developer when a named staff member decides, and out of search', () => {
    const result = pauseOk()

    expect(result).toEqual({
      ok: true,
      value: {
        standing: { ...standing(), paused: decision },
        decision,
        event: { type: 'listing.paused', developerUserId: DEV },
      },
    })
    expect(isInSearchAndMatching(accepted(result).standing, NOW)).toBe(false)
  })

  it('resumes a paused listing, and the developer is back only when both steps are current', () => {
    const paused = accepted(pauseOk()).standing
    const back = resumeListing(paused, { actor: staff, reason: 'Cleared.', now: NOW })

    expect(back).toEqual({
      ok: true,
      value: {
        standing: standing(),
        decision: { byUserId: STAFF, reason: 'Cleared.', at: NOW },
        event: { type: 'listing.resumed', developerUserId: DEV },
      },
    })
    expect(isInSearchAndMatching(accepted(back).standing, NOW)).toBe(true)
    const lapsed = {
      ...paused,
      completedAt: { skills: SKILLS_DONE, liveness: '2026-01-01T00:00:00Z' },
    }
    expect(
      isInSearchAndMatching(
        accepted(resumeListing(lapsed, { actor: staff, reason: 'x', now: NOW })).standing,
        NOW,
      ),
    ).toBe(false)
  })

  it.each([
    ['the developer', developer],
    ['Scout', scout],
    ['a job', skillsJob],
    ['staff without a valid user id', { role: 'staff', userId: 'usr_x' as UserId }],
    ['staff who are the developer', { role: 'staff', userId: DEV }],
  ] as [string, CertificationActor][])('refuses %s, for both', (_, actor) => {
    const paused = accepted(pauseOk()).standing

    expect(fieldsOf(pause(actor, 'x'))).toEqual(['actor'])
    expect(fieldsOf(resumeListing(paused, { actor, reason: 'x', now: NOW }))).toEqual(['actor'])
  })

  it('refuses a listing that is already paused, not paused, or not listed', () => {
    const paused = accepted(pauseOk()).standing

    expect(pauseListing(paused, { actor: staff, reason: 'x', now: NOW })).toEqual(
      refused('listing', 'This listing is already paused.'),
    )
    expect(resumeListing(standing(), { actor: staff, reason: 'x', now: NOW })).toEqual(
      refused('listing', 'This listing is not paused.'),
    )
    expect(pause(staff, 'x', { tier: 'verified' })).toEqual(
      refused('listing', 'Only a certified developer has a listing.'),
    )
  })

  it('tells a developer that only staff pause or resume a listing', () => {
    const paused = accepted(pauseOk()).standing

    expect(pause(developer, 'x')).toEqual(refused('actor', 'Only NXGP staff can pause a listing.'))
    expect(resumeListing(paused, { actor: developer, reason: 'x', now: NOW })).toEqual(
      refused('actor', 'Only NXGP staff can resume a listing.'),
    )
  })

  it.each([undefined, null, '', '  ', 5])('needs a reason, not %j, for both', (reason) => {
    const paused = accepted(pauseOk()).standing

    expect(pause(staff, reason)).toEqual(refused('reason', 'Say why.'))
    expect(resumeListing(paused, { actor: staff, reason, now: NOW })).toEqual(
      refused('reason', 'Say why.'),
    )
  })
})

describe('developerView', () => {
  const view = (over: Partial<Standing> = {}, now = NOW) =>
    developerView(standing(over), now, policy)

  it('shows when each step is due, and that the developer is in search', () => {
    expect(view()).toEqual({
      tier: 'certified',
      steps: [
        { step: 'skills', dueAt: SKILLS_DUE, status: 'ok' },
        { step: 'liveness', dueAt: LIVENESS_DUE, status: 'ok' },
      ],
      inSearch: true,
      paused: false,
    })
  })

  it('marks a step as due soon from the first reminder day, and lapsed from its due date', () => {
    expect(view({}, '2027-04-16T09:59:59.999Z').steps[1]?.status).toBe('ok')
    expect(view({}, '2027-04-16T10:00:00.000Z').steps[1]?.status).toBe('due_soon')
    expect(view({}, '2027-06-15T09:59:59.999Z').steps[1]?.status).toBe('due_soon')
    expect(view({}, LIVENESS_DUE)).toMatchObject({
      steps: [{ status: 'ok' }, { status: 'lapsed' }],
      inSearch: false,
    })
  })

  it('shows a step with no record as lapsed, with no date', () => {
    const completedAt = { skills: null, liveness: LIVENESS_DONE }

    expect(view({ completedAt }).steps[0]).toEqual({
      step: 'skills',
      dueAt: null,
      status: 'lapsed',
    })
  })

  it('shows that a listing is paused, and nothing staff wrote or flagged', () => {
    const paused = { byUserId: STAFF, reason: 'SECRET-REASON', at: NOW }
    const shown = view({ paused, lapseFlaggedFor: { skills: 'flag-secret', liveness: null } })

    expect(shown).toMatchObject({ paused: true, inSearch: false })
    expect(JSON.stringify(shown)).not.toMatch(/SECRET|secret|usr_|flag/)
  })

  it('has no steps for a developer who is not listed', () => {
    expect(view({ tier: 'verified' })).toEqual({
      tier: 'verified',
      steps: [],
      inSearch: false,
      paused: false,
    })
  })
})

describe('settings and times', () => {
  it.each([
    [{ remindAtDays: [] }, 'remindAtDays must name at least one day'],
    [{ remindAtDays: 'x' }, 'remindAtDays must name at least one day'],
    [{ remindAtDays: [0] }, 'remindAtDays must be a whole number from 1 to 180, got 0'],
    [{ remindAtDays: [181] }, 'remindAtDays must be a whole number from 1 to 180, got 181'],
    [{ remindAtDays: [14, 1.5] }, 'remindAtDays must be a whole number from 1 to 180, got 1.5'],
    [
      { remindAtDays: [undefined] },
      'remindAtDays must be a whole number from 1 to 180, got undefined',
    ],
    [{ reviewBelow: 0.5 }, 'reviewBelow must be from 1 to 5 with at most two decimals, got 0.5'],
    [{ reviewBelow: 5.5 }, 'reviewBelow must be from 1 to 5 with at most two decimals, got 5.5'],
    [
      { reviewBelow: 4.123 },
      'reviewBelow must be from 1 to 5 with at most two decimals, got 4.123',
    ],
    [{ reviewBelow: '4' }, 'reviewBelow must be from 1 to 5 with at most two decimals, got 4'],
    [
      { coreMinAverage: Number.NaN },
      'coreMinAverage must be from 1 to 5 with at most two decimals, got NaN',
    ],
    [{ reviewWindow: 0 }, 'reviewWindow must be a whole number from 1 to 50, got 0'],
    [{ reviewWindow: 51 }, 'reviewWindow must be a whole number from 1 to 50, got 51'],
    [{ coreMinEngagements: 0 }, 'coreMinEngagements must be a whole number from 1 to 1000, got 0'],
    [
      { coreMinEngagements: 2.5 },
      'coreMinEngagements must be a whole number from 1 to 1000, got 2.5',
    ],
  ])('throws on settings of %j', (change, message) => {
    const bad = { ...policy, ...change } as CertificationPolicy

    for (const call of [
      () => checkPolicy(bad),
      () => remindersDue([], { now: NOW, policy: bad }).reminders,
      () => developerView(standing(), NOW, bad),
      () => coreEligibility(standing(), strong(), { now: NOW, policy: bad }),
      () => reviewTriggers(standing(), strong(), { policy: bad, openedKeys: [] }),
    ]) {
      expect(call).toThrow(new RangeError(message))
    }
  })

  it('accepts settings at their limits, with two decimals', () => {
    const limits = {
      remindAtDays: [180, 1],
      reviewBelow: 4.25,
      reviewWindow: 50,
      coreMinEngagements: 1000,
      coreMinAverage: 4.99,
    }

    expect(() => checkPolicy(limits)).not.toThrow()
    expect(() => checkPolicy({ ...limits, reviewBelow: 1, coreMinAverage: 5 })).not.toThrow()
  })

  it('compares two-decimal bars exactly: 4.25 is 17 of 4 scores', () => {
    const exactly = { ...policy, reviewBelow: 4.25, reviewWindow: 1 }
    const triggers = (scores: number[]) =>
      reviewTriggers(standing(), record(rated(scores)), { policy: exactly, openedKeys: [] })

    // 17 of 4 is exactly 4.25, and 51 of 12 is too: not below. 50 of 12 is below.
    expect(triggers([4, 4, 4, 5])).toEqual([])
    expect(triggers([4, 4, 4, 5, 4, 4, 4, 5, 4, 4, 4, 5])).toEqual([])
    expect(triggers([4, 4, 4, 5, 4, 4, 4, 5, 4, 4, 4, 4])).toHaveLength(1)
    expect(triggers([4, 4, 4, 4])).toHaveLength(1)
  })

  it.each(['', 'yesterday', '2027-03-01', '2027-03-01T09:00:00', '2027-13-01T09:00:00Z'])(
    'throws on a `now` of %j in every rule, rather than guess',
    (now) => {
      for (const call of [
        () => lapsedSteps(standing(), now),
        () => searchBlockers(standing(), now),
        () => isInSearchAndMatching(standing(), now),
        () => developerView(standing(), now, policy),
        () =>
          recordCompletion(standing(), 'skills', {
            track: TRACK,
            actor: skillsJob,
            resultFor: DEV,
            now,
          }),
        () => remindersDue([standing()], { now, policy }).reminders,
        () => lapsesToFlag([standing()], { now }).lapses,
        () => coreEligibility(standing(), strong(), { now, policy }),
        () =>
          decideTier(standing(), 'core', {
            actor: staff,
            reason: 'x',
            record: strong(),
            now,
            policy,
          }),
        () => pauseListing(standing(), { actor: staff, reason: 'x', now }),
        () =>
          resumeListing(standing({ paused: { byUserId: STAFF, reason: 'x', at: NOW } }), {
            actor: staff,
            reason: 'x',
            now,
          }),
      ]) {
        expect(call).toThrow(/^now must be an ISO timestamp string with a time zone/)
      }
    },
  )

  it('says what it got when a time is not a string, as a Date from a driver is', () => {
    const date = new Date(NOW) as unknown as string

    expect(() => lapsedSteps(standing(), date)).toThrow(
      new RangeError(
        'now must be an ISO timestamp string with a time zone, got object, not a string',
      ),
    )
  })

  it('names the stored time that is broken in an engagement', () => {
    const bad = [
      { engagementId: 'e1', completedAt: 'yesterday', scores: [5], revealed: true, hidden: false },
    ]

    expect(() => coreEligibility(standing(), record(bad), { now: NOW, policy })).toThrow(
      /^completedAt must/,
    )
  })

  it.each(['UTC', 'Asia/Kolkata', 'America/New_York', 'Pacific/Chatham'])(
    'does not depend on the time zone of the server: %s',
    () => {
      expect(stepDueAt(standing(), 'liveness')).toBe(LIVENESS_DUE)
    },
  )
})

describe('people decide', () => {
  it('lets no automated process change a tier, pause, resume, or record a step not its own', () => {
    const paused = accepted(
      pauseListing(standing(), { actor: staff, reason: 'x', now: NOW }),
    ).standing

    for (const actor of [scout, skillsJob, livenessJob, { role: 'system', id: '' }] as const) {
      expect(
        decideTier(standing(), 'core', { actor, reason: 'x', record: strong(), now: NOW, policy })
          .ok,
      ).toBe(false)
      expect(
        decideTier(standing({ tier: 'core' }), 'certified', {
          actor,
          reason: 'x',
          record: strong(),
          now: NOW,
          policy,
        }).ok,
      ).toBe(false)
      expect(pauseListing(standing(), { actor, reason: 'x', now: NOW }).ok).toBe(false)
      expect(resumeListing(paused, { actor, reason: 'x', now: NOW }).ok).toBe(false)
    }
    expect(
      recordCompletion(standing(), 'liveness', { actor: skillsJob, resultFor: DEV, now: NOW }).ok,
    ).toBe(false)
    expect(
      recordCompletion(standing(), 'skills', {
        track: TRACK,
        actor: livenessJob,
        resultFor: DEV,
        now: NOW,
      }).ok,
    ).toBe(false)
  })

  it('never pauses or changes a tier on its own: a lapse only flags and leaves search', () => {
    const [flag] = lapsesToFlag([standing({ tier: 'core' })], {
      now: '2028-06-01T00:00:00Z',
    }).lapses
    const [due] = remindersDue([standing()], { now: '2027-04-16T10:00:00Z', policy }).reminders

    expect(flag?.standing.paused).toBeNull()
    expect(flag?.standing.tier).toBe('core')
    expect(due?.standing.paused).toBeNull()
    expect(isInSearchAndMatching(flag?.standing ?? standing(), '2028-06-01T00:00:00Z')).toBe(false)
  })

  it('has no way to delete or fail a developer', () => {
    expect(
      Object.keys(rules).filter((name) => /delete|remove|fail|suspend|reject/i.test(name)),
    ).toEqual([])
  })

  it('emits events that fit the outbox, and carry no reason', () => {
    const regex = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/
    const events = [
      ...remindersDue([standing()], { now: '2027-04-16T10:00:00Z', policy }).reminders.flatMap(
        (d) => d.events,
      ),
      ...lapsesToFlag([standing()], { now: '2028-06-01T00:00:00Z' }).lapses.flatMap(
        (d) => d.events,
      ),
      accepted(
        recordCompletion(standing(), 'skills', {
          track: TRACK,
          actor: skillsJob,
          resultFor: DEV,
          now: NOW,
        }),
      ).event,
      ...reviewTriggers(standing(), record([], ['d1']), { policy, openedKeys: [] }).map(
        (t) => t.event,
      ),
      accepted(
        decideTier(standing(), 'core', {
          actor: staff,
          reason: 'SECRET',
          record: strong(),
          now: NOW,
          policy,
        }),
      ).event,
      accepted(pauseListing(standing(), { actor: staff, reason: 'SECRET', now: NOW })).event,
    ]

    expect(events).toHaveLength(7)
    for (const event of events) expect(event.type).toMatch(regex)
    expect(JSON.stringify(events)).not.toContain('SECRET')
  })
})
