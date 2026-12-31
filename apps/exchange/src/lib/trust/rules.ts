/**
 * Trust and safety rules (NXGP-49, spec §10 Trust and safety signals and §16 Sanctions and
 * fraud).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it ("2027-03-01T09:00:00+00:00").
 *
 * Every fraud signal becomes a case in one queue, with its severity, its subject and the
 * evidence it came from. Detectors read records and return signals; `openCase` turns a
 * signal into a case, or adds its evidence to the open case that already covers the same
 * subject, signal and item, so that one problem is one case. Opening a case changes nothing
 * for anyone. What happens to a person is decided by a named staff member, who gives a
 * reason that is recorded with their id and the time (EXCHANGE.md, "people decide"). An
 * automated process, Scout included, can open cases and write a draft summary that says it
 * is not a decision; it can never take an action. A signal passed to `openCase` comes from a
 * detector, never from a request: its severity and time set the queue's order.
 *
 * Suspending an account is recorded once. Every public surface asks the same question,
 * `isPublic`, so the profile leaves all of them together; search and matching ask
 * `showInSearchAndMatching`, which adds certification's own check. A suspension that can't be
 * read counts as suspended: unknown is not known to be public. Keep it where only trust and
 * safety staff can read it, and show the subject `subjectView`: who suspended them and why is
 * not theirs to see.
 *
 * Detectors that can't read what they are given return a problem rather than "nothing
 * found", so that a failed query is not mistaken for a clean account. Settings that make no
 * sense are caller bugs and throw `RangeError`; so is a call without its options object, which
 * throws a `TypeError`. Events carry ids only: no reasons, no message text, no evidence
 * details and never who reported a case.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec
 * §13). Read and save under one lock the open cases for a subject, and for a report also
 * lock on the reporter (in a fixed order), whose recent reports are counted across subjects:
 * a check made on an old copy can open two cases for one signal, act twice on one case or let
 * a reporter past the daily limit. Only trust and safety staff may read a case. Show a
 * reporter only the acknowledgement, never the case: what is decided about another person is
 * not shared. Check that a reporter can see the item before filing their report. Text people
 * write (reasons, notes, report details) is stored as written, without direction overrides:
 * escape it where it is shown, and in an export start a cell that begins with = + - or @ with
 * a quote.
 *
 * The rules trust what the caller reads from the database: the owner of a reported item and
 * who it is about, the listings an account owns, an account's standing, a reporter's recent
 * reports, the reviews that belong to a case, every account tied to the subject or to the
 * staff member acting, and the organizations of both. They can't check these, so the server
 * reads them itself and never takes them from the request. The actor comes from the session.
 * `staff` here means a member of trust and safety: the server checks that role before it calls
 * these rules. When an account is erased, keep its id where a case names it (clear only the
 * text it wrote), or the case can't be read and nobody can act on it.
 *
 * The two accounts of a colluding pair each get a case with the same reviews, so the database
 * has to make voiding a review idempotent: voiding it from the second case changes nothing.
 * A void is applied with the reviews module's `hideReview`, in the same transaction; a review
 * hidden already is skipped, not an error.
 *
 * Evidence stops at 100 pieces per signal and 500 per case; detectors keep the newest pieces,
 * so a case closed over old ones still sees new ones (a too-common device or payment method
 * names the holders made just before each one instead; see `detectLinkedAccounts`). A
 * signal that raises a case's severity still adds up to three pieces, those with different
 * notes first, so the reason shows. A case keeps its first `MAX_REPORTS_PER_CASE` reports
 * in full and counts the rest; the ids of the next `MAX_LISTED_REPORTERS` reporters are still
 * listed, so they can't decide the case or be counted twice. Past that the case can only be
 * acted on when the server passes every reporter in `everyReporterUserIds`.
 *
 * What is not found here: payment handles in messages (UPI ids, wallets, IBANs; the check is
 * the profile one, see `detectContactBeforeContract`), rings of three or more unlinked
 * accounts, one-way reviews, VPN logins whose country is not known, and reports from accounts
 * linked to each other, which all count toward escalating a report.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'
import { isInSearchAndMatching, type Standing } from '../certification/rules'
import { findContactDetails } from '../profiles/pre-checks'

export const SIGNAL_TYPES = [
  'identity_mismatch',
  'location_anomaly',
  'duplicate_account',
  'review_collusion',
  'contact_before_contract',
  'user_report',
] as const
export type SignalType = (typeof SIGNAL_TYPES)[number]

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]

/** What a case can point at as its evidence. Ids only, never the thing itself. */
export const EVIDENCE_KINDS = [
  'interview',
  'login',
  'account',
  'review',
  'message',
  'profile',
  'listing',
] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]

/** Things a case can be about, besides the account. */
export const ITEM_KINDS = ['profile', 'listing', 'review', 'message'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

/** What the report button can be put on. */
export const REPORTABLE_KINDS = ['profile', 'review', 'message'] as const
export type ReportableKind = (typeof REPORTABLE_KINDS)[number]

export const REPORT_REASONS = [
  'fake_or_misleading',
  'harassment',
  'off_platform_contact',
  'suspected_fraud',
  'impersonation',
  'other',
] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

/** What staff can do with a case. */
export const ACTIONS = [
  'request_reverification',
  'pause_listing',
  'suspend_account',
  'void_reviews',
  'close',
] as const
export type Action = (typeof ACTIONS)[number]

/** Every place a profile can show to the public. A suspended profile shows on none. */
export const PUBLIC_SURFACES = [
  'directory',
  'search',
  'matching',
  'profile_page',
  'shortlists',
  'listings',
  'sitemap',
] as const
export type PublicSurface = (typeof PUBLIC_SURFACES)[number]

export const MAX_REASON_LENGTH = 1000
export const MAX_DETAIL_LENGTH = 300
export const MAX_EVIDENCE_PER_SIGNAL = 100
/** What one case holds. Evidence past it is not added: the case already has plenty to act on. */
export const MAX_EVIDENCE_PER_CASE = 500
/** Reports one case keeps in full; later ones are counted. */
export const MAX_REPORTS_PER_CASE = 200
/** Reporters past the cap whose ids a case still lists, so they can be told apart. */
export const MAX_LISTED_REPORTERS = 2000
/** Closed cases a follow-up case lists, the last closed. */
export const MAX_PREVIOUS_CASES = 20
/** A reporter's note. */
export const MAX_REPORT_DETAILS_LENGTH = 1000
const MAX_REF_LENGTH = 200
const MAX_VOIDED_REVIEWS = 50

/** The label every Scout draft carries. */
export const SCOUT_LABEL = 'Scout draft, not a decision'

/** What a reporter is told, and the only thing they are told. */
export const REPORT_ACKNOWLEDGEMENT =
  'Thanks. We have received your report and our trust and safety team will look at it. ' +
  'We cannot share what is decided about another person.'

export type Evidence = { kind: EvidenceKind; ref: string; detail?: string }
export type Item = { kind: ItemKind; id: string }

/** What a detector finds. The severity is the detector's, and staff can see why. */
export type Signal = {
  type: SignalType
  subjectUserId: UserId
  item?: Item | null
  evidence: readonly Evidence[]
  severity: Severity
  detectedAt: string
}

export type Report = {
  reporterUserId: UserId
  reason: ReportReason
  details: string | null
  at: string
}

/** Who did what to a case, and why. Every action leaves one. */
export type CaseAction = {
  action: Action
  byUserId: UserId
  reason: string
  at: string
  listingId?: string
  reviewIds?: readonly string[]
}

export type ScoutNote = {
  label: typeof SCOUT_LABEL
  notADecision: true
  text: string
  playbookStep: string
  /**
   * What the draft was written from, in plain words ("interview record", "user reports"),
   * shown under it; empty when it had nothing, which the page shows as "Sources: none found".
   */
  sources: readonly string[]
  /** Who added it: the id of the job, or the staff member's user id. */
  by: string
  at: string
}

/** A Scout draft before it is added to a case. */
export type ScoutDraft = Omit<ScoutNote, 'at' | 'by'>

export type TrustCase = {
  id: string
  type: SignalType
  status: 'open' | 'closed'
  severity: Severity
  subjectUserId: UserId
  item: Item | null
  evidence: readonly Evidence[]
  reports: readonly Report[]
  openedAt: string
  updatedAt: string
  actions: readonly CaseAction[]
  scoutNotes: readonly ScoutNote[]
  closed: { byUserId: UserId; notes: string; at: string } | null
  /** The closed cases this one follows, for the same subject, signal and item: a repeat. */
  previousCaseIds?: readonly string[]
  /** Reports received after `MAX_REPORTS_PER_CASE` were kept: counted, not stored. */
  reportsNotKept?: number
  /**
   * Who sent those reports (ids only, at most `MAX_LISTED_REPORTERS`), to keep them from
   * deciding.
   */
  otherReporterUserIds?: readonly UserId[]
}

/** A case before it is saved: the database gives it its id. */
export type NewCase = Omit<TrustCase, 'id'>

/** A record after a write: any extra fields (such as its database id) carried over. */
export type Saved<T extends R, R> = Omit<T, keyof R> & R

/** Whether an account is suspended, by whom and why. */
export type AccountStanding = {
  userId: UserId
  suspended: { byUserId: UserId; reason: string; at: string } | null
}

export type TrustActor =
  | { role: 'staff'; userId: UserId }
  | { role: 'developer'; userId: UserId }
  | { role: 'client'; userId: UserId }
  /** An automated process, such as Scout or a scheduled job. */
  | { role: 'system'; id: string }

export type TrustField =
  | 'actor'
  | 'case'
  | 'cases'
  | 'signal'
  | 'evidence'
  | 'reason'
  | 'action'
  | 'listing'
  | 'reviews'
  | 'account'
  | 'item'
  | 'reporter'
  | 'details'
  | 'logins'
  | 'links'
  | 'note'
export type TrustProblem = { field: TrustField; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: TrustProblem[] }

/**
 * The domain events to emit, through the outbox, with the write. They carry ids only, and
 * never who reported a case, so a consumer such as notifications can't tell the subject.
 * Spec §15 names `trust.flagged` and `listing.suspended`: `trust.case_opened` is the
 * first, and `trust.account_suspended` is the second for a talent listing. A pause of a
 * talent listing is also `listing.paused` from certification, which the server emits when it
 * applies the pause there.
 */
export type TrustEvent = {
  type:
    | 'trust.case_opened'
    | 'trust.case_updated'
    | 'trust.report_received'
    | 'trust.reverification_requested'
    | 'trust.account_suspended'
    | 'trust.listing_paused'
    | 'trust.reviews_voided'
    | 'trust.case_closed'
    | 'trust.note_added'
  subjectUserId: UserId
  /** Not set for a case that is not saved yet. */
  caseId?: string
  signalType?: SignalType
  severity?: Severity
  listingId?: string
  reviewIds?: readonly string[]
}

// --- Small helpers ------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** How far apart two server clocks may be before a stored time counts as in the future. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000
/** No signal is older than the product: an earlier time is a broken row, not an old one. */
const EARLIEST_SIGNAL_MS = Date.UTC(2024, 0, 1)
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/

/** Whether the calendar has this day: `Date.parse` alone reads 2027-02-30 as 2 March. */
function isRealDay(day: string): boolean {
  const value = Date.parse(`${day}T00:00:00Z`)
  return !Number.isNaN(value) && new Date(value).toISOString().startsWith(day)
}

/** Milliseconds for a timestamp, or null when it is not one with a time zone. */
function parseTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const day = TIMESTAMP.exec(value)?.[1]
  if (!day || !isRealDay(day)) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** Milliseconds for `now`, which is the caller's own: a bad one is a bug, so it throws. */
function nowMillis(now: unknown): number {
  const ms = parseTime(now)
  if (ms === null) {
    throw new RangeError(
      `now must be an ISO timestamp string with a time zone, got ${
        typeof now === 'string' ? JSON.stringify(now) : `${typeof now}, not a string`
      }`,
    )
  }
  return ms
}

const stamp = (ms: number) => new Date(ms).toISOString()

/** A setting that has to be a whole number in a range: anything else is a caller bug. */
function checkWhole(value: unknown, name: string, min: number, max: number): void {
  if (Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max) return
  // Said plainly, and never by calling the value's own toString, which may throw.
  const got =
    typeof value === 'bigint'
      ? `${value}n`
      : Array.isArray(value)
        ? 'a list'
        : typeof value === 'object' && value !== null
          ? 'an object'
          : typeof value === 'function'
            ? 'a function'
            : String(value)
  throw new RangeError(`${name} must be a whole number from ${min} to ${max}, got ${got}`)
}

/** Plain text order, the same on every machine (no locale). */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const refusal = (field: TrustField, message: string): { ok: false; problems: TrustProblem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

/**
 * Characters that draw nothing: fillers, variation selectors, and code points that are
 * unassigned or for private use. A reason made of them says nothing.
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

/** Characters that change the direction text is shown in. */
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g

/** Text without what the database can't store. Empty when nothing shows. */
function readText(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.replaceAll('\0', '').replace(/\p{Cs}/gu, '')
  const shown = text.replace(BLANK_LOOKING, '')
  return /[^\s\p{Cc}\p{Cf}]/u.test(shown) ? text.trim() : ''
}

function requiredText(
  value: unknown,
  field: TrustField,
  max: number,
  ask: string,
): RuleResult<string> {
  // Direction overrides can make a log line read backwards, so they are dropped from what
  // people write; the text is otherwise kept as written.
  const text = readText(readText(value).replace(BIDI_CONTROLS, ''))
  if (text === '') return refusal(field, ask)
  if (text.length > max) {
    return refusal(field, `Keep it to ${max} characters. It has ${text.length}.`)
  }
  return { ok: true, value: text }
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value)

const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 }
const higher = (a: Severity, b: Severity): Severity =>
  SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b

/**
 * An id that isn't empty, isn't long, and holds no space, line break, tab or hidden
 * character: "rev_1" and "rev_1" with a zero-width space would otherwise be two items.
 */
function isRef(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_REF_LENGTH &&
    !/[\s\p{C}\p{Z}]/u.test(value)
  )
}

