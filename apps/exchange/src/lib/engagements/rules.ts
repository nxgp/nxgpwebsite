/**
 * Engagement rules (NXGP-45, spec §14 Engagement).
 *
 * Pure functions: no database, no network, no clock. An engagement records who is
 * working with whom. Invoices and payouts are handled outside the platform for now,
 * so nothing here takes, holds or moves money.
 *
 * Only NXGP staff create and change engagements. When Scout drafts one, the staff
 * member who checks it is the one who saves it: no automated process can save or
 * change a record (EXCHANGE.md, "people decide").
 *
 * Each write returns the record to save and the domain event to emit with it. The
 * database saves both in one transaction (spec §13) and has to enforce the staff-only
 * rule and the status changes itself too: these checks tell a person what to fix
 * before saving, they are not the only guard.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'

export const ENGAGEMENT_STATUSES = [
  'proposed',
  'active',
  'paused',
  'completed',
  'cancelled',
] as const
export type EngagementStatus = (typeof ENGAGEMENT_STATUSES)[number]

export const ENGAGEMENT_TYPES = ['hourly', 'fixed', 'retainer'] as const
export type EngagementType = (typeof ENGAGEMENT_TYPES)[number]

/** How the placement came about: an NXGP shortlist, a client's own pick, or NXGP-led work. */
export const ENGAGEMENT_SOURCES = ['nxgp_shortlist', 'client_picked', 'nxgp_led'] as const
export type EngagementSource = (typeof ENGAGEMENT_SOURCES)[number]

/** What the agreed rate pays for. */
export const RATE_UNITS = {
  hourly: 'hour',
  fixed: 'project',
  retainer: 'month',
} as const satisfies Record<EngagementType, string>

/** A sanity limit that catches typos such as 300 for 30. */
export const MAX_HOURS_PER_WEEK = 80
export const MAX_BILLING_REFERENCE_LENGTH = 500
const MAX_BRIEF_ID_LENGTH = 100
/** Dates outside these are typos, such as 0207 or 2207 for 2027. */
export const EARLIEST_DATE = '2000-01-01'
export const LATEST_DATE = '2099-12-31'

/** The fields staff fill in, or that Scout drafts for staff to check. */
export type EngagementDetails = {
  clientOrgId: OrganizationId
  developerUserId: UserId
  /** The brief it came from, or null for an intro without one. */
  briefId: string | null
  type: EngagementType
  /**
   * The developer's agreed rate in whole cents: per hour (hourly), for the whole
   * project (fixed) or per month (retainer).
   */
  rateCents: number
  /** ISO 4217 code, for example "USD". */
  currency: string
  /** Whole hours a week. The developer's availability drops by this while it is active. */
  hoursPerWeek: number
  /** YYYY-MM-DD */
  startDate: string
  /** YYYY-MM-DD, or null when it has no planned end. */
  plannedEndDate: string | null
  source: EngagementSource
  /** Invoice or PO number, or a note. Free text. */
  billingReference: string | null
}

export type EngagementOrigin = 'staff' | 'scout_draft'

export type Engagement = EngagementDetails & {
  status: EngagementStatus
  /** Invoices and payouts happen outside the platform in this story. */
  billing: 'offline'
  /** Whether Scout drafted the record. Either way a staff member checked and saved it. */
  origin: EngagementOrigin
  /** The staff member who saved it. */
  savedBy: UserId
}

/**
 * Field values as they arrive from a form or a Scout draft, not yet checked. A
 * field left out, `undefined`, `null` or an empty string counts as not given.
 */
export type EngagementDraft = { [K in keyof EngagementDetails]?: unknown }

/** Who is acting. Only `staff` can save or change an engagement. */
export type EngagementActor =
  | { role: 'staff' | 'client' | 'developer'; userId: UserId }
  /** An automated process, such as Scout or a scheduled job. */
  | { role: 'system'; id: string }

