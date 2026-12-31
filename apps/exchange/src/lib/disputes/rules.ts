/**
 * Nx Assurance and dispute rules (NXGP-56, spec §10 Nx Assurance and Disputes, §14 Dispute).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it. A day, such as an engagement's start, is `YYYY-MM-DD`.
 *
 * What it decides:
 * - Nx Assurance: within the first `GUARANTEE_BUSINESS_DAYS` business days of an engagement,
 *   the client can flag it as not a fit (`assuranceOption`, `flagNotAFit`). From then on
 *   nothing on it is auto-approved (approvals reads the engagement's `notAFitAt`), so work not
 *   approved is not billed, and staff owe a replacement shortlist within `REPLACEMENT_HOURS`
 *   (`recordReplacement`, `replacementsDue`).
 * - Disputes: either side opens one on a timesheet or a milestone (`openDispute`). The item
 *   becomes `disputed`, which approvals never warns about, auto-approves or bills. The item and
 *   the Workroom's messages, files, commits and the engagement's timesheets are attached as
 *   evidence, by id, one of each kind in turn so a long chat can't crowd out a file; past
 *   `MAX_EVIDENCE` the rest is counted by kind. Each side can add statements (`addStatement`).
 * - Stage 1, mediation: a staff member takes it (`takeMediation`) and has
 *   `MEDIATION_BUSINESS_DAYS` business days. They can rule, or pass it on (`escalate`).
 * - Stage 2, review: an independent senior reviewer, assigned by staff (`assignReviewer`),
 *   judges technical quality. The ticket and the spec give this stage no deadline, so it is a
 *   setting (`reviewBusinessDays`).
 * - The ruling (`recordRuling`): approve, partial approval or reject, with a reason and the
 *   amount to pay. Both sides see the outcome and the reason (`disputeNotice`); finance gets
 *   the amount (`rulingForFinance` and the `dispute.ruled` event). The item stays `disputed`:
 *   what is billed for it is the ruling's amount, never the item's.
 * - Staff see all the evidence in one place (`caseFile`), and the open disputes by deadline
 *   (`disputesDue`). Rulings other than a full approval count against the developer at their
 *   tier review (`upheldDisputeIds`, read by certification's track record).
 *
 * People decide (EXCHANGE.md): only a staff mediator or the assigned reviewer rules, each with
 * a reason that is kept with who and when. Scout drafts an outline of a dispute marked "not a
 * ruling", citing both sides and the evidence (`draftDisputeSummary`); a draft written by the
 * AI layer is checked the same way (`checkDisputeDraft`). Scout can never act. Nobody decides
 * about a dispute they spoke in, or are linked to anyone who spoke in (the developer, who
 * opened it, each statement), or that is about a client organization they or a linked account
 * belong to. The reviewer is never someone who mediated it or assigned them, nor linked to
 * either: one person does not mediate, pick the judge and judge. Who took the mediation and
 * who assigned the reviewer are kept, with when, in the record and in the events.
 *
 * Business days are Monday to Friday, less the `holidays` in the settings, counted in UTC. A
 * deadline keeps the time of day it started at: opened at 15:00 on a Friday, five business
 * days later is 15:00 the next Friday.
 *
 * Data that was not read, such as a record that does not hold together or a list that is
 * missing, never counts as nothing: it fails closed, and a stored dispute is read by the same
 * rules it was written under. Text a person writes keeps its line breaks and refuses hidden
 * characters, as approvals does. Events carry ids, kinds and amounts only, never what a person
 * wrote.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec §13),
 * and read and save under one lock an item and its dispute: the approval timer, a client's
 * answer and a new dispute can all act on one item. A ruling is saved only if the person ruling
 * saw the dispute as it is now, its last statement included. An invoiced or paid item can't be
 * disputed here: a credit or a refund is for staff outside this flow, so a ruling never leaves a
 * bill that finance can't see. The caller reads the facts (who is linked to whom, organizations,
 * the evidence ids) from the database, never from the request.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'
import {
  APPROVER_ROLES,
  readEngagement,
  readMilestone,
  readTimesheet,
  type ApprovalEngagement,
  type ApprovalItem,
  type ClientRole,
} from '../approvals/rules'

// --- Constants and types ------------------------------------------------------------------

/*
 * `REPLACEMENT_HOURS` and `MEDIATION_BUSINESS_DAYS` also read stored deadlines: changing one
 * needs a migration of the claims and disputes already saved, or they stop reading.
 */
/** Nx Assurance: how long the client can flag an engagement as not a fit (spec §10). */
export const GUARANTEE_BUSINESS_DAYS = 10
/** How soon staff send a replacement shortlist after a not-a-fit flag (spec §10). */
export const REPLACEMENT_HOURS = 48
/** How long stage 1, staff mediation, has (spec §10). */
export const MEDIATION_BUSINESS_DAYS = 5

export const MAX_DISPUTE_REASON_LENGTH = 2000
export const MAX_STATEMENT_LENGTH = 4000
export const MAX_STATEMENTS_PER_SIDE = 20
/** Evidence a dispute holds. Past it, the rest is counted, not attached. */
export const MAX_EVIDENCE = 500
export const MAX_HOLIDAYS = 400
/** Staff who can take one mediation, one after another. */
export const MAX_MEDIATORS = 10
const MAX_REF_LENGTH = 200
const MAX_REVIEW_BUSINESS_DAYS = 60
const MAX_ROWS = 10_000
/** The largest amount approvals reads, in whole cents. */
const MAX_CENTS = 2_147_483_647
/** How far apart two server clocks may be before a time counts as in the future, as approvals. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000

export const SIDES = ['client', 'developer'] as const
export type Side = (typeof SIDES)[number]

export const STAGES = ['mediation', 'review'] as const
export type Stage = (typeof STAGES)[number]

/** The ticket's outcomes. The spec calls them release, partial release and refund. */
export const OUTCOMES = ['approve', 'partial_approval', 'reject'] as const
export type Outcome = (typeof OUTCOMES)[number]

export const EVIDENCE_KINDS = ['timesheet', 'deliverable', 'message', 'file', 'commit'] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]
export type EvidenceRef = { kind: EvidenceKind; ref: string }

/** What Scout's draft says it is. */
export const SCOUT_LABEL = 'Scout draft, not a ruling'

export type DisputeSettings = {
  /** Business days the independent reviewer has at stage 2. A setting: no source gives one. */
  reviewBusinessDays: number
  /** Days off besides Saturday and Sunday, as `YYYY-MM-DD`. */
  holidays: readonly string[]
}

export type DisputeField =
  | 'actor'
  | 'item'
  | 'engagement'
  | 'reason'
  | 'text'
  | 'evidence'
  | 'dispute'
  | 'outcome'
  | 'amount'
  | 'reviewer'
  | 'shortlist'
  | 'claim'
  | 'facts'
  | 'sources'
export type DisputeProblem = { field: DisputeField; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: DisputeProblem[] }

/** Who is acting. The server builds it from the session, never from the request. */
export type DisputeActor =
  | { role: 'client'; userId: UserId; orgId: OrganizationId; membership: ClientRole }
  | { role: 'developer'; userId: UserId }
  | { role: 'staff'; userId: UserId }
  /** The independent senior reviewer, for stage 2. */
  | { role: 'reviewer'; userId: UserId }
  /** An automated process, such as Scout or a scheduled job. */
  | { role: 'system'; id: string }

type Context = { actor: DisputeActor; now: string }

/**
 * What the server reads for a person who decides: every account linked to them, and the
 * organizations they and those accounts belong to. Pass empty lists when there are none;
 * without them, nobody decides. A link is read both ways: an account that names this person
 * is linked to them too, since the rules only see this person's list.
 */
export type DeciderFacts = {
  actorLinkedUserIds: readonly UserId[]
  actorOrgIds: readonly OrganizationId[]
  /** The organizations the linked accounts belong to: someone linked to the client is tied. */
  actorLinkedOrgIds: readonly OrganizationId[]
}

export type AssuranceClaim = {
  engagementId: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  flaggedBy: UserId
  flaggedAt: string
  reason: string
  /** When staff must have sent a replacement shortlist by. */
  replacementDueAt: string
  replacement: { shortlistId: string; sentBy: UserId; sentAt: string } | null
}

export type Statement = { side: Side; by: UserId; at: string; text: string }
/** A staff member who took the mediation, and when. */
export type Mediator = { userId: UserId; at: string }
/** The stage 2 reviewer, who assigned them and when. */
export type ReviewerAssignment = { userId: UserId; by: UserId; at: string }
export type Ruling = {
  outcome: Outcome
  /** What the client pays for the item, in whole cents: all of it, part, or none. */
  approvedAmountCents: number
  reason: string
  by: UserId
  at: string
  stage: Stage
}

export type Dispute = {
  /** Null until the database gives it one. */
  id: string | null
  engagementId: string
  itemId: string
  itemKind: ApprovalItem['kind']
  clientOrgId: OrganizationId
  developerUserId: UserId
  openedBy: UserId
  openedBySide: Side
  openedAt: string
  reason: string
  /** The item's status when the dispute was opened. */
  itemStatusBefore: string
  amountCents: number
  currency: string
  evidence: EvidenceRef[]
  /** Evidence past `MAX_EVIDENCE` that was counted but not attached, by kind. */
  evidenceLeftOut: LeftOut
  statements: Statement[]
  stage: Stage
  stageStartedAt: string
  stageDueAt: string
  /** The staff members who took the mediation, in order, at most `MAX_MEDIATORS`. */
  mediators: Mediator[]
  escalation: { by: UserId; at: string; reason: string } | null
  /** The reviewer now assigned. One who was replaced is in the event of the replacement. */
  reviewer: ReviewerAssignment | null
  ruling: Ruling | null
}