const sameItem = (a: Item | null | undefined, b: Item | null | undefined) =>
  !a || !b ? !a && !b : a.kind === b.kind && a.id === b.id

const evidenceKey = (e: Evidence | null | undefined) => `${e?.kind}\u0000${e?.ref}`

/** A stored list, or an empty one when the column is missing or broken. */
const isIdList = (value: unknown): value is UserId[] =>
  Array.isArray(value) && Array.from(value as unknown[]).every((u) => isId('usr', u))

const isOrgList = (value: unknown): value is OrganizationId[] =>
  Array.isArray(value) && Array.from(value as unknown[]).every((o) => isId('org', o))

/**
 * Whether a case counted reports from more people than it lists by id. Each id counts once,
 * and the subject's own id not at all, so a list padded with copies does not hide the rest.
 */
const hasUnlistedReporters = (c: TrustCase) =>
  (notKeptOf(c) ?? Infinity) >
  new Set(listOf<UserId>(c.otherReporterUserIds).filter((u) => u !== c.subjectUserId)).size

/**
 * Whether the server's list of reporters holds every reporter the case lists, and more: an
 * empty or partial list would let an unlisted reporter through.
 */
function listsEveryReporter(c: TrustCase, every: unknown): every is UserId[] {
  if (!isIdList(every)) return false
  // The subject never reports their own case, so their id doesn't count toward the rest.
  const all = new Set<string>(every.filter((u) => u !== c.subjectUserId))
  const known = new Set<string>(
    [
      ...listOf<Report>(c.reports).map((r) => r?.reporterUserId),
      ...listOf<UserId>(c.otherReporterUserIds),
    ].filter((u) => u !== c.subjectUserId),
  )
  return [...known].every((u) => all.has(u)) && all.size > known.size
}

const listOf = <T>(value: readonly T[] | null | undefined): readonly T[] =>
  Array.isArray(value) ? value : []

/** The rank of a severity, or null for anything else (`SEVERITY_RANK` is a plain object). */
const rankOf = (value: unknown): number | null =>
  isOneOf(SEVERITIES, value) ? SEVERITY_RANK[value] : null

/** Evidence made field by field, so nothing else slips in. */
function readEvidence(value: unknown): RuleResult<Evidence[]> {
  if (!Array.isArray(value) || value.length === 0) {
    return refusal('evidence', 'A case needs evidence: say what the signal was found in.')
  }
  if (value.length > MAX_EVIDENCE_PER_SIGNAL) {
    return refusal('evidence', `Attach at most ${MAX_EVIDENCE_PER_SIGNAL} pieces of evidence.`)
  }
  const seen = new Set<string>()
  const list: Evidence[] = []
  // `Array.from` fills holes, which a loop over `value` would skip.
  for (const raw of Array.from(value as unknown[])) {
    const e = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Evidence>
    if (!isOneOf(EVIDENCE_KINDS, e.kind) || !isRef(e.ref)) {
      return refusal('evidence', 'A piece of evidence needs a known kind and the id it points at.')
    }
    // Staff are kept out by the accounts a case names, so an account has to be a user id.
    if (e.kind === 'account' && !isId('usr', e.ref)) {
      return refusal('evidence', 'An account in the evidence needs a user id.')
    }
    let detail: string | undefined
    if (e.detail !== undefined && e.detail !== null) {
      detail = readText(e.detail)
      if (detail === '' || detail.length > MAX_DETAIL_LENGTH) {
        return refusal(
          'evidence',
          detail === ''
            ? 'An evidence note needs words in it, or leave it out.'
            : `Evidence notes run to ${MAX_DETAIL_LENGTH} characters.`,
        )
      }
    }
    const piece: Evidence = detail
      ? { kind: e.kind, ref: e.ref, detail }
      : { kind: e.kind, ref: e.ref }
    if (seen.has(evidenceKey(piece))) continue
    seen.add(evidenceKey(piece))
    list.push(piece)
  }
  return { ok: true, value: list }
}

function readItem(value: unknown): RuleResult<Item | null> {
  if (value === null || value === undefined) return { ok: true, value: null }
  const raw = value as Partial<Item>
  if (typeof value !== 'object' || !isOneOf(ITEM_KINDS, raw.kind) || !isRef(raw.id)) {
    return refusal('item', 'The item needs a known kind and its id.')
  }
  return { ok: true, value: { kind: raw.kind, id: raw.id } }
}

// --- Cases from signals ----------------------------------------------------------------

type ReadSignal = {
  type: SignalType
  subjectUserId: UserId
  item: Item | null
  evidence: Evidence[]
  severity: Severity
  detectedAtMs: number
}

function readSignal(signal: Signal, nowMs: number): RuleResult<ReadSignal> {
  const s = (typeof signal === 'object' && signal !== null ? signal : {}) as Partial<Signal>
  if (!isOneOf(SIGNAL_TYPES, s.type)) return refusal('signal', 'This is not a known signal.')
  if (!isOneOf(SEVERITIES, s.severity)) return refusal('signal', 'The signal has no severity.')
  if (!isId('usr', s.subjectUserId))
    return refusal('signal', 'Whose account this is about is unknown.')
  const detectedAtMs = parseTime(s.detectedAt)
  if (
    detectedAtMs === null ||
    detectedAtMs > nowMs + CLOCK_DRIFT_MS ||
    detectedAtMs < EARLIEST_SIGNAL_MS
  ) {
    return refusal('signal', 'When the signal was found could not be read, or is in the future.')
  }
  const item = readItem(s.item)
  if (!item.ok) return item
  const evidence = readEvidence(s.evidence)
  if (!evidence.ok) return evidence
  return {
    ok: true,
    value: {
      type: s.type,
      subjectUserId: s.subjectUserId,
      item: item.value,
      evidence: evidence.value,
      severity: s.severity,
      detectedAtMs,
    },
  }
}

/** The pieces a signal that raises a full case's severity may still add. */
const RAISE_ROOM = 3

/** The pieces with a note not seen before first, then the rest, each in their order. */
function oneOfEachNote(pieces: readonly Evidence[]): Evidence[] {
  const seen = new Set<string>()
  const first: Evidence[] = []
  const rest: Evidence[] = []
  for (const e of pieces) {
    const note = e.detail ?? ''
    if (seen.has(note)) rest.push(e)
    else {
      seen.add(note)
      first.push(e)
    }
  }
  return [...first, ...rest]
}

const REPORT_NOT_SAVED = 'Your report could not be saved. Please try again.'

const CASE_CLOSED = 'This case is closed.'
const STATUS_UNREADABLE = "This case's status could not be read. Close it with notes to fix it."

const BROKEN_CASE = 'The open case for this could not be read, so nothing was added to it.'

/** How many reports a case counted but did not keep: 0 when left out, null when unreadable. */
const notKeptOf = (c: TrustCase | undefined): number | null => {
  const n: unknown = c?.reportsNotKept
  if (n === undefined) return 0
  return Number.isSafeInteger(n) && (n as number) >= 0 ? (n as number) : null
}

/**
 * Whether an open case's lists can be added to. One that can't be read is refused rather
 * than rewritten, which would drop who reported it and who it names.
 */
const hasReadableLists = (open: TrustCase | undefined) =>
  !open ||
  (Array.isArray(open.evidence) &&
    Array.isArray(open.reports) &&
    (open.otherReporterUserIds === undefined || isIdList(open.otherReporterUserIds)) &&
    notKeptOf(open) !== null)

/** The closed cases for this subject, signal and item, the last closed last. */
function closedCases<T extends TrustCase>(
  cases: readonly T[],
  signal: Pick<ReadSignal, 'type' | 'subjectUserId' | 'item'>,
): T[] {
  const closedAt = (c: T) => parseTime(c.closed?.at) ?? -Infinity
  return cases
    .filter(
      (c) =>
        c?.status === 'closed' &&
        c.type === signal.type &&
        c.subjectUserId === signal.subjectUserId &&
        sameItem(c.item, signal.item),
    )
    .sort((a, b) => closedAt(a) - closedAt(b))
}

/** The open case that already covers this subject, signal and item. */
function findOpenCase<T extends TrustCase>(
  cases: readonly T[],
  signal: Pick<ReadSignal, 'type' | 'subjectUserId' | 'item'>,
): T | undefined {
  // Anything not known to be closed counts as open: an unreadable status must not open a twin.
  return cases.find(
    (c) =>
      c?.status !== 'closed' &&
      c?.type === signal.type &&
      c?.subjectUserId === signal.subjectUserId &&
      sameItem(c?.item, signal.item),
  )
}

export type CaseOutcome<T extends TrustCase> =
  | { outcome: 'created'; case: NewCase; event: TrustEvent }
  | { outcome: 'merged'; case: Saved<T, TrustCase>; event: TrustEvent }
  | { outcome: 'unchanged'; case: T; event: null }

/**
 * Shared by `openCase` and `fileReport`: places a signal in the queue. A signal for a
 * subject, type and item that already has an open case adds its evidence to that case, and
 * raises the severity if the signal's is higher. It never lowers it.
 */
function place<T extends TrustCase>(
  signal: ReadSignal,
  existing: readonly T[],
  nowMs: number,
  reports: readonly Report[] | null,
  escalateTo?: Severity,
  previousCaseIds: readonly string[] = [],
): CaseOutcome<T> {
  const open = findOpenCase(existing, signal)
  const severity = escalateTo ? higher(signal.severity, escalateTo) : signal.severity
  if (!open) {
    const at = stamp(nowMs)
    const created: NewCase = {
      type: signal.type,
      status: 'open',
      severity,
      subjectUserId: signal.subjectUserId,
      item: signal.item,
      evidence: signal.evidence,
      reports: reports ?? [],
      openedAt: stamp(signal.detectedAtMs),
      updatedAt: at,
      actions: [],
      scoutNotes: [],
      closed: null,
      ...(previousCaseIds.length > 0 ? { previousCaseIds: [...previousCaseIds] } : {}),
    }
    return {
      outcome: 'created',
      case: created,
      event: {
        type: 'trust.case_opened',
        subjectUserId: signal.subjectUserId,
        signalType: signal.type,
        severity,
      },
    }
  }
  const kept = [...listOf(open.evidence)]
  const at = new Map(kept.map((e, i) => [evidenceKey(e), i]))
  // A stored severity that can't be read is taken as the worst, never lowered to the signal's.
  const stored = rankOf(open.severity) === null ? 'critical' : open.severity
  const nextSeverity = higher(stored, severity)
  // A piece the case holds already takes the newer note from a signal at least as severe as
  // the case, so the note shows what the severity rests on ("unclear" becomes "mismatch").
  const newer = SEVERITY_RANK[severity] >= SEVERITY_RANK[stored]
  let renoted = false
  for (const e of signal.evidence) {
    const i = at.get(evidenceKey(e))
    if (i === undefined || !newer || !e.detail || kept[i]?.detail === e.detail) continue
    kept[i] = { ...kept[i], detail: e.detail }
    renoted = true
  }
  // A case that is full, or nearly, still takes from a signal that raises its severity one
  // piece for each different note, up to three, so the reason for the raise is on the case.
  const raised = nextSeverity !== open.severity
  const room = Math.max(0, MAX_EVIDENCE_PER_CASE - kept.length)
  const fresh = signal.evidence.filter((e) => !at.has(evidenceKey(e)))
  const added =
    raised && room < RAISE_ROOM ? oneOfEachNote(fresh).slice(0, RAISE_ROOM) : fresh.slice(0, room)
  if (
    added.length === 0 &&
    !renoted &&
    nextSeverity === open.severity &&
    // A report always adds itself, so only a signal (with no reports) can change nothing.
    reports === null
  ) {
    return { outcome: 'unchanged', case: open, event: null }
  }
  const merged = {
    ...open,
    evidence: [...kept, ...added],
    // A signal that is not a report keeps the reports the case already has.
    reports: reports ?? listOf(open.reports),
    severity: nextSeverity,
    updatedAt: stamp(nowMs),
  } as Saved<T, TrustCase>
  return {
    outcome: 'merged',
    case: merged,
    event: {
      type: 'trust.case_updated',
      caseId: open.id,
      subjectUserId: open.subjectUserId,
      signalType: open.type,
      severity: nextSeverity,
    },
  }
}