/** `changes` stands for the set of fields sent, rather than one of them. */
export type EngagementField = keyof EngagementDetails | 'status' | 'origin' | 'actor' | 'changes'

/** What is wrong and how to fix it, in words a staff member can act on. */
export type EngagementProblem = { field: EngagementField; message: string }

export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: EngagementProblem[] }

/** A record after a write: any extra fields (such as its database id) carried over. */
export type Saved<T extends Engagement> = Omit<T, keyof Engagement> & Engagement

export type EngagementEventType =
  | 'engagement.created'
  | 'engagement.updated'
  | 'engagement.activated'
  | 'engagement.paused'
  | 'engagement.resumed'
  /** Starts the review requests (Epic 5). */
  | 'engagement.completed'
  | 'engagement.cancelled'

/** The domain event to emit, through the outbox, with the write. */
export type EngagementEvent = {
  type: EngagementEventType
  clientOrgId: OrganizationId
  developerUserId: UserId
  /** The status after the write. */
  status: EngagementStatus
  /** The status before a status change. */
  from?: EngagementStatus
  /** The fields an update changed. */
  changed?: (keyof EngagementDetails)[]
}

const NEXT_STATUSES: Readonly<Record<EngagementStatus, readonly EngagementStatus[]>> = {
  proposed: ['active', 'cancelled'],
  active: ['paused', 'completed', 'cancelled'],
  paused: ['active', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
}

/** A new placement is either still being agreed, or already agreed. */
const INITIAL_STATUSES = ['proposed', 'active'] as const
export type InitialEngagementStatus = (typeof INITIAL_STATUSES)[number]

/** Statuses after which only the billing reference can change. */
const FINISHED_STATUSES: readonly EngagementStatus[] = ['completed', 'cancelled']

/** Who the placement is between. These never change once it is saved. */
const PARTY_FIELDS = ['clientOrgId', 'developerUserId'] as const

const EDITABLE_FIELDS = [
  'briefId',
  'type',
  'rateCents',
  'currency',
  'hoursPerWeek',
  'startDate',
  'plannedEndDate',
  'source',
  'billingReference',
] as const satisfies readonly (keyof EngagementDetails)[]
type EditableField = (typeof EDITABLE_FIELDS)[number]

/** Set when the record is saved or by its own action, never typed into the form. */
const RECORD_FIELDS = ['status', 'billing', 'origin', 'savedBy'] as const

/** The statuses a placement can move to from `status`. */
export function nextStatuses(status: EngagementStatus): readonly EngagementStatus[] {
  return Object.hasOwn(NEXT_STATUSES, status) ? NEXT_STATUSES[status] : []
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value)

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date written YYYY-MM-DD: 2027-02-30 is not one. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = ISO_DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** Anything a person can see: not a space, a control or an invisible format character. */
const VISIBLE = /[^\s\p{Cc}\p{Cf}]/u

/** A string with its outer spaces removed; null when nothing was given; undefined if not text. */
function optionalText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return undefined
  return VISIBLE.test(value) ? value.trim() : null
}

/** A date within the sanity range; null when nothing was given; undefined if not usable. */
function optionalDate(value: unknown): string | null | undefined {
  const text = optionalText(value)
  if (text === null || text === undefined) return text
  return isIsoDate(text) && text >= EARLIEST_DATE && text <= LATEST_DATE ? text : undefined
}

function readBillingReference(
  value: unknown,
): { value: string | null } | { problem: EngagementProblem } {
  const reference = optionalText(value)
  if (reference === undefined) {
    return {
      problem: { field: 'billingReference', message: 'Enter the invoice or PO reference as text.' },
    }
  }
  if (reference !== null && reference.length > MAX_BILLING_REFERENCE_LENGTH) {
    return {
      problem: {
        field: 'billingReference',
        message: `Keep the invoice or PO reference to ${MAX_BILLING_REFERENCE_LENGTH} characters.`,
      },
    }
  }
  return { value: reference }
}

