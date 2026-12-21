/**
 * Tool badge rules (NXGP-47, spec §06 Tool badges and §14 Credential).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a
 * time zone, as supabase-js returns it ("2027-03-01T09:00:00+00:00"): not a `Date`, and
 * not Postgres text such as "2027-03-01 09:00:00+00". Staff keep a catalog of badges, and the
 * catalog is data: a new badge needs no code change. A developer takes a badge's task
 * at the assessment vendor, and a pass becomes a credential that lasts 12 months.
 *
 * An automated process can record a result, and issue the badge on a clear pass. It
 * can't record a fail: a low score, a flagged session or a missing value waits for a
 * staff member (EXCHANGE.md, "people decide"). The waiting period before another attempt is
 * the same for everyone and counts from the start of the last one, so neither a slow
 * review nor an automatic flag makes it longer.
 *
 * An attempt is for its developer and staff only. The integrity result and the reason
 * staff wrote are for staff: show a developer `developerView`, never the attempt.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec
 * §13). Read and save under one lock whatever a check depends on: the catalog, a
 * developer's attempts, or the credentials to remind about. A check made on an old copy
 * can reopen a retired badge, start two attempts at once, issue a badge twice or remind
 * twice.
 */
import { isId, type UserId } from '../../server/ids'

/** How long a badge lasts after a pass. */
export const BADGE_MONTHS = 12
/** Scores run from 0 to this. The vendor adapter converts any other scale. */
export const MAX_SCORE = 100
export const MAX_NAME_LENGTH = 60
export const MAX_ALIASES = 20
export const MAX_TASK_ID_LENGTH = 200
export const MAX_REASON_LENGTH = 1000
const MAX_URL_LENGTH = 2000

/** The fields staff fill in. */
export type BadgeDetails = {
  /** The tool, as clients and developers read it, for example "Claude Code". */
  name: string
  /** Other names briefs use for it, for example "MCP" for "MCP server author". */
  aliases: readonly string[]
  /** The id of the 45-minute task at the assessment vendor, which runs the clock. */
  taskId: string
  /** The lowest score that passes. */
  passScore: number
}

/** `retired` stops new attempts. People who hold the badge keep it until it expires. */
export type BadgeStatus = 'active' | 'retired'

/** A badge staff are adding. The database gives it an id. */
export type NewBadge = BadgeDetails & { status: BadgeStatus }
export type Badge = NewBadge & { id: string }

/** Values as they arrive from a form, not yet checked. */
export type BadgeDraft = { [K in keyof BadgeDetails]?: unknown }

/** The tiers that can take badge tasks, a verified developer before listing too (spec §06). */
export const BADGE_TIERS = ['verified', 'certified', 'core'] as const
export type DeveloperTier = (typeof BADGE_TIERS)[number]

export type BadgeActor =
  | { role: 'staff'; userId: UserId }
  /** `tier` is the one they hold now, or null when they hold none. */
  | { role: 'developer'; userId: UserId; tier: DeveloperTier | null }
  /** An automated process, such as Scout or the job that reads the vendor's results. */
  | { role: 'system'; id: string }

/**
 * Settings the ticket leaves open. The caller passes them, so that staff can change them
 * without a code change.
 */
export type BadgePolicy = {
  /** Days from the start of an attempt until the next one for the same badge. */
  retryAfterDays: number
  /** Days before it expires from which a badge can be renewed. */
  renewFromDays: number
  /** Days before it expires on which to remind the developer, each within `renewFromDays`. */
  remindAtDays: readonly number[]
}

/** `unknown` when the vendor gave no integrity result. */
export type Integrity = 'clean' | 'flagged' | 'unknown'

/** What the vendor adapter read, not yet checked. */
export type VendorResult = { score?: unknown; integrity?: unknown; reportUrl?: unknown }

export type AttemptResult = {
  /** Null when the vendor sent no usable score. */
  score: number | null
  integrity: Integrity
  /** The task report: the evidence behind the badge. */
  reportUrl: string | null
  receivedAt: string
}

export type AttemptDecision = { byUserId: UserId; reason: string; at: string }

/** One attempt at a badge's task. */
export type BadgeAttempt = {
  badgeId: string
  developerUserId: UserId
  status: 'started' | 'in_review' | 'passed' | 'failed'
  /** The task and pass line when it started. Later edits to the badge don't change them. */
  taskId: string
  passScore: number
  startedAt: string
  result: AttemptResult | null
  /** Set when a staff member decided, rather than a clear pass. */
  decision: AttemptDecision | null
}