/**
 * Turns a signal into a case, with its evidence attached. A signal without evidence is
 * refused: a case no one can check is no use to staff. `existingCases` is every case for the
 * subject; if it could not be read, the signal is refused rather than risk a twin. A signal
 * whose evidence a closed case already holds, at no higher severity, opens nothing: staff
 * settled it. One with new evidence, or at a higher severity, opens a new case that carries the
 * whole signal (new pieces first) and names the closed cases it follows in `previousCaseIds`.
 * A new case has no id yet, so its `trust.case_opened` event has none either: the server adds
 * the id the database gives it before writing the event.
 */
export function openCase<T extends TrustCase>(
  signal: Signal,
  options: { existingCases: readonly T[] | null; now: string },
): RuleResult<CaseOutcome<T>> {
  const nowMs = nowMillis(options.now)
  const read = readSignal(signal, nowMs)
  if (!read.ok) return read
  if (read.value.type === 'user_report') {
    // A report comes from a person, through `fileReport`, which acknowledges and limits it.
    return refusal('signal', 'Reports are filed with fileReport, not opened as a signal.')
  }
  if (!Array.isArray(options.existingCases)) {
    return refusal('cases', 'The open cases could not be read, so no case was opened.')
  }
  const open = findOpenCase(options.existingCases, read.value)
  if (!hasReadableLists(open)) return refusal('case', BROKEN_CASE)
  if (open === undefined) {
    // Staff closed a case for this already: the same evidence again is not a new case. A
    // detector that reads every record each run would otherwise reopen what was settled.
    const settled = closedCases(options.existingCases, read.value)
    if (settled.length > 0) {
      const seen = new Set(settled.flatMap((c) => listOf<Evidence>(c.evidence).map(evidenceKey)))
      // A fold, not Math.max(...list), which fails on a very long list.
      const worst = settled.reduce(
        // A severity that can't be read counts as the lowest here, so it hides nothing.
        (top, c) => Math.max(top, rankOf(c.severity) ?? -1),
        -1,
      )
      const fresh = read.value.evidence.filter((e) => !seen.has(evidenceKey(e)))
      const worse = SEVERITY_RANK[read.value.severity] > worst
      if (fresh.length === 0 && !worse) {
        return {
          ok: true,
          value: { outcome: 'unchanged', case: settled[settled.length - 1] as T, event: null },
        }
      }
      // The new case carries the whole signal, new pieces first: the accounts it names keep
      // staff tied to them out, and the pieces that set the severity stay with it.
      const known = read.value.evidence.filter((e) => seen.has(evidenceKey(e)))
      const evidence = [...fresh, ...known]
      const previous = settled
        .map((c) => c.id)
        .filter((id) => typeof id === 'string' && id !== '')
        .slice(-MAX_PREVIOUS_CASES)
      return {
        ok: true,
        value: place(
          { ...read.value, evidence },
          options.existingCases,
          nowMs,
          null,
          undefined,
          previous,
        ),
      }
    }
  }
  return { ok: true, value: place(read.value, options.existingCases, nowMs, null) }
}

// --- The queue --------------------------------------------------------------------------

export type QueueEntry<T extends TrustCase> = { case: T; ageHours: number | null }

/**
 * The open cases, worst first and then oldest first. A case whose time can't be read is
 * still listed, as the oldest of its severity: a bad row must not drop out of the queue.
 */
export function queue<T extends TrustCase>(
  cases: readonly T[] | null,
  now: string,
): RuleResult<QueueEntry<T>[]> {
  const nowMs = nowMillis(now)
  // A list that could not be read is not an empty queue: staff would think all is clear.
  if (!Array.isArray(cases)) return refusal('cases', 'The cases could not be read.')
  const entries = cases
    // A row that is not a record at all can't be shown; any other row stays in the queue.
    .filter((c) => typeof c === 'object' && c !== null && c.status !== 'closed')
    .map((c) => {
      // A time in the future (a hand-edited row) is not trusted: it sorts as unreadable,
      // first, instead of sinking to the bottom.
      const at = parseTime(c.openedAt)
      const opened = at !== null && at <= nowMs + CLOCK_DRIFT_MS ? at : null
      return {
        case: c,
        opened,
        ageHours: opened === null ? null : Math.max(0, Math.floor((nowMs - opened) / HOUR_MS)),
      }
    })
  entries.sort(
    (a, b) =>
      // An unreadable severity sorts first: worst is assumed.
      (rankOf(b.case.severity) ?? 99) - (rankOf(a.case.severity) ?? 99) ||
      (a.opened ?? -Infinity) - (b.opened ?? -Infinity) ||
      (a.case.id < b.case.id ? -1 : a.case.id > b.case.id ? 1 : 0),
  )
  return { ok: true, value: entries.map(({ case: c, ageHours }) => ({ case: c, ageHours })) }
}

// --- Detectors ----------------------------------------------------------------------------

/** What a face check of a live interview found. Anything else reads as "unclear". */
export type FaceCheck = 'match' | 'mismatch' | 'unclear'

/**
 * A face that does not match the verified ID is a high signal. A check that could not be
 * made is not a mismatch but is not a pass either, so it goes to staff as a medium one.
 */
export function detectIdentityMismatch(input: {
  userId: UserId
  interviewId: string
  result: FaceCheck
  detectedAt: string
}): RuleResult<Signal | null> {
  const { userId, interviewId, result, detectedAt } = input
  if (!isId('usr', userId)) return refusal('signal', 'Whose interview this was is unknown.')
  if (!isRef(interviewId)) return refusal('signal', 'Which interview this was is unknown.')
  if (result === 'match') return { ok: true, value: null }
  return {
    ok: true,
    value: {
      type: 'identity_mismatch',
      subjectUserId: userId,
      item: null,
      evidence: [
        {
          kind: 'interview',
          ref: interviewId,
          detail:
            result === 'mismatch' ? 'face does not match the verified ID' : 'face check unclear',
        },
      ],
      severity: result === 'mismatch' ? 'high' : 'medium',
      detectedAt,
    },
  }
}

export type Login = {
  id: string
  at: string
  /** Two-letter country of the address, or null when it is not known. */
  country: string | null
  vpn: boolean
  remoteAccessTool: boolean
}

export type LocationPolicy = {
  /** How close together, in hours, logins through a VPN count as hopping. */
  hopWindowHours: number
  /** How many countries inside that window make it hopping. */
  hopMinCountries: number
}

export type LocationKind = 'remote_access_tool' | 'vpn_hopping' | 'country_mismatch'

function checkLocationPolicy(policy: LocationPolicy): void {
  checkWhole(policy?.hopWindowHours, 'hopWindowHours', 1, 24 * 14)
  checkWhole(policy?.hopMinCountries, 'hopMinCountries', 2, 20)
}

const COUNTRY = /^[A-Za-z]{2}$/

const LOCATION_ORDER: readonly LocationKind[] = [
  'remote_access_tool',
  'vpn_hopping',
  'country_mismatch',
]

const LOCATION_DETAIL: Record<LocationKind, string> = {
  remote_access_tool: 'remote-access tool in use',
  vpn_hopping: 'VPN logins from several countries in a short time',
  country_mismatch: 'address country differs from the declared country',
}

/**
 * Looks for what spec §10 lists under location: a remote-access tool, VPN hopping, and an
 * address country that differs from the declared one. A login through a VPN says nothing
 * about the country, so it counts only toward hopping. More than one kind, or a
 * remote-access tool, makes the signal high. Pass the logins of a recent window (such as
 * the last 30 days), not the whole history; evidence keeps the newest logins first.
 */
export function detectLocationAnomaly(input: {
  userId: UserId
  declaredCountry: string | null
  logins: readonly Login[] | null
  detectedAt: string
  policy: LocationPolicy
}): RuleResult<Signal | null> {
  checkLocationPolicy(input.policy)
  const { userId, declaredCountry, logins, detectedAt, policy } = input
  if (!isId('usr', userId)) return refusal('signal', 'Whose logins these are is unknown.')
  if (!Array.isArray(logins)) return refusal('logins', 'The logins could not be read.')
  // No declared country (null) means no mismatch can be judged; one left out, or there but
  // unreadable, is not the same, and is refused rather than read as "nothing found".
  if (
    declaredCountry !== null &&
    !(typeof declaredCountry === 'string' && COUNTRY.test(declaredCountry))
  ) {
    return refusal('signal', 'The declared country could not be read.')
  }
  const declared = declaredCountry ? declaredCountry.toUpperCase() : null

  const rows: { id: string; at: number; country: string | null; vpn: boolean; tool: boolean }[] = []
  const seenLogins = new Map<string, string>()
  for (const raw of Array.from(logins as unknown[])) {
    const l = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Login>
    const at = parseTime(l.at)
    const country =
      typeof l.country === 'string' && COUNTRY.test(l.country) ? l.country.toUpperCase() : null
    if (
      !isRef(l.id) ||
      at === null ||
      typeof l.vpn !== 'boolean' ||
      typeof l.remoteAccessTool !== 'boolean' ||
      (l.country !== null && country === null)
    ) {
      return refusal('logins', 'A login record could not be read.')
    }
    // The same login twice is one login; one id with two different records is a broken read.
    const record = `${at}|${country}|${l.vpn}|${l.remoteAccessTool}`
    const before = seenLogins.get(l.id)
    if (before !== undefined && before !== record) {
      return refusal('logins', 'A login record could not be read.')
    }
    if (before !== undefined) continue
    seenLogins.set(l.id, record)
    rows.push({ id: l.id, at, country, vpn: l.vpn, tool: l.remoteAccessTool })
  }

  const kinds = new Map<LocationKind, Set<string>>()
  const add = (kind: LocationKind, id: string) => {
    if (!kinds.has(kind)) kinds.set(kind, new Set())
    kinds.get(kind)?.add(id)
  }
  for (const r of rows) {
    if (r.tool) add('remote_access_tool', r.id)
    if (declared && !r.vpn && r.country && r.country !== declared) add('country_mismatch', r.id)
  }
  const hops = rows.filter((r) => r.vpn && r.country).sort((a, b) => a.at - b.at)
  const windowMs = policy.hopWindowHours * HOUR_MS
  // A window that starts at each login in turn. Both ends only move forward, and the count
  // of logins per country is kept as they do, so the work grows with the number of logins.
  const perCountry = new Map<string, number>()
  const enter = (r: (typeof hops)[number]) =>
    perCountry.set(r.country as string, (perCountry.get(r.country as string) ?? 0) + 1)
  const leave = (r: (typeof hops)[number]) => {
    const left = (perCountry.get(r.country as string) ?? 1) - 1
    if (left === 0) perCountry.delete(r.country as string)
    else perCountry.set(r.country as string, left)
  }
  let end = -1
  let flaggedTo = -1
  for (let i = 0; i < hops.length; i++) {
    if (i > 0) leave(hops[i - 1])
    // The window always takes its own first login, as that login is no time after itself.
    while (end + 1 < hops.length && hops[end + 1].at - hops[i].at <= windowMs) enter(hops[++end])
    if (perCountry.size >= policy.hopMinCountries) {
      // Every login in the window is part of it; the ones flagged already are not added again.
      for (let k = Math.max(i, flaggedTo + 1); k <= end; k++) add('vpn_hopping', hops[k].id)
      flaggedTo = end
    }
  }
  if (kinds.size === 0) return { ok: true, value: null }

  // Each login once, with every kind it shows. Taken in turn from each kind, so that the cap
  // keeps evidence of every kind that set the severity.
  const notes = new Map<string, string[]>()
  for (const [kind, ids] of kinds) {
    for (const id of ids) notes.set(id, [...(notes.get(id) ?? []), LOCATION_DETAIL[kind]])
  }
  // The kind that weighs most first: a remote-access tool, then hopping, then a mismatch.
  // Within a kind the newest logins come first, so the cap keeps what is new: a case closed
  // over old logins still sees a later anomaly as new evidence.
  const atOf = new Map(rows.map((r) => [r.id, r.at]))
  const newestFirst = (x: string, y: string) =>
    (atOf.get(y) ?? 0) - (atOf.get(x) ?? 0) || byText(y, x)
  const lists = LOCATION_ORDER.filter((kind) => kinds.has(kind)).map((kind) =>
    [...(kinds.get(kind) ?? [])].sort(newestFirst),
  )
  const order: string[] = []
  const placed = new Set<string>()
  for (let i = 0; order.length < notes.size; i++) {
    for (const ids of lists) {
      const id = ids[i]
      if (id !== undefined && !placed.has(id)) {
        placed.add(id)
        order.push(id)
      }
    }
  }
  const unique: Evidence[] = order.map((id) => ({
    kind: 'login',
    ref: id,
    detail: (notes.get(id) ?? []).join('; '),
  }))
  const severity: Severity = kinds.has('remote_access_tool') || kinds.size > 1 ? 'high' : 'medium'
  return {
    ok: true,
    value: {
      type: 'location_anomaly',
      subjectUserId: userId,
      item: null,
      evidence: unique.slice(0, MAX_EVIDENCE_PER_SIGNAL),
      severity,
      detectedAt,
    },
  }
}