/** Events for the outbox: ids, kinds and amounts only, never what a person wrote. */
export type DisputeEvent = {
  type:
    | 'assurance.not_a_fit'
    | 'assurance.replacement_sent'
    | 'dispute.opened'
    | 'dispute.statement_added'
    | 'dispute.mediation_taken'
    | 'dispute.escalated'
    | 'dispute.reviewer_assigned'
    | 'dispute.ruled'
  engagementId: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  /** Absent for `dispute.opened`: the server adds it once the dispute is saved. */
  disputeId?: string
  itemId?: string
  itemKind?: ApprovalItem['kind']
  side?: Side
  stage?: Stage
  outcome?: Outcome
  approvedAmountCents?: number
  currency?: string
  /** For a replacement shortlist: whether it was sent after its deadline. */
  late?: boolean
  /** Who did it: the person who acted, for the audit trail. */
  actorUserId?: UserId
  /** For a reviewer assignment: who is assigned, and who they replace, if anyone. */
  reviewerUserId?: UserId
  replacedReviewerUserId?: UserId
}

// --- Helpers ------------------------------------------------------------------------------

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const CURRENCY = /^[A-Z]{3}$/

/** Whether the calendar has this day: `Date.parse` alone reads 2027-02-30 as 2 March. */
function isRealDay(day: string): boolean {
  const value = Date.parse(`${day}T00:00:00Z`)
  return !Number.isNaN(value) && new Date(value).toISOString().startsWith(day)
}

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && DATE.test(value) && isRealDay(value)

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value)

/** A row's id, read as approvals reads ids, so a dispute never names an item it can't read. */
const ROW_ID = /^[A-Za-z0-9_-]{1,64}$/
const isRowId = (value: unknown): value is string => typeof value === 'string' && ROW_ID.test(value)

/**
 * A commit, as a hash or a ref such as `main@abc123`: letters, digits and `._/@:#-`, starting
 * with a letter or a digit, so a spreadsheet never reads one as a formula.
 */
const COMMIT_REF = new RegExp(`^[A-Za-z0-9][A-Za-z0-9._/@:#-]{0,${MAX_REF_LENGTH - 1}}$`)

/** A piece of evidence's id: a commit ref for a commit, a row id for anything else. */
const isEvidenceRef = (kind: EvidenceKind, value: unknown): value is string =>
  kind === 'commit' ? typeof value === 'string' && COMMIT_REF.test(value) : isRowId(value)