/** A badge in a developer's Skill Passport. */
export type BadgeCredential = {
  kind: 'badge'
  badgeId: string
  developerUserId: UserId
  issuedAt: string
  expiresAt: string
  /** Links to what backs it. Without one the badge is not shown. */
  evidence: readonly string[]
  /** When the developer was last reminded that it expires. */
  remindedAt: string | null
}

/** The job that reads the vendor's results. No other actor can record one, Scout included. */
export const RESULTS_JOB = 'assessment-results'

/**
 * A record after a write, with any extra fields (such as its database id) carried over:
 * a `Badge & { id: string; createdAt: string }` in gives the same type back.
 */
export type Saved<T extends R, R> = Omit<T, keyof R> & R

/** `draft` stands for the set of fields sent, and `badge` for the badge as it is now. */
export type BadgeField =
  keyof BadgeDetails | 'actor' | 'draft' | 'badge' | 'status' | 'outcome' | 'reason' | 'reportUrl'

/** What is wrong and how to fix it, in words the person can act on. */
export type BadgeProblem = { field: BadgeField; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: BadgeProblem[] }

/** The domain events to emit, through the outbox, with the write. */
export type BadgeEvent = {
  type:
    | 'badge.added'
    | 'badge.updated'
    | 'badge.retired'
    | 'badge.restored'
    | 'badge.task_started'
    | 'badge.task_completed'
    | 'badge.task_decided'
    | 'credential.issued'
    | 'credential.expiring'
  /** Not set for a new badge, which has no id yet. */
  badgeId?: string
  developerUserId?: UserId
  /** The status of the badge or the attempt after the write. */
  status?: BadgeStatus | BadgeAttempt['status']
}

const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000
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

const issuedMs = (credential: Pick<BadgeCredential, 'issuedAt'>) =>
  millis(credential.issuedAt, 'issuedAt')
const expiresMs = (credential: Pick<BadgeCredential, 'expiresAt'>) =>
  millis(credential.expiresAt, 'expiresAt')

const inUtc = (ms: number) => new Date(ms).toISOString()

/** `now` the way it is stored with a write. */
const stamp = (now: string) => inUtc(millis(now, 'now'))

/** "2027-03-03 09:00 UTC", rounded up to the minute so that it is never too early. */
function inWords(ms: number): string {
  const minute = Math.ceil(ms / MINUTE_MS) * MINUTE_MS
  return `${inUtc(minute).slice(0, 16).replace('T', ' ')} UTC`
}

/** The same day and time some months later. 29 February becomes the 28th, as in Postgres. */
function addMonths(ms: number, months: number): number {
  const date = new Date(ms)
  const day = date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth() + months)
  if (date.getUTCDate() !== day) date.setUTCDate(0)
  return date.getTime()
}

/** The fewest days in 12 months. */
const SHORTEST_BADGE_DAYS = 365

/**
 * Throws on settings that make no sense, rather than run the rules with them. A settings
 * page can call it before it saves.
 */
export function checkPolicy({ retryAfterDays, renewFromDays, remindAtDays }: BadgePolicy): void {
  const check = (days: number, name: string, max: number) => {
    if (Number.isSafeInteger(days) && days >= 1 && days <= max) return
    throw new RangeError(`${name} must be whole days from 1 to ${max}, got ${days}`)
  }
  // A badge can't be renewed the day it is issued, nor while its own attempt still counts.
  check(renewFromDays, 'renewFromDays', SHORTEST_BADGE_DAYS - 1)
  check(retryAfterDays, 'retryAfterDays', SHORTEST_BADGE_DAYS - renewFromDays)
  if (remindAtDays.length === 0) throw new RangeError('remindAtDays must name at least one day')
  for (const days of remindAtDays) check(days, 'remindAtDays', renewFromDays)
}

const refusal = (field: BadgeField, message: string): { ok: false; problems: BadgeProblem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

/** The staff member acting, or why they can't. Nobody on staff judges their own attempt. */
function checkStaff(actor: BadgeActor, message: string, takenBy?: UserId): RuleResult<UserId> {
  if (actor.role !== 'staff' || !isId('usr', actor.userId)) return refusal('actor', message)
  if (actor.userId === takenBy) {
    return refusal('actor', 'You took this task yourself. Another staff member decides.')
  }
  return { ok: true, value: actor.userId }
}

/** Invisible characters and halves of surrogate pairs: they arrive with copy and paste. */
const INVISIBLE = /[\p{Cf}\p{Cs}]|(?!\s)\p{Cc}/gu

/** One line without invisible characters, double spaces or spaces around it. */
const tidy = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/gu, ' ').trim()

