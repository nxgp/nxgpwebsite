/**
 * Re-certification rules (NXGP-48, spec §06 Tiers, Staying certified and Identity over time).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it ("2027-03-01T09:00:00+00:00"): not a `Date`, and not
 * Postgres text such as "2027-03-01 09:00:00+00".
 *
 * A listed developer (tier certified or Nx Core) keeps two steps current: a yearly skills
 * refresh in their primary track and a liveness re-check every six months. A step that has
 * lapsed, or has no record, takes the developer out of search and matching until it is
 * completed again. That is all the rules do about a lapse: they flag it. The pause itself
 * and any tier change are decisions for a named staff member, who gives a reason, and the
 * result is returned to be logged (EXCHANGE.md, "people decide"). Nobody on staff decides
 * about themself. An automated process can record that a step was completed, never that it
 * was failed or missed.
 *
 * The figures that set the bars (the rating, how many engagements, the reminder days) are
 * settings the caller passes. Ratings are compared as whole scores, never as rounded
 * averages. The average `coreEligibility` returns is rounded down for display only.
 *
 * Data that was not read, such as a list that is null after a failed query, never makes a
 * developer more trusted: it fails closed, as no record of a step does. A stored time that
 * does not read, or that lies in the future, counts as no record in search and in
 * eligibility, and the batch functions report the row in `failures` without stopping the
 * other rows.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec
 * §13). Read and save under one lock whatever a check depends on: a developer's standing
 * and the reviews already opened. A check made on an old copy can remind twice, flag a lapse
 * twice or open a second review for the same cause. Show a developer `developerView`, never
 * their standing: it holds the reason staff wrote for a pause.
 */
import { isId, type UserId } from '../../server/ids'

export const STEPS = ['skills', 'liveness'] as const
export type Step = (typeof STEPS)[number]

/** Months a step lasts: a yearly skills refresh, a liveness re-check every six months. */
export const STEP_MONTHS = { skills: 12, liveness: 6 } as const satisfies Record<Step, number>

/**
 * The job that reads the result of each step. No other process can record one, Scout
 * included.
 */
export const COMPLETION_JOBS = {
  skills: 'assessment-results',
  liveness: 'identity-results',
} as const satisfies Record<Step, string>

export const TIERS = ['verified', 'certified', 'core'] as const
export type Tier = (typeof TIERS)[number]

export const MAX_REASON_LENGTH = 1000
const MIN_SCORE = 1
const MAX_SCORE = 5
/** The days in the shortest step, six months: a reminder has to come after the last one. */
const SHORTEST_STEP_DAYS = 181
/** Shown where a step has no record, in place of a due date. */
const NO_RECORD = 'never'

/** Who decided, why and when. What was decided is kept. */
export type StaffDecision = { byUserId: UserId; reason: string; at: string }

/** A developer's certification state. */
export type Standing = {
  developerUserId: UserId
  /** Verified developers are not listed, so they have no steps to keep. */
  tier: Tier | null
  /** The track the skills refresh has to be in. Without one, no refresh can be recorded. */
  primaryTrack: string | null
  /** When each step was last completed, or null when there is no record of it. */
  completedAt: Record<Step, string | null>
  deliveryStandardsSigned: boolean
  /**
   * Set while a named staff member has paused the listing. Anything other than null, a
   * missing column included, counts as paused: unknown is not known to be unpaused.
   */
  paused: StaffDecision | null
  /** When the last reminder for each step went out. */
  remindedAt: Record<Step, string | null>
  /**
   * The due date a lapse was flagged for, or "never" for a step with no record, so that a
   * lapse is flagged once. Text, then, not a timestamp column.
   */
  lapseFlaggedFor: Record<Step, string | null>
}

/**
 * One completed engagement with the scores its client gave: whole numbers from 1 to 5.
 * Every score counts the same, so an engagement with more scores weighs more. Only a
 * review that is revealed and not hidden by staff counts: a sealed review must not reach a
 * decision about the developer. Without `revealed: true` and `hidden: false` the
 * engagement is left out.
 */
export type RatedEngagement = {
  engagementId: string
  completedAt: string
  scores: readonly number[]
  revealed: boolean
  hidden: boolean
}

/**
 * What the track record holds. Both lists have to be read: a list that is missing, as after
 * a failed query, is not an empty one. It makes `coreEligibility` refuse, as does a record
 * that belongs to someone else.
 */
export type TrackRecord = {
  /** Whose record this is: it is checked against the standing it is used with. */
  developerUserId: UserId
  engagements: readonly RatedEngagement[]
  /** Ids of the disputes that were upheld against the developer. */
  upheldDisputeIds: readonly string[]
}