/** Checks every field and returns the cleaned values, or what is wrong with them. */
function readDetails(draft: EngagementDraft): {
  details: EngagementDetails | null
  problems: EngagementProblem[]
} {
  const problems: EngagementProblem[] = []
  const problem = (field: EngagementField, message: string) => problems.push({ field, message })

  const { clientOrgId, developerUserId, type, rateCents, hoursPerWeek, source } = draft
  if (!isId('org', clientOrgId)) problem('clientOrgId', 'Choose the client organization.')
  if (!isId('usr', developerUserId)) problem('developerUserId', 'Choose the developer.')

  const briefId = optionalText(draft.briefId)
  if (briefId === undefined || (briefId !== null && briefId.length > MAX_BRIEF_ID_LENGTH)) {
    problem('briefId', 'Choose the brief this placement came from, or leave it empty for an intro.')
  }

  if (!isOneOf(ENGAGEMENT_TYPES, type)) {
    problem('type', 'Choose hourly, fixed price or monthly retainer.')
  }

  if (!Number.isSafeInteger(rateCents) || (rateCents as number) <= 0) {
    problem('rateCents', 'Enter the agreed rate as a positive amount in whole cents.')
  }

  const currency = typeof draft.currency === 'string' ? draft.currency.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(currency)) {
    problem('currency', 'Enter a three-letter currency code, such as USD.')
  }

  if (
    !Number.isSafeInteger(hoursPerWeek) ||
    (hoursPerWeek as number) < 1 ||
    (hoursPerWeek as number) > MAX_HOURS_PER_WEEK
  ) {
    problem(
      'hoursPerWeek',
      `Enter the hours a week as a whole number from 1 to ${MAX_HOURS_PER_WEEK}.`,
    )
  }

  const range = `between ${EARLIEST_DATE.slice(0, 4)} and ${LATEST_DATE.slice(0, 4)}`
  const startDate = optionalDate(draft.startDate)
  if (!startDate) problem('startDate', `Enter the start date as YYYY-MM-DD, ${range}.`)

  const plannedEndDate = optionalDate(draft.plannedEndDate)
  if (plannedEndDate === undefined) {
    problem('plannedEndDate', `Enter the planned end as YYYY-MM-DD, ${range}, or leave it empty.`)
  } else if (plannedEndDate !== null && startDate && plannedEndDate < startDate) {
    problem('plannedEndDate', "The planned end can't be before the start date.")
  }

  if (!isOneOf(ENGAGEMENT_SOURCES, source)) {
    problem('source', 'Choose how the placement was sourced.')
  }

  const billingReference = readBillingReference(draft.billingReference)
  if ('problem' in billingReference) problems.push(billingReference.problem)

  if (problems.length > 0 || !startDate || 'problem' in billingReference) {
    return { details: null, problems }
  }
  return {
    details: {
      clientOrgId: clientOrgId as OrganizationId,
      developerUserId: developerUserId as UserId,
      briefId: briefId as string | null,
      type: type as EngagementType,
      rateCents: rateCents as number,
      currency,
      hoursPerWeek: hoursPerWeek as number,
      startDate,
      plannedEndDate: plannedEndDate as string | null,
      source: source as EngagementSource,
      billingReference: billingReference.value,
    },
    problems,
  }
}

/** The editable details of a saved record. */
const detailsOf = (engagement: Engagement): EngagementDetails => ({
  clientOrgId: engagement.clientOrgId,
  developerUserId: engagement.developerUserId,
  briefId: engagement.briefId,
  type: engagement.type,
  rateCents: engagement.rateCents,
  currency: engagement.currency,
  hoursPerWeek: engagement.hoursPerWeek,
  startDate: engagement.startDate,
  plannedEndDate: engagement.plannedEndDate,
  source: engagement.source,
  billingReference: engagement.billingReference,
})

/**
 * A sent value the way it would be stored, so a form that sends back an unchanged
 * record ("" for an empty date, "usd" for USD) is not read as a change.
 */