/** What was typed, tidied. Empty when nothing was given; undefined when it is not text. */
function readLine(value: unknown): string | undefined {
  if (value === null || value === undefined) return ''
  return typeof value === 'string' ? tidy(value) : undefined
}

/** Text a person has to enter, of at most `max` characters. */
function required(
  text: string | undefined,
  field: BadgeField,
  max: number,
  ask: string,
): RuleResult<string> {
  if (!text) return refusal(field, ask)
  if (text.length > max) {
    return refusal(field, `Keep it to ${max} characters. It has ${text.length}.`)
  }
  return { ok: true, value: text }
}

/** Shown back to the person, so a long text is cut short. */
function shorten(text: string): string {
  const characters = Array.from(text)
  return characters.length > 40 ? `${characters.slice(0, 40).join('')}...` : text
}

/**
 * The same however the capitals and spaces of a tool are typed: "Claude  Code" and
 * "claude code". Another spelling, such as "claude-code", needs an alias.
 */
const toolKey = (name: string) => tidy(name.normalize('NFKC')).toLowerCase()

// --- The catalog ------------------------------------------------------------------

const DETAIL_FIELDS = ['name', 'aliases', 'taskId', 'passScore'] as const
const CATALOG_STAFF = 'Only NXGP staff can change the badge catalog.'

const keysOf = (badge: BadgeDetails) => [badge.name, ...(badge.aliases ?? [])].map(toolKey)

/** Whether the badge goes by this name, as its own or as an alias. */
const goesBy = (badge: BadgeDetails, name: string) => keysOf(badge).includes(toolKey(name))

/** The other names, tidied and without repeats; null when it is not a usable list. */
function readAliases(value: unknown, name: string): string[] | null {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value)) return null
  const aliases = new Map<string, string>()
  for (const item of value) {
    const alias = readLine(item)
    if (alias === undefined || alias.length > MAX_NAME_LENGTH) return null
    const key = toolKey(alias)
    if (key !== '' && key !== toolKey(name) && !aliases.has(key)) aliases.set(key, alias)
  }
  return aliases.size > MAX_ALIASES ? null : [...aliases.values()]
}

const isPassScore = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_SCORE

/** Checks every field against the rules and the other badges in the catalog. */
function readDetails(draft: BadgeDraft, others: readonly Badge[]): RuleResult<BadgeDetails> {
  const problems: BadgeProblem[] = []
  for (const [key, value] of Object.entries(draft)) {
    if (value === undefined || (DETAIL_FIELDS as readonly string[]).includes(key)) continue
    problems.push({ field: 'draft', message: `"${shorten(key)}" is not part of a badge.` })
  }

  const { passScore } = draft
  const name = required(
    readLine(draft.name),
    'name',
    MAX_NAME_LENGTH,
    'Enter the name of the tool.',
  )
  const aliases = readAliases(draft.aliases, name.ok ? name.value : '')
  const taskId = required(
    readLine(draft.taskId),
    'taskId',
    MAX_TASK_ID_LENGTH,
    "Enter the task's id at the assessment vendor.",
  )
  // With one name in two badges, a brief could count for the wrong one, retired or not.
  const clash = (field: 'name' | 'aliases', text: string) => {
    const other = others.find((badge) => goesBy(badge, text))
    if (!other) return
    const retired = other.status === 'retired' ? ' It is retired: bring it back instead.' : ''
    const message = `The badge "${other.name}" already covers "${text}".${retired}`
    problems.push({ field, message })
  }

  if (name.ok) clash('name', name.value)
  else problems.push(...name.problems)
  if (aliases) {
    for (const alias of aliases) clash('aliases', alias)
  } else {
    problems.push({
      field: 'aliases',
      message:
        `Enter the other names as a list of at most ${MAX_ALIASES}, ` +
        `each up to ${MAX_NAME_LENGTH} characters.`,
    })
  }
  if (taskId.ok) {
    const other = others.find((badge) => badge.taskId === taskId.value)
    if (other) {
      problems.push({
        field: 'taskId',
        message: `The badge "${other.name}" already uses this task.`,
      })
    }
  } else {
    problems.push(...taskId.problems)
  }
  if (!isPassScore(passScore)) {
    const message = `Enter the pass line as a whole number from 1 to ${MAX_SCORE}.`
    problems.push({ field: 'passScore', message })
  }

  if (problems.length > 0 || !name.ok || !aliases || !taskId.ok || !isPassScore(passScore)) {
    return { ok: false, problems }
  }
  return { ok: true, value: { name: name.value, aliases, taskId: taskId.value, passScore } }
}

