/**
 * Approval rules for hours and deliverables (NXGP-54, spec §11 How each engagement charges
 * and §14 Milestone and Timesheet).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it. A day, such as the start of a week, is `YYYY-MM-DD`.
 *
 * What it decides:
 * - an hourly developer's weekly timesheet and a fixed-price developer's milestone
 *   deliverable: who can submit them, and what a submission has to hold
 *   (`submitTimesheet`, `submitMilestone`);
 * - the client's answer: approve, or send it back with a reason (`approveTimesheet`,
 *   `queryTimesheet`, `approveMilestone`, `requestMilestoneChanges`). Only an owner or an
 *   approver of the client organization can answer;
 * - auto-approval when the client does not answer by the deadline, and the warnings that
 *   must reach both sides first (`warningsDue`, `recordWarning`, `autoApprovals`,
 *   `autoApprove`). Nothing is auto-approved that was not warned about, that the client
 *   queried, or that needs a person (hours over what was agreed, a cancelled engagement);
 * - what finance sees: the export of approved items for invoicing and paying outside the
 *   platform (`financeExport`), and marking an item invoiced or paid (`markInvoiced`,
 *   `markPaid`), which both sides then see (`viewItem`);
 * - the running totals for an engagement (`engagementTotals`).
 *
 * Disputes (NXGP-56) set an item `disputed`: from then on it gets no warning, is not
 * auto-approved and is not billed here; its ruling goes to finance from the dispute. A client
 * who flags an engagement as not a fit under Nx Assurance stops its auto-approvals.
 *
 * Nothing here takes, holds or moves money. The amount of an item is fixed when it is
 * submitted, so what the client approves is what is billed, even if the engagement's rate
 * changes later.
 *
 * Scout may check hours against commits and messages, check each acceptance criterion against
 * the deliverable, and draft a note. It never fills in hours, submits or approves anything
 * (EXCHANGE.md, "people decide"): only the developer submits, only the client approves, and
 * the only automated approval is the scheduled timer job, after the warnings.
 *
 * Data that was not read, such as a record that does not hold together, never counts as
 * approved or as billable: it fails closed, and the batch functions report the row in
 * `failures` without stopping the other rows.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec §13),
 * and read and save under one lock whatever a check depends on: a client's answer and the
 * auto-approval timer can both act on one item, and the export and marking as invoiced both
 * read the same rows.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'
import { MAX_HOURS_PER_WEEK, type EngagementStatus } from '../engagements/rules'

/**
 * A timesheet is made when it is submitted: a draft is not kept here. `disputed` belongs to
 * disputes (NXGP-56): it may follow a submission, a query or an approval.
 */
export const TIMESHEET_STATUSES = ['submitted', 'queried', 'approved', 'disputed'] as const
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number]

/**
 * A milestone's states are the spec's. `released` and `disputed` belong to payments and
 * disputes, and `changes_requested` is the state of a milestone the client sent back.
 */
export const MILESTONE_STATUSES = [
  'draft',
  'funded',
  'submitted',
  'changes_requested',
  'approved',
  'released',
  'disputed',
] as const
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number]

/** Roles in a client organization that can answer for it. The others can only look. */
export const CLIENT_ROLES = ['owner', 'approver', 'member', 'finance'] as const
export type ClientRole = (typeof CLIENT_ROLES)[number]
export const APPROVER_ROLES = ['owner', 'approver'] as const satisfies readonly ClientRole[]

/** The scheduled job that auto-approves and sends the warnings. Scout can't. */
export const APPROVAL_JOB = 'approval-timer'

export const MAX_NOTES_LENGTH = 2000
export const MAX_REASON_LENGTH = 1000
export const MAX_REFERENCE_LENGTH = 200
export const MAX_CRITERIA = 20
const MAX_TITLE_LENGTH = 200
const MAX_CRITERION_LENGTH = 500
const MAX_EVIDENCE_LENGTH = 1000
const MAX_SUMMARY_LENGTH = 2000
const MAX_CENTS = 2_147_483_647
const MAX_ROWS = 100_000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** How far apart two server clocks may be before a time counts as in the future. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000