function asStored(field: EditableField, value: unknown): unknown {
  if (field === 'currency') return typeof value === 'string' ? value.trim().toUpperCase() : value
  if (field === 'briefId' || field === 'startDate' || field === 'plannedEndDate') {
    const text = optionalText(value)
    return text === undefined ? value : text
  }
  return value
}

/** Only a signed-in staff member may write. Scout and other jobs only draft. */
function staffProblems(actor: EngagementActor): EngagementProblem[] {
  if (actor.role === 'staff' && isId('usr', actor.userId)) return []
  const message =
    actor.role === 'system'
      ? 'Scout and other automated jobs only draft a placement. A staff member checks and saves it.'
      : 'Only NXGP staff can save or change a placement.'
  return [{ field: 'actor', message }]
}

/** Shown back to the person, so a long key is cut short. */
function keyProblem(key: string): EngagementProblem {
  const characters = Array.from(key)
  const shown = characters.length > 40 ? `${characters.slice(0, 40).join('')}...` : key
  return isOneOf(RECORD_FIELDS, key)
    ? { field: 'changes', message: `"${shown}" is set when the placement is saved, not entered.` }
    : { field: 'changes', message: `"${shown}" is not a placement field.` }
}

const eventFor = (
  type: EngagementEventType,
  engagement: Engagement,
  extra: Pick<EngagementEvent, 'from' | 'changed'> = {},
): EngagementEvent => ({
  type,
  clientOrgId: engagement.clientOrgId,
  developerUserId: engagement.developerUserId,
  status: engagement.status,
  ...extra,
})

/**
 * Checks a new placement before staff save it. Staff choose whether it starts as
 * `proposed` (still being agreed) or `active` (agreed, so it takes the developer's
 * hours from its start date). Billing is always offline. A placement saved as active
 * emits `engagement.created` with that status, not a separate activation.
 */
export function checkNewEngagement(
  draft: EngagementDraft,
  options: { actor: EngagementActor; status: InitialEngagementStatus; origin?: EngagementOrigin },
): RuleResult<{ engagement: Engagement; event: EngagementEvent }> {
  const { actor, status, origin = 'staff' } = options
  const problems = staffProblems(actor)
  for (const [key, value] of Object.entries(draft)) {
    if (value === undefined || isOneOf(PARTY_FIELDS, key) || isOneOf(EDITABLE_FIELDS, key)) continue
    problems.push(keyProblem(key))
  }
  if (!isOneOf(INITIAL_STATUSES, status)) {
    problems.push({
      field: 'status',
      message: 'Choose whether the placement starts as proposed or active.',
    })
  }
  if (origin !== 'staff' && origin !== 'scout_draft') {
    problems.push({ field: 'origin', message: 'Say whether staff or Scout drafted the placement.' })
  }
  const read = readDetails(draft)
  problems.push(...read.problems)
  if (problems.length > 0 || !read.details || actor.role !== 'staff') return { ok: false, problems }

  const engagement: Engagement = {
    ...read.details,
    status,
    billing: 'offline',
    origin,
    savedBy: actor.userId,
  }
  return { ok: true, value: { engagement, event: eventFor('engagement.created', engagement) } }
}

function statusEventType(from: EngagementStatus, to: EngagementStatus): EngagementEventType {
  if (to === 'active') return from === 'paused' ? 'engagement.resumed' : 'engagement.activated'
  if (to === 'paused') return 'engagement.paused'
  if (to === 'completed') return 'engagement.completed'
  return 'engagement.cancelled'
}

/** "An active placement", "A paused placement". */
const aPlacement = (status: string) => `${/^[aeiou]/.test(status) ? 'An' : 'A'} ${status} placement`

/** "paused, completed or cancelled". */
const either = (items: readonly string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`

function transitionProblem(from: EngagementStatus, to: EngagementStatus): string {
  if (from === to) return `This placement is already ${to}.`
  const allowed = nextStatuses(from)
  if (allowed.length === 0) return `${aPlacement(from)} can't change status.`
  return `${aPlacement(from)} can't become ${to}. It can become ${either(allowed)}.`
}