/**
 * Checks a badge before staff add it. It is open for attempts at once. `catalog` is every
 * badge there is, the retired ones included.
 */
export function addBadge(
  draft: BadgeDraft,
  options: { actor: BadgeActor; catalog: readonly Badge[] },
): RuleResult<{ badge: NewBadge; event: BadgeEvent }> {
  const staff = checkStaff(options.actor, CATALOG_STAFF)
  if (!staff.ok) return staff
  const details = readDetails(draft ?? {}, options.catalog)
  if (!details.ok) return details
  const badge: NewBadge = { ...details.value, status: 'active' }
  return { ok: true, value: { badge, event: { type: 'badge.added', status: badge.status } } }
}

/**
 * Checks an edit to a badge. A field left out, or set to `undefined`, keeps its value. A
 * new task or pass line is for later attempts: one that has started keeps its own. A new
 * name shows at once for everyone who holds the badge, so rename one for a typo or a
 * rebrand only: another tool is another badge. `event` is null when nothing changed.
 */
export function editBadge<T extends Badge>(
  badge: T,
  changes: BadgeDraft,
  options: { actor: BadgeActor; catalog: readonly Badge[] },
): RuleResult<{ badge: Saved<T, Badge>; event: BadgeEvent | null }> {
  const staff = checkStaff(options.actor, CATALOG_STAFF)
  if (!staff.ok) return staff
  const given = Object.entries(changes ?? {}).filter(([, value]) => value !== undefined)
  const { name, taskId, passScore, status, id } = badge
  const aliases = badge.aliases ?? []
  const details = readDetails(
    { name, aliases, taskId, passScore, ...Object.fromEntries(given) },
    options.catalog.filter((other) => other.id !== id),
  )
  if (!details.ok) return details

  const { value } = details
  const changed = DETAIL_FIELDS.some(
    (field) =>
      JSON.stringify(value[field]) !== JSON.stringify(field === 'aliases' ? aliases : badge[field]),
  )
  const event: BadgeEvent = { type: 'badge.updated', badgeId: id, status }
  return {
    ok: true,
    value: { badge: { ...badge, ...value } as Saved<T, Badge>, event: changed ? event : null },
  }
}

/**
 * Retires a badge, or brings a retired one back. Retiring stops new attempts. One that
 * has started still counts, and people who hold the badge keep it until it expires.
 */
export function setBadgeStatus<T extends Badge>(
  badge: T,
  status: BadgeStatus,
  actor: BadgeActor,
): RuleResult<{ badge: Saved<T, Badge>; event: BadgeEvent }> {
  const staff = checkStaff(actor, CATALOG_STAFF)
  if (!staff.ok) return staff
  if (status !== 'active' && status !== 'retired') {
    return refusal('status', 'Choose whether the badge is active or retired.')
  }
  if (badge.status === status) return refusal('status', `This badge is already ${status}.`)
  const type = status === 'retired' ? 'badge.retired' : 'badge.restored'
  const updated = { ...badge, status } as Saved<T, Badge>
  return { ok: true, value: { badge: updated, event: { type, badgeId: badge.id, status } } }
}

// --- Credentials ------------------------------------------------------------------

/** When a badge can be renewed. The old one stays until it expires, whatever comes of it. */
export function renewableFrom(credential: BadgeCredential, policy: BadgePolicy): string {
  checkPolicy(policy)
  return inUtc(expiresMs(credential) - policy.renewFromDays * DAY_MS)
}

/**
 * The credentials that count now: issued, not expired, and with evidence behind them.
 * A developer who renewed early holds two for a while. Only the one that lasts longer
 * is returned, so there is at most one for each developer and badge.
 */
export function liveCredentials<T extends BadgeCredential>(
  credentials: readonly T[],
  now: string,
): T[] {
  const nowMs = millis(now, 'now')
  const live = new Map<string, T>()
  for (const credential of credentials) {
    const { badgeId, developerUserId, evidence } = credential
    if (issuedMs(credential) > nowMs || nowMs >= expiresMs(credential)) continue
    if (!(evidence ?? []).some((link) => link.trim() !== '')) continue
    const key = JSON.stringify([developerUserId, badgeId])
    const other = live.get(key)
    if (!other || expiresMs(credential) > expiresMs(other)) live.set(key, credential)
  }
  return [...live.values()]
}