const isSafeWhole = (value: unknown, min: number, max: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max

const refusal = (
  field: DisputeField,
  message: string,
): { ok: false; problems: DisputeProblem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

const CONTROL = /[\p{Cc}\p{Cs}]/u
/**
 * Characters that make text read differently from how it is stored, as approvals refuses
 * them: every format character (direction overrides, zero-width characters, tag characters)
 * and the line and paragraph separators.
 */
const HIDDEN = /[\p{Cf}\u2028\u2029]/u
/** Hangul and Braille fillers and a musical null notehead: they draw nothing. */
const BLANK_LOOKING = /[\u115f\u1160\u2800\u3164\uffa0\u{1d159}]/gu
const SHOWS = /[\p{L}\p{N}\p{P}\p{S}]/u
const oneKindOfLineBreak = (text: string) => text.replace(/\r\n?/g, '\n')

/** Text a person writes: something that shows, nothing hidden, line breaks as `\n`. */
function requiredText(
  value: unknown,
  field: DisputeField,
  max: number,
  ask: string,
): RuleResult<string> {
  if (typeof value !== 'string') return refusal(field, ask)
  const whole = oneKindOfLineBreak(value)
  // Checked before trimming, which would quietly drop a byte order mark at either end.
  if (CONTROL.test(whole.replace(/\n/g, '')) || HIDDEN.test(whole)) {
    return refusal(field, 'Take out the hidden characters: they change how the text reads.')
  }
  const text = whole.trim()
  if (!SHOWS.test(text.replace(BLANK_LOOKING, ''))) return refusal(field, ask)
  if (text.length > max) {
    return refusal(field, `Keep it to ${max} characters. It has ${text.length}.`)
  }
  return { ok: true, value: text }
}

/** Whether stored text is what `requiredText` would have kept. */
const isKeptText = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  (() => {
    const read = requiredText(value, 'text', max, '')
    return read.ok && read.value === value
  })()

const isIdList = (value: unknown): value is UserId[] =>
  Array.isArray(value) && Array.from(value as unknown[]).every((u) => isId('usr', u))

const isOrgList = (value: unknown): value is OrganizationId[] =>
  Array.isArray(value) && Array.from(value as unknown[]).every((o) => isId('org', o))

/** What a bad setting was, for an error message. Never throws, whatever it is. */
function described(value: unknown): string {
  if (typeof value === 'bigint') return `${value}n`
  if (Array.isArray(value)) return 'a list'
  if (typeof value === 'object' && value !== null) return 'an object'
  if (typeof value === 'function') return 'a function'
  return String(value)
}

/** A setting that has to be a whole number in a range: anything else is a caller bug. */
function checkWhole(value: unknown, name: string, min: number, max: number): void {
  if (isSafeWhole(value, min, max)) return
  throw new RangeError(
    `${name} must be a whole number from ${min} to ${max}, got ${described(value)}`,
  )
}

/** Throws a RangeError for settings that make no sense: a caller bug. */
export function checkDisputeSettings(settings: DisputeSettings): void {
  if (!isRecord(settings)) throw new RangeError('settings must be an object')
  checkWhole(settings.reviewBusinessDays, 'reviewBusinessDays', 1, MAX_REVIEW_BUSINESS_DAYS)
  const { holidays } = settings
  if (!Array.isArray(holidays) || holidays.length > MAX_HOLIDAYS) {
    throw new RangeError(`holidays must be a list of at most ${MAX_HOLIDAYS} days`)
  }
  for (const day of Array.from(holidays as unknown[])) {
    if (!isDate(day))
      throw new RangeError(`holidays must hold YYYY-MM-DD days, got ${described(day)}`)
  }
}

// --- Business days ------------------------------------------------------------------------

const dayNumber = (ms: number) => Math.floor(ms / DAY_MS)

function daysOff(settings: DisputeSettings): Set<number> {
  return new Set(
    Array.from(settings.holidays).map((day) => dayNumber(Date.parse(`${day}T00:00:00Z`))),
  )
}

/** Whether a day number is a business day. Day 0, 1 January 1970, was a Thursday. */
function isBusinessDay(day: number, off: ReadonlySet<number>): boolean {
  const weekday = ((day % 7) + 11) % 7
  return weekday !== 0 && weekday !== 6 && !off.has(day)
}

/**
 * `count` business days after `fromMs`, at the same time of day, counting from the next day.
 * Started on a day off, the deadline still falls on the `count`th business day after it.
 */
function addBusinessDays(fromMs: number, count: number, off: ReadonlySet<number>): number {
  let day = dayNumber(fromMs)
  const timeOfDay = fromMs - day * DAY_MS
  let left = count
  while (left > 0) {
    day += 1
    if (isBusinessDay(day, off)) left -= 1
  }
  return day * DAY_MS + timeOfDay
}

// --- Who is acting ------------------------------------------------------------------------

const SCOUT_REFUSED = "Scout and other automated jobs can't do this. A person does."

/** A client owner or approver of this engagement's organization, who is not its developer. */
function clientDecider(actor: DisputeActor, engagement: ApprovalEngagement): DisputeProblem | null {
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
  if (actor.userId === engagement.developerUserId) {
    return {
      field: 'actor',
      message: 'You are the developer on this engagement. Another person at the client decides.',
    }
  }
  if (!isOneOf(APPROVER_ROLES, actor.membership)) {
    return { field: 'actor', message: 'Only an owner or an approver of the client can do this.' }
  }
  return null
}

/** Which side of the engagement the actor is on, or why they are on neither. */
function sideOf(
  actor: DisputeActor,
  engagement: ApprovalEngagement,
): { side: Side; userId: UserId } | DisputeProblem {
  if (!isRecord(actor)) return { field: 'actor', message: 'Who is acting could not be read.' }
  if (actor.role === 'system') return { field: 'actor', message: SCOUT_REFUSED }
  if (actor.role === 'developer' && isId('usr', actor.userId)) {
    if (actor.userId !== engagement.developerUserId) {
      return { field: 'actor', message: 'You are not the developer on this engagement.' }
    }
    return { side: 'developer', userId: actor.userId }
  }
  if (actor.role === 'client') {
    const problem = clientDecider(actor, engagement)
    if (problem !== null) return problem
    return { side: 'client', userId: actor.userId }
  }
  return {
    field: 'actor',
    message: 'Only the client or the developer on this engagement can do this. Staff mediate.',
  }
}

/**
 * A side of a dispute, read from the dispute itself. Anyone at the client can see a notice;
 * only an owner or approver speaks for the client.
 */
function sideInDispute(
  actor: DisputeActor,
  dispute: Dispute,
  speaks = false,
): Side | DisputeProblem {
  if (!isRecord(actor)) return { field: 'actor', message: 'Who is acting could not be read.' }
  if (actor.role === 'system') return { field: 'actor', message: SCOUT_REFUSED }
  if (actor.role === 'developer' && actor.userId === dispute.developerUserId) return 'developer'
  if (
    actor.role === 'client' &&
    isId('usr', actor.userId) &&
    actor.orgId === dispute.clientOrgId &&
    actor.userId !== dispute.developerUserId
  ) {
    if (speaks && !isOneOf(APPROVER_ROLES, actor.membership)) {
      return { field: 'actor', message: 'Only an owner or an approver of the client can do this.' }
    }
    return 'client'
  }
  return {
    field: 'actor',
    message: `Only the client or the developer in this dispute can ${speaks ? 'do' : 'see'} this.`,
  }
}

/**
 * A person who may decide about this dispute: not a side of it, not linked to a side, and not
 * in the client's organization. For the reviewer, `notLinkedTo` adds the people who mediated it
 * and who assigned them: a reviewer linked to either is not independent of them. The facts
 * come from the database: without them nobody decides.
 */
function independent(
  userId: UserId,
  dispute: Dispute,
  facts: DeciderFacts | null | undefined,
  you: boolean,
  notLinkedTo: readonly UserId[] = [],
): DisputeProblem | null {
  const linked: unknown = facts?.actorLinkedUserIds
  const orgs: unknown = facts?.actorOrgIds
  const linkedOrgs: unknown = facts?.actorLinkedOrgIds
  const who = you ? 'you are' : 'they are'
  if (!isIdList(linked) || !isOrgList(orgs) || !isOrgList(linkedOrgs)) {
    const whom = you ? 'you are' : 'this person is'
    return {
      field: 'facts',
      message: `Who ${whom} linked to could not be read, so nobody decides yet.`,
    }
  }
  if (userId === dispute.developerUserId || dispute.openedBy === userId) {
    return {
      field: 'actor',
      message: `This dispute is about work ${who} part of. Another person decides.`,
    }
  }
  if (dispute.statements.some((s) => s.by === userId)) {
    return {
      field: 'actor',
      message: `${you ? 'You' : 'They'} gave a statement in this dispute. Another person decides.`,
    }
  }
  // Everyone who has spoken in it is a side: the developer, who opened it, and each statement.
  const parties = [
    dispute.developerUserId,
    dispute.openedBy,
    ...dispute.statements.map((s) => s.by),
  ]
  const whose = you ? 'Your' : 'Their'
  if (parties.some((p) => linked.includes(p)) || linkedOrgs.includes(dispute.clientOrgId)) {
    return {
      field: 'actor',
      message: `${whose} account is linked to a side of this dispute. Another person decides.`,
    }
  }
  if (orgs.includes(dispute.clientOrgId)) {
    const belong = you ? 'You belong' : 'They belong'
    return {
      field: 'actor',
      message: `${belong} to the client in this dispute. Another person decides.`,
    }
  }
  if (notLinkedTo.some((p) => p === userId || linked.includes(p))) {
    return {
      field: 'actor',
      message:
        `${whose} account is linked to someone who mediated this dispute or assigned its ` +
        'reviewer. Another person decides.',
    }
  }
  return null
}

// --- Reading records ----------------------------------------------------------------------

/** The item, read by approvals' own rules, or null when it does not read. */
function readItem(value: unknown): ApprovalItem | null {
  if (!isRecord(value)) return null
  return value.kind === 'milestone' ? readMilestone(value) : readTimesheet(value)
}

/**
 * Whether an item belongs to an engagement: the same engagement, client, developer and money,
 * and the kind of item the engagement has (timesheets for hourly work, milestones for fixed),
 * as approvals reads them.
 */
const belongs = (item: ApprovalItem, engagement: ApprovalEngagement) =>
  engagement.type === (item.kind === 'timesheet' ? 'hourly' : 'fixed') &&
  item.engagementId === engagement.id &&
  item.clientOrgId === engagement.clientOrgId &&
  item.developerUserId === engagement.developerUserId &&
  item.currency === engagement.currency

function readStatement(value: unknown): Statement | null {
  if (!isRecord(value) || !isOneOf(SIDES, value.side) || !isId('usr', value.by)) return null
  if (parseTime(value.at) === null || !isKeptText(value.text, MAX_STATEMENT_LENGTH)) return null
  return { side: value.side, by: value.by, at: value.at as string, text: value.text }
}

function readRuling(value: unknown, amountCents: number): Ruling | null {
  if (!isRecord(value) || !isOneOf(OUTCOMES, value.outcome) || !isOneOf(STAGES, value.stage)) {
    return null
  }
  if (!isId('usr', value.by) || parseTime(value.at) === null) return null
  if (!isKeptText(value.reason, MAX_DISPUTE_REASON_LENGTH)) return null
  const amount = value.approvedAmountCents
  if (!isSafeWhole(amount, 0, amountCents) || !amountFits(value.outcome, amount, amountCents)) {
    return null
  }
  return {
    outcome: value.outcome,
    approvedAmountCents: amount,
    reason: value.reason,
    by: value.by,
    at: value.at as string,
    stage: value.stage,
  }
}

/** Whether an amount is the one an outcome pays: all, part, or none. */
function amountFits(outcome: Outcome, amount: number, total: number): boolean {
  if (outcome === 'approve') return amount === total
  if (outcome === 'reject') return amount === 0
  return amount > 0 && amount < total
}

/**
 * A dispute as these rules read it, or null when any part of it does not read or the parts
 * do not hold together.
 */
export function readDispute(value: unknown): Dispute | null {
  if (!isRecord(value)) return null
  const v = value
  if (v.id !== null && !isRowId(v.id)) return null
  if (
    !isRowId(v.engagementId) ||
    !isRowId(v.itemId) ||
    !isOneOf(['timesheet', 'milestone'] as const, v.itemKind)
  ) {
    return null
  }
  if (!isId('org', v.clientOrgId) || !isId('usr', v.developerUserId) || !isId('usr', v.openedBy)) {
    return null
  }
  if (!isOneOf(SIDES, v.openedBySide)) return null
  // The side that opened it: the developer is the developer, and a client is anyone else.
  if ((v.openedBySide === 'developer') !== (v.openedBy === v.developerUserId)) return null
  const openedAt = parseTime(v.openedAt)
  // What was written is read by the rules it was written under: a stored row is not trusted more.
  if (openedAt === null || !isKeptText(v.reason, MAX_DISPUTE_REASON_LENGTH)) return null
  if (!isOneOf(DISPUTABLE[v.itemKind], v.itemStatusBefore)) return null
  // Only the client disputes an approved item (`openDispute`).
  if (v.openedBySide === 'developer' && v.itemStatusBefore === 'approved') return null
  if (!isSafeWhole(v.amountCents, 1, MAX_CENTS)) return null
  if (typeof v.currency !== 'string' || !CURRENCY.test(v.currency)) return null
  if (!Array.isArray(v.evidence) || v.evidence.length > MAX_EVIDENCE) return null
  const evidence: EvidenceRef[] = []
  const seen = new Set<string>()
  for (const raw of Array.from(v.evidence as unknown[])) {
    if (!isRecord(raw) || !isOneOf(EVIDENCE_KINDS, raw.kind) || !isEvidenceRef(raw.kind, raw.ref)) {
      return null
    }
    const key = `${raw.kind}\u0000${raw.ref}`
    if (seen.has(key)) return null
    seen.add(key)
    evidence.push({ kind: raw.kind, ref: raw.ref })
  }
  const itemEvidence = v.itemKind === 'milestone' ? 'deliverable' : 'timesheet'
  if (!seen.has(`${itemEvidence}\u0000${v.itemId}`)) return null
  // The only deliverable a dispute holds is the milestone it is about.
  if (
    evidence.some(
      (e) => e.kind === 'deliverable' && (itemEvidence !== 'deliverable' || e.ref !== v.itemId),
    )
  ) {
    return null
  }
  const left = v.evidenceLeftOut
  if (
    !isRecord(left) ||
    !EVIDENCE_KINDS.every((k) => isSafeWhole(left[k], 0, Number.MAX_SAFE_INTEGER))
  ) {
    return null
  }
  if (Object.keys(left).length !== EVIDENCE_KINDS.length) return null
  // Evidence is left out only once a dispute is full, and the only deliverable is the item.
  const anyLeftOut = EVIDENCE_KINDS.some((k) => (left[k] as number) > 0)
  if ((anyLeftOut && evidence.length < MAX_EVIDENCE) || left.deliverable !== 0) return null
  if (!Array.isArray(v.statements) || v.statements.length > 2 * MAX_STATEMENTS_PER_SIDE) return null
  const statements: Statement[] = []
  for (const raw of Array.from(v.statements as unknown[])) {
    const statement = readStatement(raw)
    if (statement === null || Date.parse(statement.at) < openedAt) return null
    statements.push(statement)
  }
  for (const side of SIDES) {
    if (statements.filter((st) => st.side === side).length > MAX_STATEMENTS_PER_SIDE) return null
  }
  // A statement is the developer's exactly when the developer wrote it, as for the opener.
  if (statements.some((st) => (st.side === 'developer') !== (st.by === v.developerUserId))) {
    return null
  }
  if (!isOneOf(STAGES, v.stage)) return null
  const stageStartedAt = parseTime(v.stageStartedAt)
  const stageDueAt = parseTime(v.stageDueAt)
  if (stageStartedAt === null || stageDueAt === null || stageStartedAt < openedAt) return null
  if (!dueFits(v.stage, stageStartedAt, stageDueAt)) return null
  if (v.stage === 'mediation' && stageStartedAt !== openedAt) return null
  if (!Array.isArray(v.mediators) || v.mediators.length > MAX_MEDIATORS) return null
  const mediators: Mediator[] = []
  let previous = openedAt
  for (const raw of Array.from(v.mediators as unknown[])) {
    if (!isRecord(raw) || !isId('usr', raw.userId)) return null
    const at = parseTime(raw.at)
    // Taken in order, after the dispute was opened.
    if (at === null || at < previous) return null
    previous = at
    mediators.push({ userId: raw.userId, at: raw.at as string })
  }
  const mediatorIds = mediators.map((m) => m.userId)
  if (new Set(mediatorIds).size !== mediatorIds.length) return null
  let escalation: Dispute['escalation'] = null
  if (v.escalation !== null) {
    const e = v.escalation
    if (!isRecord(e) || !isId('usr', e.by) || parseTime(e.at) === null) return null
    if (!isKeptText(e.reason, MAX_DISPUTE_REASON_LENGTH)) return null
    // Escalating starts stage 2 at that moment.
    if (parseTime(e.at) !== stageStartedAt) return null
    escalation = { by: e.by, at: e.at as string, reason: e.reason }
  }
  // Stage 2 comes only by an escalation, and an escalation always leads to it.
  if ((v.stage === 'review') !== (escalation !== null)) return null
  // Escalated by a mediator, and nobody takes the mediation once it has been passed on.
  if (escalation !== null) {
    if (!mediatorIds.includes(escalation.by)) return null
    if (mediators.some((m) => Date.parse(m.at) > stageStartedAt)) return null
  }
  const spoke = (u: unknown) => statements.some((st) => st.by === u)
  const isParty = (u: unknown) => u === v.developerUserId || u === v.openedBy || spoke(u)
  // A mediator is independent as well: never the developer, who opened it or spoke in it.
  if (mediatorIds.some(isParty)) return null
  let reviewer: ReviewerAssignment | null = null
  if (v.reviewer !== null) {
    const r = v.reviewer
    if (v.stage !== 'review' || !isRecord(r)) return null
    if (!isId('usr', r.userId) || !isId('usr', r.by) || r.by === r.userId) return null
    const at = parseTime(r.at)
    if (at === null || at < stageStartedAt) return null
    reviewer = { userId: r.userId, by: r.by, at: r.at as string }
  }
  // The reviewer is independent: never a mediator or a side. Who assigned them is not a side.
  if (reviewer !== null && (mediatorIds.includes(reviewer.userId) || isParty(reviewer.userId))) {
    return null
  }
  if (reviewer !== null && isParty(reviewer.by)) return null
  let ruling: Ruling | null = null
  if (v.ruling !== null) {
    ruling = readRuling(v.ruling, v.amountCents as number)
    if (ruling === null || ruling.stage !== v.stage) return null
    const ruledAt = Date.parse(ruling.at)
    // Nothing happens to a dispute after its ruling.
    const before = [
      stageStartedAt,
      ...statements.map((st) => Date.parse(st.at)),
      ...mediators.map((m) => Date.parse(m.at)),
      ...(reviewer === null ? [] : [Date.parse(reviewer.at)]),
    ]
    if (before.some((t) => t > ruledAt)) return null
    // A ruling is by a mediator at stage 1, and by the assigned reviewer at stage 2.
    const rightPerson =
      ruling.stage === 'mediation'
        ? mediatorIds.includes(ruling.by)
        : reviewer !== null && ruling.by === reviewer.userId
    if (!rightPerson) return null
  }
  return {
    id: v.id as string | null,
    engagementId: v.engagementId,
    itemId: v.itemId,
    itemKind: v.itemKind,
    clientOrgId: v.clientOrgId,
    developerUserId: v.developerUserId,
    openedBy: v.openedBy,
    openedBySide: v.openedBySide,
    openedAt: v.openedAt as string,
    reason: v.reason,
    itemStatusBefore: v.itemStatusBefore,
    amountCents: v.amountCents as number,
    currency: v.currency,
    evidence,
    // Rebuilt in a fixed order, so two copies of one row compare equal.
    evidenceLeftOut: Object.fromEntries(
      EVIDENCE_KINDS.map((k) => [k, (left as LeftOut)[k]]),
    ) as LeftOut,
    statements,
    stage: v.stage,
    stageStartedAt: v.stageStartedAt as string,
    stageDueAt: v.stageDueAt as string,
    mediators,
    escalation,
    reviewer,
    ruling,
  }
}

/**
 * Whether a stored deadline is one these rules could have set for a stage started at
 * `startMs`: the same time of day, on a weekday, and the stage's business days later, give or
 * take up to `MAX_HOLIDAYS` days off. The holidays are in the settings, not the record, so this
 * is as close as a row can be checked; the database keeps the deadline as it was set.
 */
function dueFits(stage: Stage, startMs: number, dueMs: number): boolean {
  const none = new Set<number>()
  const [fewest, most] =
    stage === 'mediation'
      ? [MEDIATION_BUSINESS_DAYS, MEDIATION_BUSINESS_DAYS]
      : [1, MAX_REVIEW_BUSINESS_DAYS]
  return (
    (dueMs - startMs) % DAY_MS === 0 &&
    isBusinessDay(dayNumber(dueMs), none) &&
    dueMs >= addBusinessDays(startMs, fewest, none) &&
    dueMs <= addBusinessDays(startMs, most + MAX_HOLIDAYS, none)
  )
}

/**
 * When the dispute last changed: its opening, its stage start, a statement, a mediator taking
 * it, a reviewer's assignment. Nothing is recorded at a time before that (`writeTime`), so its
 * record always reads in order.
 */
function lastActivity(dispute: Dispute): number {
  const times = [
    dispute.openedAt,
    dispute.stageStartedAt,
    ...dispute.statements.map((st) => st.at),
    ...dispute.mediators.map((m) => m.at),
    ...(dispute.reviewer === null ? [] : [dispute.reviewer.at]),
  ]
  return Math.max(...times.map((t) => Date.parse(t)))
}

/**
 * When a write is recorded: `now`, or just after the last thing recorded when that is a little
 * later. Two people can act at once, so a write can wait for one that took its time just after
 * it, and two server clocks differ. Up to `CLOCK_DRIFT_MS` the time moves up, one millisecond
 * past the last change, so the record says what came after what. Further back than that, `now`
 * is wrong: null.
 */
const writeTime = (nowMs: number, lastMs: number): number | null =>
  nowMs + CLOCK_DRIFT_MS < lastMs ? null : nowMs < lastMs ? lastMs + 1 : nowMs

const DATED_AFTER = 'The dispute is dated after now.'

/** A saved dispute that is still open, or why not. */
function openSaved(value: unknown): { dispute: Dispute } | DisputeProblem {
  const dispute = readDispute(value)
  if (dispute === null) return { field: 'dispute', message: 'The dispute could not be read.' }
  if (dispute.id === null) {
    return { field: 'dispute', message: 'Save the dispute before acting on it.' }
  }
  if (dispute.ruling !== null) {
    return { field: 'dispute', message: 'This dispute has a ruling already.' }
  }
  return { dispute }
}

const eventFor = (
  type: DisputeEvent['type'],
  dispute: Dispute,
  extra: Partial<DisputeEvent> = {},
): DisputeEvent => ({
  type,
  engagementId: dispute.engagementId,
  clientOrgId: dispute.clientOrgId,
  developerUserId: dispute.developerUserId,
  ...(dispute.id === null ? {} : { disputeId: dispute.id }),
  itemId: dispute.itemId,
  itemKind: dispute.itemKind,
  ...extra,
})

// --- Nx Assurance -------------------------------------------------------------------------

/**
 * The guarantee window: from the engagement's start day to the end of its
 * `GUARANTEE_BUSINESS_DAYS`th business day, the start day counted if it is one. Null when the
 * engagement does not read.
 */
export function guaranteeWindow(
  engagement: unknown,
  settings: DisputeSettings,
): { opensAt: string; closesAt: string } | null {
  checkDisputeSettings(settings)
  const read = readEngagement(engagement)
  if (read === null) return null
  const off = daysOff(settings)
  const start = dayNumber(Date.parse(`${read.startDate}T00:00:00Z`))
  let day = start
  let counted = isBusinessDay(day, off) ? 1 : 0
  while (counted < GUARANTEE_BUSINESS_DAYS) {
    day += 1
    if (isBusinessDay(day, off)) counted += 1
  }
  return { opensAt: stamp(start * DAY_MS), closesAt: stamp((day + 1) * DAY_MS) }
}

/** Engagements Nx Assurance applies to: ones that are running. */
const RUNNING = ['active', 'paused'] as const

/** Why the client can't flag this engagement now, or null when they can. */
function assuranceBlock(
  engagement: ApprovalEngagement,
  nowMs: number,
  settings: DisputeSettings,
): string | null {
  if (engagement.notAFitAt !== null) return 'This engagement was flagged as not a fit already.'
  if (!isOneOf(RUNNING, engagement.status)) {
    return 'Nx Assurance is for an engagement that is running.'
  }
  const window = guaranteeWindow(engagement, settings) as { opensAt: string; closesAt: string }
  if (nowMs < Date.parse(window.opensAt)) return 'The engagement has not started yet.'
  if (nowMs >= Date.parse(window.closesAt)) {
    return (
      `Nx Assurance is for the first ${GUARANTEE_BUSINESS_DAYS} business days of an ` +
      'engagement, and they have passed.'
    )
  }
  return null
}

/**
 * Whether to show the client the Nx Assurance option: only inside the guarantee window, on a
 * running engagement not flagged yet, and only to an owner or approver of the client.
 */
export function assuranceOption(
  engagement: unknown,
  actor: DisputeActor,
  now: string,
  settings: DisputeSettings,
): { visible: boolean; closesAt: string | null; reason: string | null } {
  checkDisputeSettings(settings)
  const nowMs = nowMillis(now)
  const read = readEngagement(engagement)
  if (read === null) {
    return { visible: false, closesAt: null, reason: 'The engagement could not be read.' }
  }
  const closesAt = (guaranteeWindow(read, settings) as { closesAt: string }).closesAt
  const who = clientDecider(actor, read)
  if (who !== null) return { visible: false, closesAt, reason: who.message }
  const block = assuranceBlock(read, nowMs, settings)
  return { visible: block === null, closesAt, reason: block }
}

/**
 * The client flags an engagement as not a fit, inside the guarantee window. The engagement
 * gets `notAFitAt`, which stops its auto-approvals, and staff owe a replacement shortlist
 * within `REPLACEMENT_HOURS`. Only an owner or approver of the client can, with a reason.
 */
export function flagNotAFit<T extends object>(
  engagement: T,
  input: { reason: unknown },
  context: Context,
  settings: DisputeSettings,
): RuleResult<{
  engagement: T & { notAFitAt: string }
  claim: AssuranceClaim
  event: DisputeEvent
}> {
  checkDisputeSettings(settings)
  const nowMs = nowMillis(context?.now)
  const read = readEngagement(engagement)
  if (read === null) return refusal('engagement', 'The engagement could not be read.')
  const who = clientDecider(context.actor, read)
  if (who !== null) return { ok: false, problems: [who] }
  const block = assuranceBlock(read, nowMs, settings)
  if (block !== null) return refusal('engagement', block)
  const reason = requiredText(
    input?.reason,
    'reason',
    MAX_DISPUTE_REASON_LENGTH,
    'Say why it is not a fit.',
  )
  if (!reason.ok) return reason
  const at = stamp(nowMs)
  const actor = context.actor as { userId: UserId }
  const claim: AssuranceClaim = {
    engagementId: read.id,
    clientOrgId: read.clientOrgId,
    developerUserId: read.developerUserId,
    flaggedBy: actor.userId,
    flaggedAt: at,
    reason: reason.value,
    replacementDueAt: stamp(nowMs + REPLACEMENT_HOURS * HOUR_MS),
    replacement: null,
  }
  return {
    ok: true,
    value: {
      engagement: { ...engagement, notAFitAt: at },
      claim,
      event: {
        type: 'assurance.not_a_fit',
        engagementId: read.id,
        clientOrgId: read.clientOrgId,
        developerUserId: read.developerUserId,
        actorUserId: actor.userId,
      },
    },
  }
}

/** A claim as these rules read it, or null. */
export function readClaim(value: unknown): AssuranceClaim | null {
  if (!isRecord(value) || !isRowId(value.engagementId) || !isId('org', value.clientOrgId)) {
    return null
  }
  if (!isId('usr', value.developerUserId) || !isId('usr', value.flaggedBy)) return null
  if (value.flaggedBy === value.developerUserId) return null
  const flaggedAt = parseTime(value.flaggedAt)
  const dueAt = parseTime(value.replacementDueAt)
  if (flaggedAt === null || dueAt === null || dueAt !== flaggedAt + REPLACEMENT_HOURS * HOUR_MS) {
    return null
  }
  if (!isKeptText(value.reason, MAX_DISPUTE_REASON_LENGTH)) return null
  let replacement: AssuranceClaim['replacement'] = null
  if (value.replacement !== null) {
    const r = value.replacement
    if (!isRecord(r) || !isRowId(r.shortlistId) || !isId('usr', r.sentBy)) return null
    const sentAt = parseTime(r.sentAt)
    if (sentAt === null || sentAt < flaggedAt) return null
    replacement = { shortlistId: r.shortlistId, sentBy: r.sentBy, sentAt: r.sentAt as string }
  }
  return {
    engagementId: value.engagementId,
    clientOrgId: value.clientOrgId,
    developerUserId: value.developerUserId,
    flaggedBy: value.flaggedBy,
    flaggedAt: value.flaggedAt as string,
    reason: value.reason,
    replacementDueAt: value.replacementDueAt as string,
    replacement,
  }
}

/**
 * Staff record the replacement shortlist sent for a not-a-fit claim. A late one is still
 * recorded, and the event says it was late.
 */
export function recordReplacement<T extends object>(
  claim: T,
  input: { shortlistId: unknown },
  context: Context,
): RuleResult<{
  claim: T & { replacement: NonNullable<AssuranceClaim['replacement']> }
  event: DisputeEvent
}> {
  const nowMs = nowMillis(context?.now)
  const actor = context.actor
  if (isRecord(actor) && actor.role === 'system') return refusal('actor', SCOUT_REFUSED)
  if (!isRecord(actor) || actor.role !== 'staff' || !isId('usr', actor.userId)) {
    return refusal('actor', 'Only NXGP staff can send a replacement shortlist.')
  }
  const read = readClaim(claim)
  if (read === null) return refusal('claim', 'The claim could not be read.')
  if (read.replacement !== null) {
    return refusal('claim', 'A replacement shortlist was sent already.')
  }
  const atMs = writeTime(nowMs, Date.parse(read.flaggedAt))
  if (atMs === null) return refusal('claim', 'The claim is dated after now.')
  if (!isRowId(input?.shortlistId)) {
    return refusal('shortlist', 'Choose the shortlist that was sent.')
  }
  const replacement = { shortlistId: input.shortlistId, sentBy: actor.userId, sentAt: stamp(atMs) }
  return {
    ok: true,
    value: {
      claim: { ...claim, replacement },
      event: {
        type: 'assurance.replacement_sent',
        engagementId: read.engagementId,
        clientOrgId: read.clientOrgId,
        developerUserId: read.developerUserId,
        late: atMs > Date.parse(read.replacementDueAt),
        actorUserId: actor.userId,
      },
    },
  }
}

/**
 * The claims still waiting for a replacement shortlist, soonest due first, each marked when
 * it is overdue. A claim that does not read is listed in `failures`, not left out, and so is
 * each of two claims on one engagement: an engagement is flagged once.
 */
export function replacementsDue(
  claims: readonly unknown[],
  now: string,
): {
  due: { index: number; engagementId: string; dueAt: string; overdue: boolean }[]
  failures: number[]
} {
  const nowMs = nowMillis(now)
  if (!Array.isArray(claims) || claims.length > MAX_ROWS) {
    throw new RangeError(`claims must be a list of at most ${MAX_ROWS}`)
  }
  const due: { index: number; engagementId: string; dueAt: string; overdue: boolean }[] = []
  const failures: number[] = []
  const read = Array.from(claims as unknown[]).map(readClaim)
  const counts = countBy(read.map((c) => c?.engagementId))
  read.forEach((claim, index) => {
    if (claim === null || (counts.get(claim.engagementId) as number) > 1) {
      return void failures.push(index)
    }
    if (claim.replacement !== null) return
    const dueMs = Date.parse(claim.replacementDueAt)
    due.push({
      index,
      engagementId: claim.engagementId,
      dueAt: claim.replacementDueAt,
      overdue: nowMs > dueMs,
    })
  })
  due.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.index - b.index)
  return { due, failures }
}

// --- Opening a dispute --------------------------------------------------------------------

/**
 * What the server reads to attach to a dispute, by id: the Workroom's messages and files,
 * the commits linked to it, and the engagement's timesheets. Newest first: past
 * `MAX_EVIDENCE` the rest is counted, not attached. A list is never refused for its length, so
 * a busy or a flooded Workroom can't keep a dispute from being opened. Every list is needed,
 * empty when there is nothing: a list that was not read is not an empty one.
 */
export type EvidenceFacts = {
  messageIds: readonly string[]
  fileIds: readonly string[]
  commitRefs: readonly string[]
  timesheetIds: readonly string[]
}

/** The statuses an item can be disputed from: submitted, sent back, or approved and unpaid. */
const DISPUTABLE: Record<ApprovalItem['kind'], readonly string[]> = {
  timesheet: ['submitted', 'queried', 'approved'],
  milestone: ['submitted', 'changes_requested', 'approved'],
}

/** Why this item can't be disputed, or null when it can. */
function disputeBlock(item: ApprovalItem): string | null {
  if (item.status === 'disputed') return 'This is disputed already.'
  if (item.payout !== null) return 'This was paid already. Staff handle a refund outside a dispute.'
  // Once invoiced, a ruling for less would leave a bill finance can't see: a credit is for staff.
  if (item.invoice !== null) {
    return 'This was invoiced already. Staff handle a credit outside a dispute.'
  }
  if (!DISPUTABLE[item.kind].includes(item.status)) {
    return item.kind === 'milestone' && item.status === 'released'
      ? 'This was released already. Staff handle a refund outside a dispute.'
      : 'Nothing was submitted to dispute yet.'
  }
  return null
}

/** Evidence of each kind counted but not attached, past `MAX_EVIDENCE`. */
export type LeftOut = Record<EvidenceKind, number>

const noneLeftOut = (): LeftOut =>
  Object.fromEntries(EVIDENCE_KINDS.map((kind) => [kind, 0])) as LeftOut

function readEvidenceFacts(
  item: ApprovalItem,
  facts: EvidenceFacts | null | undefined,
): { evidence: EvidenceRef[]; leftOut: LeftOut } | null {
  // The item itself comes first: it is what the dispute is about.
  const first: EvidenceRef = {
    kind: item.kind === 'milestone' ? 'deliverable' : 'timesheet',
    ref: item.id,
  }
  const seen = new Set<string>([`${first.kind}\u0000${first.ref}`])
  const lists: { kind: EvidenceKind; refs: string[] }[] = []
  for (const [kind, list] of [
    ['message', facts?.messageIds],
    ['file', facts?.fileIds],
    ['commit', facts?.commitRefs],
    ['timesheet', facts?.timesheetIds],
  ] as [EvidenceKind, unknown][]) {
    if (!Array.isArray(list)) return null
    const refs: string[] = []
    for (const ref of Array.from(list as unknown[])) {
      if (!isEvidenceRef(kind, ref)) return null
      const key = `${kind}\u0000${ref}`
      if (seen.has(key)) continue
      seen.add(key)
      refs.push(ref)
    }
    lists.push({ kind, refs })
  }
  // One of each kind in turn, newest first, so a long chat can't crowd out the files.
  const evidence: EvidenceRef[] = [first]
  const taken = new Map<EvidenceKind, number>(lists.map((l) => [l.kind, 0]))
  for (let i = 0; evidence.length < MAX_EVIDENCE; i++) {
    let added = false
    for (const { kind, refs } of lists) {
      if (i < refs.length && evidence.length < MAX_EVIDENCE) {
        evidence.push({ kind, ref: refs[i] })
        taken.set(kind, i + 1)
        added = true
      }
    }
    if (!added) break
  }
  const leftOut = noneLeftOut()
  for (const { kind, refs } of lists) leftOut[kind] += refs.length - (taken.get(kind) ?? 0)
  return { evidence, leftOut }
}

/**
 * Either side opens a dispute on a timesheet or a milestone, with a reason. The item becomes
 * `disputed`: from then on it gets no warning, is not auto-approved and is not billed. The
 * item and the evidence the server read are attached, and stage 1, mediation, starts with
 * `MEDIATION_BUSINESS_DAYS` business days.
 */
export function openDispute<T extends ApprovalItem>(
  item: T,
  engagement: unknown,
  input: { reason: unknown },
  facts: EvidenceFacts,
  context: Context,
  settings: DisputeSettings,
): RuleResult<{ dispute: Dispute; item: T & { status: 'disputed' }; event: DisputeEvent }> {
  checkDisputeSettings(settings)
  const nowMs = nowMillis(context?.now)
  const readE = readEngagement(engagement)
  if (readE === null) return refusal('engagement', 'The engagement could not be read.')
  const who = sideOf(context.actor, readE)
  if ('field' in who) return { ok: false, problems: [who] }
  if (readE.status === 'proposed') {
    return refusal('engagement', 'Nothing was agreed on this engagement yet.')
  }
  const read = readItem(item)
  if (read === null) return refusal('item', 'The item could not be read.')
  if (!belongs(read, readE)) return refusal('item', 'This item is not part of this engagement.')
  const block = disputeBlock(read)
  if (block !== null) return refusal('item', block)
  // An approved item pays the developer in full: disputing it would only hold up their own pay.
  if (who.side === 'developer' && read.status === 'approved') {
    return refusal('item', 'This was approved, so there is nothing for you to dispute.')
  }
  // Two server clocks can be a little apart, as approvals allows.
  if (nowMs + CLOCK_DRIFT_MS < (parseTime(read.submittedAt) as number)) {
    return refusal('item', 'This was submitted after now, so it can not be disputed yet.')
  }
  const reason = requiredText(
    input?.reason,
    'reason',
    MAX_DISPUTE_REASON_LENGTH,
    'Say what the dispute is about.',
  )
  if (!reason.ok) return reason
  const attached = readEvidenceFacts(read, facts)
  if (attached === null) {
    return refusal('evidence', 'The evidence for this dispute could not be read.')
  }
  const at = stamp(nowMs)
  const dispute: Dispute = {
    id: null,
    engagementId: readE.id,
    itemId: read.id,
    itemKind: read.kind,
    clientOrgId: readE.clientOrgId,
    developerUserId: readE.developerUserId,
    openedBy: who.userId,
    openedBySide: who.side,
    openedAt: at,
    reason: reason.value,
    itemStatusBefore: read.status,
    amountCents: read.amountCents,
    currency: read.currency,
    evidence: attached.evidence,
    evidenceLeftOut: attached.leftOut,
    statements: [],
    stage: 'mediation',
    stageStartedAt: at,
    stageDueAt: stamp(addBusinessDays(nowMs, MEDIATION_BUSINESS_DAYS, daysOff(settings))),
    mediators: [],
    escalation: null,
    reviewer: null,
    ruling: null,
  }
  return {
    ok: true,
    value: {
      dispute,
      item: { ...item, status: 'disputed' },
      event: eventFor('dispute.opened', dispute, { side: who.side, actorUserId: who.userId }),
    },
  }
}

// --- While it is open ---------------------------------------------------------------------

/**
 * Either side adds a statement to an open dispute: their side of it, for the mediator or
 * reviewer. At most `MAX_STATEMENTS_PER_SIDE` each.
 */
export function addStatement(
  value: unknown,
  input: { text: unknown },
  context: Context,
): RuleResult<{ dispute: Dispute; event: DisputeEvent }> {
  const nowMs = nowMillis(context?.now)
  const open = openSaved(value)
  if ('field' in open) return { ok: false, problems: [open] }
  const { dispute } = open
  const side = sideInDispute(context.actor, dispute, true)
  if (typeof side !== 'string') return { ok: false, problems: [side] }
  const by = (context.actor as { userId: UserId }).userId
  // Someone who mediates it, reviews it or assigned its reviewer decides, so never takes a side,
  // even when they also belong to the client.
  const deciders = [
    ...dispute.mediators.map((m) => m.userId),
    ...(dispute.reviewer === null ? [] : [dispute.reviewer.userId, dispute.reviewer.by]),
  ]
  if (deciders.includes(by)) {
    return refusal('actor', 'You are deciding this dispute, so you can not add a statement to it.')
  }
  const atMs = writeTime(nowMs, lastActivity(dispute))
  if (atMs === null) return refusal('dispute', DATED_AFTER)
  if (dispute.statements.filter((s) => s.side === side).length >= MAX_STATEMENTS_PER_SIDE) {
    return refusal('text', `Each side can add up to ${MAX_STATEMENTS_PER_SIDE} statements.`)
  }
  const text = requiredText(input?.text, 'text', MAX_STATEMENT_LENGTH, 'Write your statement.')
  if (!text.ok) return text
  const statement: Statement = { side, by, at: stamp(atMs), text: text.value }
  const updated = { ...dispute, statements: [...dispute.statements, statement] }
  return {
    ok: true,
    value: {
      dispute: updated,
      event: eventFor('dispute.statement_added', updated, { side, actorUserId: by }),
    },
  }
}

/** A staff member who may act on this dispute, or why not. */
function staffMember(
  actor: DisputeActor,
  dispute: Dispute,
  facts: DeciderFacts | null | undefined,
): UserId | DisputeProblem {
  if (isRecord(actor) && actor.role === 'system') return { field: 'actor', message: SCOUT_REFUSED }
  if (!isRecord(actor) || actor.role !== 'staff' || !isId('usr', actor.userId)) {
    return { field: 'actor', message: 'Only NXGP staff can do this.' }
  }
  const problem = independent(actor.userId, dispute, facts, true)
  return problem ?? actor.userId
}

/**
 * A staff member takes the mediation of an open dispute at stage 1. Several can, one after
 * another, up to `MAX_MEDIATORS`: each is kept with when, and none of them, nor anyone linked
 * to them, can be the stage 2 reviewer.
 */
export function takeMediation(
  value: unknown,
  facts: DeciderFacts,
  context: Context,
): RuleResult<{ dispute: Dispute; event: DisputeEvent }> {
  const nowMs = nowMillis(context?.now)
  const open = openSaved(value)
  if ('field' in open) return { ok: false, problems: [open] }
  const { dispute } = open
  const staff = staffMember(context.actor, dispute, facts)
  if (typeof staff !== 'string') return { ok: false, problems: [staff] }
  if (dispute.stage !== 'mediation') {
    return refusal('dispute', 'This dispute is with the reviewer now.')
  }
  const atMs = writeTime(nowMs, lastActivity(dispute))
  if (atMs === null) return refusal('dispute', DATED_AFTER)
  if (dispute.mediators.some((m) => m.userId === staff)) {
    return refusal('dispute', 'You are mediating this already.')
  }
  if (dispute.mediators.length >= MAX_MEDIATORS) {
    return refusal('dispute', `Up to ${MAX_MEDIATORS} staff members can mediate one dispute.`)
  }
  const updated = {
    ...dispute,
    mediators: [...dispute.mediators, { userId: staff, at: stamp(atMs) }],
  }
  return {
    ok: true,
    value: {
      dispute: updated,
      event: eventFor('dispute.mediation_taken', updated, { actorUserId: staff }),
    },
  }
}

/**
 * A mediator passes an open dispute to stage 2, with a reason: the independent senior
 * reviewer then has `reviewBusinessDays` business days.
 */
export function escalate(
  value: unknown,
  input: { reason: unknown },
  facts: DeciderFacts,
  context: Context,
  settings: DisputeSettings,
): RuleResult<{ dispute: Dispute; event: DisputeEvent }> {
  checkDisputeSettings(settings)
  const nowMs = nowMillis(context?.now)
  const open = openSaved(value)
  if ('field' in open) return { ok: false, problems: [open] }
  const { dispute } = open
  const staff = staffMember(context.actor, dispute, facts)
  if (typeof staff !== 'string') return { ok: false, problems: [staff] }
  if (dispute.stage !== 'mediation') {
    return refusal('dispute', 'This dispute is with the reviewer already.')
  }
  if (!dispute.mediators.some((m) => m.userId === staff)) {
    return refusal('actor', 'Take the mediation before passing it on.')
  }
  const atMs = writeTime(nowMs, lastActivity(dispute))
  if (atMs === null) return refusal('dispute', DATED_AFTER)
  const reason = requiredText(
    input?.reason,
    'reason',
    MAX_DISPUTE_REASON_LENGTH,
    'Say why it needs a reviewer.',
  )
  if (!reason.ok) return reason
  const at = stamp(atMs)
  const updated: Dispute = {
    ...dispute,
    stage: 'review',
    stageStartedAt: at,
    stageDueAt: stamp(addBusinessDays(atMs, settings.reviewBusinessDays, daysOff(settings))),
    escalation: { by: staff, at, reason: reason.value },
  }
  return {
    ok: true,
    value: {
      dispute: updated,
      event: eventFor('dispute.escalated', updated, { stage: 'review', actorUserId: staff }),
    },
  }
}

/**
 * Staff assign the independent senior reviewer at stage 2. Any staff member with no tie can,
 * the mediator who escalated it included: what makes the reviewer independent is who they are,
 * which is checked here, not who picks them. The reviewer must not be a side, linked to one,
 * in the client's organization, someone who mediated it or the person assigning them, nor
 * linked to anyone who mediated it or to the person assigning them; the server reads the
 * reviewer's links and organizations. A reviewer can be replaced while there is no ruling: the
 * event names who was replaced, so a swap is never silent.
 */
export function assignReviewer(
  value: unknown,
  input: { reviewerUserId: unknown },
  facts: DeciderFacts & {
    reviewerLinkedUserIds: readonly UserId[]
    reviewerOrgIds: readonly OrganizationId[]
    reviewerLinkedOrgIds: readonly OrganizationId[]
  },
  context: Context,
): RuleResult<{ dispute: Dispute; event: DisputeEvent }> {
  const nowMs = nowMillis(context?.now)
  const open = openSaved(value)
  if ('field' in open) return { ok: false, problems: [open] }
  const { dispute } = open
  const staff = staffMember(context.actor, dispute, facts)
  if (typeof staff !== 'string') return { ok: false, problems: [staff] }
  if (dispute.stage !== 'review') return refusal('dispute', 'A reviewer comes in at stage 2.')
  const atMs = writeTime(nowMs, lastActivity(dispute))
  if (atMs === null) return refusal('dispute', DATED_AFTER)
  const reviewer = input?.reviewerUserId
  if (!isId('usr', reviewer)) return refusal('reviewer', 'Choose the reviewer.')
  const before = dispute.reviewer
  if (reviewer === before?.userId) return refusal('reviewer', 'This reviewer is assigned already.')
  const mediatorIds = dispute.mediators.map((m) => m.userId)
  if (mediatorIds.includes(reviewer)) {
    return refusal('reviewer', 'This person mediated the dispute, so they are not independent.')
  }
  // One person does not both pick the judge and judge, nor through a linked account.
  if (reviewer === staff) {
    return refusal('reviewer', 'You can not assign yourself. Another staff member assigns you.')
  }
  if ((facts.actorLinkedUserIds as readonly UserId[]).includes(reviewer)) {
    return refusal(
      'reviewer',
      'Your account is linked to this person. Another staff member assigns.',
    )
  }
  const problem = independent(
    reviewer,
    dispute,
    {
      actorLinkedUserIds: facts?.reviewerLinkedUserIds,
      actorOrgIds: facts?.reviewerOrgIds,
      actorLinkedOrgIds: facts?.reviewerLinkedOrgIds,
    } as DeciderFacts,
    false,
    [...mediatorIds, staff],
  )
  if (problem !== null) return refusal('reviewer', problem.message)
  const updated = { ...dispute, reviewer: { userId: reviewer, by: staff, at: stamp(atMs) } }
  return {
    ok: true,
    value: {
      dispute: updated,
      event: eventFor('dispute.reviewer_assigned', updated, {
        actorUserId: staff,
        reviewerUserId: reviewer,
        ...(before === null ? {} : { replacedReviewerUserId: before.userId }),
      }),
    },
  }
}

// --- The ruling ---------------------------------------------------------------------------

/**
 * The ruling: approve, partial approval or reject, with the amount the client pays and a
 * reason both sides see. At stage 1 a staff member who took the mediation rules; at stage 2,
 * only the assigned reviewer. Scout never does. The amount is all of the item for an
 * approval, none for a rejection, and part of it, in whole cents, for a partial approval.
 */
export function recordRuling(
  value: unknown,
  input: { outcome: unknown; approvedAmountCents?: unknown; reason: unknown },
  facts: DeciderFacts,
  context: Context,
): RuleResult<{ dispute: Dispute & { ruling: Ruling }; event: DisputeEvent }> {
  const nowMs = nowMillis(context?.now)
  const open = openSaved(value)
  if ('field' in open) return { ok: false, problems: [open] }
  const { dispute } = open
  const actor = context.actor
  if (isRecord(actor) && actor.role === 'system') {
    return refusal('actor', 'Scout drafts a summary. A person rules.')
  }
  let by: UserId
  if (dispute.stage === 'mediation') {
    const staff = staffMember(actor, dispute, facts)
    if (typeof staff !== 'string') return { ok: false, problems: [staff] }
    if (!dispute.mediators.some((m) => m.userId === staff)) {
      return refusal('actor', 'Take the mediation before ruling on it.')
    }
    by = staff
  } else {
    if (!isRecord(actor) || actor.role !== 'reviewer' || !isId('usr', actor.userId)) {
      return refusal('actor', 'At stage 2 only the assigned reviewer rules.')
    }
    if (dispute.reviewer === null || actor.userId !== dispute.reviewer.userId) {
      return refusal('actor', 'You are not the reviewer assigned to this dispute.')
    }
    // Not linked to anyone who mediated it or assigned them, checked again as the links stand.
    const problem = independent(actor.userId, dispute, facts, true, [
      ...dispute.mediators.map((m) => m.userId),
      dispute.reviewer.by,
    ])
    if (problem !== null) return { ok: false, problems: [problem] }
    by = actor.userId
  }
  const atMs = writeTime(nowMs, lastActivity(dispute))
  if (atMs === null) return refusal('dispute', DATED_AFTER)
  const outcome = input?.outcome
  if (!isOneOf(OUTCOMES, outcome)) {
    return refusal('outcome', 'Choose approve, partial approval or reject.')
  }
  const total = dispute.amountCents
  let amount: number
  if (outcome === 'approve') amount = total
  else if (outcome === 'reject') amount = 0
  else {
    const given = input.approvedAmountCents
    if (!isSafeWhole(given, 1, total - 1)) {
      return refusal(
        'amount',
        `For a partial approval, give an amount in whole cents above 0 and below ${total}.`,
      )
    }
    amount = given
  }
  if (outcome !== 'partial_approval' && input.approvedAmountCents !== undefined) {
    if (input.approvedAmountCents !== amount) {
      return refusal(
        'amount',
        'An approval pays all of it and a rejection none: leave the amount out.',
      )
    }
  }
  const reason = requiredText(
    input?.reason,
    'reason',
    MAX_DISPUTE_REASON_LENGTH,
    'Say why, for both sides.',
  )
  if (!reason.ok) return reason
  const ruling: Ruling = {
    outcome,
    approvedAmountCents: amount,
    reason: reason.value,
    by,
    at: stamp(atMs),
    stage: dispute.stage,
  }
  const updated = { ...dispute, ruling }
  return {
    ok: true,
    value: {
      dispute: updated,
      event: eventFor('dispute.ruled', updated, {
        stage: dispute.stage,
        outcome,
        approvedAmountCents: amount,
        currency: dispute.currency,
        actorUserId: by,
      }),
    },
  }
}

// --- What people see ----------------------------------------------------------------------

export type DisputeNotice = {
  stage: Stage
  status: 'open' | 'ruled'
  openedAt: string
  openedBySide: Side
  /** The deadline of the stage it is in, while it is open. */
  dueAt: string | null
  ruling: {
    outcome: Outcome
    approvedAmountCents: number
    currency: string
    reason: string
    at: string
  } | null
}

/**
 * What a side of the dispute sees: where it stands and, once ruled, the outcome and the
 * reason. Both sides see the same. Who mediated or reviewed it is not shown here.
 */
export function disputeNotice(value: unknown, actor: DisputeActor): RuleResult<DisputeNotice> {
  const dispute = readDispute(value)
  if (dispute === null) return refusal('dispute', 'The dispute could not be read.')
  const side = sideInDispute(actor, dispute)
  if (typeof side !== 'string') return { ok: false, problems: [side] }
  const r = dispute.ruling
  return {
    ok: true,
    value: {
      stage: dispute.stage,
      status: r === null ? 'open' : 'ruled',
      openedAt: dispute.openedAt,
      openedBySide: dispute.openedBySide,
      dueAt: r === null ? dispute.stageDueAt : null,
      ruling:
        r === null
          ? null
          : {
              outcome: r.outcome,
              approvedAmountCents: r.approvedAmountCents,
              currency: dispute.currency,
              reason: r.reason,
              at: r.at,
            },
    },
  }
}

export type CaseFile = {
  dispute: Dispute
  /** The evidence by kind, as attached. */
  evidence: Record<EvidenceKind, string[]>
  evidenceLeftOut: LeftOut
  statements: Record<Side, Statement[]>
  timeline: {
    at: string
    what: 'opened' | 'statement' | 'mediation_taken' | 'escalated' | 'reviewer_assigned' | 'ruled'
    side?: Side
  }[]
  overdue: boolean
}

/**
 * Everything about a dispute in one view, for staff and its reviewer: the evidence by kind,
 * each side's statements, the timeline and whether the stage is overdue. Nobody tied to a
 * side sees it.
 */
export function caseFile(
  value: unknown,
  facts: DeciderFacts,
  context: Context,
): RuleResult<CaseFile> {
  const nowMs = nowMillis(context?.now)
  const dispute = readDispute(value)
  if (dispute === null) return refusal('dispute', 'The dispute could not be read.')
  const actor = context.actor
  if (isRecord(actor) && actor.role === 'system') return refusal('actor', SCOUT_REFUSED)
  const isReviewer =
    isRecord(actor) &&
    actor.role === 'reviewer' &&
    isId('usr', actor.userId) &&
    actor.userId === dispute.reviewer?.userId
  if (!isReviewer && (!isRecord(actor) || actor.role !== 'staff' || !isId('usr', actor.userId))) {
    return refusal('actor', 'Only NXGP staff and the assigned reviewer can see the case file.')
  }
  const problem = independent((actor as { userId: UserId }).userId, dispute, facts, true)
  if (problem !== null) return { ok: false, problems: [problem] }
  const evidence = Object.fromEntries(
    EVIDENCE_KINDS.map((kind) => [kind, [] as string[]]),
  ) as Record<EvidenceKind, string[]>
  for (const e of dispute.evidence) evidence[e.kind].push(e.ref)
  const timeline: CaseFile['timeline'] = [
    { at: dispute.openedAt, what: 'opened', side: dispute.openedBySide },
  ]
  for (const s of dispute.statements) timeline.push({ at: s.at, what: 'statement', side: s.side })
  for (const m of dispute.mediators) timeline.push({ at: m.at, what: 'mediation_taken' })
  if (dispute.escalation !== null) timeline.push({ at: dispute.escalation.at, what: 'escalated' })
  if (dispute.reviewer !== null) {
    timeline.push({ at: dispute.reviewer.at, what: 'reviewer_assigned' })
  }
  if (dispute.ruling !== null) timeline.push({ at: dispute.ruling.at, what: 'ruled' })
  timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return {
    ok: true,
    value: {
      dispute,
      evidence,
      evidenceLeftOut: dispute.evidenceLeftOut,
      statements: {
        client: dispute.statements.filter((s) => s.side === 'client'),
        developer: dispute.statements.filter((s) => s.side === 'developer'),
      },
      timeline,
      overdue: dispute.ruling === null && nowMs > Date.parse(dispute.stageDueAt),
    },
  }
}

/** How many times each key appears, skipping the ones that are not there. */
function countBy(keys: (string | undefined)[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const key of keys) if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1)
  return counts
}