/**
 * An amount or a reference with its number: a currency, or "budget", "price", "cost" or
 * "salary" (with ":", "=", "is" or "of" after it), before one number or one range ("USD
 * 15000-20000", "Budget: 15000-20000"); or "PO", "order", "invoice", "ref" or "ticket" (with
 * "no", "id" or "number" after it) before a reference ("PO #4500012345", "Order ID:
 * 1234567890"). One number, and a range only when no other group of digits follows it, so an
 * amount doesn't swallow a phone number written after it ("budget 1500 415 555 0134", "$500 -
 * 98765 43210"); a "#" alone is not a reference, as "phone # 415-555-0134" is how a number is
 * labelled. Every gap is at most one space, so no text makes it slow.
 */
const AMOUNT_OR_REFERENCE = new RegExp(
  [
    String.raw`(?:[$€£₹¥]|\b(?:usd|eur|gbp|inr|aud|cad|rs|budget|price|cost|salary)\b\.?(?:\s?[:=]|\s(?:is|of))?)\s?\d[\d,.]*(?:\s?[-–]\s?\d[\d,.]*(?![ .()/-]{0,3}\d))?`,
    String.raw`\b(?:po|order|invoice|inv|ref|reference|ticket)\b(?:\s?[#:.-])?\s?(?:(?:no|id|number)\.?:?\s?)?[a-z]{0,4}-?\d[\d-]*`,
  ].join('|'),
  'giu',
)

/**
 * The kinds of contact detail in a message. A phone number counts only if it is still
 * there with every amount and reference taken out: "PO #4500012345" is not a phone number,
 * but "ref 12, call 98765 43210" has one.
 */
function contactKinds(text: string): ReturnType<typeof findContactDetails> {
  const found = findContactDetails(text)
  if (!found.includes('phone')) return found
  return findContactDetails(text.replace(AMOUNT_OR_REFERENCE, ' ')).includes('phone')
    ? found
    : found.filter((k) => k !== 'phone')
}

/** How many of the sender's earlier messages are read with a new one. */
export const MAX_EARLIER_MESSAGES = 10
/** How much of the end of each earlier message, and the start of the new one, is read. */
export const SPLIT_EDGE = 200

/**
 * Contact details in a message sent before a contract. The message itself is never copied
 * into the case: the evidence is its id and the kinds found. `hasContract` has to be
 * exactly `true` to let the message pass, so that an unread contract state is flagged.
 *
 * A number split over messages ("my number +1 415", then "555 0134") is looked for in the
 * sender's earlier pre-contract messages in the thread read with this one, up to
 * `MAX_EARLIER_MESSAGES`, oldest first, the end of each (`SPLIT_EDGE`) with the start of this
 * one. Only what joining adds is flagged: details the earlier messages show on their own were
 * flagged when they were sent, so a plain reply after them finds nothing (and a second number
 * split the same way as an earlier one is missed). The latest messages needed to find it are
 * cited. Words between the pieces ("+1 415", "thanks", "555 0134") break the number, as in
 * one message, so such a number is missed. The people the message went to are named on the
 * case, so staff tied to them don't decide it; the server reads them, and `earlierMessages`,
 * from the database.
 *
 * Talk before a contract is full of budgets and references, so a number that only reads as
 * a phone number because of an amount ("USD 15000-20000") or a reference ("PO #4500012345",
 * "order 2027031501", "invoice INV-2027-000123") is not one (see `contactKinds`). A link
 * counts, a portfolio or code link too: any page can carry contact details, and the case is
 * low, for a person to judge. The other side of it: a number written as an amount or a
 * reference ("price 98765 43210") is missed, and some long numbers with other labels ("case
 * 1234567890", "15000-20000 USD") still read as a phone number, for that person to dismiss.
 *
 * This looks for common spellings only (see `findContactDetails`): payment handles such as
 * UPI ids, wallet addresses and IBANs are not among them, and neither is an email address
 * split over messages ("jane.doe", then "@gmail.com"), so nothing found is not proof that
 * nothing was shared.
 */
export function detectContactBeforeContract(input: {
  senderUserId: UserId
  messageId: string
  text: string
  hasContract: boolean
  /** Who the message went to: every member of the other side of the thread. */
  recipientUserIds: readonly UserId[]
  /** The sender's earlier pre-contract messages in the same thread, oldest first. */
  earlierMessages?: readonly { id: string; text: string }[]
  detectedAt: string
}): RuleResult<Signal | null> {
  const { senderUserId, messageId, text, hasContract, detectedAt } = input
  if (!isId('usr', senderUserId)) return refusal('signal', 'Who sent the message is unknown.')
  if (!isRef(messageId)) return refusal('signal', 'Which message this was is unknown.')
  if (typeof text !== 'string') return refusal('signal', 'The message could not be read.')
  const recipients = input.recipientUserIds
  if (
    !Array.isArray(recipients) ||
    !Array.from(recipients as unknown[]).every((u) => isId('usr', u))
  ) {
    return refusal('signal', 'Who the message went to could not be read.')
  }
  // Left out means none; null, as from a failed read, is not the same and is refused.
  const earlier = input.earlierMessages === undefined ? [] : input.earlierMessages
  if (
    !Array.isArray(earlier) ||
    !Array.from(earlier as unknown[]).every(
      (m) =>
        typeof m === 'object' &&
        m !== null &&
        isRef((m as { id?: unknown }).id) &&
        typeof (m as { text?: unknown }).text === 'string',
    )
  ) {
    return refusal('signal', 'The earlier messages could not be read.')
  }
  if (hasContract === true) return { ok: true, value: null }
  const own = contactKinds(text)
  let found = own
  let cited: string[] = [messageId]
  // The earlier messages, the latest `MAX_EARLIER_MESSAGES` of them, each once and never this
  // one (a server that reads them after saving it would pass it too). Only the end of each,
  // and the start of this one, can join into a split number, so only those are read.
  const window: { id: string; text: string }[] = []
  const seen = new Set<string>([messageId])
  for (let i = earlier.length - 1; i >= 0 && window.length < MAX_EARLIER_MESSAGES; i -= 1) {
    const m = earlier[i]
    if (seen.has(m.id)) continue
    seen.add(m.id)
    window.push({ id: m.id, text: m.text.slice(-SPLIT_EDGE) })
  }
  window.reverse()
  if (window.length > 0) {
    const head = text.slice(0, SPLIT_EDGE)
    const finds = (part: readonly { text: string }[]) =>
      contactKinds([...part.map((m) => m.text), head].join(' '))
    // Only what joining adds counts: details the earlier messages show on their own were
    // flagged when they were sent, and those in this one are found already.
    const before = new Set([...contactKinds(window.map((m) => m.text).join(' ')), ...own])
    const added = finds(window).filter((k) => !before.has(k))
    const hasAll = (part: readonly { text: string }[]) => {
      const got = new Set(finds(part))
      return added.every((k) => got.has(k))
    }
    if (added.length > 0) {
      // The fewest latest messages that, read with this one, still find it. A message with
      // no letter or digit holds no part of it and is not cited; any other stays, as leaving
      // it out could join pieces that were never next to each other.
      let from = window.length
      while (from > 0 && !hasAll(window.slice(from))) from -= 1
      const part = window.slice(from).filter((m) => /[\p{L}\p{N}]/u.test(m.text))
      found = [...own, ...added]
      cited = [...part.map((m) => m.id), messageId]
    }
  }
  if (found.length === 0) return { ok: true, value: null }
  const kinds = [...found].sort().join(', ')
  const across = cited.length > 1 ? 'found across messages' : 'found'
  const others = [...new Set(recipients)].filter((u) => u !== senderUserId).sort(byText)
  return {
    ok: true,
    value: {
      type: 'contact_before_contract',
      subjectUserId: senderUserId,
      // One case per sender, each message a piece of evidence, so repeats show together.
      item: null,
      evidence: [
        ...[...cited]
          .reverse()
          .map((id) => ({ kind: 'message' as const, ref: id, detail: `${across}: ${kinds}` })),
        ...others.map((u) => ({
          kind: 'account' as const,
          ref: u,
          detail: 'the message went to them',
        })),
      ].slice(0, MAX_EVIDENCE_PER_SIGNAL),
      severity: 'low',
      detectedAt,
    },
  }
}

export const LINK_KINDS = [
  'device',
  'payout_account',
  'identity_document',
  'payment_method',
] as const
export type LinkKind = (typeof LINK_KINDS)[number]

/** How staff read each kind in a case's evidence. */
const LINK_WORDS: Record<LinkKind, string> = {
  device: 'a device',
  payout_account: 'a payout account',
  identity_document: 'an identity document',
  payment_method: 'a payment method',
}
/** Kinds that one person rarely shares by chance. A shared device alone is weaker. */
const STRONG_LINKS: readonly LinkKind[] = ['payout_account', 'identity_document']

/**
 * One account's device, payout account, identity document or payment method. `value` is the
 * stored hash or token, with no spaces in it; a raw value (a browser's user agent) refuses
 * the whole call.
 */
export type AccountLink = { userId: UserId; kind: LinkKind; value: string }

export type LinkedGroup = { userIds: UserId[]; via: LinkKind[] }

/**
 * A device or payment method shared by more accounts than `MAX_ACCOUNTS_PER_LINK`: left out of
 * the groups, for staff to look at.
 */
export type CommonLink = { kind: LinkKind; value: string; accounts: number }

/**
 * The most accounts one device or payment method can tie together before it is taken as too
 * common (a shared office machine, a fingerprinting fault). Payout accounts and identity
 * documents have no such limit: many accounts on one of them is itself the signal.
 */
export const MAX_ACCOUNTS_PER_LINK = 50

/** How many other holders of a too-common value each holder's signal names. */
const COMMON_NAMED = 10

/**
 * Accounts that share a device, a payout account, an identity document or a payment
 * method, as groups of two or more. Links are followed all the way: if A shares with B and
 * B with C, all three are one group. A row that can't be read refuses the whole call, since
 * dropping it could hide a link. Each member gets a signal whose evidence names the others
 * it shares with and what they share, newest first, up to the evidence limit. A device or
 * payment method shared by more than `MAX_ACCOUNTS_PER_LINK` accounts is returned in
 * `tooCommon` and is not used to link anyone (a payout account or identity document always
 * is), but each of its holders still gets a low signal naming ten others, so it reaches the
 * queue: the ten made just before it (the first eleven name each other), so a new account
 * (the newest id) doesn't change what the others name or reopen their closed cases, while
 * one that leaves, or an older account that starts to use the value, changes only the ten
 * after it (up to twenty among the first eleven). The work
 * grows with the number of links, not with the square of a group's size; naming what each
 * partner shares checks an account's values once per partner, and there are at most 100
 * partners, so that part grows with the values an account holds, up to 100 times them.
 *
 * Every account in a group gets its own signal, so one document or payout account shared by
 * thousands of accounts opens thousands of cases. That is deliberate (each account is a
 * person staff decide about), but the caller may want to show such a group to staff as one.
 */