// --- Taking a task ----------------------------------------------------------------

type StartOptions = {
  actor: BadgeActor
  /** Earlier attempts and credentials. Other people's and other badges' are ignored. */
  attempts: readonly BadgeAttempt[]
  credentials: readonly BadgeCredential[]
  now: string
  policy: BadgePolicy
}

/**
 * When the waiting period for a badge ends, or null when the developer never tried it. It
 * is the same whatever came of the last attempt, one that was never finished included:
 * otherwise a developer could look at the task, leave and start over.
 */
export function nextAttemptAt(
  badgeId: string,
  developerUserId: UserId,
  attempts: readonly BadgeAttempt[],
  policy: BadgePolicy,
): string | null {
  checkPolicy(policy)
  const starts = attempts
    .filter((a) => a.badgeId === badgeId && a.developerUserId === developerUserId)
    .map((a) => millis(a.startedAt, 'startedAt'))
  if (starts.length === 0) return null
  return inUtc(Math.max(...starts) + policy.retryAfterDays * DAY_MS)
}

/** What a developer sees of an attempt: its status and when they can try again. */
export type DeveloperAttemptView = {
  badgeId: string
  status: BadgeAttempt['status']
  startedAt: string
  /** When the waiting period for this badge ends: the same date whatever came of it. */
  nextAttemptAt: string
}

/**
 * An attempt as its developer may see it. The integrity result, the score and the reason
 * staff wrote are left out, so that no screen has to pick the safe fields by hand. Pass
 * the developer's latest attempt at the badge: the date to try again counts from it.
 */
export function developerView(attempt: BadgeAttempt, policy: BadgePolicy): DeveloperAttemptView {
  const { badgeId, status } = attempt
  checkPolicy(policy)
  const started = millis(attempt.startedAt, 'startedAt')
  const nextAttemptAt = inUtc(started + policy.retryAfterDays * DAY_MS)
  return { badgeId, status, startedAt: inUtc(started), nextAttemptAt }
}

/** The developer who can take the badge's task now, or why this person can't. */
function checkStart(badge: Badge, options: StartOptions): RuleResult<UserId> {
  const { actor, attempts, credentials, now, policy } = options
  const nowMs = millis(now, 'now')
  if (actor.role !== 'developer' || !isId('usr', actor.userId)) {
    return refusal('actor', 'Only a developer can take a badge task, for themself.')
  }
  const { userId, tier } = actor
  if (!(BADGE_TIERS as readonly unknown[]).includes(tier)) {
    const message = 'Badge tasks open once you pass the identity check and the skills screen.'
    return refusal('actor', message)
  }
  if (badge.status !== 'active') {
    return refusal('badge', 'This badge is retired, so its task is closed.')
  }
  const held = liveCredentials(credentials, now).find(
    (c) => c.badgeId === badge.id && c.developerUserId === userId,
  )
  const renewable = held ? Date.parse(renewableFrom(held, policy)) : nowMs
  const next = nextAttemptAt(badge.id, userId, attempts, policy)
  const waitEnds = next ? Date.parse(next) : nowMs
  if (nowMs < renewable || nowMs < waitEnds) {
    // Either can be the later one once the settings have changed.
    const from = inWords(Math.max(renewable, waitEnds))
    const message =
      nowMs < renewable
        ? `You hold this badge. You can renew it from ${from}.`
        : `You can try this badge again from ${from}.`
    return refusal('badge', message)
  }
  return { ok: true, value: userId }
}

/**
 * Checks whether a developer can take a badge's task now, for the first time, again
 * after the waiting period, or to renew the badge before it expires. The attempt starts
 * the waiting period, so don't keep one whose invite the vendor refused.
 */
export function startAttempt(
  badge: Badge,
  options: StartOptions,
): RuleResult<{ attempt: BadgeAttempt; event: BadgeEvent }> {
  const developer = checkStart(badge, options)
  if (!developer.ok) return developer
  const attempt: BadgeAttempt = {
    badgeId: badge.id,
    developerUserId: developer.value,
    status: 'started',
    taskId: badge.taskId,
    passScore: badge.passScore,
    startedAt: stamp(options.now),
    result: null,
    decision: null,
  }
  return { ok: true, value: { attempt, event: attemptEvent('badge.task_started', attempt) } }
}

const attemptEvent = (type: BadgeEvent['type'], attempt: BadgeAttempt): BadgeEvent => ({
  type,
  badgeId: attempt.badgeId,
  developerUserId: attempt.developerUserId,
  status: attempt.status,
})

