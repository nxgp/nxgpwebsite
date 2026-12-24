/**
 * Review rules (NXGP-46, spec §10 Reviews and §14 Review).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`). When an
 * engagement completes, or at intervals on a long one, a review round opens. The
 * client and the developer each have 14 days to leave one review of the other. It is
 * double-blind: neither side sees the other's review until both are in or the 14 days
 * are over, and a review can't be edited once it is sent.
 *
 * Only a person who is a party to the engagement can leave a review. Scout may draft
 * the text; the author edits and sends it. Only a staff member can hide a review, and
 * always with a reason (EXCHANGE.md, "people decide"). Nothing here deletes one.
 *
 * Timestamps are ISO 8601 strings with a time zone, as the database returns them.
 * `now` has to come from the server's clock, never from the request.
 *
 * The checks return the round to save, sealed reviews and private feedback included.
 * Show people what `viewReview` returns, never the round or the `review` a check
 * returns. Read and save a round under one lock, for every write: a check made on an
 * old copy can lose a review or a hide, or miss `review.revealed`.
 *
 * They are not the only guard: the database has to enforce the same rules (spec §13),
 * with one review per side in each round. Members can read their organization's audit
 * entries, and an entry holds a copy of the row, so entries about reviews must not be
 * filed under the client's organization: a sealed review could be read there.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'

/** How long both sides have, and the latest moment a review stays sealed. */
export const REVIEW_WINDOW_DAYS = 14
export const MIN_SCORE = 1
export const MAX_SCORE = 5
/** In characters, for the review and for the private feedback each. */
export const MAX_REVIEW_LENGTH = 5000
export const MAX_REPLY_LENGTH = 2000
export const MAX_REASON_LENGTH = 1000

/** Who wrote a review. The client reviews the developer, and the other way round. */
export type ReviewSide = 'client' | 'developer'

export const SCORE_NAMES = ['quality', 'communication', 'timeliness', 'aiFluency'] as const
export type ScoreName = (typeof SCORE_NAMES)[number]

/**
 * The scores each side gives, all required. Spec §10 lists the four as scores for
 * talent, so a developer is not asked to rate a client's AI fluency.
 */
export const SCORES_BY_SIDE = {
  client: SCORE_NAMES,
  developer: ['quality', 'communication', 'timeliness'],
} as const satisfies Record<ReviewSide, readonly ScoreName[]>

/** Whole numbers from 1 to 5. `aiFluency` is only on a client's review. */
export type ReviewScores = Partial<Record<ScoreName, number>>

/** Who hid a review or a reply, why and when. What they hid is kept. */
export type HiddenByStaff = { byUserId: UserId; reason: string; at: string }

export type ReviewReply = {
  authorUserId: UserId
  body: string
  at: string
  hidden: HiddenByStaff | null
}

export type ReviewOrigin = 'author' | 'scout_draft'

export type Review = {
  side: ReviewSide
  authorUserId: UserId
  scores: ReviewScores
  body: string
  /** For NXGP only: shown to nobody but staff and the person who wrote it. */
  privateFeedback: string | null
  /** Whether Scout drafted the text. Either way the author checked and sent it. */
  origin: ReviewOrigin
  submittedAt: string
  /** The one reply, by the side the review is about. */
  reply: ReviewReply | null
  hidden: HiddenByStaff | null
}

/** One request for reviews, to both sides of a recorded engagement. */
export type ReviewRound = {
  engagementId: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  /** `final` when the engagement completed, `interim` at an interval on a long one. */
  kind: 'interim' | 'final'
  /** When the request went out. The 14 days count from here. */
  openedAt: string
  /** At most one per side. */
  reviews: readonly Review[]
}

/** A round after a write: any extra fields (such as its database id) carried over. */
export type SavedRound<T extends ReviewRound> = Omit<T, 'reviews'> & Pick<ReviewRound, 'reviews'>