/** Settings the ticket leaves to the caller, so that they can change without a code change. */
export type CertificationPolicy = {
  /** Days before a step is due on which to remind the developer. */
  remindAtDays: readonly number[]
  /** A review opens when the average over the latest engagements is below this. */
  reviewBelow: number
  /** How many of the latest engagements that average covers. */
  reviewWindow: number
  /** The fewest rated engagements for Nx Core. */
  coreMinEngagements: number
  /** The lowest average for Nx Core. */
  coreMinAverage: number
}

export type CertificationActor =
  | { role: 'staff'; userId: UserId }
  | { role: 'developer'; userId: UserId }
  /** An automated process, such as Scout or a scheduled job. */
  | { role: 'system'; id: string }

/** A record after a write: any extra fields (such as its database id) carried over. */
export type Saved<T extends R, R> = Omit<T, keyof R> & R

export type CertificationField = 'actor' | 'step' | 'tier' | 'reason' | 'listing'
export type CertificationProblem = { field: CertificationField; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: CertificationProblem[] }

/** The domain events to emit, through the outbox, with the write. They carry no reason. */
export type CertificationEvent = {
  type:
    | 'recertification.reminder'
    | 'recertification.lapsed'
    | 'recertification.completed'
    | 'tier_review.requested'
    | 'tier.changed'
    | 'listing.paused'
    | 'listing.resumed'
  developerUserId: UserId
  step?: Step
  /** The tier after a change. */
  tier?: Tier
  /** The tier before a change. */
  from?: Tier
}

const DAY_MS = 24 * 60 * 60 * 1000
/** How far apart two server clocks may be before a stored time counts as in the future. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/

/** Whether the calendar has this day: `Date.parse` alone reads 2027-02-30 as 2 March. */
function isRealDay(day: string): boolean {
  const value = Date.parse(`${day}T00:00:00Z`)
  return !Number.isNaN(value) && new Date(value).toISOString().startsWith(day)
}

/** Milliseconds for a timestamp. One without a time zone is refused, not guessed at. */
function millis(timestamp: string, name: string): number {
  const day = TIMESTAMP.exec(timestamp)?.[1]
  const value = day && isRealDay(day) ? Date.parse(timestamp) : Number.NaN
  if (Number.isNaN(value)) {
    throw new RangeError(
      `${name} must be an ISO timestamp string with a time zone, got ` +
        (typeof timestamp === 'string'
          ? JSON.stringify(timestamp)
          : `${typeof timestamp}, not a string`),
    )
  }
  return value
}

const inUtc = (ms: number) => new Date(ms).toISOString()

/** The stored time of something that happened, which can't be in the future. */
function notFuture(ms: number, name: string, nowMs: number): number {
  if (ms <= nowMs + CLOCK_DRIFT_MS) return ms
  throw new RangeError(`${name} must not be after now, got "${inUtc(ms)}"`)
}

/** `now` the way it is stored with a write. */
const stamp = (now: string) => inUtc(millis(now, 'now'))

/** The same day and time some months later. 29 February becomes the 28th (as in Postgres, UTC). */
function addMonths(ms: number, months: number): number {
  const date = new Date(ms)
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + months)
  if (date.getUTCDate() !== day) date.setUTCDate(0)
  return date.getTime()
}