export function detectLinkedAccounts(
  links: readonly AccountLink[] | null,
  detectedAt: string,
): RuleResult<{ groups: LinkedGroup[]; signals: Signal[]; tooCommon: CommonLink[] }> {
  if (!Array.isArray(links)) return refusal('links', 'The account links could not be read.')
  const owners = new Map<string, Set<UserId>>()
  const kindOf = new Map<string, LinkKind>()
  for (const raw of Array.from(links as unknown[])) {
    const l = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<AccountLink>
    if (!isId('usr', l.userId) || !isOneOf(LINK_KINDS, l.kind) || !isRef(l.value)) {
      return refusal('links', 'An account link could not be read.')
    }
    const key = `${l.kind}\u0000${l.value}`
    kindOf.set(key, l.kind)
    if (!owners.has(key)) owners.set(key, new Set())
    owners.get(key)?.add(l.userId)
  }

  // A device or payment method that very many accounts share says little about any one of
  // them and would tie them all together, so it is reported, not used. A payout account or
  // identity document is used however many share it.
  const tooCommon: CommonLink[] = []
  // Values held by exactly the same accounts are one entry with several kinds, so accounts
  // that share many values are walked once, not once per value.
  const bySet = new Map<string, { kinds: Set<LinkKind>; users: UserId[] }>()
  for (const [key, users] of owners) {
    const kind = kindOf.get(key) as LinkKind
    const strong = STRONG_LINKS.includes(kind)
    if (!strong && users.size > MAX_ACCOUNTS_PER_LINK) {
      tooCommon.push({ kind, value: key.slice(kind.length + 1), accounts: users.size })
    } else if (users.size >= 2) {
      const sorted = [...users].sort(byText)
      const holders = sorted.join(' ')
      const entry = bySet.get(holders)
      if (entry) entry.kinds.add(kind)
      else bySet.set(holders, { kinds: new Set([kind]), users: sorted })
    }
  }
  const shared = [...bySet.values()]

  const parent = new Map<UserId, UserId>()
  const size = new Map<UserId, number>()
  const find = (u: UserId): UserId => {
    let root = u
    while ((parent.get(root) ?? root) !== root) root = parent.get(root) as UserId
    // Point every account on the way at the root, so the next walk is one step.
    let at = u
    while (at !== root) {
      const next = parent.get(at) as UserId
      parent.set(at, root)
      at = next
    }
    return root
  }
  /** Joins two groups, the smaller under the larger, so no walk grows long. */
  const join = (a: UserId, b: UserId) => {
    const [ra, rb] = [find(a), find(b)]
    if (ra === rb) return
    const [big, small] = (size.get(ra) ?? 1) >= (size.get(rb) ?? 1) ? [ra, rb] : [rb, ra]
    parent.set(small, big)
    size.set(big, (size.get(big) ?? 1) + (size.get(small) ?? 1))
  }
  /** For each account, the shared values it holds. */
  const valuesOf = new Map<
    UserId,
    { kinds: Set<LinkKind>; strong: boolean; users: UserId[]; set: Set<UserId> }[]
  >()
  for (const { kinds, users } of shared) {
    const strong = STRONG_LINKS.some((k) => kinds.has(k))
    const entry = { kinds, strong, users, set: new Set(users) }
    for (const u of users) {
      if (!parent.has(u)) parent.set(u, u)
      const list = valuesOf.get(u)
      if (list) list.push(entry)
      else valuesOf.set(u, [entry])
    }
    for (const u of users.slice(1)) join(u, users[0])
  }

  const members = new Map<UserId, UserId[]>()
  for (const u of parent.keys()) {
    const root = find(u)
    const list = members.get(root)
    if (list) list.push(u)
    else members.set(root, [u])
  }
  const viaOf = new Map<UserId, Set<LinkKind>>()
  for (const { kinds, users } of shared) {
    const root = find(users[0])
    if (!viaOf.has(root)) viaOf.set(root, new Set())
    for (const kind of kinds) viaOf.get(root)?.add(kind)
  }
  const groups: LinkedGroup[] = []
  const signals: Signal[] = []
  for (const [root, list] of members) {
    const userIds = [...list].sort(byText)
    const via = viaOf.get(root) ?? new Set<LinkKind>()
    groups.push({ userIds, via: LINK_KINDS.filter((k) => via.has(k)) })
    for (const a of userIds) {
      const values = valuesOf.get(a) ?? []
      // The accounts `a` shares with, newest first: ids are ULIDs, so the highest are the
      // newest, and a case closed over older partners still sees a new one as new evidence.
      // Each value's holders are sorted, so the newest 100 of them all are among the last 101
      // of each value (one may be `a`): no need to look further. Partners through a payout
      // account or identity document come first, as they are what makes the signal high. A
      // partner found only before the last 101 holders of a strong value has at least 100
      // newer strong partners, so it can't make the list and needn't be marked strong.
      const others = new Set<UserId>()
      const strong = new Set<UserId>()
      for (const { strong: isStrongKind, users } of values) {
        const start = Math.max(0, users.length - (MAX_EVIDENCE_PER_SIGNAL + 1))
        for (let i = users.length - 1; i >= start; i--) {
          const b = users[i]
          if (b === a) continue
          others.add(b)
          if (isStrongKind) strong.add(b)
        }
      }
      const evidence: Evidence[] = [...others]
        .sort((x, y) => Number(strong.has(y)) - Number(strong.has(x)) || byText(y, x))
        .slice(0, MAX_EVIDENCE_PER_SIGNAL)
        .map((b) => {
          const kinds = new Set<LinkKind>()
          for (const v of values) if (v.set.has(b)) for (const k of v.kinds) kinds.add(k)
          const shared = [...kinds].sort().map((k) => LINK_WORDS[k])
          return { kind: 'account', ref: b, detail: `shares ${shared.join(', ')}` }
        })
      signals.push({
        type: 'duplicate_account',
        subjectUserId: a,
        item: null,
        evidence,
        severity: values.some((v) => v.strong) ? 'high' : 'medium',
        detectedAt,
      })
    }
  }
  // A value too common to link anyone still reaches the queue: each holder gets a low
  // signal (or the note on the one it has), so an account farm can't hide by adding one
  // more account to a device. Each names the ten holders made just before it (ids are
  // ULIDs, so text order is the order they were made; the first eleven name each other): a
  // new account leaves what the others name as it was, so their closed cases stay closed,
  // and accounts made one after another, as a farm's are, name each other. The note gives
  // no count, so a new holder doesn't rewrite every open case; `tooCommon` has the count.
  const bySubject = new Map(signals.map((sig) => [sig.subjectUserId, sig]))
  // In a fixed order, not the order the rows came in: a holder on two such values keeps the
  // first one's note, and a query without ORDER BY must not change it from run to run.
  const common = [...owners]
    .filter(([key, users]) => {
      const kind = kindOf.get(key) as LinkKind
      return !STRONG_LINKS.includes(kind) && users.size > MAX_ACCOUNTS_PER_LINK
    })
    .sort(([a], [b]) => byText(a, b))
  for (const [key, users] of common) {
    const kind = kindOf.get(key) as LinkKind
    const holders = [...users].sort(byText)
    const what = kind === 'device' ? 'device' : 'payment method'
    const detail = `one of more than ${MAX_ACCOUNTS_PER_LINK} accounts sharing a ${what}`
    for (let i = 0; i < holders.length; i += 1) {
      const h = holders[i]
      // Ten at most for each holder: walking all of them would grow with the square.
      const near =
        i <= COMMON_NAMED
          ? holders.slice(0, COMMON_NAMED + 1).filter((o) => o !== h)
          : holders.slice(i - COMMON_NAMED, i)
      const pieces: Evidence[] = near.map((o) => ({ kind: 'account', ref: o, detail }))
      const own = bySubject.get(h)
      if (own) {
        const have = new Set(own.evidence.map(evidenceKey))
        const room = MAX_EVIDENCE_PER_SIGNAL - own.evidence.length
        const add = pieces.filter((e) => !have.has(evidenceKey(e))).slice(0, Math.max(0, room))
        own.evidence = [...own.evidence, ...add]
      } else {
        const sig: Signal = {
          type: 'duplicate_account',
          subjectUserId: h,
          item: null,
          evidence: pieces,
          severity: 'low',
          detectedAt,
        }
        bySubject.set(h, sig)
        signals.push(sig)
      }
    }
  }
  groups.sort((a, b) => byText(a.userIds[0], b.userIds[0]))
  signals.sort((a, b) => byText(a.subjectUserId, b.subjectUserId))
  tooCommon.sort((a, b) => byText(a.kind, b.kind) || byText(a.value, b.value))
  return { ok: true, value: { groups, signals, tooCommon } }
}

export type ReviewRecord = {
  reviewId: string
  engagementId: string
  authorUserId: UserId
  subjectUserId: UserId
}

export type CollusionPolicy = {
  /** Engagements in which a pair reviewed each other before it counts as a pattern. */
  minEngagements: number
}

/**
 * Two kinds of review collusion: a review written between accounts the same person holds
 * (high), and a pair where each reviewed the other in `minEngagements` or more engagements,
 * the same ones or not (medium). Reviewing each other once, for one engagement, is how
 * reviews work and is not a signal; a client and developer who honestly work together
 * again and again also review each other, so `minEngagements` is set high enough for that.
 * One-way reviews and rings of three or more unlinked accounts are not found here. Every
 * account in a flagged pair gets a signal with the other account and the reviews (newest
 * first) as evidence.
 */
export function detectReviewCollusion(input: {
  reviews: readonly ReviewRecord[] | null
  groups: readonly LinkedGroup[]
  detectedAt: string
  policy: CollusionPolicy
}): RuleResult<Signal[]> {
  const { reviews, groups, detectedAt, policy } = input
  checkWhole(policy?.minEngagements, 'minEngagements', 2, 50)
  if (!Array.isArray(reviews)) return refusal('reviews', 'The reviews could not be read.')
  if (!Array.isArray(groups)) return refusal('links', 'The linked accounts could not be read.')
  const groupOf = new Map<UserId, number>()
  for (const [i, g] of Array.from(groups as unknown[]).entries()) {
    const ids = (g as Partial<LinkedGroup> | null)?.userIds
    if (!Array.isArray(ids) || !Array.from(ids as unknown[]).every((u) => isId('usr', u))) {
      return refusal('links', 'A group of linked accounts could not be read.')
    }
    for (const u of ids) groupOf.set(u, i)
  }

  type Pair = { rows: ReviewRecord[]; self: boolean }
  const pairs = new Map<string, Pair>()
  for (const raw of Array.from(reviews as unknown[])) {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<ReviewRecord>
    if (
      !isRef(r.reviewId) ||
      !isRef(r.engagementId) ||
      !isId('usr', r.authorUserId) ||
      !isId('usr', r.subjectUserId)
    ) {
      return refusal('reviews', 'A review record could not be read.')
    }
    // Nobody reviews themself: such a row is broken data, and skipping it could hide why.
    if (r.authorUserId === r.subjectUserId) {
      return refusal('reviews', 'A review record could not be read.')
    }
    const [a, b] = [r.authorUserId, r.subjectUserId].sort(byText)
    const key = `${a}|${b}`
    const entry = pairs.get(key) ?? { rows: [], self: false }
    entry.rows.push(r as ReviewRecord)
    const ga = groupOf.get(a)
    entry.self = entry.self || (ga !== undefined && ga === groupOf.get(b))
    pairs.set(key, entry)
  }

  type Slot = {
    severity: Severity
    partners: Map<string, Evidence>
    reviews: Map<string, Evidence>
  }
  const perUser = new Map<UserId, Slot>()
  // Pairs of linked accounts first, so the evidence cap keeps what made a signal high, then
  // by pair, so the result does not depend on the order the rows came in.
  const ordered = [...pairs].sort(
    ([kx, x], [ky, y]) => Number(y.self) - Number(x.self) || byText(kx, ky),
  )
  for (const [key, entry] of ordered) {
    const [a, b] = key.split('|') as [UserId, UserId]
    // Each side counted on its own: A reviewing B in five engagements and B reviewing A in
    // five others is as reciprocal as both reviewing in the same five.
    const aToB = new Set(entry.rows.filter((r) => r.authorUserId === a).map((r) => r.engagementId))
    const bToA = new Set(entry.rows.filter((r) => r.authorUserId === b).map((r) => r.engagementId))
    const repeated = Math.min(aToB.size, bToA.size) >= policy.minEngagements
    if (!entry.self && !repeated) continue
    const severity: Severity = entry.self ? 'high' : 'medium'
    const why = entry.self ? 'between linked accounts' : 'the pair review each other repeatedly'
    // Reviews of engagements both reviewed come first, then the newest (ids are ULIDs), so
    // the cap keeps what is new and what makes the pair a signal.
    const both = (r: ReviewRecord) => aToB.has(r.engagementId) && bToA.has(r.engagementId)
    const rows = [...entry.rows].sort(
      (x, y) => Number(both(y)) - Number(both(x)) || byText(y.reviewId, x.reviewId),
    )
    for (const user of [a, b]) {
      const slot = perUser.get(user) ?? {
        severity,
        partners: new Map<string, Evidence>(),
        reviews: new Map<string, Evidence>(),
      }
      slot.severity = higher(slot.severity, severity)
      // The other account is named, so staff linked to it are kept out of the decision.
      const partner = user === a ? b : a
      slot.partners.set(partner, { kind: 'account', ref: partner, detail: why })
      for (const r of rows) {
        const e: Evidence = { kind: 'review', ref: r.reviewId, detail: why }
        slot.reviews.set(evidenceKey(e), e)
      }
      perUser.set(user, slot)
    }
  }
  const signals = [...perUser.entries()]
    .sort(([x], [y]) => byText(x, y))
    .map(([userId, slot]): Signal => ({
      type: 'review_collusion',
      subjectUserId: userId,
      item: null,
      // Up to half the evidence names partners, so reviews always have room.
      evidence: [
        ...[...slot.partners.values()].slice(0, MAX_EVIDENCE_PER_SIGNAL / 2),
        ...slot.reviews.values(),
        ...[...slot.partners.values()].slice(MAX_EVIDENCE_PER_SIGNAL / 2),
      ].slice(0, MAX_EVIDENCE_PER_SIGNAL),
      severity: slot.severity,
      detectedAt,
    }))
  return { ok: true, value: signals }
}