/** Only an https link, as it is shown as one, and without a name or password in it. */
function readUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const { protocol, username, password, href } = new URL(value)
  if (protocol !== 'https:' || username !== '' || password !== '') return null
  return href.length <= MAX_URL_LENGTH ? href : null
}

const isScore = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= MAX_SCORE

/** A value the vendor did not send, or that makes no sense, never helps towards a pass. */
function readResult(result: VendorResult, receivedAt: string): AttemptResult {
  const { score, integrity, reportUrl } = result
  return {
    score: isScore(score) ? score : null,
    integrity: integrity === 'clean' || integrity === 'flagged' ? integrity : 'unknown',
    reportUrl: readUrl(reportUrl),
    receivedAt,
  }
}

/**
 * Why an attempt is not a clear pass, in words for Ops. Empty when it is one. Anything
 * missing or odd is a reason, so that nobody passes on a gap in the data.
 */
export function reviewReasons(attempt: Pick<BadgeAttempt, 'passScore' | 'result'>): string[] {
  const { passScore, result } = attempt
  if (!result) return ['There is no result yet.']
  const reasons: string[] = []
  if (!isScore(result.score)) reasons.push('The vendor sent no usable score.')
  else if (!isPassScore(passScore)) reasons.push('The attempt has no usable pass line.')
  else if (result.score < passScore) {
    reasons.push(`The score is ${result.score} and the pass line is ${passScore}.`)
  }
  if (result.integrity === 'flagged') {
    reasons.push('The vendor flagged the session. Look at it before drawing conclusions.')
  } else if (result.integrity !== 'clean') {
    reasons.push('The vendor gave no integrity result.')
  }
  if (!result.reportUrl) reasons.push('There is no link to the task report.')
  return reasons
}

type Outcome<T extends BadgeAttempt> = RuleResult<{
  attempt: Saved<T, BadgeAttempt>
  /** The badge to add to the Skill Passport, on a pass. */
  credential: BadgeCredential | null
  events: BadgeEvent[]
}>

/**
 * What to save after a result or a decision, `at` then. A pass has its `evidence` and
 * lasts 12 months from `at`, so a renewal counts from the new pass and not from the old
 * expiry: the days the old badge had left are not added.
 */
function finish<T extends BadgeAttempt>(
  attempt: Saved<T, BadgeAttempt>,
  type: BadgeEvent['type'],
  evidence: string | null,
  at: string,
): Outcome<T> {
  const events = [attemptEvent(type, attempt)]
  if (evidence === null) return { ok: true, value: { attempt, credential: null, events } }

  const { badgeId, developerUserId } = attempt
  const credential: BadgeCredential = {
    kind: 'badge',
    badgeId,
    developerUserId,
    issuedAt: at,
    expiresAt: inUtc(addMonths(Date.parse(at), BADGE_MONTHS)),
    evidence: [evidence],
    remindedAt: null,
  }
  events.push({ type: 'credential.issued', badgeId, developerUserId })
  return { ok: true, value: { attempt, credential, events } }
}

/**
 * Records the vendor's result for an attempt. A clear pass issues the badge. Anything else
 * goes to a staff member: see `reviewReasons`. No person types one in: staff who pass
 * someone do it in `decideAttempt`, with a reason.
 *
 * An attempt takes one result, so a repeated message from the vendor is refused and changes
 * nothing. Record it when the report is ready rather than when the test ends: without the
 * report it goes to staff.
 */
export function recordResult<T extends BadgeAttempt>(
  attempt: T,
  result: VendorResult,
  options: { actor: BadgeActor; now: string },
): Outcome<T> {
  const { actor, now } = options
  if (actor.role !== 'system' || actor.id !== RESULTS_JOB) {
    return refusal('actor', 'Only the job that reads the vendor can record a result.')
  }
  if (attempt.status !== 'started') return refusal('status', 'This attempt already has a result.')

  const at = stamp(now)
  const read = readResult(result ?? {}, at)
  const passed = reviewReasons({ passScore: attempt.passScore, result: read }).length === 0
  const status = passed ? 'passed' : 'in_review'
  const updated = { ...attempt, status, result: read } as Saved<T, BadgeAttempt>
  return finish<T>(updated, 'badge.task_completed', passed ? read.reportUrl : null, at)
}

const isOutcome = (value: unknown): value is 'passed' | 'failed' =>
  value === 'passed' || value === 'failed'