const refusal = (
  field: CertificationField,
  message: string,
): { ok: false; problems: CertificationProblem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

/** Throws on settings that make no sense, rather than run the rules with them. */
export function checkPolicy(policy: CertificationPolicy): void {
  const whole = (value: unknown, name: string, max: number) => {
    if (Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= max) return
    throw new RangeError(`${name} must be a whole number from 1 to ${max}, got ${String(value)}`)
  }
  const mark = (value: unknown, name: string) => {
    const hundredths = Number(value) * 100
    const ok = typeof value === 'number' && value >= MIN_SCORE && value <= MAX_SCORE
    if (ok && Math.abs(hundredths - Math.round(hundredths)) < 1e-6) return
    throw new RangeError(
      `${name} must be from ${MIN_SCORE} to ${MAX_SCORE} with at most two decimals, ` +
        `got ${String(value)}`,
    )
  }
  const { remindAtDays } = policy
  if (!Array.isArray(remindAtDays) || remindAtDays.length === 0) {
    throw new RangeError('remindAtDays must name at least one day')
  }
  // Every reminder day has to fall after the step was completed, even the shortest step.
  for (const days of Array.from(remindAtDays)) whole(days, 'remindAtDays', SHORTEST_STEP_DAYS - 1)
  mark(policy.reviewBelow, 'reviewBelow')
  whole(policy.reviewWindow, 'reviewWindow', 50)
  whole(policy.coreMinEngagements, 'coreMinEngagements', 1000)
  mark(policy.coreMinAverage, 'coreMinAverage')
}

/** Whether both are the same user. Without a valid id, they are not known to be. */
const isSameUser = (a: unknown, b: unknown) => isId('usr', a) && a === b

const isListed = (standing: Pick<Standing, 'tier'>) =>
  standing.tier === 'certified' || standing.tier === 'core'

/** When a step was completed, or null when there is no record of it. */
function doneMillis(standing: Standing, step: Step): number | null {
  // A missing column reads as no record, which is not current.
  const done = standing.completedAt?.[step]
  return done === null || done === undefined ? null : millis(done, `completedAt.${step}`)
}

/** When a step is due, or null with no record. Throws on a completion in the future. */
function dueMillis(standing: Standing, step: Step, nowMs: number): number | null {
  const done = doneMillis(standing, step)
  if (done === null) return null
  return addMonths(notFuture(done, `completedAt.${step}`, nowMs), STEP_MONTHS[step])
}

/** What `read` gives, or null when the stored time it reads is bad. */
function orNull(read: () => number | null): number | null {
  try {
    return read()
  } catch (error) {
    if (error instanceof RangeError) return null
    throw error
  }
}

/**
 * When a step is due, for deciding whether it lapsed: null when there is no record, and
 * also when the stored time does not read or lies in the future, since none of them is
 * known to be current. It does not throw on a bad row, so that a corrupt time takes the
 * developer out of search and never lets them through.
 */
const readDue = (standing: Standing, step: Step, nowMs: number) =>
  orNull(() => dueMillis(standing, step, nowMs))

/**
 * When a step is due by its record, or null when there is none. To decide whether a step is
 * current use `lapsedSteps`, which also refuses a completion that lies in the future.
 */
export function stepDueAt(standing: Standing, step: Step): string | null {
  const done = doneMillis(standing, step)
  return done === null ? null : inUtc(addMonths(done, STEP_MONTHS[step]))
}

/**
 * The steps that have lapsed: due before `now` or at it, or with no record or a stored time
 * that does not read or lies in the future, which is not known to be current. Only a listed
 * developer has steps to keep.
 */
export function lapsedSteps(standing: Standing, now: string): Step[] {
  const nowMs = millis(now, 'now')
  if (!isListed(standing)) return []
  return STEPS.filter((step) => {
    const due = readDue(standing, step, nowMs)
    return due === null || nowMs >= due
  })
}

export type SearchBlocker = 'not_listed' | 'skills_lapsed' | 'liveness_lapsed' | 'paused'

/** Why a developer is not in search and matching. Empty when they are. */
export function searchBlockers(standing: Standing, now: string): SearchBlocker[] {
  const lapsed = lapsedSteps(standing, now)
  return [
    ...(isListed(standing) ? [] : (['not_listed'] as const)),
    ...lapsed.map((step) => `${step}_lapsed` as const),
    ...(standing.paused !== null ? (['paused'] as const) : []),
  ]
}

/**
 * Whether a developer shows in search and matching: listed, both steps current, and not
 * paused. A lapsed developer is back as soon as the step is recorded again.
 */
export function isInSearchAndMatching(standing: Standing, now: string): boolean {
  return searchBlockers(standing, now).length === 0
}

/** One step as its developer sees it. */
export type StepView = { step: Step; dueAt: string | null; status: 'ok' | 'due_soon' | 'lapsed' }

/** A standing as its developer may see it. The reason staff gave for a pause is left out. */
export type DeveloperView = {
  tier: Tier | null
  steps: StepView[]
  inSearch: boolean
  paused: boolean
}

/**
 * What a developer sees on their credentials page: when each step is due, and whether they
 * are in search. Nothing staff wrote, and no flag or review, is in it.
 */
export function developerView(
  standing: Standing,
  now: string,
  policy: CertificationPolicy,
): DeveloperView {
  checkPolicy(policy)
  const nowMs = millis(now, 'now')
  const soon = Math.max(...Array.from(policy.remindAtDays)) * DAY_MS
  const lapsed = lapsedSteps(standing, now)
  const steps = isListed(standing)
    ? STEPS.map((step): StepView => {
        const due = readDue(standing, step, nowMs)
        const status = lapsed.includes(step)
          ? 'lapsed'
          : due !== null && nowMs >= due - soon
            ? 'due_soon'
            : 'ok'
        return { step, dueAt: due === null ? null : inUtc(due), status }
      })
    : []
  return {
    tier: standing.tier,
    steps,
    inSearch: isInSearchAndMatching(standing, now),
    paused: standing.paused !== null,
  }
}

// --- Completing a step -----------------------------------------------------------

/** The staff member acting, or why they can't. Nobody on staff decides about themself. */
function checkStaff(
  actor: CertificationActor,
  message: string,
  developerUserId: UserId,
): RuleResult<UserId> {
  if (actor.role === 'system') {
    return refusal(
      'actor',
      "Scout and other automated jobs can't decide this. A named staff member does.",
    )
  }
  if (actor.role !== 'staff' || !isId('usr', actor.userId)) return refusal('actor', message)
  // Without the developer's id, nothing shows that this is not about the staff member.
  if (!isId('usr', developerUserId)) {
    return refusal('listing', 'Whose listing this is could not be read.')
  }
  if (actor.userId === developerUserId) {
    return refusal('actor', 'This is about you. Another staff member decides.')
  }
  return { ok: true, value: actor.userId }
}

/**
 * Records that a step was completed now. The step then lasts its full term from now, so
 * one done early gives up the days it had left. Only the job that reads the result of the
 * step can record it, or a named staff member who gives a reason, which is returned as a
 * decision to be logged: never the developer, and never Scout. The skills refresh has to
 * be in the developer's primary track, which the job reads from the result. The job also
 * passes whose result it read, in `resultFor`: it is not recorded for anyone else. A completion
 * can't be dated before one already recorded, except that staff can correct one that lies
 * in the future. Nothing records a failed step: it stays due, and lapses if it is not
 * completed.
 */
export function recordCompletion<T extends Standing>(
  standing: T,
  step: Step,
  options: {
    actor: CertificationActor
    now: string
    /** The developer whose result the job read. The job has to pass it. */
    resultFor?: UserId
    track?: string
    reason?: unknown
  },
): RuleResult<{
  standing: Saved<T, Standing>
  /** Set when staff recorded it: who, why and when. Null for the job. */
  decision: StaffDecision | null
  event: CertificationEvent
}> {
  const { actor, now, track } = options
  if (!STEPS.includes(step)) {
    return refusal('step', 'Choose the skills refresh or the liveness check.')
  }
  if (!isListed(standing)) {
    return refusal('listing', 'Only a certified developer has steps to keep current.')
  }
  const isJob = actor.role === 'system' && actor.id === COMPLETION_JOBS[step]
  if (actor.role === 'system' && !isJob) {
    return refusal('actor', 'Only the job that reads the result of this step can record it.')
  }
  if (isJob && !isSameUser(options.resultFor, standing.developerUserId)) {
    return refusal('step', "This result is not known to be this developer's.")
  }
  let byStaff: UserId | null = null
  if (!isJob) {
    const message = 'Only the job that reads the result, or NXGP staff, can record a step.'
    const staff = checkStaff(actor, message, standing.developerUserId)
    if (!staff.ok) return staff
    byStaff = staff.value
  }
  if (step === 'skills') {
    const primary = standing.primaryTrack
    if (typeof primary !== 'string' || primary.trim() === '') {
      return refusal('listing', 'This developer has no primary track to refresh.')
    }
    if (track !== primary) {
      return refusal('step', "The skills refresh has to be in the developer's primary track.")
    }
  }
  const at = stamp(now)
  const atMs = Date.parse(at)
  // A stored time that does not read can't be compared with, and recording over it repairs it.
  const before = orNull(() => doneMillis(standing, step))
  const corrects = byStaff !== null && before !== null && before > atMs + CLOCK_DRIFT_MS
  if (before !== null && atMs < before && !corrects) {
    return refusal('step', 'A later completion of this step is already recorded.')
  }
  let decision: StaffDecision | null = null
  if (byStaff !== null) {
    const reason = checkReason(options.reason)
    if (!reason.ok) return reason
    decision = { byUserId: byStaff, reason: reason.value, at }
  }
  const updated = {
    ...standing,
    completedAt: { ...standing.completedAt, [step]: at },
  } as Saved<T, Standing>
  const { developerUserId } = standing
  return {
    ok: true,
    value: {
      standing: updated,
      decision,
      event: { type: 'recertification.completed', developerUserId, step },
    },
  }
}

// --- Reminders and lapses -----------------------------------------------------------

/** A row, or one step of it, that could not be used, so that it did not stop the others. */
export type Failure = { developerUserId: UserId | null; message: string }

/**
 * Runs `each` over the rows. A stored value that does not read is reported in `failures`,
 * with the field in the message, and the others still go through: one bad row must not stop
 * every developer's reminder. `each` can `attempt` a part of its row, such as one step, so
 * that a bad part does not stop the rest of the row either. A developer listed twice, as
 * after a join, is used once, the first time listed, and reported for the rest: nobody gets
 * the same reminder twice. A bad `now` or bad settings still throw, since they fail for
 * every row.
 */
function eachRow<T extends { developerUserId?: UserId }, R>(
  rows: readonly T[],
  each: (row: T, attempt: <V>(part: () => V, otherwise: V) => V) => R | null,
): { results: R[]; failures: Failure[] } {
  const results: R[] = []
  const failures: Failure[] = []
  const seen = new Set<UserId>()
  for (const row of rows) {
    const { developerUserId } = row
    const attempt = <V>(part: () => V, otherwise: V): V => {
      try {
        return part()
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        failures.push({ developerUserId: developerUserId ?? null, message: error.message })
        return otherwise
      }
    }
    const result = attempt(() => {
      if (!isId('usr', developerUserId)) throw new RangeError('developerUserId must be a user id')
      if (seen.has(developerUserId)) throw new RangeError('this developer is listed twice')
      seen.add(developerUserId)
      return each(row, attempt)
    }, null)
    if (result !== null) results.push(result)
  }
  return { results, failures }
}

/**
 * The reminders to send now, with each developer's standing to save. One goes out when a
 * reminder day has passed since the last: after a gap, one covers every day that was
 * missed. A step that has lapsed gets none, since `lapsesToFlag` reports it instead, and
 * neither does a developer who is not listed. A step that does not read is in `failures`,
 * and the other step still gets its reminder.
 */
export function remindersDue<T extends Standing>(
  standings: readonly T[],
  options: { now: string; policy: CertificationPolicy },
): {
  reminders: {
    standing: Saved<T, Standing>
    steps: { step: Step; dueAt: string }[]
    events: CertificationEvent[]
  }[]
  failures: Failure[]
} {
  const { now, policy } = options
  checkPolicy(policy)
  const nowMs = millis(now, 'now')
  const at = inUtc(nowMs)
  const { results, failures } = eachRow(standings, (standing, attempt) => {
    if (!isListed(standing)) return null
    const reminder = (step: Step) => {
      const due = dueMillis(standing, step, nowMs)
      if (due === null || nowMs >= due) return []
      const last = standing.remindedAt?.[step]
      const lastMs =
        last === null || last === undefined
          ? Number.NEGATIVE_INFINITY
          : notFuture(millis(last, 'remindedAt'), 'remindedAt', nowMs)
      const days = Array.from(policy.remindAtDays)
      const reminded = days.some(
        (day) => due - day * DAY_MS <= nowMs && due - day * DAY_MS > lastMs,
      )
      return reminded ? [{ step, dueAt: inUtc(due) }] : []
    }
    const steps = STEPS.flatMap((step) => attempt(() => reminder(step), []))
    if (steps.length === 0) return null
    const remindedAt = { ...standing.remindedAt } as Record<Step, string | null>
    for (const { step } of steps) remindedAt[step] = at
    const { developerUserId } = standing
    return {
      standing: { ...standing, remindedAt } as Saved<T, Standing>,
      steps,
      events: steps.map(({ step }) => ({
        type: 'recertification.reminder' as const,
        developerUserId,
        step,
      })),
    }
  })
  return { reminders: results, failures }
}

/**
 * Whether this lapse was flagged already. The due date is compared as a moment, not as text:
 * a database may give back the same moment written another way.
 */
function wasFlagged(stored: string | null | undefined, due: number | null): boolean {
  if (due === null) return stored === NO_RECORD
  return orNull(() => millis(stored ?? '', 'lapseFlaggedFor')) === due
}

/**
 * The lapses to flag now, once each, with each developer's standing to save. A flag means
 * the developer is out of search and matching until they complete the step: the pause
 * itself is left to staff. `dueAt` is null when a step has no record at all. A step that
 * does not read is in `failures`: it can't be flagged, and a person has to look at it. The
 * other step is still flagged.
 */
export function lapsesToFlag<T extends Standing>(
  standings: readonly T[],
  options: { now: string },
): {
  lapses: {
    standing: Saved<T, Standing>
    lapsed: { step: Step; dueAt: string | null }[]
    events: CertificationEvent[]
  }[]
  failures: Failure[]
} {
  const { now } = options
  const nowMs = millis(now, 'now')
  const { results, failures } = eachRow(standings, (standing, attempt) => {
    const lapse = (step: Step) => {
      const due = dueMillis(standing, step, nowMs)
      if (wasFlagged(standing.lapseFlaggedFor?.[step], due)) return []
      return [{ step, dueAt: due === null ? null : inUtc(due) }]
    }
    const lapsed = lapsedSteps(standing, now).flatMap((step) => attempt(() => lapse(step), []))
    if (lapsed.length === 0) return null
    const flagged = { ...standing.lapseFlaggedFor } as Record<Step, string | null>
    for (const { step, dueAt } of lapsed) flagged[step] = dueAt ?? NO_RECORD
    const { developerUserId } = standing
    return {
      standing: { ...standing, lapseFlaggedFor: flagged } as Saved<T, Standing>,
      lapsed,
      events: lapsed.map(({ step }) => ({
        type: 'recertification.lapsed' as const,
        developerUserId,
        step,
      })),
    }
  })
  return { lapses: results, failures }
}

// --- Ratings and disputes ---------------------------------------------------------------

/** A score that counts: a whole number from 1 to 5. Anything else is left out. */
const isScore = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= MIN_SCORE && (value as number) <= MAX_SCORE

const isKey = (value: unknown): value is string => typeof value === 'string' && value !== ''

type Rated = { id: string; at: number; sum: number; count: number }

/**
 * The engagements with at least one usable score from a review that is revealed and not
 * hidden, latest first. One listed twice counts once, the first time it is listed, unless
 * a copy is sealed or hidden: then it is left out, since a copy that must not count wins
 * over one that does. Throws on an entry without an id: passing over it could leave out the
 * low scores.
 */
function ratedEngagements(engagements: readonly RatedEngagement[] | undefined): Rated[] {
  const rows = Array.from(engagements ?? [])
  if (!rows.every((e) => isKey(e?.engagementId))) {
    throw new RangeError('engagements must each have an engagementId')
  }
  const counts = (e: RatedEngagement) => e.revealed === true && e.hidden === false
  const barred = new Set(rows.filter((e) => !counts(e)).map((e) => e.engagementId))
  const byId = new Map<string, Rated>()
  for (const engagement of rows) {
    const scores = Array.isArray(engagement.scores) ? engagement.scores.filter(isScore) : []
    if (scores.length === 0 || barred.has(engagement.engagementId)) continue
    if (byId.has(engagement.engagementId)) continue
    byId.set(engagement.engagementId, {
      id: engagement.engagementId,
      at: millis(engagement.completedAt, 'completedAt'),
      sum: scores.reduce((total, score) => total + score, 0),
      count: scores.length,
    })
  }
  return [...byId.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
}

const totals = (rated: readonly Rated[]) => ({
  sum: rated.reduce((total, e) => total + e.sum, 0),
  count: rated.reduce((total, e) => total + e.count, 0),
})

const hundredths = (value: number) => Math.round(value * 100)

/** Whether the average of `sum` over `count` scores is below the bar, in whole numbers. */
const isBelow = (sum: number, count: number, bar: number) => sum * 100 < hundredths(bar) * count

/** The upheld disputes, once each, or null when it is not a list of ids: it was not read. */
function upheldIds(record: TrackRecord): string[] | null {
  const ids: unknown = record?.upheldDisputeIds
  if (!Array.isArray(ids) || !Array.from(ids).every(isKey)) return null
  return [...new Set<string>(ids)].sort()
}

const isOwn = (standing: Standing, record: TrackRecord) =>
  isSameUser(record?.developerUserId, standing.developerUserId)

/**
 * The upheld disputes. Throws when a list was not read, since it must not pass for an empty
 * one, and when the record is someone else's.
 */
function readUpheld(standing: Standing, record: TrackRecord): string[] {
  if (!Array.isArray(record?.engagements)) {
    throw new RangeError('engagements must be a list: it was not read')
  }
  const ids = upheldIds(record)
  if (ids === null) throw new RangeError('upheldDisputeIds must be a list of ids: it was not read')
  if (!isOwn(standing, record))
    throw new RangeError('the track record must belong to this developer')
  return ids
}

export type ReviewTrigger = {
  /** The same for the same cause, so that a review is opened once. */
  key: string
  reason: 'rating' | 'dispute'
  event: CertificationEvent
}

/**
 * The reviews to open for a listed developer: the average over their latest
 * `reviewWindow` rated engagements is below the bar, or a dispute was upheld. A review
 * only asks a person to look: it changes nothing about the developer. `openedKeys` holds
 * the keys of the reviews already opened, so that a cause is not reported again. Throws on
 * a record that was not read, since finding nothing in it would hide a cause, and on one
 * that is another developer's.
 */
export function reviewTriggers(
  standing: Standing,
  record: TrackRecord,
  options: { policy: CertificationPolicy; openedKeys: readonly string[] },
): ReviewTrigger[] {
  const { policy, openedKeys } = options
  checkPolicy(policy)
  if (!isListed(standing)) return []
  const upheld = readUpheld(standing, record)
  const { developerUserId } = standing
  const opened = new Set(Array.from(openedKeys ?? []))
  const event: CertificationEvent = { type: 'tier_review.requested', developerUserId }

  const triggers: ReviewTrigger[] = []
  const latest = ratedEngagements(record.engagements).slice(0, policy.reviewWindow)
  if (latest.length === policy.reviewWindow) {
    const { sum, count } = totals(latest)
    const key = `rating:${latest
      .map((e) => e.id)
      .sort()
      .join(',')}`
    if (isBelow(sum, count, policy.reviewBelow) && !opened.has(key)) {
      triggers.push({ key, reason: 'rating', event })
    }
  }
  for (const id of upheld) {
    const key = `dispute:${id}`
    if (!opened.has(key)) triggers.push({ key, reason: 'dispute', event })
  }
  return triggers
}

// --- Nx Core ----------------------------------------------------------------------------

export type CoreEligibility = {
  eligible: boolean
  /** In words for staff, one for each bar not met. Empty when eligible. */
  reasons: string[]
  ratedEngagements: number
  /**
   * To two decimals, rounded down, for display: a figure shown at or above the bar is never
   * below it. The rules compare whole scores, not this.
   */
  averageScore: number | null
}

/**
 * Whether a developer can be put forward for Nx Core: certified now, with both steps
 * current and the listing not paused, enough rated engagements, an average at or above the
 * bar, no upheld dispute, and the delivery standards signed. Eligible is not promoted: a
 * named staff member confirms it with `decideTier`. Throws on an engagement that does not
 * read.
 */
export function coreEligibility(
  standing: Standing,
  record: TrackRecord,
  options: { now: string; policy: CertificationPolicy },
): CoreEligibility {
  const { now, policy } = options
  checkPolicy(policy)
  const rated = ratedEngagements(record?.engagements)
  const { sum, count } = totals(rated)
  const reasons: string[] = []
  if (!isOwn(standing, record)) reasons.push('The track record is not known to be theirs.')
  if (standing.tier !== 'certified') reasons.push('Only a certified developer can be put forward.')
  for (const step of lapsedSteps(standing, now)) {
    reasons.push(
      step === 'skills'
        ? 'The yearly skills refresh has lapsed.'
        : 'The liveness re-check has lapsed.',
    )
  }
  if (standing.paused !== null) reasons.push('The listing is paused.')
  if (rated.length < policy.coreMinEngagements) {
    reasons.push(`Needs ${policy.coreMinEngagements} rated engagements, has ${rated.length}.`)
  } else if (isBelow(sum, count, policy.coreMinAverage)) {
    reasons.push(`The average is below ${policy.coreMinAverage}.`)
  }
  const upheld = upheldIds(record)
  if (upheld === null) reasons.push('The disputes could not be read.')
  else if (upheld.length > 0) reasons.push('A dispute was upheld.')
  if (standing.deliveryStandardsSigned !== true)
    reasons.push('The delivery standards are not signed.')
  return {
    eligible: reasons.length === 0,
    reasons,
    ratedEngagements: rated.length,
    averageScore: count === 0 ? null : Math.floor((sum * 100) / count) / 100,
  }
}

/**
 * The staff list for Nx Core review: the developers who meet every bar, the most rated
 * engagements first, then by user id. Nobody is promoted by being on it. A row whose record
 * does not read is in `failures`, so that nobody is left off the list without a word.
 */
export function coreReviewList<T extends { standing: Standing; record: TrackRecord }>(
  entries: readonly T[],
  options: { now: string; policy: CertificationPolicy },
): { list: (T & { eligibility: CoreEligibility })[]; failures: Failure[] } {
  checkPolicy(options.policy)
  millis(options.now, 'now')
  const { results, failures } = eachRow(
    entries.map((entry) => ({ entry, developerUserId: entry.standing.developerUserId })),
    ({ entry }) => {
      readUpheld(entry.standing, entry.record)
      const eligibility = coreEligibility(entry.standing, entry.record, options)
      return eligibility.eligible ? { ...entry, eligibility } : null
    },
  )
  const list = results.sort(
    (a, b) =>
      b.eligibility.ratedEngagements - a.eligibility.ratedEngagements ||
      (a.standing.developerUserId < b.standing.developerUserId ? -1 : 1),
  )
  return { list, failures }
}

// --- What staff decide -------------------------------------------------------------------

/**
 * Hangul and Braille fillers, a combining grapheme joiner, variation selectors, and code
 * points that are unassigned or for private use: all draw nothing.
 */
const BLANK_LOOKING = new RegExp(
  [
    '\\p{Cn}',
    '\\p{Co}',
    '\\u034f',
    '[\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]',
    '[\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180e\\u2800\\u3164\\uffa0]',
  ].join('|'),
  'gu',
)

/** Text of several lines, without what the database can't store. Empty when nothing shows. */
function readReason(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.replaceAll('\0', '').replace(/\p{Cs}/gu, '')
  // Characters that draw nothing, though they are letters or marks: they don't make a reason.
  const shown = text.replace(BLANK_LOOKING, '')
  return /[^\s\p{Cc}\p{Cf}]/u.test(shown) ? text.trim() : ''
}

/** The reason staff gave, or why it can't be kept. */
function checkReason(value: unknown): RuleResult<string> {
  const reason = readReason(value)
  if (reason === '') return refusal('reason', 'Say why.')
  if (reason.length > MAX_REASON_LENGTH) {
    return refusal('reason', `Keep it to ${MAX_REASON_LENGTH} characters. It has ${reason.length}.`)
  }
  return { ok: true, value: reason }
}

/**
 * Moves a developer between certified and Nx Core, which only a named staff member can do,
 * with a reason. Promoting needs `coreEligibility`, and downgrading is allowed for any
 * reason staff give. Other tiers are decided in vetting. The decision is returned to be
 * logged. A promotion throws on an engagement that does not read, as `coreEligibility` does.
 */
export function decideTier<T extends Standing>(
  standing: T,
  to: Tier,
  options: {
    actor: CertificationActor
    reason: unknown
    record: TrackRecord
    now: string
    policy: CertificationPolicy
  },
): RuleResult<{
  standing: Saved<T, Standing>
  decision: StaffDecision & { from: Tier; to: Tier }
  event: CertificationEvent
}> {
  const { actor, record, now, policy } = options
  const staff = checkStaff(actor, 'Only NXGP staff can change a tier.', standing.developerUserId)
  if (!staff.ok) return staff
  const { tier } = standing
  const promotes = tier === 'certified' && to === 'core'
  const downgrades = tier === 'core' && to === 'certified'
  if (!promotes && !downgrades) {
    return refusal(
      'tier',
      'A tier moves between certified and Nx Core here. Vetting decides the others.',
    )
  }
  const reason = checkReason(options.reason)
  if (!reason.ok) return reason
  if (promotes) {
    const { eligible, reasons } = coreEligibility(standing, record, { now, policy })
    if (!eligible) return refusal('tier', `Not eligible for Nx Core. ${reasons.join(' ')}`)
  }
  const at = stamp(now)
  const decision = { byUserId: staff.value, reason: reason.value, at, from: tier, to }
  const { developerUserId } = standing
  return {
    ok: true,
    value: {
      standing: { ...standing, tier: to } as Saved<T, Standing>,
      decision,
      event: { type: 'tier.changed', developerUserId, tier: to, from: tier },
    },
  }
}

/**
 * Pauses a listing, which only a named staff member can do, with a reason. A paused
 * developer is out of search and matching until staff resume the listing.
 */
export function pauseListing<T extends Standing>(
  standing: T,
  options: { actor: CertificationActor; reason: unknown; now: string },
): RuleResult<{
  standing: Saved<T, Standing>
  decision: StaffDecision
  event: CertificationEvent
}> {
  const { actor, now } = options
  const staff = checkStaff(actor, 'Only NXGP staff can pause a listing.', standing.developerUserId)
  if (!staff.ok) return staff
  if (!isListed(standing)) return refusal('listing', 'Only a certified developer has a listing.')
  if (standing.paused !== null) return refusal('listing', 'This listing is already paused.')
  const reason = checkReason(options.reason)
  if (!reason.ok) return reason
  const decision = { byUserId: staff.value, reason: reason.value, at: stamp(now) }
  const { developerUserId } = standing
  return {
    ok: true,
    value: {
      standing: { ...standing, paused: decision } as Saved<T, Standing>,
      decision,
      event: { type: 'listing.paused', developerUserId },
    },
  }
}

/**
 * Resumes a paused listing, which only a named staff member can do, with a reason. The
 * developer is back in search and matching only if both steps are current.
 */
export function resumeListing<T extends Standing>(
  standing: T,
  options: { actor: CertificationActor; reason: unknown; now: string },
): RuleResult<{
  standing: Saved<T, Standing>
  decision: StaffDecision
  event: CertificationEvent
}> {
  const { actor, now } = options
  const staff = checkStaff(actor, 'Only NXGP staff can resume a listing.', standing.developerUserId)
  if (!staff.ok) return staff
  if (standing.paused === null) return refusal('listing', 'This listing is not paused.')
  const reason = checkReason(options.reason)
  if (!reason.ok) return reason
  const decision = { byUserId: staff.value, reason: reason.value, at: stamp(now) }
  const { developerUserId } = standing
  return {
    ok: true,
    value: {
      standing: { ...standing, paused: null } as Saved<T, Standing>,
      decision,
      event: { type: 'listing.resumed', developerUserId },
    },
  }
}