/** The item a dispute is about, as one key. */
const itemKey = (d: Dispute) => `${d.engagementId}\u0000${d.itemKind}\u0000${d.itemId}`

/**
 * The open disputes for the /ops/disputes queue, the soonest deadline first, each marked when
 * its stage is overdue. A dispute that does not read is listed in `failures`, not left out, and
 * so is each of two rows with one id or about one item: either is broken data.
 */
export function disputesDue(
  disputes: readonly unknown[],
  now: string,
): {
  due: { index: number; disputeId: string | null; stage: Stage; dueAt: string; overdue: boolean }[]
  failures: number[]
} {
  const nowMs = nowMillis(now)
  if (!Array.isArray(disputes) || disputes.length > MAX_ROWS) {
    throw new RangeError(`disputes must be a list of at most ${MAX_ROWS}`)
  }
  const due: {
    index: number
    disputeId: string | null
    stage: Stage
    dueAt: string
    overdue: boolean
  }[] = []
  const failures: number[] = []
  const read = Array.from(disputes as unknown[]).map(readDispute)
  const ids = countBy(read.map((d) => d?.id ?? undefined))
  const items = countBy(read.map((d) => (d === null ? undefined : itemKey(d))))
  read.forEach((dispute, index) => {
    if (
      dispute === null ||
      (dispute.id !== null && (ids.get(dispute.id) as number) > 1) ||
      (items.get(itemKey(dispute)) as number) > 1
    ) {
      return void failures.push(index)
    }
    if (dispute.ruling !== null) return
    due.push({
      index,
      disputeId: dispute.id,
      stage: dispute.stage,
      dueAt: dispute.stageDueAt,
      overdue: nowMs > Date.parse(dispute.stageDueAt),
    })
  })
  due.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.index - b.index)
  return { due, failures }
}