export type ReviewActor =
  /** A member of the client organization, acting for it. */
  | { role: 'client'; userId: UserId; orgId: OrganizationId }
  | { role: 'developer'; userId: UserId }
  /**
   * `orgIds` lists every organization the staff member belongs to, from their memberships.
   * One who belongs to a round's client organization is a party to it, not staff.
   */
  | { role: 'staff'; userId: UserId; orgIds: readonly OrganizationId[] }
  /** An automated process, such as Scout or a scheduled job. */
  | { role: 'system'; id: string }

/** Someone who is not signed in. */
export type PublicViewer = { role: 'public' }

/** `draft` stands for the set of fields sent, rather than one of them. */
export type ReviewField =
  | 'actor'
  | 'round'
  | 'draft'
  | 'scores'
  | `scores.${ScoreName}`
  | 'body'
  | 'privateFeedback'
  | 'origin'
  | 'part'
  | 'reason'

/** What is wrong and how to fix it, in words the person can act on. */
export type ReviewProblem = { field: ReviewField; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: ReviewProblem[] }

/**
 * The domain events to emit, through the outbox, with the write. They carry nothing a
 * person wrote.
 */
export type ReviewEvent = {
  type:
    | 'review.requested'
    | 'review.submitted'
    | 'review.revealed'
    | 'review.replied'
    | 'review.hidden'
    | 'review.reply_hidden'
  engagementId: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  /** Who wrote the review the event is about. Not set for a whole round. */
  side?: ReviewSide
}

const DAY_MS = 24 * 60 * 60 * 1000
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
      `${name} must be an ISO timestamp with a time zone, got ${JSON.stringify(timestamp)}`,
    )
  }
  return value
}

/** `now` the way it is stored with a write. */
const inUtc = (now: string) => new Date(millis(now, 'now')).toISOString()

const otherSide = (side: ReviewSide): ReviewSide => (side === 'client' ? 'developer' : 'client')
const reviewBy = (round: ReviewRound, side: ReviewSide) =>
  round.reviews.find((r) => r.side === side)

const closesAt = (round: ReviewRound) =>
  millis(round.openedAt, 'openedAt') + REVIEW_WINDOW_DAYS * DAY_MS

/** When the 14 days end. A review is accepted before this moment and not at or after it. */
export function reviewDeadline(round: ReviewRound): string {
  return new Date(closesAt(round)).toISOString()
}

function revealMillis(round: ReviewRound): number {
  const [client, developer] = [reviewBy(round, 'client'), reviewBy(round, 'developer')]
  if (!client || !developer) return closesAt(round)
  const bothIn = Math.max(
    millis(client.submittedAt, 'submittedAt'),
    millis(developer.submittedAt, 'submittedAt'),
  )
  return Math.min(bothIn, closesAt(round))
}

/** When the round's reviews are revealed: once both are in, or at the deadline. */
export function revealTime(round: ReviewRound): string {
  return new Date(revealMillis(round)).toISOString()
}

export function isRevealed(round: ReviewRound, now: string): boolean {
  return millis(now, 'now') >= revealMillis(round)
}

/** The side of the round a person is on, or null when they are not a party to it. */
function sideOf(round: ReviewRound, person: ReviewActor | PublicViewer): ReviewSide | null {
  if (person.role === 'client') {
    // A developer who also belongs to the client can't speak for it about themself.
    const self = person.userId === round.developerUserId
    return person.orgId === round.clientOrgId && !self ? 'client' : null
  }
  if (person.role === 'developer') {
    return person.userId === round.developerUserId ? 'developer' : null
  }
  return null
}

/**
 * A staff member with a valid user id and a usable list of organizations. Staff belong to
 * at least one organization, NXGP's own, so an empty or broken list is not one: it is what
 * a failed membership query returns, and it has to fail closed.
 */
function isKnownStaff(
  person: ReviewActor | PublicViewer,
): person is Extract<ReviewActor, { role: 'staff' }> {
  if (person.role !== 'staff' || !isId('usr', person.userId)) return false
  const { orgIds } = person
  if (!Array.isArray(orgIds) || orgIds.length === 0) return false
  // `Array.from` fills holes, which `every` would skip.
  return Array.from(orgIds).every((id) => isId('org', id))
}