// --- Reports ------------------------------------------------------------------------------

export type ReportPolicy = {
  /** The most reports one person can send in 24 hours. */
  maxReportsPerDay: number
  /** How many different people reporting the same item makes the case high. */
  escalateAtReporters: number
}

function checkReportPolicy(policy: ReportPolicy): void {
  checkWhole(policy?.maxReportsPerDay, 'maxReportsPerDay', 1, 100)
  checkWhole(policy?.escalateAtReporters, 'escalateAtReporters', 1, 100)
}

export type Acknowledgement = {
  message: typeof REPORT_ACKNOWLEDGEMENT
  receivedAt: string
  item: Item
}

/** What a report did, with the case in the shape that says whether it has an id yet. */
export type ReportOutcome<T extends TrustCase> = (
  | { outcome: 'created'; case: NewCase; report: FiledReport }
  | { outcome: 'merged'; case: Saved<T, TrustCase>; report: FiledReport }
  | { outcome: 'duplicate'; case: T }
) & { acknowledgement: Acknowledgement; events: TrustEvent[] }

/**
 * The report as filed, whether the case keeps it in full or only counts it: the server saves
 * it to the reports table (which `reporterReportTimes` is read from) and to the audit log, so
 * a report past `MAX_REPORTS_PER_CASE` keeps its reason and words too.
 */
export type FiledReport = Report

/** What the server reads from the database for a report, never from the request. */
export type ReportFacts<T extends TrustCase> = {
  /** Who owns the item: the profile's developer, the review's author, the message's sender. */
  ownerUserId: UserId
  /**
   * Who else the item is about: the person a review is of, the person a message went to,
   * or null when there is no one person. Required for a review or a message, so it can't be
   * left out by mistake; leave it out for a profile. They are named on the case, so staff tied
   * to them don't decide it.
   */
  aboutUserId?: UserId | null
  /** Every case for the owner. */
  existingCases: readonly T[] | null
  /**
   * When this reporter sent each report in the last 24 hours or more, across every subject.
   * The caller reads it from all reports, not from `existingCases`, which only holds cases for
   * this subject.
   */
  reporterReportTimes: readonly string[] | null
}

/**
 * The report button on a profile, a review or a message. Every report reaches the queue and
 * the reporter gets an acknowledgement that says nothing about what is decided. Reports of
 * the same item go to one open case, and the same person reporting it twice adds nothing.
 * Nobody reports their own item, and one person can send only so many a day.
 */
export function fileReport<T extends TrustCase>(
  input: {
    /** The signed-in reporter, from the session. */
    reporterUserId: UserId
    item: { kind: ReportableKind; id: string }
    reason: ReportReason
    details?: unknown
    now: string
    policy: ReportPolicy
  },
  facts: ReportFacts<T>,
): RuleResult<ReportOutcome<T>> {
  checkReportPolicy(input.policy)
  const nowMs = nowMillis(input.now)
  const { reporterUserId, item, reason, policy } = input
  const { ownerUserId, existingCases } = facts ?? ({} as Partial<ReportFacts<T>>)
  const aboutGiven = facts?.aboutUserId
  const about = aboutGiven ?? null
  if (!isId('usr', reporterUserId)) return refusal('reporter', 'Sign in to send a report.')
  const raw = (typeof item === 'object' && item !== null ? item : {}) as Partial<typeof item>
  if (!isOneOf(REPORTABLE_KINDS, raw.kind) || !isRef(raw.id) || !isId('usr', ownerUserId)) {
    return refusal('item', 'What is being reported could not be read.')
  }
  const aboutMissing = raw.kind !== 'profile' && aboutGiven === undefined
  if (aboutMissing || (about !== null && (!isId('usr', about) || raw.kind === 'profile'))) {
    return refusal('item', 'Who the reported item is about could not be read.')
  }
  if (ownerUserId === reporterUserId) return refusal('item', 'You cannot report your own item.')
  if (!isOneOf(REPORT_REASONS, reason)) return refusal('reason', 'Choose what is wrong.')
  let details: string | null = null
  // A note left empty is no note: a blank text box is sent as an empty string.
  if (typeof input.details === 'string' ? readText(input.details) !== '' : input.details != null) {
    const text = requiredText(
      input.details,
      'details',
      MAX_REPORT_DETAILS_LENGTH,
      'Add a few words, or leave this out.',
    )
    if (!text.ok) return text
    details = text.value
  }
  // What the reporter sees when the server's data can't be read: it says nothing about cases.
  if (!Array.isArray(existingCases)) return refusal('cases', REPORT_NOT_SAVED)

  const reported: Item = { kind: raw.kind, id: raw.id }
  const acknowledgement: Acknowledgement = {
    message: REPORT_ACKNOWLEDGEMENT,
    receivedAt: stamp(nowMs),
    item: reported,
  }
  const signal: ReadSignal = {
    type: 'user_report',
    subjectUserId: ownerUserId,
    item: reported,
    evidence: [
      { kind: raw.kind, ref: raw.id },
      ...(about === null
        ? []
        : [
            {
              kind: 'account' as const,
              ref: about,
              detail:
                raw.kind === 'review' ? 'the review is about them' : 'the message went to them',
            },
          ]),
    ],
    severity: 'medium',
    detectedAtMs: nowMs,
  }
  const open = findOpenCase(existingCases, signal)
  if (!hasReadableLists(open)) return refusal('case', REPORT_NOT_SAVED)
  const before = listOf<Report>(open?.reports)
  const others = listOf<UserId>(open?.otherReporterUserIds)
  if (
    before.some((r: Report) => r?.reporterUserId === reporterUserId) ||
    others.includes(reporterUserId)
  ) {
    // Told it arrived, as before: a second tap is not an error.
    return {
      ok: true,
      value: { outcome: 'duplicate', case: open as T, acknowledgement, events: [] },
    }
  }
  if (!Array.isArray(facts.reporterReportTimes)) return refusal('reporter', REPORT_NOT_SAVED)
  let sent = 0
  for (const at of Array.from(facts.reporterReportTimes as unknown[])) {
    const ms = parseTime(at)
    if (ms === null) return refusal('reporter', REPORT_NOT_SAVED)
    if (nowMs - ms < DAY_MS) sent++
  }
  if (sent >= policy.maxReportsPerDay) {
    return refusal('reporter', 'You have sent a lot of reports today. Please try again later.')
  }

  const report: Report = { reporterUserId, reason, details, at: stamp(nowMs) }
  // A case keeps its first reports in full; after that a report is counted, not stored, so
  // the row does not grow for ever. It still reaches the queue and is acknowledged.
  const full = before.length >= MAX_REPORTS_PER_CASE
  const reports = full ? before : [...before, report]
  const notKept = (notKeptOf(open) ?? 0) + (full ? 1 : 0)
  const listed = full && others.length < MAX_LISTED_REPORTERS ? [...others, reporterUserId] : others
  const people =
    new Set(reports.map((r) => r?.reporterUserId).filter((u) => isId('usr', u))).size + notKept
  // A report of an item whose earlier case was closed points back to it.
  const previous =
    open === undefined
      ? closedCases(existingCases, signal)
          .map((c) => c.id)
          .filter((id) => typeof id === 'string' && id !== '')
          .slice(-MAX_PREVIOUS_CASES)
      : []
  const outcome = place(
    signal,
    existingCases,
    nowMs,
    reports,
    people >= policy.escalateAtReporters ? 'high' : undefined,
    previous,
  )
  const placed =
    full && outcome.outcome !== 'created'
      ? {
          ...outcome,
          outcome: 'merged' as const,
          case: {
            ...outcome.case,
            reportsNotKept: notKept,
            otherReporterUserIds: listed,
            updatedAt: stamp(nowMs),
          },
        }
      : outcome
  const received: TrustEvent = {
    type: 'trust.report_received',
    subjectUserId: ownerUserId,
    ...(open ? { caseId: open.id } : {}),
    signalType: 'user_report',
  }
  // A report always changes its case, so `place` always says how.
  const caseEvent: TrustEvent | null = placed.event
  return {
    ok: true,
    value: {
      // `place` pairs each outcome with its case, as `ReportOutcome` does.
      ...({ outcome: placed.outcome, case: placed.case } as Pick<
        ReportOutcome<T>,
        'outcome' | 'case'
      >),
      report,
      acknowledgement,
      events: [received, ...(caseEvent ? [caseEvent] : [])],
    } as ReportOutcome<T>,
  }
}

// --- What staff do ------------------------------------------------------------------------

/** What staff ask for: the parts that may come from the request. */
export type ActionRequest =
  | { action: 'request_reverification' }
  | { action: 'suspend_account' }
  | {
      action: 'pause_listing'
      /** A software listing the subject owns, or none for the subject's own talent listing. */
      listingId?: string | null
    }
  | { action: 'void_reviews'; reviewIds: readonly string[] }
  | { action: 'close' }

/** What the server reads from the database for an action, never from the request. */
export type CaseFacts = {
  /**
   * Every account linked to the staff member acting (by device, payout account, identity
   * document or payment method). Staff linked to the subject don't decide about it. Pass an
   * empty list when there are none; without the list, nobody can act.
   */
  actorLinkedUserIds: readonly UserId[]
  /**
   * Every account tied to the subject, read in full: its linked accounts, its review partners
   * and the people its reported items are about. A case's evidence names at most 100, so this
   * is what keeps out staff tied to one beyond them. Pass an empty list when there are none;
   * without the list, nobody can act.
   */
  subjectTiedUserIds: readonly UserId[]
  /**
   * Every account that reported the case, read in full. Needed only when the case counts more
   * reports than it lists (see `MAX_LISTED_REPORTERS`); without it nobody can act then. The
   * rules check that it holds every reporter the case names and at least one more; whether it
   * holds all the rest is the server's to get right, from its own records: nothing here can
   * tell, as a person who reports again past the listed ones is counted again.
   */
  everyReporterUserIds?: readonly UserId[]
  /** The subject's standing, for a suspension. */
  account?: AccountStanding
  /** The software listings the subject owns, for a pause. */
  ownedListingIds?: readonly string[]
  /** Which of those listings are paused already. */
  pausedListingIds?: readonly string[]
  /** The subject's own talent listing, from certification: for a pause with no listing id. */
  talentListing?: 'listed' | 'paused' | 'none'
  /** Reviews that belong to the case beyond its evidence, such as the rest of a large ring. */
  caseReviewIds?: readonly string[]
  /**
   * The organizations the staff member belongs to. Pass an empty list when there are none;
   * without the list, nobody can act.
   */
  actorOrgIds: readonly OrganizationId[]
  /**
   * The organizations the case is about, read in full: the subject's own, those of the people
   * who reported it, and the client organizations of the reviews, engagements and messages it
   * names. A staff member who belongs to one of them doesn't decide the case, whatever the
   * action: a colleague's case is not theirs to close. Pass an empty list when there are none;
   * without the list, nobody can act.
   */
  caseOrgIds: readonly OrganizationId[]
  /**
   * For voiding: the client organizations of the reviews to void, those beyond the case's
   * evidence included. Someone in a review's client organization does not void it, as the
   * reviews module does not let them hide it.
   */
  reviewClientOrgIds?: readonly OrganizationId[]
}