/** What finance needs from a ruling: what is paid for the item, in whole cents. */
export function rulingForFinance(value: unknown): RuleResult<{
  disputeId: string
  engagementId: string
  itemId: string
  itemKind: ApprovalItem['kind']
  outcome: Outcome
  approvedAmountCents: number
  /** What the item was submitted for, so finance can see what is not paid. */
  itemAmountCents: number
  currency: string
  ruledAt: string
}> {
  const dispute = readDispute(value)
  if (dispute === null || dispute.id === null) {
    return refusal('dispute', 'The dispute could not be read.')
  }
  if (dispute.ruling === null) return refusal('dispute', 'This dispute has no ruling yet.')
  return {
    ok: true,
    value: {
      disputeId: dispute.id,
      engagementId: dispute.engagementId,
      itemId: dispute.itemId,
      itemKind: dispute.itemKind,
      outcome: dispute.ruling.outcome,
      approvedAmountCents: dispute.ruling.approvedAmountCents,
      itemAmountCents: dispute.amountCents,
      currency: dispute.currency,
      ruledAt: dispute.ruling.at,
    },
  }
}

/**
 * The disputes upheld against a developer, for their tier review (certification's
 * `upheldDisputeIds`): ruled, about their work, and not a full approval. A dispute that does
 * not read, or has no id, refuses the whole list, since leaving it out could hide one. So do
 * two rows with one id that differ, and two disputes about one item: an item is disputed once,
 * so either is broken data, and counting it could be wrong either way.
 */