/**
 * Whether a person acts for NXGP on this round. Someone on staff who belongs to its client
 * organization, is its developer, or wrote a review or a reply in it, is not acting for
 * NXGP here: as staff they see no more than everyone else, and another staff member
 * decides what to hide. A list of organizations that leaves out the client organization
 * can't be caught here: the database has to enforce the same rule, as it knows the
 * memberships.
 */
function actsForNxgp(round: ReviewRound, person: ReviewActor | PublicViewer): boolean {
  if (!isKnownStaff(person)) return false
  if (person.orgIds.includes(round.clientOrgId)) return false
  if (person.userId === round.developerUserId) return false
  return !round.reviews.some(
    (r) => r.authorUserId === person.userId || r.reply?.authorUserId === person.userId,
  )
}

const refusal = (
  field: ReviewField,
  message: string,
): { ok: false; problems: ReviewProblem[] } => ({ ok: false, problems: [{ field, message }] })

const eventFor = (
  type: ReviewEvent['type'],
  round: ReviewRound,
  side?: ReviewSide,
): ReviewEvent => ({
  type,
  engagementId: round.engagementId,
  clientOrgId: round.clientOrgId,
  developerUserId: round.developerUserId,
  ...(side ? { side } : {}),
})

// --- Asking for reviews -----------------------------------------------------------

/** What the rules need to know about a recorded engagement. */
export type ReviewableEngagement = {
  id: string
  clientOrgId: OrganizationId
  developerUserId: UserId
  status: 'proposed' | 'active' | 'paused' | 'completed' | 'cancelled'
  /** YYYY-MM-DD */
  startDate: string
}

/**
 * The review round to open for an engagement now, or null when none is due. A
 * completed engagement gets one final round. An active one gets an interim round each
 * time `intervalDays` have passed since it started or since its last round. Proposed,
 * paused and cancelled ones get none.
 *
 * The round opens `now`, so both sides get the full 14 days even if the job that
 * calls this runs late. The interval is the caller's setting. It has to be longer
 * than the 14 days, so that interim rounds never overlap. The final round does not
 * wait for an open interim one: each keeps its own reviews and its own deadline.
 */
export function reviewRoundDue(
  engagement: ReviewableEngagement,
  rounds: readonly ReviewRound[],
  now: string,
  options: { intervalDays: number },
): { round: ReviewRound; event: ReviewEvent } | null {
  const { intervalDays } = options
  if (!Number.isSafeInteger(intervalDays) || intervalDays <= REVIEW_WINDOW_DAYS) {
    throw new RangeError(`intervalDays must be a whole number above ${REVIEW_WINDOW_DAYS}`)
  }
  const nowMs = millis(now, 'now')
  const earlier = rounds.filter((round) => round.engagementId === engagement.id)

  let kind: ReviewRound['kind'] | null = null
  if (engagement.status === 'completed') {
    if (!earlier.some((round) => round.kind === 'final')) kind = 'final'
  } else if (engagement.status === 'active') {
    const since = Math.max(
      millis(`${engagement.startDate}T00:00:00Z`, 'startDate'),
      ...earlier.map((round) => millis(round.openedAt, 'openedAt')),
    )
    if (nowMs - since >= intervalDays * DAY_MS) kind = 'interim'
  }
  if (!kind) return null

  const round: ReviewRound = {
    engagementId: engagement.id,
    clientOrgId: engagement.clientOrgId,
    developerUserId: engagement.developerUserId,
    kind,
    openedAt: new Date(nowMs).toISOString(),
    reviews: [],
  }
  return { round, event: eventFor('review.requested', round) }
}

// --- Leaving a review -------------------------------------------------------------

/**
 * Values as they arrive from a form or a Scout draft, not yet checked. A score has to
 * be a number: the "5" of a plain HTML form is refused.
 */