export type Problem = { field: string; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

const fail = (field: string, message: string): { ok: false; problems: Problem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

// --- Settings -----------------------------------------------------------------------------

/**
 * A milestone the client has not answered is approved this many days after it was submitted,
 * so developers are not left waiting (spec §11, Milestone money flow).
 */
export const MILESTONE_AUTO_APPROVE_DAYS = 7

export type ApprovalSettings = {
  /** Hours after a week ends at which an unanswered timesheet is auto-approved. */
  timesheetDeadlineHours: number
  /** The fewest hours a client has after a timesheet is submitted, however late it is. */
  minReviewHours: number
  /** How many hours before auto-approval each warning goes out. */
  warnHoursBefore: number[]
  /** The last warning must have gone out at least this many hours before it fires. */
  minNoticeHours: number
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

/** The settings, which the caller passes: a bad one is a bug, so it throws. */
export function checkSettings(settings: ApprovalSettings): void {
  if (typeof settings !== 'object' || settings === null) {
    throw new RangeError('settings are required: the deadlines and the warnings')
  }
  const { timesheetDeadlineHours, minReviewHours } = settings
  const { warnHoursBefore, minNoticeHours } = settings
  if (!isWhole(timesheetDeadlineHours, 1, 336)) {
    throw new RangeError('timesheetDeadlineHours must be a whole number of hours from 1 to 336')
  }
  if (!isWhole(minReviewHours, 1, 336)) {
    throw new RangeError('minReviewHours must be a whole number of hours from 1 to 336')
  }
  if (
    !Array.isArray(warnHoursBefore) ||
    warnHoursBefore.length < 1 ||
    warnHoursBefore.length > 5 ||
    !warnHoursBefore.every((h) => isWhole(h, 1, 720)) ||
    new Set(warnHoursBefore).size !== warnHoursBefore.length
  ) {
    throw new RangeError('warnHoursBefore must list 1 to 5 different whole numbers of hours')
  }
  if (!isWhole(minNoticeHours, 1, Math.min(...warnHoursBefore))) {
    throw new RangeError('minNoticeHours must be at least 1 and no more than the shortest warning')
  }
  // A deadline can't come before the notice that has to go out first.
  if (
    minNoticeHours > timesheetDeadlineHours ||
    minNoticeHours > minReviewHours ||
    minNoticeHours > MILESTONE_AUTO_APPROVE_DAYS * 24
  ) {
    throw new RangeError(
      'minNoticeHours must be no more than the time a client has: the timesheet deadline hours, the minimum review hours and the milestone days',
    )
  }
}

// --- Reading values -----------------------------------------------------------------------

const ID = /^[A-Za-z0-9_-]{1,64}$/
const CURRENCY = /^[A-Z]{3}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/
const CONTROL = /[\p{Cc}\p{Cs}]/u
/**
 * Characters that make text read differently from how it is stored: every format character
 * (direction marks and overrides, zero-width characters, soft hyphens, tag characters, a byte
 * order mark) and the line and paragraph separators.
 */
const HIDDEN = /[\p{Cf}\u2028\u2029]/u
/** Hangul and Braille fillers and a musical null notehead: they draw nothing. */
const BLANK_LOOKING = /[\u115f\u1160\u2800\u3164\uffa0\u{1d159}]/gu
const SHOWS = /[\p{L}\p{N}\p{P}\p{S}]/u

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isId64 = (value: unknown): value is string => typeof value === 'string' && ID.test(value)

const isIn = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value)

/** A real day written as `YYYY-MM-DD`. */
function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

/** Milliseconds for a timestamp with a time zone, or null when it isn't one. */
function readTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const day = TIMESTAMP.exec(value)?.[1]
  if (!isDate(day)) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** `now`, which the caller takes from the server clock: a bad one is a bug, so it throws. */
function nowMillis(now: unknown): number {
  const ms = readTime(now)
  if (ms === null) {
    throw new RangeError(`now must be an ISO timestamp string with a time zone, got ${String(now)}`)
  }
  return ms
}

/** Whether two timestamps are the same moment, however each is written: `Z` or `+00:00`. */
const sameTime = (a: unknown, b: unknown): boolean => {
  const x = readTime(a)
  return x !== null && x === readTime(b)
}

/** A time that reads and is not in the future, or null. */
function pastTime(value: unknown, nowMs: number): number | null {
  const ms = readTime(value)
  return ms === null || ms > nowMs + CLOCK_DRIFT_MS ? null : ms
}

/** Line breaks as one character, whichever kind a form sent. */
const oneKindOfLineBreak = (text: string) => text.replace(/\r\n?/g, '\n')

/** Text a person wrote: something that shows, and nothing hidden. Line breaks are allowed. */
function textProblem(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return 'must be text.'
  const text = oneKindOfLineBreak(value)
  if (text.length > max) return `must be ${max} characters or fewer.`
  if (CONTROL.test(text.replace(/\n/g, '')) || HIDDEN.test(text)) {
    return 'holds characters that are hidden or that change how the text reads.'
  }
  if (!SHOWS.test(text.replace(BLANK_LOOKING, ''))) return 'is empty.'
  return null
}

/** Text with no line break, for a title or a reference. */
const oneLineProblem = (value: unknown, max: number): string | null =>
  textProblem(value, max) ??
  (typeof value === 'string' && /[\r\n]/.test(value) ? 'must be on one line.' : null)

/** Whether a note reads: what a developer writes with a timesheet, or Scout drafts for them. */
export function checkNote(text: unknown): Problem[] {
  const problem = textProblem(text, MAX_NOTES_LENGTH)
  return problem === null ? [] : [{ field: 'notes', message: `The notes ${problem}` }]
}

const DAY_OF_WEEK_MONDAY = 1

/** A day that is a Monday: weeks run Monday to Sunday. */
function isMonday(value: unknown): value is string {
  return isDate(value) && new Date(`${value}T00:00:00Z`).getUTCDay() === DAY_OF_WEEK_MONDAY
}

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)

// --- Records ------------------------------------------------------------------------------

export type EngagementType = 'hourly' | 'fixed' | 'retainer'

/** An engagement as approvals read it. Other fields of the row are ignored. */
export type ApprovalEngagement = {
  id: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  type: EngagementType
  status: EngagementStatus
  /** Whole cents: per hour for an hourly engagement. */
  rateCents: number
  currency: string
  /** Whole hours a week that were agreed. */
  hoursPerWeek: number
  /** YYYY-MM-DD */
  startDate: string
  /** YYYY-MM-DD, or null when it has no planned end. */
  plannedEndDate: string | null
  /**
   * When the client flagged it as not a fit under Nx Assurance (NXGP-56), or null. From then
   * on nothing on it is auto-approved: work not approved by then is not billed.
   */
  notAFitAt: string | null
}

/** Who and when. A reason is what the client wrote when sending an item back. */
export type Response = { at: string; by: UserId; reason: string }
export type Warning = { at: string; hoursBefore: number; forDueAt: string }
export type Approval = { at: string; by: UserId | null; auto: boolean }
/** Finance marking an item invoiced to the client or paid to the developer. */
export type FinanceMark = { at: string; by: UserId; reference: string | null }

type Common = {
  id: string
  engagementId: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  submittedAt: string | null
  submittedBy: UserId | null
  /** Warnings sent for the current deadline: cleared when the item is submitted again. */
  warnings: Warning[]
  response: Response | null
  approval: Approval | null
  invoice: FinanceMark | null
  payout: FinanceMark | null
}

export type Timesheet = Common & {
  kind: 'timesheet'
  status: TimesheetStatus
  /** The Monday the week starts. */
  weekStart: string
  /** In quarter hours. */
  hours: number
  notes: string
  /** The rate and amount when it was submitted, which is what the client approves. */
  rateCents: number
  amountCents: number
  currency: string
}

export type CriterionEvidence = { criterion: string; evidence: string }
export type Deliverable = { summary: string; criteria: CriterionEvidence[] }

export type Milestone = Common & {
  kind: 'milestone'
  status: MilestoneStatus
  title: string
  amountCents: number
  currency: string
  /** What the client agreed counts as done. */
  acceptance: string[]
  deliverable: Deliverable | null
}

export type ApprovalItem = Timesheet | Milestone

function readMark(value: unknown): FinanceMark | null | undefined {
  if (value === null) return null
  if (!isRecord(value) || readTime(value.at) === null || !isId('usr', value.by)) return undefined
  const { reference } = value
  if (
    reference !== null &&
    (typeof reference !== 'string' || oneLineProblem(reference, MAX_REFERENCE_LENGTH) !== null)
  ) {
    return undefined
  }
  return { at: value.at as string, by: value.by, reference: reference as string | null }
}

/** The fields every item shares, or null when any of them does not read. */
function readCommon(value: Record<string, unknown>): Common | null {
  const { id, engagementId, clientOrgId, developerUserId, submittedAt, submittedBy } = value
  if (!isId64(id) || !isId64(engagementId) || !isId('org', clientOrgId)) return null
  if (!isId('usr', developerUserId)) return null
  if ((submittedAt === null) !== (submittedBy === null)) return null
  if (submittedAt !== null && (readTime(submittedAt) === null || !isId('usr', submittedBy))) {
    return null
  }
  const { warnings, response, approval } = value
  if (!Array.isArray(warnings) || warnings.length > 5) return null
  const readWarnings: Warning[] = []
  for (const warning of warnings as unknown[]) {
    if (
      !isRecord(warning) ||
      readTime(warning.at) === null ||
      readTime(warning.forDueAt) === null ||
      !isWhole(warning.hoursBefore, 1, 720)
    ) {
      return null
    }
    readWarnings.push({
      at: warning.at as string,
      hoursBefore: warning.hoursBefore,
      forDueAt: warning.forDueAt as string,
    })
  }
  let readResponse: Response | null = null
  if (response !== null) {
    if (
      !isRecord(response) ||
      readTime(response.at) === null ||
      !isId('usr', response.by) ||
      textProblem(response.reason, MAX_REASON_LENGTH) !== null
    ) {
      return null
    }
    // The developer can't have answered for their own work.
    if (response.by === developerUserId) return null
    readResponse = { at: response.at as string, by: response.by, reason: response.reason as string }
  }
  let readApproval: Approval | null = null
  if (approval !== null) {
    if (
      !isRecord(approval) ||
      readTime(approval.at) === null ||
      typeof approval.auto !== 'boolean'
    ) {
      return null
    }
    // A person approved it, or the timer did: exactly one of the two.
    if (approval.auto ? approval.by !== null : !isId('usr', approval.by)) return null
    // Nor approved it.
    if (approval.by === developerUserId) return null
    readApproval = {
      at: approval.at as string,
      by: approval.by as UserId | null,
      auto: approval.auto,
    }
  }
  const invoice = readMark(value.invoice)
  const payout = readMark(value.payout)
  if (invoice === undefined || payout === undefined) return null
  return {
    id,
    engagementId,
    clientOrgId,
    developerUserId,
    submittedAt: submittedAt as string | null,
    submittedBy: submittedBy as UserId | null,
    warnings: readWarnings,
    response: readResponse,
    approval: readApproval,
    invoice,
    payout,
  }
}

/** Whether the parts of an item agree with its status. */
function holdsTogether(common: Common, status: string, submitted: readonly string[]): boolean {
  const wasSubmitted = submitted.includes(status)
  if (wasSubmitted !== (common.submittedAt !== null)) return false
  if ((status === 'approved') !== (common.approval !== null)) return false
  if (common.invoice !== null || common.payout !== null) {
    if (common.approval === null) return false
    const approvedAt = readTime(common.approval.at) as number
    for (const mark of [common.invoice, common.payout]) {
      if (mark !== null && (readTime(mark.at) as number) < approvedAt) return false
    }
  }
  return true
}

/** A timesheet as approvals read it, or null when any part of it does not read. */
export function readTimesheet(value: unknown): Timesheet | null {
  if (!isRecord(value) || value.kind !== 'timesheet') return null
  const common = readCommon(value)
  if (common === null) return null
  const { status, weekStart, hours, notes, rateCents, amountCents, currency } = value
  if (!isIn(TIMESHEET_STATUSES, status) || !isMonday(weekStart)) return null
  if (typeof hours !== 'number' || !(hours > 0 && hours <= MAX_HOURS_PER_WEEK)) return null
  if (!Number.isInteger(hours * 4)) return null
  if (textProblem(notes, MAX_NOTES_LENGTH) !== null) return null
  if (!isWhole(rateCents, 1, MAX_CENTS) || !isWhole(amountCents, 1, MAX_CENTS)) return null
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return null
  if (amountCents !== hourlyAmount(hours, rateCents)) return null
  if (status === 'disputed') {
    // As for a milestone: a dispute is about something submitted, before or after an approval.
    const asIf = common.approval === null ? 'submitted' : 'approved'
    if (!holdsTogether(common, asIf, ['submitted', 'queried', 'approved'])) return null
  } else {
    if (!holdsTogether(common, status, ['submitted', 'queried', 'approved'])) return null
    if ((status === 'queried') !== (common.response !== null)) return null
  }
  return {
    ...common,
    kind: 'timesheet',
    status,
    weekStart,
    hours,
    notes: notes as string,
    rateCents,
    amountCents,
    currency,
  }
}

function readDeliverable(value: unknown, acceptance: readonly string[]): Deliverable | null {
  if (!isRecord(value) || textProblem(value.summary, MAX_SUMMARY_LENGTH) !== null) return null
  const { criteria } = value
  if (!Array.isArray(criteria) || criteria.length !== acceptance.length) return null
  const read: CriterionEvidence[] = []
  for (const [i, entry] of (criteria as unknown[]).entries()) {
    if (
      !isRecord(entry) ||
      entry.criterion !== acceptance[i] ||
      textProblem(entry.evidence, MAX_EVIDENCE_LENGTH) !== null
    ) {
      return null
    }
    read.push({ criterion: entry.criterion as string, evidence: entry.evidence as string })
  }
  return { summary: value.summary as string, criteria: read }
}

/** A milestone as approvals read it, or null when any part of it does not read. */
export function readMilestone(value: unknown): Milestone | null {
  if (!isRecord(value) || value.kind !== 'milestone') return null
  const common = readCommon(value)
  if (common === null) return null
  const { status, title, amountCents, currency, acceptance, deliverable } = value
  if (!isIn(MILESTONE_STATUSES, status) || oneLineProblem(title, MAX_TITLE_LENGTH) !== null) {
    return null
  }
  if (!isWhole(amountCents, 1, MAX_CENTS)) return null
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return null
  if (!Array.isArray(acceptance) || acceptance.length < 1 || acceptance.length > MAX_CRITERIA) {
    return null
  }
  for (const criterion of acceptance as unknown[]) {
    if (oneLineProblem(criterion, MAX_CRITERION_LENGTH) !== null) return null
  }
  const criteria = acceptance as string[]
  if (new Set(criteria).size !== criteria.length) return null
  // A deliverable goes with every state after the first submission, and only those.
  const delivered = status !== 'draft' && status !== 'funded'
  if (delivered !== (deliverable !== null)) return null
  const readD = deliverable === null ? null : readDeliverable(deliverable, criteria)
  if (deliverable !== null && readD === null) return null
  // `released` and `disputed` come after an approval, or after a dispute of one.
  const afterApproval = status === 'approved' || status === 'released'
  if (afterApproval !== (common.approval !== null) && status !== 'disputed') return null
  if (status === 'disputed') {
    // A dispute is about something submitted, and may come before or after an approval.
    const asIf = common.approval === null ? 'submitted' : 'approved'
    if (!holdsTogether(common, asIf, ['submitted', 'approved'])) return null
  } else if (
    !holdsTogether(common, status === 'released' ? 'approved' : status, [
      'submitted',
      'changes_requested',
      'approved',
    ])
  ) {
    return null
  }
  if ((status === 'changes_requested') !== (common.response !== null) && status !== 'disputed') {
    return null
  }
  return {
    ...common,
    kind: 'milestone',
    status,
    title: title as string,
    amountCents,
    currency,
    acceptance: [...criteria],
    deliverable: readD,
  }
}

/** An engagement as approvals read it, or null when any part of it does not read. */
export function readEngagement(value: unknown): ApprovalEngagement | null {
  if (!isRecord(value) || !isId64(value.id) || !isId('org', value.clientOrgId)) return null
  if (!isId('usr', value.developerUserId)) return null
  const { type, status, rateCents, currency, hoursPerWeek, startDate, plannedEndDate } = value
  if (!isIn(['hourly', 'fixed', 'retainer'] as const, type)) return null
  if (!isIn(['proposed', 'active', 'paused', 'completed', 'cancelled'] as const, status)) {
    return null
  }
  if (!isWhole(rateCents, 1, MAX_CENTS) || !isWhole(hoursPerWeek, 1, MAX_HOURS_PER_WEEK)) {
    return null
  }
  if (typeof currency !== 'string' || !CURRENCY.test(currency) || !isDate(startDate)) return null
  if (plannedEndDate !== null && (!isDate(plannedEndDate) || plannedEndDate < startDate)) {
    return null
  }
  // Left out is not the same as null: a row read without it might hide a claim.
  const { notAFitAt } = value
  if (notAFitAt !== null && readTime(notAFitAt) === null) return null
  return {
    id: value.id,
    clientOrgId: value.clientOrgId,
    developerUserId: value.developerUserId,
    type,
    status,
    rateCents,
    currency,
    hoursPerWeek,
    startDate,
    plannedEndDate: plannedEndDate as string | null,
    notAFitAt: notAFitAt as string | null,
  }
}

/**
 * The amount for hours at a rate, in whole cents. Hours come in quarters, so a part of a cent
 * can come up: it is rounded to the nearest cent, half up.
 */
function hourlyAmount(hours: number, rateCents: number): number {
  return Math.floor((2 * hours * 4 * rateCents + 4) / 8)
}

// --- Who is acting ------------------------------------------------------------------------

export type ApprovalActor =
  | { role: 'client'; userId: UserId; orgId: OrganizationId; membership: ClientRole }
  | { role: 'developer'; userId: UserId }
  | { role: 'staff'; userId: UserId }
  /** An automated process, such as Scout or the approval timer. */
  | { role: 'system'; id: string }

type Context = { actor: ApprovalActor; now: string }

/** Events for the outbox: ids only, never what a person wrote. */
export type ApprovalEvent = {
  type:
    | 'timesheet.submitted'
    | 'timesheet.queried'
    | 'timesheet.approved'
    | 'milestone.submitted'
    | 'milestone.changes_requested'
    | 'milestone.approved'
    | 'approval.warning'
    | 'finance.invoiced'
    | 'finance.paid'
    | 'finance.exported'
  clientOrgId?: OrganizationId
  developerUserId?: UserId
  engagementId?: string
  itemId?: string
  /** For an approval: whether the timer did it. */
  auto?: boolean
  /** For an export: how many items. */
  count?: number
}

function checkContext(context: Context): number {
  if (!isRecord(context)) throw new RangeError('context is required: the actor and now')
  return nowMillis(context.now)
}

const SCOUT_REFUSED =
  "Scout and other automated jobs can't do this. The developer or the client does."

/** The developer of the engagement, or why not. */
function asDeveloper(actor: ApprovalActor, engagement: ApprovalEngagement): Problem | null {
  if (!isRecord(actor)) return { field: 'actor', message: 'Who is acting could not be read.' }
  if (actor.role === 'system') return { field: 'actor', message: SCOUT_REFUSED }
  if (actor.role !== 'developer' || !isId('usr', actor.userId)) {
    return { field: 'actor', message: 'Only the developer on this engagement can do this.' }
  }
  if (actor.userId !== engagement.developerUserId) {
    return { field: 'actor', message: 'Only the developer on this engagement can do this.' }
  }
  return null
}

/** An owner or approver of the client organization, or why not. */
function asClientApprover(actor: ApprovalActor, engagement: ApprovalEngagement): Problem | null {
  if (!isRecord(actor)) return { field: 'actor', message: 'Who is acting could not be read.' }
  if (actor.role === 'system') return { field: 'actor', message: SCOUT_REFUSED }
  if (actor.role !== 'client' || !isId('usr', actor.userId) || !isId('org', actor.orgId)) {
    return { field: 'actor', message: 'Only the client can do this.' }
  }
  if (actor.orgId !== engagement.clientOrgId) {
    return {
      field: 'actor',
      message: 'This person does not act for the client on this engagement.',
    }
  }
  // A developer who also belongs to the client can't answer for their own work.
  if (actor.userId === engagement.developerUserId) {
    return {
      field: 'actor',
      message: 'You are the developer on this engagement. Another approver at the client decides.',
    }
  }
  if (!isIn(APPROVER_ROLES, actor.membership)) {
    return { field: 'actor', message: 'Only an owner or an approver of the client can do this.' }
  }
  return null
}

/** A staff member, or why not. */
function asStaff(
  actor: ApprovalActor,
): { ok: true; userId: UserId } | { ok: false; problem: Problem } {
  if (isRecord(actor) && actor.role === 'system') {
    return { ok: false, problem: { field: 'actor', message: SCOUT_REFUSED } }
  }
  if (!isRecord(actor) || actor.role !== 'staff' || !isId('usr', actor.userId)) {
    return { ok: false, problem: { field: 'actor', message: 'Only NXGP staff can do this.' } }
  }
  return { ok: true, userId: actor.userId }
}

/** Whether the timer job is acting. */
const isTimer = (actor: ApprovalActor): boolean =>
  isRecord(actor) && actor.role === 'system' && actor.id === APPROVAL_JOB

/** The engagement the item is about, or why it can't be used. */
function checkEngagement(
  value: unknown,
  type: EngagementType,
  item?: {
    engagementId: string
    clientOrgId: OrganizationId
    developerUserId: UserId
    currency?: string
  },
): RuleResult<ApprovalEngagement> {
  const engagement = readEngagement(value)
  if (engagement === null) return fail('engagement', 'The engagement could not be read.')
  if (engagement.type !== type) {
    return fail(
      'engagement',
      type === 'hourly'
        ? 'Timesheets are for hourly engagements.'
        : 'Milestones are for fixed-price engagements.',
    )
  }
  if (
    item !== undefined &&
    (item.engagementId !== engagement.id ||
      item.clientOrgId !== engagement.clientOrgId ||
      item.developerUserId !== engagement.developerUserId ||
      (item.currency !== undefined && item.currency !== engagement.currency))
  ) {
    return fail('engagement', 'This item is not about this engagement.')
  }
  return { ok: true, value: engagement }
}

/** Engagements that work can still be submitted and approved for. */
const WORKING = ['active', 'paused', 'completed'] as const satisfies readonly EngagementStatus[]

// --- Deadlines ----------------------------------------------------------------------------

/** When an unanswered timesheet is auto-approved, before warnings: ISO string. */
export function timesheetDueAt(
  timesheet: Pick<Timesheet, 'weekStart' | 'submittedAt'>,
  settings: ApprovalSettings,
): string {
  checkSettings(settings)
  const submitted = readTime(timesheet?.submittedAt)
  if (!isMonday(timesheet?.weekStart) || submitted === null) {
    throw new RangeError('a timesheet needs a Monday weekStart and a submittedAt')
  }
  const weekEnd = dayMs(timesheet.weekStart) + 7 * DAY_MS
  const byWeek = weekEnd + settings.timesheetDeadlineHours * HOUR_MS
  // Submitted late, the client still has the minimum time to look.
  return new Date(Math.max(byWeek, submitted + settings.minReviewHours * HOUR_MS)).toISOString()
}

/** When an unanswered milestone is auto-approved, before warnings: ISO string. */
export function milestoneDueAt(
  milestone: Pick<Milestone, 'submittedAt'>,
  settings: ApprovalSettings,
): string {
  checkSettings(settings)
  const submitted = readTime(milestone?.submittedAt)
  if (submitted === null) throw new RangeError('a milestone needs a submittedAt')
  return new Date(submitted + MILESTONE_AUTO_APPROVE_DAYS * DAY_MS).toISOString()
}

const dueAtOf = (item: ApprovalItem, settings: ApprovalSettings): string =>
  item.kind === 'timesheet' ? timesheetDueAt(item, settings) : milestoneDueAt(item, settings)

/** Whether an item is waiting for the client's answer. */
const awaiting = (item: ApprovalItem): boolean => item.status === 'submitted'

/**
 * Why an item can't be auto-approved, or null when it can be once its time has come. Hours
 * over what was agreed, and an engagement that was cancelled, need a person.
 */
function needsPerson(item: ApprovalItem, engagement: ApprovalEngagement): string | null {
  if (!isIn(WORKING, engagement.status)) {
    return 'The engagement is not running, so a person has to decide.'
  }
  if (item.kind === 'timesheet' && item.hours > engagement.hoursPerWeek) {
    return 'The hours are more than were agreed, so the client has to decide.'
  }
  if (engagement.notAFitAt !== null) {
    return 'The client flagged this engagement as not a fit, so work not approved is not billed.'
  }
  return null
}

// --- Timesheets ---------------------------------------------------------------------------

type NewOrSaved<T extends { id: string }> = Omit<T, 'id'> & { id: string | null }

export type TimesheetInput = { weekStart: unknown; hours: unknown; notes: unknown }

/**
 * A developer submits a week's hours with notes. The week is a Monday that has started and that
 * touches the engagement, and there is one timesheet for each week: a week the client queried
 * is submitted again with the same record. The hours are the developer's own: whole quarters,
 * above 0 and within the weekly limit. The amount is worked out now and kept, so the client
 * approves a fixed amount.
 */
export function submitTimesheet(
  engagement: unknown,
  existing: readonly unknown[],
  input: TimesheetInput,
  context: Context,
): RuleResult<{ timesheet: NewOrSaved<Timesheet>; event: ApprovalEvent }> {
  const nowMs = checkContext(context)
  const checked = checkEngagement(engagement, 'hourly')
  if (!checked.ok) return checked
  const e = checked.value
  const refused = asDeveloper(context.actor, e)
  if (refused !== null) return { ok: false, problems: [refused] }
  if (!isIn(WORKING, e.status)) {
    return fail('engagement', 'Hours can only be submitted for an engagement that has started.')
  }
  if (!Array.isArray(existing))
    return fail('timesheets', 'The earlier timesheets could not be read.')
  if (!isRecord(input)) return fail('timesheet', 'The timesheet could not be read.')

  const problems: Problem[] = []
  const { weekStart, hours, notes } = input
  if (!isMonday(weekStart)) {
    problems.push({
      field: 'weekStart',
      message: 'weekStart must be a Monday, such as 2027-03-01.',
    })
  } else {
    const end = dayMs(weekStart) + 7 * DAY_MS
    if (dayMs(weekStart) > nowMs) {
      problems.push({ field: 'weekStart', message: 'This week has not started yet.' })
    } else if (end <= dayMs(e.startDate)) {
      problems.push({ field: 'weekStart', message: 'This week is before the engagement started.' })
    } else if (e.plannedEndDate !== null && dayMs(weekStart) > dayMs(e.plannedEndDate)) {
      problems.push({ field: 'weekStart', message: 'This week is after the engagement ended.' })
    }
  }
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) {
    problems.push({ field: 'hours', message: 'hours must be more than 0.' })
  } else if (hours > MAX_HOURS_PER_WEEK) {
    problems.push({
      field: 'hours',
      message: `hours can't be more than ${MAX_HOURS_PER_WEEK} in a week.`,
    })
  } else if (!Number.isInteger(hours * 4)) {
    problems.push({ field: 'hours', message: 'hours must be in quarter hours, such as 7.25.' })
  }
  const noteProblem = textProblem(notes, MAX_NOTES_LENGTH)
  if (noteProblem !== null) problems.push({ field: 'notes', message: `The notes ${noteProblem}` })
  if (problems.length > 0) return { ok: false, problems }

  const week = weekStart as string
  const earlier: Timesheet[] = []
  for (const value of existing) {
    const read = readTimesheet(value)
    if (read === null) return fail('timesheets', 'An earlier timesheet could not be read.')
    if (read.engagementId === e.id) earlier.push(read)
  }
  if (new Set(earlier.map((t) => t.weekStart)).size !== earlier.length) {
    return fail('timesheets', 'The engagement has two timesheets for one week.')
  }
  const found = earlier.find((t) => t.weekStart === week)
  if (found !== undefined && found.status !== 'queried') {
    return fail(
      'weekStart',
      found.status === 'approved'
        ? 'This week was approved, so it can no longer change.'
        : found.status === 'disputed'
          ? 'This week is disputed, so it can no longer change.'
          : 'This week was submitted already and is waiting for the client.',
    )
  }
  const amount = hourlyAmount(hours as number, e.rateCents)
  if (amount < 1) return fail('hours', 'These hours come to less than one cent.')
  if (amount > MAX_CENTS) return fail('hours', 'The amount for these hours is too large.')
  const at = new Date(nowMs).toISOString()
  const timesheet: NewOrSaved<Timesheet> = {
    id: found?.id ?? null,
    kind: 'timesheet',
    status: 'submitted',
    engagementId: e.id,
    clientOrgId: e.clientOrgId,
    developerUserId: e.developerUserId,
    weekStart: week,
    hours: hours as number,
    notes: oneKindOfLineBreak(notes as string),
    rateCents: e.rateCents,
    amountCents: amount,
    currency: e.currency,
    submittedAt: at,
    submittedBy: e.developerUserId,
    warnings: [],
    response: null,
    approval: null,
    invoice: null,
    payout: null,
  }
  return {
    ok: true,
    value: {
      timesheet,
      event: {
        type: 'timesheet.submitted',
        clientOrgId: e.clientOrgId,
        developerUserId: e.developerUserId,
        engagementId: e.id,
        ...(found === undefined ? {} : { itemId: found.id }),
      },
    },
  }
}