export function upheldDisputeIds(
  disputes: readonly unknown[],
  developerUserId: UserId,
): RuleResult<string[]> {
  if (!isId('usr', developerUserId)) return refusal('actor', 'Whose disputes these are is unknown.')
  if (!Array.isArray(disputes) || disputes.length > MAX_ROWS) {
    return refusal('dispute', 'The disputes could not be read.')
  }
  const ids = new Set<string>()
  const byId = new Map<string, string>()
  const byItem = new Map<string, string>()
  for (const raw of Array.from(disputes as unknown[])) {
    const dispute = readDispute(raw)
    if (dispute === null || dispute.id === null) {
      return refusal('dispute', 'A dispute could not be read.')
    }
    const same = JSON.stringify(dispute)
    const before = byId.get(dispute.id)
    if (before !== undefined && before !== same) {
      return refusal('dispute', 'Two disputes share an id but differ.')
    }
    byId.set(dispute.id, same)
    const item = itemKey(dispute)
    const other = byItem.get(item)
    if (other !== undefined && other !== dispute.id) {
      return refusal('dispute', 'Two disputes are about the same item.')
    }
    byItem.set(item, dispute.id)
    if (dispute.developerUserId !== developerUserId) continue
    if (dispute.ruling !== null && dispute.ruling.outcome !== 'approve') ids.add(dispute.id)
  }
  return { ok: true, value: [...ids].sort() }
}