export type ReviewDraft = {
  scores?: unknown
  body?: unknown
  privateFeedback?: unknown
}
const DRAFT_FIELDS = ['scores', 'body', 'privateFeedback']

/** Anything a person can see: not a space, a control or an invisible format character. */
const VISIBLE = /[^\s\p{Cc}\p{Cf}]/u

/** Half of a surrogate pair. The database can't store it, or NUL: both are dropped from text. */
const HALF_PAIR = /\p{Cs}/gu

/**
 * Text without unstorable characters or outer spaces; null when there is nothing to see;
 * undefined if not text.
 */
function optionalText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return undefined
  const text = value.replaceAll('\0', '').replace(HALF_PAIR, '')
  return VISIBLE.test(text) ? text.trim() : null
}

const tooLong = (text: string, max: number) =>
  `Keep it to ${max} characters. It has ${text.length}.`

/** Text a person has to enter, of at most `max` characters. */
function requiredText(
  value: unknown,
  field: ReviewField,
  max: number,
  ask: string,
): RuleResult<string> {
  const text = optionalText(value)
  if (!text) return refusal(field, ask)
  return text.length > max ? refusal(field, tooLong(text, max)) : { ok: true, value: text }
}

/** Shown back to the person, so a long key is cut short. */
function shorten(key: string): string {
  const characters = Array.from(key)
  return characters.length > 40 ? `${characters.slice(0, 40).join('')}...` : key
}

const SCORE_LABELS: Record<ScoreName, string> = {
  quality: 'quality',
  communication: 'communication',
  timeliness: 'timeliness',
  aiFluency: 'AI fluency',
}

const isScore = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= MIN_SCORE && (value as number) <= MAX_SCORE

function readScores(
  value: unknown,
  side: ReviewSide,
): { scores: ReviewScores; problems: ReviewProblem[] } {
  const names: readonly ScoreName[] = SCORES_BY_SIDE[side]
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value)
  const given = new Map<string, unknown>(isObject ? Object.entries(value) : [])
  const scores: ReviewScores = {}
  const problems: ReviewProblem[] = []
  for (const name of names) {
    const score = given.get(name)
    if (isScore(score)) {
      scores[name] = score
    } else {
      const message = `Score ${SCORE_LABELS[name]} from ${MIN_SCORE} to ${MAX_SCORE}.`
      problems.push({ field: `scores.${name}`, message })
    }
  }
  for (const [key, score] of given) {
    if (score === undefined || (names as readonly string[]).includes(key)) continue
    problems.push({ field: 'scores', message: `"${shorten(key)}" is not a score in this review.` })
  }
  return { scores, problems }
}

/** The side a person writes for, or why they can't leave a review in this round now. */
function readAuthor(
  round: ReviewRound,
  actor: ReviewActor,
  now: string,
): RuleResult<{ side: ReviewSide; authorUserId: UserId }> {
  if (actor.role === 'system') {
    return refusal(
      'actor',
      'Scout and other automated jobs only draft a review. Its author checks and sends it.',
    )
  }
  const side = isId('usr', actor.userId) ? sideOf(round, actor) : null
  if (!side) {
    return refusal('actor', 'Only the client and the developer on this engagement can review it.')
  }
  if (reviewBy(round, side)) {
    return refusal(
      'round',
      side === 'client'
        ? "Your organization has already sent its review. It can't be changed."
        : "You have already sent your review. It can't be changed.",
    )
  }
  const nowMs = millis(now, 'now')
  if (nowMs < millis(round.openedAt, 'openedAt')) {
    return refusal('round', 'Reviews for this engagement are not open yet.')
  }
  if (nowMs >= closesAt(round)) {
    return refusal('round', `The ${REVIEW_WINDOW_DAYS} days to review this engagement are over.`)
  }
  return { ok: true, value: { side, authorUserId: actor.userId } }
}

/**
 * Checks a review before its author sends it. Sending seals it: there is no edit. When
 * it is the second of the two, both are revealed at once, and `review.revealed` is in
 * the events. A round that ends with one review is revealed by the deadline alone, so
 * a scheduled job emits that event at `revealTime`.
 */