/** The common checks before the client answers an item that is waiting. */
function checkAnswer<T extends ApprovalItem>(
  item: unknown,
  read: (value: unknown) => T | null,
  type: EngagementType,
  engagement: unknown,
  context: Context,
): RuleResult<{ item: T; engagement: ApprovalEngagement; nowMs: number }> {
  const nowMs = checkContext(context)
  const record = read(item)
  if (record === null) return fail('item', 'The item could not be read.')
  const checked = checkEngagement(engagement, type, record)
  if (!checked.ok) return checked
  const refused = asClientApprover(context.actor, checked.value)
  if (refused !== null) return { ok: false, problems: [refused] }
  if (!awaiting(record)) {
    return fail(
      'status',
      record.status === 'approved'
        ? 'This was approved already.'
        : 'This is not waiting for the client.',
    )
  }
  const submitted = pastTime(record.submittedAt, nowMs)
  if (submitted === null) return fail('item', 'The item could not be read.')
  return { ok: true, value: { item: record, engagement: checked.value, nowMs } }
}

function approved<T extends ApprovalItem>(
  item: T,
  by: UserId | null,
  nowMs: number,
): T & { status: 'approved'; approval: Approval } {
  const approval: Approval = { at: new Date(nowMs).toISOString(), by, auto: by === null }
  return { ...item, status: 'approved', approval } as T & {
    status: 'approved'
    approval: Approval
  }
}