// --- Scout --------------------------------------------------------------------------------

/** What a draft can cite: the opener's reason, a statement by its place, or a piece of evidence. */
export type ScoutSource = { kind: EvidenceKind | 'reason' | 'statement'; ref: string }

export type ScoutDisputeDraft = {
  label: typeof SCOUT_LABEL
  notARuling: true
  text: string
  /** What the draft was written from, at most `MAX_SOURCES`; both sides, once either spoke. */
  sources: ScoutSource[]
}

/** How many sources a draft cites: room for the reason, every statement and some evidence. */
export const MAX_SOURCES = 64
/** The longest draft summary. */
export const MAX_DRAFT_LENGTH = 4000

const KIND_WORDS: Record<EvidenceKind, [string, string]> = {
  timesheet: ['timesheet', 'timesheets'],
  deliverable: ['deliverable', 'deliverables'],
  message: ['Workroom message', 'Workroom messages'],
  file: ['Workroom file', 'Workroom files'],
  commit: ['commit', 'commits'],
}

const counted = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`

/**
 * Everything in a dispute a draft can cite, with the side it is from: the reason is the
 * opener's, a statement is `statement-1` onwards in the record's order, and evidence is no
 * side's.
 */
function disputeSources(dispute: Dispute): (ScoutSource & { side: Side | null })[] {
  return [
    { kind: 'reason', ref: 'reason', side: dispute.openedBySide },
    ...dispute.statements.map((st, i) => ({
      kind: 'statement' as const,
      ref: `statement-${i + 1}`,
      side: st.side,
    })),
    ...dispute.evidence.map((e) => ({ kind: e.kind, ref: e.ref, side: null })),
  ]
}

/** How many digits a currency's minor unit has: 2 for EUR, 0 for JPY. */
function minorDigits(currency: string): number {
  try {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits
    return typeof digits === 'number' ? digits : 2
  } catch {
    return 2
  }
}

/**
 * Scout's outline of a dispute from its record: what it is about, who opened it, where it
 * stands, where each side's case is, and the evidence. It cites the reason, each statement and
 * the evidence as its sources, so both sides are there. It is marked "not a ruling", quotes
 * nobody and names no person: a mediator or the reviewer rules. It carries the amount, so the
 * caller shows it only to staff and the reviewer, as with `caseFile`.
 */
export function draftDisputeSummary(value: unknown): ScoutDisputeDraft {
  const dispute = readDispute(value)
  if (dispute === null) {
    return {
      label: SCOUT_LABEL,
      notARuling: true,
      text: 'This dispute could not be read. A person decides what happens next.',
      sources: [],
    }
  }
  const counts = new Map<EvidenceKind, number>()
  for (const e of dispute.evidence) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1)
  const evidence = EVIDENCE_KINDS.filter((k) => counts.has(k))
    .map((k) => counted(counts.get(k) as number, KIND_WORDS[k]))
    .join(', ')
  const all = disputeSources(dispute)
  const sideCase = (side: Side) => {
    const parts: string[] = []
    if (dispute.openedBySide === side) parts.push('the reason it was opened [reason]')
    const said = all.filter((src) => src.kind === 'statement' && src.side === side)
    if (said.length > 0) {
      const refs = said.map((src) => src.ref).join(', ')
      parts.push(`${counted(said.length, ['statement', 'statements'])} [${refs}]`)
    }
    return parts.length > 0 ? parts.join(' and ') : 'nothing yet'
  }
  const item = dispute.itemKind === 'milestone' ? 'a milestone' : 'a timesheet'
  const stage =
    dispute.stage === 'mediation' ? 'stage 1, staff mediation' : 'stage 2, independent review'
  const digits = minorDigits(dispute.currency)
  const amount = `${(dispute.amountCents / 10 ** digits).toFixed(digits)} ${dispute.currency}`
  const leftOut = EVIDENCE_KINDS.reduce((total, k) => total + dispute.evidenceLeftOut[k], 0)
  return {
    label: SCOUT_LABEL,
    notARuling: true,
    text:
      `A dispute about ${item} of ${amount}, opened by the ${dispute.openedBySide} on ` +
      `${stamp(Date.parse(dispute.openedAt)).slice(0, 10)}. It is at ${stage}. ` +
      `The client's side: ${sideCase('client')}. ` +
      `The developer's side: ${sideCase('developer')}. Evidence: ${evidence}` +
      `${leftOut > 0 ? `, and ${leftOut} more not attached` : ''}. A person rules.`,
    sources: all.slice(0, MAX_SOURCES).map(({ kind, ref }) => ({ kind, ref })),
  }
}