/** What the server reads for a staff member's Scout note: who they and the subject are tied to. */
export type NoteFacts = Pick<
  CaseFacts,
  | 'actorLinkedUserIds'
  | 'subjectTiedUserIds'
  | 'everyReporterUserIds'
  | 'actorOrgIds'
  | 'caseOrgIds'
>

/**
 * Whether a case has every part the rules read: its id, subject, type and lists. Closing
 * needs only the parts that say who the case names, so a case missing its log of actions or
 * its notes can still be closed and is not stuck in the queue.
 */
function isReadableCase(c: TrustCase, forClosing = false): boolean {
  return (
    typeof c === 'object' &&
    c !== null &&
    typeof c.id === 'string' &&
    c.id !== '' &&
    isId('usr', c.subjectUserId) &&
    isOneOf(SIGNAL_TYPES, c.type) &&
    Array.isArray(c.evidence) &&
    Array.isArray(c.reports) &&
    (forClosing || (Array.isArray(c.actions) && Array.isArray(c.scoutNotes)))
  )
}

/**
 * A named staff member with no tie to anyone the case names: its subject, the people who
 * reported it, and the accounts in its evidence. A tie is the staff member's own account or
 * any account linked to it, as the server read them. A report or a piece of evidence that
 * can't be read might name them, so nobody acts until it is repaired.
 */
function checkStaff(
  actor: TrustActor,
  c: TrustCase,
  facts: Partial<NoteFacts> | null | undefined,
): RuleResult<UserId> {
  const linked: unknown = facts?.actorLinkedUserIds
  const tied: unknown = facts?.subjectTiedUserIds
  const everyReporter: unknown = facts?.everyReporterUserIds
  const actorOrgs: unknown = facts?.actorOrgIds
  const caseOrgs: unknown = facts?.caseOrgIds
  if (actor?.role === 'system') {
    return refusal(
      'actor',
      "Scout and other automated jobs can't decide this. A named staff member does.",
    )
  }
  if (!actor || actor.role !== 'staff' || !isId('usr', actor.userId)) {
    return refusal('actor', 'Only trust and safety staff can act on a case.')
  }
  if (actor.userId === c.subjectUserId) {
    return refusal('actor', 'This case is about you. Another staff member decides.')
  }
  const others: unknown = c.otherReporterUserIds ?? []
  if (
    c.reports.some((r) => r?.reporterUserId === actor.userId) ||
    (Array.isArray(others) && others.includes(actor.userId))
  ) {
    return refusal('actor', 'You reported this. Another staff member decides.')
  }
  if (!Array.isArray(linked) || !Array.from(linked as unknown[]).every((u) => isId('usr', u))) {
    return refusal('actor', 'Who you are linked to could not be read, so you cannot act yet.')
  }
  if (!Array.isArray(tied) || !Array.from(tied as unknown[]).every((u) => isId('usr', u))) {
    return refusal('actor', 'Who this account is tied to could not be read, so nobody can act yet.')
  }
  if (!isOrgList(actorOrgs)) {
    return refusal(
      'actor',
      'Which organizations you belong to could not be read, so you cannot act yet.',
    )
  }
  if (!isOrgList(caseOrgs)) {
    return refusal(
      'actor',
      'Which organizations this case is about could not be read, so nobody can act yet.',
    )
  }
  const myOrgs = new Set<string>(actorOrgs)
  if (caseOrgs.some((o) => myOrgs.has(o))) {
    return refusal(
      'actor',
      'You belong to an organization this case is about. Another staff member decides.',
    )
  }
  // Reports counted past the ids a case lists: who sent them can't be seen from the case.
  const notKept = notKeptOf(c)
  const unreadable =
    notKept === null ||
    !isIdList(others) ||
    c.reports.some((r) => !isId('usr', r?.reporterUserId)) ||
    c.evidence.some(
      (e) =>
        typeof e !== 'object' || e === null || !isOneOf(EVIDENCE_KINDS, e.kind) || !isRef(e.ref),
    )
  if (unreadable) {
    return refusal(
      'case',
      'Part of this case could not be read, so who it names is unknown. Have it repaired first.',
    )
  }
  if (hasUnlistedReporters(c) && !listsEveryReporter(c, everyReporter)) {
    return refusal(
      'actor',
      'Some people who reported this are not listed, so nobody can act yet. Have the server list every reporter.',
    )
  }
  if (isIdList(everyReporter) && everyReporter.includes(actor.userId)) {
    return refusal('actor', 'You reported this. Another staff member decides.')
  }
  const mine = new Set<string>([actor.userId, ...(linked as UserId[])])
  const named = [
    c.subjectUserId,
    ...c.reports.map((r) => r.reporterUserId),
    ...c.evidence.filter((e) => e.kind === 'account').map((e) => e.ref),
    ...(tied as UserId[]),
    ...(others as UserId[]),
    ...(isIdList(everyReporter) ? everyReporter : []),
  ]
  if (named.some((u) => mine.has(u))) {
    return refusal('actor', 'Your account is linked to this case. Another staff member decides.')
  }
  return { ok: true, value: actor.userId }
}

const EVENT_FOR: Record<Action, TrustEvent['type']> = {
  request_reverification: 'trust.reverification_requested',
  suspend_account: 'trust.account_suspended',
  pause_listing: 'trust.listing_paused',
  void_reviews: 'trust.reviews_voided',
  close: 'trust.case_closed',
}

export type ActionResult<T extends TrustCase> = {
  case: Saved<T, TrustCase>
  /** What to write to the case's log and the audit log. */
  entry: CaseAction
  /**
   * Set for a suspension: save it where only trust and safety staff can read it (never on a
   * row the subject or their organization can read), and every public surface drops the
   * profile at once. Show the subject `subjectView`.
   */
  account?: AccountStanding
  event: TrustEvent
}

/**
 * An action on a case: request re-verification, pause a listing, suspend the account, void
 * reviews, or close it with notes. Only a named staff member can take one, and every one
 * is logged with who took it, when, and the reason (for closing, the notes). Nobody acts
 * on a case about themself or one they reported, and a closed case is closed for good.
 *
 * Pausing needs a listing the subject owns; voiding only takes reviews that are in the
 * case's evidence. What each does to the rest of the app is the caller's to apply from the
 * result: this records the decision.
 */
export function takeAction<T extends TrustCase>(
  trustCase: T,
  request: ActionRequest,
  options: { actor: TrustActor; reason: unknown; now: string; facts: CaseFacts },
): RuleResult<ActionResult<T>> {
  const nowMs = nowMillis(options.now)
  const facts = options.facts
  if (!isReadableCase(trustCase, request?.action === 'close')) {
    return refusal('case', 'This case could not be read.')
  }
  const staff = checkStaff(options.actor, trustCase, facts)
  if (!staff.ok) return staff
  if (trustCase.status === 'closed') return refusal('case', CASE_CLOSED)
  // A status that can't be read is neither open nor closed: closing it with notes repairs it.
  if (trustCase.status !== 'open' && request?.action !== 'close') {
    return refusal('case', STATUS_UNREADABLE)
  }
  if (!isOneOf(ACTIONS, request?.action)) return refusal('action', 'This is not a known action.')
  const reason = requiredText(
    options.reason,
    'reason',
    MAX_REASON_LENGTH,
    request.action === 'close' ? 'Add notes on what was found and why it is closed.' : 'Say why.',
  )
  if (!reason.ok) return reason

  const at = stamp(nowMs)
  const entry: CaseAction = {
    action: request.action,
    byUserId: staff.value,
    reason: reason.value,
    at,
  }
  const event: TrustEvent = {
    type: EVENT_FOR[request.action],
    caseId: trustCase.id,
    subjectUserId: trustCase.subjectUserId,
    signalType: trustCase.type,
  }
  let account: AccountStanding | undefined
  let closed = trustCase.closed ?? null

  if (request.action === 'suspend_account') {
    const a = facts.account
    if (!a) return refusal('account', 'Whether this account is suspended could not be read.')
    if (a.userId !== trustCase.subjectUserId) {
      return refusal('account', "The account to suspend isn't the one this case is about.")
    }
    if (a.suspended !== null) {
      // Only a recorded suspension is one; anything else is a state that can't be read.
      const known = typeof a.suspended === 'object' && isId('usr', a.suspended?.byUserId)
      return refusal(
        'account',
        known
          ? 'This account is already suspended.'
          : 'Whether this account is suspended could not be read.',
      )
    }
    account = { userId: a.userId, suspended: { byUserId: staff.value, reason: reason.value, at } }
  } else if (request.action === 'pause_listing') {
    const { listingId } = request
    if (listingId === undefined || listingId === null) {
      // The subject's own talent listing, which certification pauses: the server applies
      // `pauseListing` from certification with this, in the same transaction.
      if (facts.talentListing === 'paused') {
        return refusal('listing', 'This listing is paused already.')
      }
      if (!isOneOf(['listed', 'paused', 'none'] as const, facts.talentListing)) {
        return refusal('listing', 'Whether this account has a listing could not be read.')
      }
      if (facts.talentListing !== 'listed') {
        return refusal('listing', 'This account has no listing to pause.')
      }
    } else {
      const { ownedListingIds, pausedListingIds } = facts
      if (
        !isRef(listingId) ||
        !Array.isArray(ownedListingIds) ||
        !ownedListingIds.includes(listingId)
      ) {
        return refusal('listing', "That listing isn't one this account owns.")
      }
      if (!Array.isArray(pausedListingIds)) {
        return refusal('listing', 'Whether that listing is paused could not be read.')
      }
      if (pausedListingIds.includes(listingId)) {
        return refusal('listing', 'This listing is paused already.')
      }
      entry.listingId = listingId
      event.listingId = listingId
    }
  } else if (request.action === 'void_reviews') {
    const ids = request.reviewIds
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_VOIDED_REVIEWS) {
      return refusal('reviews', `Choose from 1 to ${MAX_VOIDED_REVIEWS} reviews to void.`)
    }
    const list = Array.from(ids as unknown[])
    const voided = new Set(
      trustCase.actions.flatMap((a) =>
        a?.action === 'void_reviews' && Array.isArray(a.reviewIds) ? a.reviewIds : [],
      ),
    )
    const extra = Array.isArray(facts.caseReviewIds) ? facts.caseReviewIds : []
    const inCase = new Set(
      [
        ...trustCase.evidence.filter((e) => e?.kind === 'review').map((e) => e.ref),
        ...extra,
      ].filter((id) => !voided.has(id)),
    )
    if (!list.every((id) => isRef(id) && inCase.has(id)) || new Set(list).size !== list.length) {
      return refusal(
        'reviews',
        'Only reviews in this case that are not voided yet, each once, can be voided.',
      )
    }
    const { actorOrgIds, reviewClientOrgIds } = facts
    if (!isOrgList(reviewClientOrgIds)) {
      return refusal('reviews', 'The organizations of these reviews could not be read.')
    }
    // `checkStaff` has read the staff member's organizations already.
    const mine = new Set<string>(actorOrgIds)
    if (reviewClientOrgIds.some((o) => mine.has(o))) {
      return refusal(
        'actor',
        'You belong to the client of one of these reviews. Another staff member decides.',
      )
    }
    entry.reviewIds = list as string[]
    event.reviewIds = list as string[]
  } else if (request.action === 'close') {
    closed = { byUserId: staff.value, notes: reason.value, at }
  }

  const updated = {
    ...trustCase,
    status: request.action === 'close' ? 'closed' : 'open',
    // A log that can't be read is left as it was, not rewritten: `entry` comes back on its
    // own, to be added when the log is repaired.
    actions: Array.isArray(trustCase.actions) ? [...trustCase.actions, entry] : trustCase.actions,
    updatedAt: at,
    closed,
  } as Saved<T, TrustCase>
  return { ok: true, value: { case: updated, entry, ...(account ? { account } : {}), event } }
}

// --- Public surfaces ----------------------------------------------------------------------

/**
 * Whether an account's profile may show to the public. Only an account known not to be
 * suspended does: a missing account, or a suspension that can't be read, hides it.
 */
export function isPublic(account: AccountStanding | null | undefined): boolean {
  return !!account && isId('usr', account.userId) && account.suspended === null
}

/** What the subject is told about their own standing. */
export const SUSPENDED_NOTICE = 'Your account is suspended. Contact NXGP support to find out more.'

/**
 * The subject's own view of their standing: whether they are suspended, never by whom or
 * why. An account that can't be read reads as suspended, as for `isPublic`.
 */
export function subjectView(account: AccountStanding | null | undefined): {
  suspended: boolean
  message: string | null
} {
  const suspended = !isPublic(account)
  return { suspended, message: suspended ? SUSPENDED_NOTICE : null }
}