const itemEvent = (
  type: ApprovalEvent['type'],
  item: ApprovalItem,
  auto = false,
): ApprovalEvent => ({
  type,
  clientOrgId: item.clientOrgId,
  developerUserId: item.developerUserId,
  engagementId: item.engagementId,
  itemId: item.id,
  ...(type.endsWith('approved') ? { auto } : {}),
})

/** The client approves a timesheet that is waiting. Only an owner or approver can. */
export function approveTimesheet<T extends Timesheet>(
  timesheet: T,
  engagement: unknown,
  context: Context,
): RuleResult<{ timesheet: T & { status: 'approved'; approval: Approval }; event: ApprovalEvent }> {
  const checked = checkAnswer(timesheet, readTimesheet, 'hourly', engagement, context)
  if (!checked.ok) return checked
  const by = (context.actor as { userId: UserId }).userId
  return {
    ok: true,
    value: {
      timesheet: approved(timesheet, by, checked.value.nowMs),
      event: itemEvent('timesheet.approved', checked.value.item),
    },
  }
}

/** The client has a question about a timesheet, which goes back to the developer. */
export function queryTimesheet<T extends Timesheet>(
  timesheet: T,
  engagement: unknown,
  reason: unknown,
  context: Context,
): RuleResult<{ timesheet: T & { status: 'queried'; response: Response }; event: ApprovalEvent }> {
  const checked = checkAnswer(timesheet, readTimesheet, 'hourly', engagement, context)
  if (!checked.ok) return checked
  const problem = textProblem(reason, MAX_REASON_LENGTH)
  if (problem !== null) return fail('reason', `The reason ${problem}`)
  const by = (context.actor as { userId: UserId }).userId
  return {
    ok: true,
    value: {
      timesheet: {
        ...timesheet,
        status: 'queried',
        response: {
          at: new Date(checked.value.nowMs).toISOString(),
          by,
          reason: oneKindOfLineBreak(reason as string),
        },
      },
      event: itemEvent('timesheet.queried', checked.value.item),
    },
  }
}