/**
 * Moves a placement to another status. Completing it emits `engagement.completed`,
 * which starts the review requests; cancelling does not.
 */
export function changeStatus<T extends Engagement>(
  engagement: T,
  to: EngagementStatus,
  actor: EngagementActor,
): RuleResult<{ engagement: Saved<T>; event: EngagementEvent }> {
  const problems = staffProblems(actor)
  if (!isOneOf(ENGAGEMENT_STATUSES, to) || !nextStatuses(engagement.status).includes(to)) {
    problems.push({ field: 'status', message: transitionProblem(engagement.status, to) })
  }
  if (problems.length > 0) return { ok: false, problems }

  const updated = { ...engagement, status: to } as Saved<T>
  const event = eventFor(statusEventType(engagement.status, to), updated, {
    from: engagement.status,
  })
  return { ok: true, value: { engagement: updated, event } }
}

/**
 * Edits a placement's details. A field left out, or set to `undefined`, keeps its
 * value; `null` or an empty string clears an optional one. The client and developer
 * can't change, and the status changes only through `changeStatus`. A new type needs
 * a new rate, since the rate means something else for each type. The old figure counts
 * as not entered, because a form that sends every field sends it back unchanged. If the
 * figure really stays the same, staff say so with `sameRateConfirmed`, which a form sets
 * only from a deliberate control, such as a ticked box next to the rate.
 *
 * Once a placement is completed or cancelled, only its billing reference can change,
 * because invoices can follow later. Only that field is checked then, so a stored
 * value that a later rule would refuse can't block it.
 */
export function updateEngagement<T extends Engagement>(
  engagement: T,
  changes: EngagementDraft,
  actor: EngagementActor,
  options: { sameRateConfirmed?: boolean } = {},
): RuleResult<{
  engagement: Saved<T>
  event: EngagementEvent | null
  changed: (keyof EngagementDetails)[]
}> {
  const problems = staffProblems(actor)
  const given: Partial<Record<EditableField, unknown>> = {}
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue
    if (isOneOf(PARTY_FIELDS, key)) {
      if (value !== engagement[key]) {
        problems.push({
          field: key,
          message:
            "The client and developer of a placement can't change. Cancel it and create a new one.",
        })
      }
    } else if (key === 'status') {
      problems.push({
        field: 'status',
        message: 'Change the status with its own action, not as an edit.',
      })
    } else if (isOneOf(EDITABLE_FIELDS, key)) {
      given[key] = value
    } else {
      problems.push(keyProblem(key))
    }
  }

  let next: EngagementDetails | null = null
  if (FINISHED_STATUSES.includes(engagement.status)) {
    const locked = EDITABLE_FIELDS.filter(
      (field) =>
        field !== 'billingReference' &&
        field in given &&
        asStored(field, given[field]) !== engagement[field],
    )
    if (locked.length > 0) {
      problems.push({
        field: 'changes',
        message:
          `This placement is ${engagement.status}, ` +
          'so only its invoice or PO reference can change.',
      })
    }
    const reference = readBillingReference(
      'billingReference' in given ? given.billingReference : engagement.billingReference,
    )
    if ('problem' in reference) problems.push(reference.problem)
    else next = { ...detailsOf(engagement), billingReference: reference.value }
  } else {
    const newType = isOneOf(ENGAGEMENT_TYPES, given.type) && given.type !== engagement.type
    if (newType && !('rateCents' in given)) {
      problems.push({
        field: 'rateCents',
        message: 'Enter the rate again: it means something else for the new type.',
      })
    } else if (
      newType &&
      given.rateCents === engagement.rateCents &&
      options?.sameRateConfirmed !== true
    ) {
      // The old figure counts as not entered: a form that sends every field sends it back.
      problems.push({
        field: 'rateCents',
        message:
          'That is the rate from before. Enter the rate for the new type, ' +
          'or confirm that it stays the same.',
      })
    }
    const read = readDetails({ ...detailsOf(engagement), ...given })
    problems.push(...read.problems)
    next = read.details
  }
  if (problems.length > 0 || !next) return { ok: false, problems }

  const details = next
  const changed = EDITABLE_FIELDS.filter((field) => details[field] !== engagement[field])
  if (changed.length === 0) {
    return { ok: true, value: { engagement: { ...engagement } as Saved<T>, event: null, changed } }
  }
  const updated = { ...engagement, ...details } as Saved<T>
  const event = eventFor('engagement.updated', updated, { changed })
  return { ok: true, value: { engagement: updated, event, changed } }
}