export function checkReview<T extends ReviewRound>(
  draft: ReviewDraft,
  options: { round: T; actor: ReviewActor; now: string; origin?: ReviewOrigin },
): RuleResult<{ round: SavedRound<T>; review: Review; events: ReviewEvent[] }> {
  const { round, actor, now, origin = 'author' } = options
  // Which scores to ask for depends on the side, so there is nothing more to check without one.
  const author = readAuthor(round, actor, now)
  if (!author.ok) return author
  const { side, authorUserId } = author.value

  const sent: ReviewDraft = draft ?? {}
  const problems: ReviewProblem[] = []
  for (const [key, value] of Object.entries(sent)) {
    if (value === undefined || DRAFT_FIELDS.includes(key)) continue
    problems.push({ field: 'draft', message: `"${shorten(key)}" is not part of a review.` })
  }
  if (origin !== 'author' && origin !== 'scout_draft') {
    problems.push({ field: 'origin', message: 'Say whether the author or Scout drafted the text.' })
  }
  const { scores, problems: scoreProblems } = readScores(sent.scores, side)
  problems.push(...scoreProblems)
  const body = requiredText(
    sent.body,
    'body',
    MAX_REVIEW_LENGTH,
    'Write a few words about working together.',
  )
  if (!body.ok) problems.push(...body.problems)
  const privateFeedback = optionalText(sent.privateFeedback)
  if (privateFeedback === undefined) {
    problems.push({ field: 'privateFeedback', message: 'Enter the private feedback as text.' })
  } else if (privateFeedback !== null && privateFeedback.length > MAX_REVIEW_LENGTH) {
    const message = tooLong(privateFeedback, MAX_REVIEW_LENGTH)
    problems.push({ field: 'privateFeedback', message })
  }
  if (problems.length > 0 || !body.ok || privateFeedback === undefined) {
    return { ok: false, problems }
  }

  const review: Review = {
    side,
    authorUserId,
    scores,
    body: body.value,
    privateFeedback,
    origin,
    submittedAt: inUtc(now),
    reply: null,
    hidden: null,
  }
  const events = [eventFor('review.submitted', round, side)]
  if (reviewBy(round, otherSide(side))) events.push(eventFor('review.revealed', round))
  return {
    ok: true,
    value: { round: { ...round, reviews: [...round.reviews, review] }, review, events },
  }
}

// --- After a review is in ---------------------------------------------------------

/** The round with one side's review replaced. */
const withReview = <T extends ReviewRound>(round: T, review: Review): SavedRound<T> => ({
  ...round,
  reviews: round.reviews.map((r) => (r.side === review.side ? review : r)),
})

/**
 * Checks the one public reply to the review `side` wrote. Only the side the review is
 * about can reply, once, after the review is revealed.
 */
export function checkReply<T extends ReviewRound>(
  body: unknown,
  options: { round: T; side: ReviewSide; actor: ReviewActor; now: string },
): RuleResult<{ round: SavedRound<T>; review: Review; event: ReviewEvent }> {
  const { round, side, actor, now } = options
  if (
    actor.role === 'system' ||
    !isId('usr', actor.userId) ||
    sideOf(round, actor) !== otherSide(side)
  ) {
    return refusal('actor', 'Only the person or organization a review is about can reply to it.')
  }
  const review = reviewBy(round, side)
  // The same answer whether a sealed review exists or not, so a reply can't probe for one.
  if (!review || review.hidden || !isRevealed(round, now)) {
    return refusal('round', 'There is no review here to reply to yet.')
  }
  if (review.reply) return refusal('round', 'This review already has its one reply.')
  const text = requiredText(body, 'body', MAX_REPLY_LENGTH, 'Write the reply first.')
  if (!text.ok) return text

  const at = inUtc(now)
  const reply: ReviewReply = { authorUserId: actor.userId, body: text.value, at, hidden: null }
  const replied: Review = { ...review, reply }
  return {
    ok: true,
    value: {
      round: withReview(round, replied),
      review: replied,
      event: eventFor('review.replied', round, side),
    },
  }
}