// --- Milestones ---------------------------------------------------------------------------

export type DeliverableInput = { summary: unknown; criteria: unknown }

/**
 * A developer submits a deliverable against a milestone's acceptance criteria: a summary, and
 * what shows each criterion is met, one entry for every criterion in the order agreed. A
 * milestone the client sent back is submitted again the same way.
 */
export function submitMilestone<T extends Milestone>(
  milestone: T,
  engagement: unknown,
  deliverable: DeliverableInput,
  context: Context,
): RuleResult<{ milestone: T & { status: 'submitted' }; event: ApprovalEvent }> {
  const nowMs = checkContext(context)
  const record = readMilestone(milestone)
  if (record === null) return fail('milestone', 'The milestone could not be read.')
  const checked = checkEngagement(engagement, 'fixed', record)
  if (!checked.ok) return checked
  const refused = asDeveloper(context.actor, checked.value)
  if (refused !== null) return { ok: false, problems: [refused] }
  if (!isIn(WORKING, checked.value.status)) {
    return fail(
      'engagement',
      'A deliverable can only be submitted for an engagement that has started.',
    )
  }
  if (!isIn(['draft', 'funded', 'changes_requested'] as const, record.status)) {
    return fail(
      'status',
      record.status === 'submitted'
        ? 'This deliverable was submitted already and is waiting for the client.'
        : 'This milestone can no longer be submitted.',
    )
  }
  if (!isRecord(deliverable)) return fail('deliverable', 'The deliverable could not be read.')

  const problems: Problem[] = []
  const summary = textProblem(deliverable.summary, MAX_SUMMARY_LENGTH)
  if (summary !== null) problems.push({ field: 'summary', message: `The summary ${summary}` })
  const { criteria } = deliverable
  const entries: CriterionEvidence[] = []
  if (!Array.isArray(criteria) || criteria.length !== record.acceptance.length) {
    problems.push({
      field: 'criteria',
      message: `Say how each of the ${record.acceptance.length} acceptance criteria is met.`,
    })
  } else {
    for (const [i, entry] of (criteria as unknown[]).entries()) {
      const at = `criteria[${i}]`
      if (!isRecord(entry) || entry.criterion !== record.acceptance[i]) {
        problems.push({ field: at, message: 'This is not the criterion that was agreed here.' })
        continue
      }
      const evidence = textProblem(entry.evidence, MAX_EVIDENCE_LENGTH)
      if (evidence !== null) {
        problems.push({ field: `${at}.evidence`, message: `What shows it is met ${evidence}` })
      } else {
        entries.push({
          criterion: record.acceptance[i] as string,
          evidence: oneKindOfLineBreak(entry.evidence as string),
        })
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems }

  const at = new Date(nowMs).toISOString()
  return {
    ok: true,
    value: {
      milestone: {
        ...milestone,
        status: 'submitted',
        deliverable: {
          summary: oneKindOfLineBreak(deliverable.summary as string),
          criteria: entries,
        },
        submittedAt: at,
        submittedBy: checked.value.developerUserId,
        warnings: [],
        response: null,
      },
      event: itemEvent('milestone.submitted', record),
    },
  }
}

/** The client approves a milestone deliverable that is waiting. */
export function approveMilestone<T extends Milestone>(
  milestone: T,
  engagement: unknown,
  context: Context,
): RuleResult<{ milestone: T & { status: 'approved'; approval: Approval }; event: ApprovalEvent }> {
  const checked = checkAnswer(milestone, readMilestone, 'fixed', engagement, context)
  if (!checked.ok) return checked
  const by = (context.actor as { userId: UserId }).userId
  return {
    ok: true,
    value: {
      milestone: approved(milestone, by, checked.value.nowMs),
      event: itemEvent('milestone.approved', checked.value.item),
    },
  }
}

/** The client sends a deliverable back with what has to change. */
export function requestMilestoneChanges<T extends Milestone>(
  milestone: T,
  engagement: unknown,
  reason: unknown,
  context: Context,
): RuleResult<{
  milestone: T & { status: 'changes_requested'; response: Response }
  event: ApprovalEvent
}> {
  const checked = checkAnswer(milestone, readMilestone, 'fixed', engagement, context)
  if (!checked.ok) return checked
  const problem = textProblem(reason, MAX_REASON_LENGTH)
  if (problem !== null) return fail('reason', `The reason ${problem}`)
  const by = (context.actor as { userId: UserId }).userId
  return {
    ok: true,
    value: {
      milestone: {
        ...milestone,
        status: 'changes_requested',
        response: {
          at: new Date(checked.value.nowMs).toISOString(),
          by,
          reason: oneKindOfLineBreak(reason as string),
        },
      },
      event: itemEvent('milestone.changes_requested', checked.value.item),
    },
  }
}

// --- Warnings and auto-approval -----------------------------------------------------------

export type ItemRef = { index: number; itemId: string | null }

export type WarningDue = {
  itemId: string
  kind: ApprovalItem['kind']
  engagementId: string
  /** Both sides are told: the client organization, and the developer. */
  clientOrgId: OrganizationId
  developerUserId: UserId
  /** Which warning this is: how many hours before auto-approval. */
  hoursBefore: number
  /** The deadline the warning is about. */
  dueAt: string
}

type Pair = { item: unknown; engagement: unknown }

const readItem = (value: unknown): ApprovalItem | null =>
  isRecord(value) && value.kind === 'milestone' ? readMilestone(value) : readTimesheet(value)

/**
 * For each item and its engagement, as pairs: the warnings that have come due. A warning is
 * due once the time before auto-approval is within its hours, and is not sent twice for the
 * same deadline. Each item gets at most one warning a run: the shortest one whose time has
 * come. An item that can't be auto-approved gets no warning, since nothing will
 * happen to it. An item that does not read, or has no engagement that fits, is listed in
 * `failures`. Run by the approval timer.
 */
export function warningsDue(
  pairs: readonly Pair[],
  now: string,
  settings: ApprovalSettings,
): { due: WarningDue[]; failures: ItemRef[] } {
  checkSettings(settings)
  const nowMs = nowMillis(now)
  if (!Array.isArray(pairs) || pairs.length > MAX_ROWS) throw new RangeError('pairs must be a list')
  const due: WarningDue[] = []
  const failures: ItemRef[] = []
  const ids = countIds(pairs)
  pairs.forEach((pair, index) => {
    const read = readPair(pair, nowMs, ids)
    if (read === null) return void failures.push(refOf(pair, index))
    const { item, engagement } = read
    if (!awaiting(item) || needsPerson(item, engagement) !== null) return
    const dueAt = dueAtOf(item, settings)
    const dueMs = Date.parse(dueAt)
    // The warnings already sent for this deadline are not sent again.
    const sent = new Set(
      item.warnings.filter((w) => sameTime(w.forDueAt, dueAt)).map((w) => w.hoursBefore),
    )
    // The warning for how near the deadline is now: the shortest one whose time has come.
    // Longer ones that came and went are skipped, so a late timer sends one warning, not a run
    // of them.
    const hoursBefore = [...settings.warnHoursBefore]
      .sort((a, b) => a - b)
      .find((hours) => nowMs >= dueMs - hours * HOUR_MS)
    if (hoursBefore === undefined || sent.has(hoursBefore)) return
    due.push({
      itemId: item.id,
      kind: item.kind,
      engagementId: engagement.id,
      clientOrgId: item.clientOrgId,
      developerUserId: item.developerUserId,
      hoursBefore,
      dueAt,
    })
  })
  return { due, failures }
}

/**
 * How often each key of `itemKeys` comes up among the pairs: an item's own id and, for a
 * timesheet, its engagement and week. Two rows with one id, or two timesheets for one week,
 * are both left out, as `submitTimesheet` allows one timesheet a week.
 */
function countIds(pairs: readonly Pair[]): Map<string, number> {
  const ids = new Map<string, number>()
  for (const pair of pairs as unknown[]) {
    const item = isRecord(pair) && isRecord(pair.item) ? pair.item : null
    if (item === null) continue
    const keys = [`${String(item.kind)}:${String(item.id)}`]
    if (item.kind === 'timesheet') {
      keys.push(`week:${String(item.engagementId)}:${String(item.weekStart)}`)
    }
    for (const key of keys) ids.set(key, (ids.get(key) ?? 0) + 1)
  }
  return ids
}

function readPair(
  pair: unknown,
  nowMs: number,
  ids: Map<string, number>,
): { item: ApprovalItem; engagement: ApprovalEngagement } | null {
  if (!isRecord(pair)) return null
  const item = readItem(pair.item)
  if (item === null || itemKeys(item).some((key) => (ids.get(key) ?? 0) > 1)) return null
  const engagement = readEngagement(pair.engagement)
  if (
    engagement === null ||
    engagement.id !== item.engagementId ||
    engagement.clientOrgId !== item.clientOrgId ||
    engagement.developerUserId !== item.developerUserId ||
    // An item in another currency can't be answered or counted, so it is never auto-approved.
    engagement.currency !== item.currency ||
    engagement.type !== (item.kind === 'timesheet' ? 'hourly' : 'fixed')
  ) {
    return null
  }
  if (item.submittedAt !== null && pastTime(item.submittedAt, nowMs) === null) return null
  return { item, engagement }
}

const refOf = (pair: unknown, index: number): ItemRef => ({
  index,
  itemId: isRecord(pair) && isRecord(pair.item) && isId64(pair.item.id) ? pair.item.id : null,
})

/**
 * Records that a warning went out, so it is not sent again for the same deadline and so the
 * auto-approval that follows can show the sides were told. Only the timer job records one,
 * and only a warning that is due now.
 */
export function recordWarning<T extends ApprovalItem>(
  item: T,
  engagement: unknown,
  warning: Pick<WarningDue, 'hoursBefore' | 'dueAt'>,
  settings: ApprovalSettings,
  context: Context,
): RuleResult<{ item: T; event: ApprovalEvent }> {
  checkSettings(settings)
  const nowMs = checkContext(context)
  if (!isTimer(context.actor)) {
    return fail('actor', 'Only the approval timer records a warning.')
  }
  const read = readPair({ item, engagement }, nowMs, new Map())
  if (read === null) return fail('item', 'The item could not be read.')
  if (!awaiting(read.item)) return fail('status', 'This is not waiting for the client.')
  const reason = needsPerson(read.item, read.engagement)
  if (reason !== null) return fail('item', reason)
  const dueAt = dueAtOf(read.item, settings)
  if (!isRecord(warning) || !sameTime(warning.dueAt, dueAt)) {
    return fail('dueAt', 'The deadline changed, so this warning is out of date.')
  }
  const wanted = warning.hoursBefore
  if (!settings.warnHoursBefore.includes(wanted)) {
    return fail('hoursBefore', 'This is not one of the warnings that are set.')
  }
  if (nowMs < Date.parse(dueAt) - wanted * HOUR_MS) {
    return fail('hoursBefore', 'It is too early for this warning.')
  }
  if (read.item.warnings.some((w) => sameTime(w.forDueAt, dueAt) && w.hoursBefore === wanted)) {
    return fail('hoursBefore', 'This warning went out already.')
  }
  const sent: Warning = { at: new Date(nowMs).toISOString(), hoursBefore: wanted, forDueAt: dueAt }
  return {
    ok: true,
    value: {
      // Warnings for a deadline that no longer applies, such as after a settings change, are
      // dropped, so they never pile up.
      item: {
        ...item,
        warnings: [...read.item.warnings.filter((w) => sameTime(w.forDueAt, dueAt)), sent],
      },
      event: itemEvent('approval.warning', read.item),
    },
  }
}

/**
 * Whether an item can be auto-approved now, or why not. It must be waiting, past its deadline,
 * able to be auto-approved at all, and have been warned of this deadline at least the minimum
 * notice ago.
 */
function autoApprovalBlock(
  item: ApprovalItem,
  engagement: ApprovalEngagement,
  nowMs: number,
  settings: ApprovalSettings,
): string | null {
  if (!awaiting(item)) return 'This is not waiting for the client.'
  const person = needsPerson(item, engagement)
  if (person !== null) return person
  const dueAt = dueAtOf(item, settings)
  if (nowMs < Date.parse(dueAt)) return 'The deadline has not come yet.'
  const notice = settings.minNoticeHours * HOUR_MS
  const warned = item.warnings.some(
    (w) => sameTime(w.forDueAt, dueAt) && (readTime(w.at) as number) + notice <= nowMs,
  )
  return warned ? null : 'The client and the developer have not been warned in time.'
}

export type AutoApprovals = {
  /** The items to auto-approve now, by their place in the input. */
  ready: { index: number; itemId: string }[]
  /** Items past their deadline that a person has to decide, with why. */
  needsPerson: { index: number; itemId: string; reason: string }[]
  failures: ItemRef[]
}

/**
 * Which items the timer should auto-approve now. Items that are not due, not warned, or that
 * a person has to decide are left out; those past their deadline that a person has to decide
 * are listed so staff can follow them up. Run by the approval timer.
 */
export function autoApprovals(
  pairs: readonly Pair[],
  now: string,
  settings: ApprovalSettings,
): AutoApprovals {
  checkSettings(settings)
  const nowMs = nowMillis(now)
  if (!Array.isArray(pairs) || pairs.length > MAX_ROWS) throw new RangeError('pairs must be a list')
  const result: AutoApprovals = { ready: [], needsPerson: [], failures: [] }
  const ids = countIds(pairs)
  pairs.forEach((pair, index) => {
    const read = readPair(pair, nowMs, ids)
    if (read === null) return void result.failures.push(refOf(pair, index))
    const { item, engagement } = read
    if (!awaiting(item)) return
    const person = needsPerson(item, engagement)
    if (person !== null) {
      if (nowMs >= Date.parse(dueAtOf(item, settings))) {
        result.needsPerson.push({ index, itemId: item.id, reason: person })
      }
      return
    }
    if (autoApprovalBlock(item, engagement, nowMs, settings) === null) {
      result.ready.push({ index, itemId: item.id })
    }
  })
  return result
}

/**
 * Auto-approves one item whose deadline has passed and that both sides were warned about. Only
 * the approval timer job can: Scout and every other process are refused. The result is marked
 * as automatic, with nobody as the approver.
 */
export function autoApprove<T extends ApprovalItem>(
  item: T,
  engagement: unknown,
  settings: ApprovalSettings,
  context: Context,
): RuleResult<{ item: T & { status: 'approved'; approval: Approval }; event: ApprovalEvent }> {
  checkSettings(settings)
  const nowMs = checkContext(context)
  if (!isTimer(context.actor)) {
    return fail('actor', 'Only the approval timer can approve on its own. Scout never approves.')
  }
  const read = readPair({ item, engagement }, nowMs, new Map())
  if (read === null) return fail('item', 'The item could not be read.')
  const block = autoApprovalBlock(read.item, read.engagement, nowMs, settings)
  if (block !== null) return fail('item', block)
  return {
    ok: true,
    value: {
      item: approved(item, null, nowMs),
      event: itemEvent(`${read.item.kind}.approved`, read.item, true),
    },
  }
}

// --- Finance ------------------------------------------------------------------------------

type FinanceOptions = { reference: unknown }

function mark<T extends ApprovalItem>(
  item: T,
  field: 'invoice' | 'payout',
  options: FinanceOptions,
  context: Context,
): RuleResult<{ item: T; event: ApprovalEvent }> {
  const nowMs = checkContext(context)
  const staff = asStaff(context.actor)
  if (!staff.ok) return { ok: false, problems: [staff.problem] }
  const read = readItem(item)
  if (read === null) return fail('item', 'The item could not be read.')
  if (read.approval === null || read.status === 'disputed') {
    return fail('item', 'Only an approved item can be marked.')
  }
  if (read[field] !== null) {
    return fail(
      'item',
      field === 'invoice' ? 'This was marked invoiced already.' : 'This was marked paid already.',
    )
  }
  const { reference } = isRecord(options) ? options : { reference: undefined }
  let ref: string | null = null
  if (reference !== null && reference !== undefined) {
    const problem = oneLineProblem(reference, MAX_REFERENCE_LENGTH)
    if (problem !== null) return fail('reference', `The reference ${problem}`)
    ref = reference as string
  }
  const at = new Date(nowMs).toISOString()
  if (nowMs < (readTime(read.approval.at) as number)) {
    return fail('item', 'This was approved after now, so it can not be marked yet.')
  }
  return {
    ok: true,
    value: {
      item: { ...item, [field]: { at, by: staff.userId, reference: ref } },
      event: itemEvent(field === 'invoice' ? 'finance.invoiced' : 'finance.paid', read),
    },
  }
}

/** Finance marks an approved item as invoiced to the client. Only NXGP staff can. */
export function markInvoiced<T extends ApprovalItem>(
  item: T,
  options: FinanceOptions,
  context: Context,
): RuleResult<{ item: T; event: ApprovalEvent }> {
  return mark(item, 'invoice', options, context)
}

/** Finance marks an approved item as paid to the developer. Only NXGP staff can. */
export function markPaid<T extends ApprovalItem>(
  item: T,
  options: FinanceOptions,
  context: Context,
): RuleResult<{ item: T; event: ApprovalEvent }> {
  return mark(item, 'payout', options, context)
}

export const ITEM_STATES = [
  'draft',
  'disputed',
  'waiting_for_client',
  'sent_back',
  'approved',
  'auto_approved',
  'invoiced',
  'paid',
  'invoiced_and_paid',
] as const
export type ItemState = (typeof ITEM_STATES)[number]

/**
 * Whether an item counts as approved for billing: approved, and not disputed since. A disputed
 * item is not billed until the dispute is settled, which is outside this module.
 */
const billable = (item: ApprovalItem): boolean =>
  item.approval !== null && item.status !== 'disputed'

/** What an item's state is called, which both sides see. Null when the item does not read. */
export function itemState(item: unknown): ItemState | null {
  const read = readItem(item)
  if (read === null) return null
  if (read.status === 'disputed') return 'disputed'
  if (read.approval !== null) {
    if (read.invoice !== null && read.payout !== null) return 'invoiced_and_paid'
    if (read.payout !== null) return 'paid'
    if (read.invoice !== null) return 'invoiced'
    return read.approval.auto ? 'auto_approved' : 'approved'
  }
  if (read.status === 'submitted') return 'waiting_for_client'
  if (read.status === 'queried' || read.status === 'changes_requested') return 'sent_back'
  return 'draft'
}

export type ItemView = {
  itemId: string
  kind: ApprovalItem['kind']
  engagementId: string
  state: ItemState
  /** For a timesheet, the week and the hours. */
  weekStart: string | null
  hours: number | null
  amountCents: number
  currency: string
  submittedAt: string | null
  /**
   * The earliest it is approved if nobody answers, or null when it won't be. It can be later,
   * when the last warning went out late and the minimum notice has not passed yet.
   */
  autoApprovesAt: string | null
  approvedAt: string | null
  /** Whether the timer approved it. */
  autoApproved: boolean
  /** What the client wrote when sending it back. */
  sentBackReason: string | null
  invoicedAt: string | null
  paidAt: string | null
}

/**
 * An item as the client or the developer on it sees it, or staff: its state, amount and, once
 * finance marked it, when it was invoiced and paid. Finance's references and who marked it are
 * left out. Anyone else is refused.
 */
export function viewItem(
  item: unknown,
  engagement: unknown,
  viewer: ApprovalActor,
  settings: ApprovalSettings,
): RuleResult<ItemView> {
  checkSettings(settings)
  const read = readItem(item)
  if (read === null) return fail('item', 'The item could not be read.')
  const e = readEngagement(engagement)
  if (
    e === null ||
    e.id !== read.engagementId ||
    e.clientOrgId !== read.clientOrgId ||
    e.developerUserId !== read.developerUserId ||
    e.type !== (read.kind === 'timesheet' ? 'hourly' : 'fixed')
  ) {
    return fail('engagement', 'The engagement could not be read.')
  }
  if (e.currency !== read.currency) {
    return fail(
      'engagement',
      'This item is in another currency than its engagement, so staff have to look at it.',
    )
  }
  const sees =
    isRecord(viewer) &&
    ((viewer.role === 'client' && viewer.orgId === e.clientOrgId && isId('usr', viewer.userId)) ||
      (viewer.role === 'developer' && viewer.userId === e.developerUserId) ||
      (viewer.role === 'staff' && isId('usr', viewer.userId)))
  if (!sees) return fail('viewer', 'This is for the client, the developer and NXGP staff on it.')
  const state = itemState(item) as ItemState
  const timesheet = read.kind === 'timesheet'
  return {
    ok: true,
    value: {
      itemId: read.id,
      kind: read.kind,
      engagementId: read.engagementId,
      state,
      weekStart: timesheet ? read.weekStart : null,
      hours: timesheet ? read.hours : null,
      amountCents: read.amountCents,
      currency: read.currency,
      submittedAt: read.submittedAt,
      autoApprovesAt:
        awaiting(read) && needsPerson(read, e) === null ? dueAtOf(read, settings) : null,
      approvedAt: read.approval?.at ?? null,
      autoApproved: read.approval?.auto ?? false,
      sentBackReason: read.response?.reason ?? null,
      invoicedAt: read.invoice?.at ?? null,
      paidAt: read.payout?.at ?? null,
    },
  }
}

// --- Totals -------------------------------------------------------------------------------

/**
 * What makes an item the same item as another: its own id, and for a timesheet the week it is
 * for, since an engagement has one timesheet a week.
 */
const itemKeys = (item: ApprovalItem): string[] => [
  `${item.kind}:${item.id}`,
  ...(item.kind === 'timesheet' ? [`week:${item.engagementId}:${item.weekStart}`] : []),
]

export type EngagementTotals = {
  engagementId: string
  currency: string
  approvedHours: number
  approvedAmountCents: number
  invoicedAmountCents: number
  /** Approved and not yet invoiced. */
  toInvoiceCents: number
  paidAmountCents: number
  /** Submitted and waiting for the client. */
  waitingCount: number
  waitingAmountCents: number
}

/**
 * The running totals for one engagement: approved hours and amount, what is invoiced and paid,
 * and what is still to invoice. Each item counts once. An item that does not read, is for
 * another engagement or currency, or comes twice (or is a second timesheet for a week) makes the
 * totals fail rather than count
 * wrong, so a total is never quietly short.
 */
export function engagementTotals(
  engagement: unknown,
  items: readonly unknown[],
): RuleResult<EngagementTotals> {
  const e = readEngagement(engagement)
  if (e === null) return fail('engagement', 'The engagement could not be read.')
  if (!Array.isArray(items) || items.length > MAX_ROWS) {
    return fail('items', 'The items could not be read.')
  }
  const totals: EngagementTotals = {
    engagementId: e.id,
    currency: e.currency,
    approvedHours: 0,
    approvedAmountCents: 0,
    invoicedAmountCents: 0,
    toInvoiceCents: 0,
    paidAmountCents: 0,
    waitingCount: 0,
    waitingAmountCents: 0,
  }
  const seen = new Set<string>()
  const problems: Problem[] = []
  items.forEach((value, i) => {
    const item = readItem(value)
    if (
      item === null ||
      item.engagementId !== e.id ||
      item.clientOrgId !== e.clientOrgId ||
      item.developerUserId !== e.developerUserId ||
      item.currency !== e.currency ||
      e.type !== (item.kind === 'timesheet' ? 'hourly' : 'fixed') ||
      itemKeys(item).some((key) => seen.has(key))
    ) {
      problems.push({ field: `items[${i}]`, message: 'This item could not be counted.' })
      return
    }
    for (const key of itemKeys(item)) seen.add(key)
    if (awaiting(item)) {
      totals.waitingCount++
      totals.waitingAmountCents += item.amountCents
    }
    if (!billable(item)) return
    totals.approvedAmountCents += item.amountCents
    if (item.kind === 'timesheet') totals.approvedHours += item.hours
    if (item.invoice !== null) totals.invoicedAmountCents += item.amountCents
    else totals.toInvoiceCents += item.amountCents
    if (item.payout !== null) totals.paidAmountCents += item.amountCents
  })
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: totals }
}

// --- Finance export -----------------------------------------------------------------------

export const EXPORT_COLUMNS = [
  'type',
  'item_id',
  'engagement_id',
  'client_org_id',
  'developer_user_id',
  'period',
  'hours',
  'amount_cents',
  'currency',
  'approved_at',
  'approved_by',
  'auto_approved',
  'invoiced_at',
  'invoice_reference',
  'paid_at',
  'payout_reference',
] as const

export type ExportRow = Record<(typeof EXPORT_COLUMNS)[number], string>

export type ExportOptions = {
  /** Which approved items: all, or only those not yet invoiced or not yet paid. */
  only: 'all' | 'not_invoiced' | 'not_paid'
}

export type FinanceExport = {
  csv: string
  rows: ExportRow[]
  /** Items that did not read, so are not in the file. Finance has to follow these up. */
  failures: ItemRef[]
  /** False when anything is in `failures`: the file is not every approved item. */
  complete: boolean
  event: ApprovalEvent
}

/** A cell for a spreadsheet: quoted when it needs to be, and never read as a formula. */
function csvCell(value: string): string {
  // A formula can hide behind spaces or other blank characters, such as " =HYPERLINK(...)".
  const safe = /^[\s\p{Cc}\p{Cf}]*[=+\-@]|^[\t\r]/u.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/**
 * The approved items, for finance to invoice clients and pay developers outside the platform,
 * as CSV. Every approved item is in it once, with its engagement, both parties, amount and
 * dates. Items that are not approved, or that are disputed, are not in it. A row that does
 * not read, or an item that comes twice (or is a second timesheet for a week), is left out of
 * the file and listed in `failures`, and
 * `complete` says so. Only NXGP staff can export. Text that comes from people is written so a
 * spreadsheet won't run it as a formula.
 */
export function financeExport(
  items: readonly unknown[],
  options: ExportOptions,
  context: Context,
): RuleResult<FinanceExport> {
  checkContext(context)
  const staff = asStaff(context.actor)
  if (!staff.ok) return { ok: false, problems: [staff.problem] }
  if (!isRecord(options) || !isIn(['all', 'not_invoiced', 'not_paid'] as const, options.only)) {
    return fail('only', 'only must be "all", "not_invoiced" or "not_paid".')
  }
  if (!Array.isArray(items) || items.length > MAX_ROWS) {
    return fail('items', 'The items could not be read.')
  }
  const counts = new Map<string, number>()
  for (const value of items as unknown[]) {
    const read = readItem(value)
    if (read !== null) {
      for (const key of itemKeys(read)) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const failures: ItemRef[] = []
  const chosen: { row: ExportRow; at: number; id: string }[] = []
  items.forEach((value, index) => {
    const item = readItem(value)
    if (item === null || itemKeys(item).some((key) => (counts.get(key) ?? 0) > 1)) {
      failures.push({ index, itemId: isRecord(value) && isId64(value.id) ? value.id : null })
      return
    }
    const { approval } = item
    if (approval === null || !billable(item)) return
    if (options.only === 'not_invoiced' && item.invoice !== null) return
    if (options.only === 'not_paid' && item.payout !== null) return
    chosen.push({
      at: readTime(approval.at) as number,
      id: `${item.kind}:${item.id}`,
      row: {
        type: item.kind,
        item_id: item.id,
        engagement_id: item.engagementId,
        client_org_id: item.clientOrgId,
        developer_user_id: item.developerUserId,
        period: item.kind === 'timesheet' ? item.weekStart : item.title,
        hours: item.kind === 'timesheet' ? String(item.hours) : '',
        amount_cents: String(item.amountCents),
        currency: item.currency,
        approved_at: approval.at,
        approved_by: approval.by ?? 'auto',
        auto_approved: approval.auto ? 'yes' : 'no',
        invoiced_at: item.invoice?.at ?? '',
        invoice_reference: item.invoice?.reference ?? '',
        paid_at: item.payout?.at ?? '',
        payout_reference: item.payout?.reference ?? '',
      },
    })
  })
  // Ids are all different, so there are no ties left to break.
  chosen.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  const rows = chosen.map((c) => c.row)
  const lines = [
    EXPORT_COLUMNS.join(','),
    ...rows.map((row) => EXPORT_COLUMNS.map((column) => csvCell(row[column])).join(',')),
  ]
  return {
    ok: true,
    value: {
      csv: `${lines.join('\r\n')}\r\n`,
      rows,
      failures,
      complete: failures.length === 0,
      event: { type: 'finance.exported', count: rows.length },
    },
  }
}