/** Text of several lines, without what the database can't store. Empty when nothing shows. */
function readReason(value: unknown): string {
  if (typeof value !== 'string' || tidy(value) === '') return ''
  return value
    .replaceAll('\0', '')
    .replace(/\p{Cs}/gu, '')
    .trim()
}

/**
 * Records what a staff member decided about an attempt that was not a clear pass, and why.
 * No automated process can, and nor can the developer, even when they are on staff. A
 * pass needs the task report behind it: `reportUrl` adds it when the vendor sent none.
 * A failed renewal takes nothing away: the badge stays until it expires.
 */
export function decideAttempt<T extends BadgeAttempt>(
  attempt: T,
  decision: { outcome?: unknown; reason?: unknown; reportUrl?: unknown },
  options: { actor: BadgeActor; now: string },
): Outcome<T> {
  const { actor, now } = options
  const { result } = attempt
  const message = 'Only NXGP staff can decide whether an attempt passed.'
  const staff = checkStaff(actor, message, attempt.developerUserId)
  if (!staff.ok) return staff
  if (!result) return refusal('status', 'This attempt has no result yet.')
  if (attempt.status !== 'in_review') return refusal('status', 'This attempt is already decided.')

  const { outcome, reason: given, reportUrl: added } = decision ?? {}
  const reason = required(readReason(given), 'reason', MAX_REASON_LENGTH, 'Say why you decided so.')
  const reportUrl = result.reportUrl || readUrl(added)
  const problems = reason.ok ? [] : [...reason.problems]
  if (!isOutcome(outcome)) {
    problems.unshift({ field: 'outcome', message: 'Choose whether the attempt passed or failed.' })
  }
  if (outcome === 'passed' && reportUrl === null) {
    const ask = 'Add the https link to the task report. A badge needs evidence behind it.'
    problems.push({ field: 'reportUrl', message: ask })
  }
  if (problems.length > 0 || !reason.ok || !isOutcome(outcome)) return { ok: false, problems }

  const at = stamp(now)
  const updated = {
    ...attempt,
    status: outcome,
    result: { ...result, reportUrl },
    decision: { byUserId: staff.value, reason: reason.value, at },
  } as Saved<T, BadgeAttempt>
  return finish<T>(updated, 'badge.task_decided', outcome === 'passed' ? reportUrl : null, at)
}

// --- Reminders --------------------------------------------------------------------

/**
 * The reminders to send now, with the credentials to save. One goes out when a reminder
 * day has passed since the last: after a gap, one covers every day that was missed. A
 * badge that was renewed or has expired gets none.
 *
 * `renewFrom` is when the developer can take the task again: now, or later when they tried
 * a short time ago. It is null for a retired badge, whose reminder should say that it ends.
 * It does not know their tier, which `startAttempt` checks.
 */
export function remindersDue<T extends BadgeCredential>(
  credentials: readonly T[],
  options: {
    catalog: readonly Badge[]
    attempts: readonly BadgeAttempt[]
    now: string
    policy: BadgePolicy
  },
): { credential: Saved<T, BadgeCredential>; renewFrom: string | null; event: BadgeEvent }[] {
  const { catalog, attempts, now, policy } = options
  checkPolicy(policy)
  const at = stamp(now)
  const nowMs = Date.parse(at)
  return liveCredentials(credentials, now).flatMap((credential) => {
    const { badgeId, developerUserId, remindedAt } = credential
    const last = remindedAt === null ? Number.NEGATIVE_INFINITY : millis(remindedAt, 'remindedAt')
    const due = policy.remindAtDays
      .map((days) => expiresMs(credential) - days * DAY_MS)
      .some((day) => day <= nowMs && day > last)
    if (!due) return []
    const isOpen = catalog.some((badge) => badge.id === badgeId && badge.status === 'active')
    const next = nextAttemptAt(badgeId, developerUserId, attempts, policy)
    return {
      credential: { ...credential, remindedAt: at } as Saved<T, BadgeCredential>,
      renewFrom: !isOpen ? null : next && Date.parse(next) > nowMs ? next : at,
      event: { type: 'credential.expiring', badgeId, developerUserId },
    }
  })
}

// --- Profile and search -----------------------------------------------------------

/** Text order that does not depend on the language of the server. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * A badge as the public sees it. The link to the report is left out: the developer
 * chooses who sees that (NXGP-34).
 */
export type ProfileBadge = { badgeId: string; name: string; issuedAt: string; expiresAt: string }