/**
 * Hides the review `side` wrote, with its reply, when it breaks the review policy. A
 * staff member decides and records why; no automated process can. With `part: 'reply'`
 * only the reply is hidden, so that an abusive reply can't take a fair review down
 * with it.
 *
 * What is hidden is kept and still counts as sent: hiding never reopens the round,
 * allows a second reply or changes when the other review is revealed. There is no undo.
 */
export function hideReview<T extends ReviewRound>(
  reason: unknown,
  options: {
    round: T
    side: ReviewSide
    part?: 'review' | 'reply'
    actor: ReviewActor
    now: string
  },
): RuleResult<{ round: SavedRound<T>; review: Review; event: ReviewEvent }> {
  const { round, side, part = 'review', actor, now } = options
  if (!isKnownStaff(actor)) {
    return refusal('actor', 'Only NXGP staff can hide a review or a reply.')
  }
  if (!actsForNxgp(round, actor)) {
    return refusal('actor', 'You are part of this engagement. Another staff member decides.')
  }
  if (part !== 'review' && part !== 'reply') {
    return refusal('part', 'Choose whether to hide the review or only its reply.')
  }
  const review = reviewBy(round, side)
  const target = part === 'reply' ? review?.reply : review
  if (!review || !target) return refusal('round', `There is no ${part} here to hide.`)
  if (target.hidden) return refusal('round', `This ${part} is already hidden.`)
  const text = requiredText(
    reason,
    'reason',
    MAX_REASON_LENGTH,
    'Say which part of the review policy it breaks.',
  )
  if (!text.ok) return text

  const at = inUtc(now)
  const hidden: HiddenByStaff = { byUserId: actor.userId, reason: text.value, at }
  const updated: Review =
    part === 'reply' && review.reply
      ? { ...review, reply: { ...review.reply, hidden } }
      : { ...review, hidden }
  return {
    ok: true,
    value: {
      round: withReview(round, updated),
      review: updated,
      event: eventFor(part === 'reply' ? 'review.reply_hidden' : 'review.hidden', round, side),
    },
  }
}

// --- Who sees what ----------------------------------------------------------------

/** What a reader may see of a review. Built field by field, so nothing slips through. */
export type ReviewView = {
  engagementId: string
  /** Who wrote it. The person's name and organization are not part of the view. */
  side: ReviewSide
  scores: ReviewScores
  body: string
  /** Null while it is sealed, when only its own side and staff can see it. */
  revealedAt: string | null
  /** `hidden` is only ever true for the side that wrote the reply, and for staff. */
  reply: { body: string; at: string; hidden: boolean } | null
  /** Only for the side that wrote the review. */
  own?: {
    submittedAt: string
    origin: ReviewOrigin
    /** Whether staff hid it. The reason they recorded is not shown. */
    hidden: boolean
    /** Only for the person who wrote it: their colleagues don't see it. */
    privateFeedback?: string | null
  }
  /** The whole review. Only for staff. */
  record?: Review
}

/** A new object with the known scores only. */
function copyScores(scores: ReviewScores): ReviewScores {
  const copy: ReviewScores = {}
  for (const name of SCORE_NAMES) {
    if (scores[name] !== undefined) copy[name] = scores[name]
  }
  return copy
}

/**
 * The review `side` wrote as `viewer` may see it, or null when there is nothing they
 * may see. The answer is null both when no review was sent and when one is still
 * sealed, so it never tells one side that the other has written something.
 *
 * - The side that wrote it always sees its own.
 * - The other side sees it once revealed, unless staff hid it.
 * - Everyone else sees a revealed review of a developer, for the profile page. A
 *   developer's review of a client is not public: clients have no public profile.
 * - Staff see everything, except on an engagement they are part of themselves: there
 *   they see no more than everyone else.
 * - An automated process sees nothing: it reads as the person it works for.
 */