/**
 * Checks a summary the AI layer wrote before staff or the reviewer see it: marked "not a
 * ruling", text a person could have written, and sources that are all in this dispute, cited
 * once each, with both sides cited once each has said something. A person still rules.
 */
export function checkDisputeDraft(draft: unknown, value: unknown): RuleResult<ScoutDisputeDraft> {
  const dispute = readDispute(value)
  if (dispute === null) return refusal('dispute', 'The dispute could not be read.')
  if (!isRecord(draft) || draft.label !== SCOUT_LABEL || draft.notARuling !== true) {
    return refusal('text', `A draft is marked "${SCOUT_LABEL}".`)
  }
  const text = requiredText(draft.text, 'text', MAX_DRAFT_LENGTH, 'Write the summary.')
  if (!text.ok) return text
  const raw: unknown = draft.sources
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SOURCES) {
    return refusal('sources', `Cite from 1 to ${MAX_SOURCES} sources in this dispute.`)
  }
  const known = new Map(disputeSources(dispute).map((src) => [`${src.kind}\u0000${src.ref}`, src]))
  const cited = new Set<string>()
  const sources: ScoutSource[] = []
  for (const source of Array.from(raw as unknown[])) {
    // A model can send any shape: only text is looked up, so a bad one is refused, not a crash.
    const { kind, ref } = isRecord(source) ? source : {}
    const key = typeof kind === 'string' && typeof ref === 'string' ? `${kind}\u0000${ref}` : ''
    const found = known.get(key)
    if (found === undefined || cited.has(key)) {
      return refusal('sources', 'Cite only what is in this dispute, once each.')
    }
    cited.add(key)
    sources.push({ kind: found.kind, ref: found.ref })
  }
  for (const side of SIDES) {
    const has = [...known.values()].filter((src) => src.side === side)
    if (has.length > 0 && !has.some((src) => cited.has(`${src.kind}\u0000${src.ref}`))) {
      return refusal('sources', `Cite the ${side}'s side too: their reason or a statement.`)
    }
  }
  return { ok: true, value: { label: SCOUT_LABEL, notARuling: true, text: text.value, sources } }
}