/**
 * The badges in a developer's Skill Passport, latest first. An expired one is gone, and
 * an attempt that failed or is being checked never shows. `catalog` is every badge there is,
 * since a retired badge shows until it expires.
 */
export function profileBadges(
  developerUserId: UserId,
  credentials: readonly BadgeCredential[],
  catalog: readonly Badge[],
  now: string,
): ProfileBadge[] {
  return liveCredentials(credentials, now)
    .filter((credential) => credential.developerUserId === developerUserId)
    .flatMap(({ badgeId, issuedAt, expiresAt }) => {
      const badge = catalog.find(({ id }) => id === badgeId)
      return badge ? { badgeId, name: badge.name, issuedAt, expiresAt } : []
    })
    .sort((a, b) => issuedMs(b) - issuedMs(a) || compareText(a.name, b.name))
}

export type BadgeFilter = { badgeId: string; name: string; developers: number }

/**
 * The badges search can filter by, with how many developers hold each, most held first.
 * One that nobody holds any more is not a filter. `liveCredentials` tells who holds it.
 * The caller must pass the credentials of listed developers only: clients don't see a
 * verified developer (spec §06).
 */
export function badgeFilters(
  credentials: readonly BadgeCredential[],
  catalog: readonly Badge[],
  now: string,
): BadgeFilter[] {
  const live = liveCredentials(credentials, now)
  return catalog
    .map(({ id, name }) => ({
      badgeId: id,
      name,
      developers: live.filter((credential) => credential.badgeId === id).length,
    }))
    .filter(({ developers }) => developers > 0)
    .sort((a, b) => b.developers - a.developers || compareText(a.name, b.name))
}

// --- What briefs ask for ----------------------------------------------------------

/** The tools a brief asks for, as the client picked or typed them. */
export type BriefTools = { briefId: string; track: string; tools: readonly string[] }

export type ToolDemand = {
  /** The badge's name, or the tool as the first brief spelled it, cut short when long. */
  tool: string
  /** Null for a tool without a badge: one staff may want to add. */
  badge: Badge | null
  briefs: number
}

/**
 * How many briefs ask for each tool, most asked first, for staff who are deciding which
 * badges to add. A brief counts once for a tool, however often it names it. A badge that
 * no brief asks for is not in the list. The caller picks the period by passing its briefs.
 */
export function toolDemand(briefs: readonly BriefTools[], catalog: readonly Badge[]): ToolDemand[] {
  const byKey = new Map(catalog.flatMap((badge) => keysOf(badge).map((key) => [key, badge])))
  const asked = new Map<string, { tool: string; badge: Badge | null; briefIds: Set<string> }>()
  for (const { briefId, tools } of briefs) {
    for (const tool of tools) {
      const key = toolKey(tool)
      if (key === '') continue
      const badge = byKey.get(key) ?? null
      const group = badge ? `badge ${badge.id}` : `tool ${key}`
      const row = asked.get(group) ?? {
        tool: badge ? badge.name : shorten(tidy(tool)),
        badge,
        briefIds: new Set<string>(),
      }
      row.briefIds.add(briefId)
      asked.set(group, row)
    }
  }
  return [...asked.values()]
    .map(({ tool, badge, briefIds }) => ({ tool, badge, briefs: briefIds.size }))
    .sort((a, b) => b.briefs - a.briefs || compareText(a.tool, b.tool))
}

export type BadgeSuggestion = { badgeId: string; name: string; briefs: number }

/**
 * The badges for Scout to suggest next, most asked for first: what briefs in the
 * developer's tracks ask for, that they don't hold and can start now. Scout words the
 * suggestion and cites the count. It starts nothing: the developer does.
 */
export function suggestBadges(
  options: StartOptions & {
    /** The developer's primary track, and their second if they have one. */
    tracks: readonly string[]
    briefs: readonly BriefTools[]
    catalog: readonly Badge[]
  },
): BadgeSuggestion[] {
  const { actor, tracks, briefs, catalog, credentials, now } = options
  if (actor.role !== 'developer') return []
  const held = new Set(
    liveCredentials(credentials, now)
      .filter((credential) => credential.developerUserId === actor.userId)
      .map((credential) => credential.badgeId),
  )
  return toolDemand(
    briefs.filter((brief) => tracks.includes(brief.track)),
    catalog,
  ).flatMap(({ badge, briefs: count }) =>
    badge && !held.has(badge.id) && checkStart(badge, options).ok
      ? { badgeId: badge.id, name: badge.name, briefs: count }
      : [],
  )
}