export function viewReview(
  round: ReviewRound,
  side: ReviewSide,
  viewer: ReviewActor | PublicViewer,
  now: string,
): ReviewView | null {
  const review = reviewBy(round, side)
  if (!review || viewer.role === 'system') return null

  const isStaff = actsForNxgp(round, viewer)
  const viewerSide = sideOf(round, viewer)
  const revealed = isRevealed(round, now)
  if (!isStaff && viewerSide !== side) {
    if (!revealed || review.hidden) return null
    if (side === 'developer' && viewerSide === null) return null
  }

  const { reply } = review
  const showReply = reply && (!reply.hidden || isStaff || viewerSide === otherSide(side))
  const view: ReviewView = {
    engagementId: round.engagementId,
    side,
    scores: copyScores(review.scores),
    body: review.body,
    revealedAt: revealed ? revealTime(round) : null,
    reply: showReply ? { body: reply.body, at: reply.at, hidden: reply.hidden !== null } : null,
  }
  if (isStaff) return { ...view, record: review }
  if (viewerSide !== side) return view
  const isAuthor = 'userId' in viewer && viewer.userId === review.authorUserId
  return {
    ...view,
    own: {
      submittedAt: review.submittedAt,
      origin: review.origin,
      hidden: review.hidden !== null,
      ...(isAuthor ? { privateFeedback: review.privateFeedback } : {}),
    },
  }
}

// --- The public profile -----------------------------------------------------------

/** The reviews on a developer's public profile, latest reveal first. */
export function profileReviews(
  developerUserId: UserId,
  rounds: readonly ReviewRound[],
  now: string,
): ReviewView[] {
  return rounds
    .filter((round) => round.developerUserId === developerUserId)
    .sort((a, b) => revealMillis(b) - revealMillis(a))
    .flatMap((round) => viewReview(round, 'client', { role: 'public' }, now) ?? [])
}

export type TrackRecord = {
  engagementsCompleted: number
  /** Clients with two or more completed engagements. */
  repeatClients: number
  /** How many reviews the averages are from. */
  reviewCount: number
  /** Over every score in those reviews. Null when there are none. */
  averageScore: number | null
  averageByScore: Record<ScoreName, number | null>
}

/** To one decimal, half up. Null when there is nothing to average. */
function average(scores: readonly number[]): number | null {
  if (scores.length === 0) return null
  const sum = scores.reduce((total, score) => total + score, 0)
  return Math.round((sum * 10) / scores.length) / 10
}

/**
 * The figures on a developer's public profile. The score figures come from the reviews
 * the profile shows, so a sealed or hidden one can't be worked out from them. Every
 * review counts the same, so an engagement with interim reviews counts more than once.
 *
 * The averages are rounded for display. A rule with a pass mark should not use them:
 * rounding can lift a score over the mark.
 */
export function trackRecord(
  developerUserId: UserId,
  engagements: readonly ReviewableEngagement[],
  rounds: readonly ReviewRound[],
  now: string,
): TrackRecord {
  const completed = engagements.filter(
    (e) => e.developerUserId === developerUserId && e.status === 'completed',
  )
  const timesByClient = new Map<OrganizationId, number>()
  for (const { clientOrgId } of completed) {
    timesByClient.set(clientOrgId, (timesByClient.get(clientOrgId) ?? 0) + 1)
  }

  const reviews = profileReviews(developerUserId, rounds, now)
  const given = (name: ScoreName) => reviews.flatMap((review) => review.scores[name] ?? [])
  return {
    engagementsCompleted: completed.length,
    repeatClients: [...timesByClient.values()].filter((times) => times >= 2).length,
    reviewCount: reviews.length,
    averageScore: average(SCORE_NAMES.flatMap(given)),
    averageByScore: {
      quality: average(given('quality')),
      communication: average(given('communication')),
      timeliness: average(given('timeliness')),
      aiFluency: average(given('aiFluency')),
    },
  }
}