export type WeeklyAvailability = {
  /** Hours a week taken by active placements on that date. */
  committedHours: number
  /** The developer's hours minus the committed ones, never below zero. */
  availableHours: number
  /** How far the commitments go over the developer's hours, or 0. */
  overbookedBy: number
}

type AvailabilityEngagement = Pick<
  Engagement,
  'developerUserId' | 'status' | 'hoursPerWeek' | 'startDate'
>

/** Hours a figure stands for: a missing, negative or non-numeric one stands for none. */
const hoursOrNone = (hours: number) => (Number.isFinite(hours) && hours > 0 ? hours : 0)

/**
 * A developer's weekly availability on `date` (YYYY-MM-DD). An `active` placement
 * takes its hours from its start date until staff pause, complete or cancel it. The
 * planned end does not free them: a placement still active after it is still being
 * worked on until a person closes it. Proposed and paused placements take no hours.
 * A missing or invalid figure for the developer's own hours counts as none. To show
 * when a developer is booked until, read the placements' planned end instead.
 */
export function weeklyAvailability(
  developerHoursPerWeek: number,
  engagements: readonly AvailabilityEngagement[],
  developerUserId: UserId,
  date: string,
): WeeklyAvailability {
  if (!isIsoDate(date)) {
    throw new RangeError(`date must be YYYY-MM-DD, got ${JSON.stringify(date)}`)
  }
  const own = hoursOrNone(developerHoursPerWeek)
  const committedHours = engagements
    .filter((e) => e.developerUserId === developerUserId && e.status === 'active')
    .filter((e) => e.startDate <= date)
    .reduce((sum, e) => sum + hoursOrNone(e.hoursPerWeek), 0)
  return {
    committedHours,
    availableHours: Math.max(0, own - committedHours),
    overbookedBy: Math.max(0, committedHours - own),
  }
}

/** Whose home screen is asking. */
export type EngagementParty =
  | { kind: 'client'; orgId: OrganizationId }
  | { kind: 'developer'; userId: UserId }

type HomeEngagement = Pick<
  Engagement,
  'clientOrgId' | 'developerUserId' | 'status' | 'startDate' | 'plannedEndDate'
>

const CURRENT_STATUSES: readonly EngagementStatus[] = ['proposed', 'active', 'paused']

/** YYYY-MM-DD strings sort as text, without depending on the locale. */
const compareDates = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The placements a client or developer sees on their home screen. `current` holds
 * proposed, active and paused ones, earliest start first. `past` holds completed and
 * cancelled ones, latest planned end (or start, without one) first. Other parties'
 * placements are left out.
 */
export function engagementsForHome<T extends HomeEngagement>(
  engagements: readonly T[],
  party: EngagementParty,
): { current: T[]; past: T[] } {
  const mine = engagements.filter((e) =>
    party.kind === 'client' ? e.clientOrgId === party.orgId : e.developerUserId === party.userId,
  )
  const endOf = (e: T) => e.plannedEndDate ?? e.startDate
  return {
    current: mine
      .filter((e) => CURRENT_STATUSES.includes(e.status))
      .sort((a, b) => compareDates(a.startDate, b.startDate)),
    past: mine
      .filter((e) => FINISHED_STATUSES.includes(e.status))
      .sort((a, b) => compareDates(endOf(b), endOf(a))),
  }
}