/**
 * Whether a developer shows in search and matching: listed and current by certification
 * (`isInSearchAndMatching`), and not suspended. Fill matching's `inMatching` and search from
 * this, never from certification alone, which does not know about suspensions.
 */
export function showInSearchAndMatching(
  standing: Standing,
  account: AccountStanding | null | undefined,
  now: string,
): boolean {
  nowMillis(now)
  if (!isPublic(account) || account?.userId !== standing?.developerUserId) return false
  return isInSearchAndMatching(standing, now)
}

/** Whether the profile may show on one surface. Every surface asks `isPublic`. */
export function canShowOn(account: AccountStanding | null | undefined, surface: string): boolean {
  return isOneOf(PUBLIC_SURFACES, surface) && isPublic(account)
}

/** The surfaces a profile shows on: all of them, or none. */
export function visibleSurfaces(account: AccountStanding | null | undefined): PublicSurface[] {
  return PUBLIC_SURFACES.filter((surface) => canShowOn(account, surface))
}

/** Keeps the items whose account may show. Use it wherever a list of profiles is public. */
export function publicOnly<T>(
  items: readonly T[],
  accountOf: (item: T) => AccountStanding | null | undefined,
): T[] {
  return items.filter((item) => isPublic(accountOf(item)))
}

// --- Playbook and Scout -------------------------------------------------------------------

export type PlaybookEntry = {
  type: SignalType
  title: string
  /** What the signal looks like. */
  looksLike: string
  /** The actions staff usually take, most likely first. Staff still decide. */
  expectedActions: readonly Action[]
  steps: readonly string[]
}

/** Each signal and the response expected of staff (spec §10). */
export const PLAYBOOK: Record<SignalType, PlaybookEntry> = {
  identity_mismatch: {
    type: 'identity_mismatch',
    title: 'Identity mismatch',
    looksLike:
      'The face in a live interview does not match the verified ID, or could not be checked.',
    expectedActions: ['request_reverification', 'suspend_account', 'close'],
    steps: [
      'Open the interview record and compare it with the verified ID.',
      'Request re-verification before any new work.',
      'If they do not complete it, or the mismatch is confirmed, suspend the account with a reason.',
      'Close the case with notes.',
    ],
  },
  location_anomaly: {
    type: 'location_anomaly',
    title: 'Location anomaly',
    looksLike:
      'Remote-access tools, VPN hopping, or an address country that differs from the declared one.',
    expectedActions: ['pause_listing', 'request_reverification', 'close'],
    steps: [
      'Read the logins attached and check which kind of anomaly each shows.',
      'Pause the listing, so no client is affected while the case is open.',
      'Ask for a live re-check: request re-verification.',
      'Close the case with notes.',
    ],
  },
  duplicate_account: {
    type: 'duplicate_account',
    title: 'Duplicate or linked accounts',
    looksLike: 'Accounts that share a device, payout account, identity document or payment method.',
    expectedActions: ['request_reverification', 'suspend_account', 'close'],
    steps: [
      'Compare the linked accounts and what they share.',
      'A shared device alone can be innocent: ask the holder to explain.',
      'If they are one person, suspend the newer account, with a reason.',
      'Close the case with notes.',
    ],
  },
  review_collusion: {
    type: 'review_collusion',
    title: 'Review collusion',
    looksLike:
      'Reviews between linked accounts, or the same pair reviewing each other again and again.',
    expectedActions: ['void_reviews', 'suspend_account', 'close'],
    steps: [
      'Read the reviews attached and the engagements they belong to.',
      'Void the reviews that are not genuine.',
      'Warn both accounts, outside this tool. Suspend only an account confirmed to be part of it.',
      'Close the case with notes.',
    ],
  },
  contact_before_contract: {
    type: 'contact_before_contract',
    title: 'Contact details before a contract',
    looksLike: 'A message before a contract that shares contact details or a payment link.',
    expectedActions: ['pause_listing', 'close'],
    steps: [
      'Read the message and decide whether it was meant to avoid the platform.',
      'Warn the sender under the non-circumvention terms, outside this tool.',
      'If it is the second time (the case follows an earlier one), pause the listing.',
      'Close the case with notes.',
    ],
  },
  user_report: {
    type: 'user_report',
    title: 'Report from a user',
    looksLike: 'Someone used the report button on a profile, a review or a message.',
    expectedActions: ['void_reviews', 'request_reverification', 'close'],
    steps: [
      'Read what was reported and what the reporter said.',
      'Act on the item if it breaks the rules, or on the account if it is a pattern.',
      'Close the case with notes. The reporter is not told the outcome.',
    ],
  },
}

/** Acting on the item or the account, any way. */
const ANY_ACTION: readonly Action[] = [
  'request_reverification',
  'pause_listing',
  'suspend_account',
  'void_reviews',
]

/**
 * The actions that do each playbook step, or none for a step done by reading or by talking
 * outside the tool.
 */
const STEP_ACTIONS: Record<SignalType, readonly (readonly Action[])[]> = {
  identity_mismatch: [[], ['request_reverification'], ['suspend_account'], ['close']],
  location_anomaly: [[], ['pause_listing'], ['request_reverification'], ['close']],
  duplicate_account: [[], ['request_reverification'], ['suspend_account'], ['close']],
  review_collusion: [[], ['void_reviews'], ['suspend_account'], ['close']],
  contact_before_contract: [[], [], ['pause_listing'], ['close']],
  user_report: [[], ANY_ACTION, ['close']],
}

/**
 * The step after the furthest one staff have done: the first later step whose action is
 * not taken yet, or the last step. With nothing done yet, the first step.
 */
function nextStep(type: SignalType, actions: readonly CaseAction[]): number {
  const steps = STEP_ACTIONS[type]
  const taken = new Set(actions.map((a) => a?.action))
  if (taken.size === 0) return 0
  const isDone = (step: readonly Action[]) => step.some((a) => taken.has(a))
  const done = steps.reduce((last, step, i) => (isDone(step) ? i : last), 0)
  for (let i = done + 1; i < steps.length; i++) {
    if (!isDone(steps[i])) return i
  }
  return steps.length - 1
}

export function playbookFor(type: SignalType): PlaybookEntry {
  return PLAYBOOK[type]
}

/** The playbook, in the order of the signals. */
export function playbook(): PlaybookEntry[] {
  return SIGNAL_TYPES.map((type) => PLAYBOOK[type])
}

/**
 * Scout's draft of a case: what the evidence is and which playbook step comes next. It says
 * it is not a decision, and it can't be turned into one: it is text, not an action.
 */
/** How a Scout draft names each kind of evidence it was written from. */
const SOURCE_WORDS: Record<EvidenceKind, string> = {
  interview: 'interview record',
  login: 'login records',
  account: 'linked accounts',
  review: 'reviews',
  message: 'messages',
  profile: 'profile',
  listing: 'listing',
}

export function draftScoutSummary(c: TrustCase): ScoutDraft {
  // A case the queue lists but can't read still gets a draft, rather than stop the page.
  if (!isOneOf(SIGNAL_TYPES, c?.type)) {
    return {
      label: SCOUT_LABEL,
      notADecision: true,
      text: 'What kind of case this is could not be read. A staff member decides what to do.',
      playbookStep: 'Have the case repaired before acting on it.',
      sources: [],
    }
  }
  const entry = PLAYBOOK[c.type]
  const kinds = new Map<string, number>()
  for (const e of listOf(c.evidence)) {
    // A piece that can't be read is still counted, so staff see the case holds it.
    const kind = isOneOf(EVIDENCE_KINDS, e?.kind) ? e.kind : 'unreadable'
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
  }
  const counts = [...kinds].map(([k, n]) => `${n} ${k}`).join(', ')
  const reporters = new Set(
    listOf(c.reports)
      .map((r) => r?.reporterUserId)
      .filter((u) => isId('usr', u)),
  ).size
  // What the evidence says, in its own notes, a few of them.
  const notes = [
    ...new Set(
      listOf(c.evidence)
        .map((e) => e?.detail)
        .filter((d): d is string => typeof d === 'string' && d !== ''),
    ),
  ]
  const said = notes.length > 0 ? ` Notes: ${notes.slice(0, 3).join('; ')}.` : ''
  const next = nextStep(c.type, listOf(c.actions))
  const severity = rankOf(c.severity) === null ? 'unknown' : c.severity
  const people = reporters === 1 ? 'person' : 'people'
  const reported = reporters > 0 ? `; reported by ${reporters} ${people}` : ''
  const before = Array.isArray(c.previousCaseIds) ? c.previousCaseIds.length : 0
  const repeat =
    before > 0 ? `; it follows ${before} closed ${before === 1 ? 'case' : 'cases'}` : ''
  const sources = [
    ...EVIDENCE_KINDS.filter((k) => kinds.has(k)).map((k) => SOURCE_WORDS[k]),
    ...(reporters > 0 ? ['user reports'] : []),
    ...(before > 0 ? ['earlier closed cases'] : []),
  ]
  return {
    label: SCOUT_LABEL,
    notADecision: true,
    sources,
    text:
      `${entry.title}, ${severity} severity. Evidence: ${counts || 'none'}${reported}${repeat}.${said} ` +
      'A staff member decides what to do.',
    playbookStep: `Step ${next + 1} of ${entry.steps.length}: ${entry.steps[next]}`,
  }
}

/**
 * Adds Scout's draft to a case. Scout or staff can add one; it changes nothing but the
 * list of notes: not the status, not the severity and not the log of actions. Only a draft
 * from `draftScoutSummary` is accepted, so that a note can't claim to be a decision.
 */
export function recordScoutNote<T extends TrustCase>(
  trustCase: T,
  options: {
    actor: TrustActor
    note: ScoutDraft
    now: string
    /** Needed when a staff member adds the note; Scout needs none. */
    facts?: NoteFacts
  },
): RuleResult<{ case: Saved<T, TrustCase>; note: ScoutNote; event: TrustEvent }> {
  const nowMs = nowMillis(options.now)
  if (!isReadableCase(trustCase)) return refusal('case', 'This case could not be read.')
  const { actor, note } = options
  const allowed =
    (actor?.role === 'system' && isRef(actor.id)) ||
    (actor?.role === 'staff' && isId('usr', actor.userId))
  if (!allowed) return refusal('actor', 'Only Scout or trust and safety staff can add a note.')
  if (
    actor.role === 'staff' &&
    (actor.userId === trustCase.subjectUserId ||
      listOf<Report>(trustCase.reports).some((r) => r?.reporterUserId === actor.userId) ||
      listOf<UserId>(trustCase.otherReporterUserIds).includes(actor.userId))
  ) {
    return refusal(
      'actor',
      'This case is about you, or you reported it. Another staff member adds notes.',
    )
  }
  // Staff tied to the case, by a link, a tie or an organization, keep out of it, notes too.
  if (actor.role === 'staff') {
    const staff = checkStaff(actor, trustCase, options.facts)
    if (!staff.ok) return staff
  }
  if (trustCase.status !== 'open') {
    return refusal('case', trustCase.status === 'closed' ? CASE_CLOSED : STATUS_UNREADABLE)
  }
  const draft = draftScoutSummary(trustCase)
  if (note?.label !== SCOUT_LABEL || note.notADecision !== true) {
    return refusal('note', 'A note has to be a Scout draft that says it is not a decision.')
  }
  const sameSources =
    Array.isArray(note.sources) &&
    note.sources.length === draft.sources.length &&
    draft.sources.every((source, i) => note.sources[i] === source)
  if (note.text !== draft.text || note.playbookStep !== draft.playbookStep || !sameSources) {
    return refusal('note', 'The case changed since this draft. Draft it again.')
  }
  const last = trustCase.scoutNotes[trustCase.scoutNotes.length - 1]
  if (last?.text === draft.text && last?.playbookStep === draft.playbookStep) {
    return refusal('note', 'This draft is the same as the last note, so it is not added again.')
  }
  const saved: ScoutNote = {
    label: SCOUT_LABEL,
    notADecision: true,
    text: draft.text,
    playbookStep: draft.playbookStep,
    sources: draft.sources,
    by: actor.role === 'system' ? actor.id : (actor as { userId: UserId }).userId,
    at: stamp(nowMs),
  }
  const updated = {
    ...trustCase,
    scoutNotes: [...trustCase.scoutNotes, saved],
    updatedAt: saved.at,
  } as Saved<T, TrustCase>
  return {
    ok: true,
    value: {
      case: updated,
      note: saved,
      event: {
        type: 'trust.note_added',
        caseId: trustCase.id,
        subjectUserId: trustCase.subjectUserId,
        signalType: trustCase.type,
      },
    },
  }
}
