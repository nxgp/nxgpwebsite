import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import * as rules from './rules'
import {
  checkReply,
  checkReview,
  hideReview,
  isRevealed,
  MAX_REASON_LENGTH,
  MAX_REPLY_LENGTH,
  MAX_REVIEW_LENGTH,
  type PublicViewer,
  profileReviews,
  type Review,
  type ReviewableEngagement,
  type ReviewActor,
  type ReviewDraft,
  type ReviewEvent,
  type ReviewRound,
  type ReviewSide,
  reviewDeadline,
  reviewRoundDue,
  revealTime,
  type RuleResult,
  trackRecord,
  viewReview,
} from './rules'

// Invented ids and data only.
const CLIENT = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as OrganizationId
const OTHER_CLIENT = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as OrganizationId
const DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as UserId
const OTHER_DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as UserId
const BUYER = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Y' as UserId
const COLLEAGUE = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Z' as UserId
const STAFF = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P90' as UserId
/** NXGP's own organization, which staff belong to. */
const NXGP = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P90' as OrganizationId

const client = { role: 'client', userId: BUYER, orgId: CLIENT } as const
const colleague = { role: 'client', userId: COLLEAGUE, orgId: CLIENT } as const
const developer = { role: 'developer', userId: DEV } as const
const staff = { role: 'staff', userId: STAFF, orgIds: [NXGP] } as const
/** Lists a staff member's organizations can never be: each must fail closed. */
const NO_USABLE_ORG_LIST: [string, unknown][] = [
  ['nothing', undefined],
  ['null', null],
  ['text', 'org'],
  ['the client id as text', CLIENT],
  ['an empty list', []],
  ['a list of undefined', [undefined]],
  ['a list of null', [null]],
  ['a list with an empty id', ['']],
  ['a lowercase id', [NXGP.toLowerCase()]],
  ['a bad id after a good one', [NXGP, 'org_x']],
  ['an empty id after a good one', [NXGP, '']],
  ['null after a good one', [NXGP, null]],
  ['a list of holes', new Array(2)],
  ['a list of one hole', new Array(1)],
]
const scout = { role: 'system', id: 'job:scout' } as const
const visitor = { role: 'public' } as const
const outsiders: [string, ReviewActor][] = [
  ['another client', { role: 'client', userId: BUYER, orgId: OTHER_CLIENT }],
  ['another developer', { role: 'developer', userId: OTHER_DEV }],
  ['the developer, speaking for the client', { role: 'client', userId: DEV, orgId: CLIENT }],
  ['the buyer, posing as the developer', { role: 'developer', userId: BUYER }],
]

const OPENED = '2027-03-01T09:00:00.000Z'
const DURING = '2027-03-05T12:00:00.000Z'
const LATER = '2027-03-08T12:00:00.000Z'
const LAST_MOMENT = '2027-03-15T08:59:59.999Z'
const DEADLINE = '2027-03-15T09:00:00.000Z'

const SECRET = 'PRIVATE-NOTE'
const clientDraft = {
  scores: { quality: 5, communication: 4, timeliness: 3, aiFluency: 2 },
  body: 'CLIENT-TEXT shipped on time.',
  privateFeedback: `${SECRET} from the client`,
}
const developerDraft = {
  scores: { quality: 4, communication: 5, timeliness: 3 },
  body: 'DEVELOPER-TEXT clear briefs.',
  privateFeedback: `${SECRET} from the developer`,
}

// Every rule holds for both reviews, so most tests run once for each.
const SIDES = ['client', 'developer'] as const
const OTHER = { client: 'developer', developer: 'client' } as const
const writer = { client, developer }
/** Who a side's review is about. */
const subject = { client: developer, developer: client }
const drafts = { client: clientDraft, developer: developerDraft }

const round = (overrides: Partial<ReviewRound> = {}): ReviewRound => ({
  engagementId: 'eng_1',
  clientOrgId: CLIENT,
  developerUserId: DEV,
  kind: 'final',
  openedAt: OPENED,
  reviews: [],
  ...overrides,
})

const event = (type: ReviewEvent['type'], side?: ReviewSide): ReviewEvent => ({
  type,
  engagementId: 'eng_1',
  clientOrgId: CLIENT,
  developerUserId: DEV,
  ...(side ? { side } : {}),
})

type Result = { ok: boolean; problems?: { field: string; message: string }[] }
const fieldsOf = (result: Result) => (result.problems ?? []).map((p) => p.field)
const messagesOf = (result: Result) => (result.problems ?? []).map((p) => p.message)

/** What a write returns when it must be accepted. */
function accepted<T>(result: RuleResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.value
}
const send = (to: ReviewRound, side: ReviewSide, now = DURING, draft: ReviewDraft = drafts[side]) =>
  accepted(checkReview(draft, { round: to, actor: writer[side], now })).round
const only = (side: ReviewSide) => send(round(), side)
const both = () => send(send(round(), 'client', DURING), 'developer', LATER)
const replied = (to: ReviewRound, side: ReviewSide, actor: ReviewActor = subject[side]) =>
  accepted(checkReply(`REPLY-TEXT to the ${side}`, { round: to, side, actor, now: LATER })).round
/** Both reviews in, each with its reply. */
const answered = () => replied(replied(both(), 'client'), 'developer')
const hidden = (from: ReviewRound, side: ReviewSide, part?: 'review' | 'reply') =>
  accepted(hideReview('Names a patient.', { round: from, side, part, actor: staff, now: LATER }))
    .round

/** What a round should look like after a change to one side's review and nothing else. */
const changed = (
  from: ReviewRound,
  side: ReviewSide,
  change: (review: Review) => Review,
): ReviewRound => ({
  ...from,
  reviews: from.reviews.map((r) => (r.side === side ? change(r) : r)),
})
const reviewIn = (from: ReviewRound, side: ReviewSide) => from.reviews.find((r) => r.side === side)

describe('reviewRoundDue', () => {
  const engagement: ReviewableEngagement = {
    id: 'eng_1',
    clientOrgId: CLIENT,
    developerUserId: DEV,
    status: 'active',
    startDate: '2027-01-01',
  }
  const due = (overrides: Partial<ReviewableEngagement>, rounds: ReviewRound[], now: string) =>
    reviewRoundDue({ ...engagement, ...overrides }, rounds, now, { intervalDays: 90 })

  it('asks both sides once an engagement completes, with the full 14 days from now', () => {
    const result = due({ status: 'completed' }, [], OPENED)

    expect(result).toStrictEqual({ round: round(), event: event('review.requested') })
    expect(result && reviewDeadline(result.round)).toBe(DEADLINE)
  })

  it('asks for the final review only once, even long after', () => {
    expect(due({ status: 'completed' }, [round()], '2028-01-01T00:00:00Z')).toBeNull()
  })

  it('asks for the final review even while an interim round is open', () => {
    const interim = round({ kind: 'interim', openedAt: '2027-02-27T00:00:00Z' })

    expect(due({ status: 'completed' }, [interim], OPENED)?.round).toEqual(round())
  })

  it('asks at each interval on a long engagement, to the moment', () => {
    const openedAt = '2027-04-01T00:00:00.000Z'
    const first = round({ kind: 'interim', openedAt })

    expect(due({}, [], '2027-03-31T23:59:59.999Z')).toBeNull()
    expect(due({}, [], openedAt)).toEqual({ round: first, event: event('review.requested') })
    expect(due({}, [first], '2027-06-29T23:59:59.999Z')).toBeNull()
    expect(due({}, [first], '2027-06-30T00:00:00Z')?.round.kind).toBe('interim')
  })

  it('opens one round after a long gap, not one for each interval missed', () => {
    const result = due({}, [], '2028-01-01T00:00:00Z')

    expect(result).not.toBeNull()
    expect(due({}, result ? [result.round] : [], '2028-01-02T00:00:00Z')).toBeNull()
  })

  it("ignores another engagement's rounds", () => {
    const other = round({ engagementId: 'eng_2', openedAt: '2027-03-31T00:00:00Z' })

    expect(due({ status: 'completed' }, [other], OPENED)).not.toBeNull()
    expect(due({}, [other], '2027-04-01T00:00:00Z')).not.toBeNull()
  })

  it.each(['proposed', 'paused', 'cancelled'] as const)('asks for nothing while %s', (status) => {
    expect(due({ status }, [], '2028-01-01T00:00:00Z')).toBeNull()
  })

  it('asks for nothing before an agreed engagement has started', () => {
    expect(due({ startDate: '2027-09-01' }, [], OPENED)).toBeNull()
  })

  it.each([14, 0, -1, 30.5, Number.NaN])('refuses an interval of %s days', (intervalDays) => {
    expect(() => reviewRoundDue(engagement, [], OPENED, { intervalDays })).toThrow(
      new RangeError('intervalDays must be a whole number above 14'),
    )
  })

  it.each(['2027-02-30', '2027', ''])('throws on a start date of %j', (startDate) => {
    expect(() => due({ startDate }, [], OPENED)).toThrow(/startDate/)
  })
})

describe('checkReview', () => {
  it.each(SIDES)('seals a complete review from the %s', (side) => {
    const result = checkReview(drafts[side], { round: round(), actor: writer[side], now: DURING })

    const review: Review = {
      side,
      authorUserId: writer[side].userId,
      ...drafts[side],
      origin: 'author',
      submittedAt: DURING,
      reply: null,
      hidden: null,
    }
    expect(result).toEqual({
      ok: true,
      value: {
        round: round({ reviews: [review] }),
        review,
        events: [event('review.submitted', side)],
      },
    })
  })

  it.each(SIDES)("reveals both when the %s's review is the second one in", (side) => {
    const first = only(OTHER[side])
    const options = { round: first, actor: writer[side], now: LATER }
    const value = accepted(checkReview(drafts[side], options))

    expect(value.events).toEqual([event('review.submitted', side), event('review.revealed')])
    expect(value.round.reviews).toEqual([...first.reviews, value.review])
    expect(revealTime(value.round)).toBe(LATER)
  })

  it('keeps a Scout draft marked as one, sent by its author', () => {
    const options = { round: round(), actor: client, now: DURING, origin: 'scout_draft' } as const

    expect(accepted(checkReview(clientDraft, options)).review).toMatchObject({
      origin: 'scout_draft',
      authorUserId: BUYER,
    })
  })

  it('refuses an origin it does not know', () => {
    const options = { round: round(), actor: client, now: DURING, origin: 'scout' as 'author' }

    expect(checkReview(clientDraft, options)).toEqual({
      ok: false,
      problems: [{ field: 'origin', message: 'Say whether the author or Scout drafted the text.' }],
    })
  })

  it.each(outsiders)('refuses a review by %s', (_, actor) => {
    for (const draft of [clientDraft, developerDraft]) {
      expect(checkReview(draft, { round: round(), actor, now: DURING })).toEqual({
        ok: false,
        problems: [
          {
            field: 'actor',
            message: 'Only the client and the developer on this engagement can review it.',
          },
        ],
      })
    }
  })

  it('refuses a review by staff, and by Scout in its own words', () => {
    const options = { round: round(), now: DURING }

    expect(fieldsOf(checkReview(clientDraft, { ...options, actor: staff }))).toEqual(['actor'])
    expect(checkReview(clientDraft, { ...options, actor: scout })).toEqual({
      ok: false,
      problems: [
        {
          field: 'actor',
          message:
            'Scout and other automated jobs only draft a review. Its author checks and sends it.',
        },
      ],
    })
  })

  it('refuses a party without a valid user id', () => {
    const actor: ReviewActor = { ...client, userId: 'usr_x' as UserId }
    const result = checkReview(clientDraft, { round: round(), actor, now: DURING })

    expect(fieldsOf(result)).toEqual(['actor'])
  })

  it("takes one review per side: a colleague can't add or replace one", () => {
    const again = (side: ReviewSide, actor: ReviewActor) =>
      checkReview(drafts[side], { round: only(side), actor, now: LATER })
    const ours = "Your organization has already sent its review. It can't be changed."
    const mine = "You have already sent your review. It can't be changed."

    for (const [side, actor, message] of [
      ['client', client, ours],
      ['client', colleague, ours],
      ['developer', developer, mine],
    ] as const) {
      expect(again(side, actor)).toEqual({ ok: false, problems: [{ field: 'round', message }] })
    }
  })

  it.each(SIDES)('does not tell the %s that the other side has written', (side) => {
    const options = { actor: writer[side], now: LATER }
    const bad: ReviewDraft = { ...drafts[side], body: '' }

    expect(checkReview(bad, { ...options, round: only(OTHER[side]) })).toEqual(
      checkReview(bad, { ...options, round: round() }),
    )
  })

  it.each([
    ['client', 'interim'],
    ['client', 'final'],
    ['developer', 'interim'],
    ['developer', 'final'],
  ] as const)('is open to the %s for the 14 days of an %s round', (side, kind) => {
    const at = (now: string) =>
      checkReview(drafts[side], { round: round({ kind }), actor: writer[side], now })

    expect(at('2027-03-01T08:59:59.999Z')).toEqual({
      ok: false,
      problems: [{ field: 'round', message: 'Reviews for this engagement are not open yet.' }],
    })
    expect(at(OPENED).ok).toBe(true)
    expect(at(LAST_MOMENT).ok).toBe(true)
    expect(at(DEADLINE)).toEqual({
      ok: false,
      problems: [{ field: 'round', message: 'The 14 days to review this engagement are over.' }],
    })
  })

  it.each(SIDES)("never accepts the %s's review once the other one is revealed", (side) => {
    const waiting = send(round(), OTHER[side], OPENED)

    for (const now of [OPENED, DURING, LAST_MOMENT, DEADLINE, '2028-01-01T00:00:00Z']) {
      const accepted = checkReview(drafts[side], { round: waiting, actor: writer[side], now }).ok

      expect(accepted).toBe(!isRevealed(waiting, now))
    }
  })

  it.each([
    ['quality', 'quality', { quality: 0 }],
    ['quality', 'quality', { quality: 6 }],
    ['communication', 'communication', { communication: 4.5 }],
    ['communication', 'communication', { communication: '5' }],
    ['timeliness', 'timeliness', { timeliness: undefined }],
    ['timeliness', 'timeliness', { timeliness: null }],
    ['aiFluency', 'AI fluency', { aiFluency: Number.NaN }],
  ])('refuses a bad %s score', (name, label, change) => {
    const draft = { ...clientDraft, scores: { ...clientDraft.scores, ...change } }

    expect(checkReview(draft, { round: round(), actor: client, now: DURING })).toEqual({
      ok: false,
      problems: [{ field: `scores.${name}`, message: `Score ${label} from 1 to 5.` }],
    })
  })

  it('asks a developer for three scores, since AI fluency is about talent', () => {
    const draft = { ...developerDraft, scores: clientDraft.scores }

    expect(checkReview(draft, { round: round(), actor: developer, now: DURING })).toEqual({
      ok: false,
      problems: [{ field: 'scores', message: '"aiFluency" is not a score in this review.' }],
    })
  })

  it.each([undefined, null, 5, 'five', [5, 5, 5, 5]])(
    'asks for every score when given %j',
    (scores) => {
      const draft = { ...clientDraft, scores }
      const result = checkReview(draft, { round: round(), actor: client, now: DURING })

      expect(fieldsOf(result)).toEqual([
        'scores.quality',
        'scores.communication',
        'scores.timeliness',
        'scores.aiFluency',
      ])
    },
  )

  it('does not read a score from the prototype of what was sent', () => {
    const draft = { ...clientDraft, scores: Object.create(clientDraft.scores) }
    const result = checkReview(draft, { round: round(), actor: client, now: DURING })

    expect(fieldsOf(result)).toHaveLength(4)
  })

  it.each([
    ['body', { body: undefined }, 'Write a few words about working together.'],
    ['body', { body: '   ' }, 'Write a few words about working together.'],
    ['body', { body: '\u200b\ufeff' }, 'Write a few words about working together.'],
    ['body', { body: '\u0000\u0007' }, 'Write a few words about working together.'],
    ['body', { body: 42 }, 'Write a few words about working together.'],
    ['body', { body: 'x'.repeat(5001) }, 'Keep it to 5000 characters. It has 5001.'],
    ['privateFeedback', { privateFeedback: 42 }, 'Enter the private feedback as text.'],
    [
      'privateFeedback',
      { privateFeedback: 'x'.repeat(5001) },
      'Keep it to 5000 characters. It has 5001.',
    ],
    ['draft', { rating: 5 }, '"rating" is not part of a review.'],
    ['draft', { ['k'.repeat(40)]: 1 }, `"${'k'.repeat(40)}" is not part of a review.`],
    ['draft', { ['k'.repeat(41)]: 1 }, `"${'k'.repeat(40)}..." is not part of a review.`],
  ])('says what to fix in the %s', (field, change, message) => {
    const draft = { ...clientDraft, ...change }
    const result = checkReview(draft, { round: round(), actor: client, now: DURING })

    expect(result).toEqual({ ok: false, problems: [{ field, message }] })
  })

  it.each([undefined, null, '', '  ', '\u200b'])(
    'treats private feedback of %j as none',
    (privateFeedback) => {
      const draft = { ...clientDraft, privateFeedback, notes: undefined }
      const options = { round: round(), actor: client, now: DURING }

      expect(accepted(checkReview(draft, options)).review.privateFeedback).toBeNull()
    },
  )

  it('accepts text at the limit, trimmed, and the lowest and highest scores', () => {
    const longest = 'x'.repeat(MAX_REVIEW_LENGTH)
    const draft = {
      scores: { quality: 1, communication: 5, timeliness: 1, aiFluency: 5 },
      body: `  ${longest}\n`,
      privateFeedback: ` ${longest} `,
    }
    const options = { round: round(), actor: client, now: DURING }

    expect(accepted(checkReview(draft, options)).review).toMatchObject({
      ...draft,
      body: longest,
      privateFeedback: longest,
    })
  })

  it('reports every problem at once', () => {
    const draft = { privateFeedback: 1, rating: 5 }
    const result = checkReview(draft, { round: round(), actor: developer, now: DURING })

    expect(fieldsOf(result)).toEqual([
      'draft',
      'scores.quality',
      'scores.communication',
      'scores.timeliness',
      'body',
      'privateFeedback',
    ])
  })

  it('keeps extra fields on the round and does not change what it was given', () => {
    const given = Object.freeze({ ...round(), id: 'rnd_1', reviews: Object.freeze([]) })
    const options = { round: given, actor: client, now: DURING }

    expect(accepted(checkReview(Object.freeze(clientDraft), options)).round.id).toBe('rnd_1')
    expect(given.reviews).toEqual([])
  })
})

describe('reveal', () => {
  it('waits for the deadline with one review or none', () => {
    for (const r of [round(), only('client'), only('developer')]) {
      expect(revealTime(r)).toBe(DEADLINE)
      expect(isRevealed(r, LAST_MOMENT)).toBe(false)
      expect(isRevealed(r, DEADLINE)).toBe(true)
    }
  })

  it('happens the moment the second review is in', () => {
    expect(isRevealed(both(), '2027-03-08T11:59:59.999Z')).toBe(false)
    expect(isRevealed(both(), LATER)).toBe(true)
  })

  it('is never later than the deadline, whatever a stored review says', () => {
    const late = both()
    const reviews = late.reviews.map((r) => ({ ...r, submittedAt: '2027-12-01T00:00:00Z' }))

    expect(revealTime({ ...late, reviews })).toBe(DEADLINE)
  })

  it.each(SIDES)('needs one review from each side, not two from the %s', (side) => {
    const { reviews } = only(side)

    expect(revealTime(round({ reviews: [...reviews, ...reviews] }))).toBe(DEADLINE)
  })

  it('reads the timestamps a database returns, in any time zone', () => {
    const r = round({ openedAt: '2027-03-01T14:30:00.123456+05:30' })

    expect(reviewDeadline(r)).toBe('2027-03-15T09:00:00.123Z')
    expect(isRevealed(r, '2027-03-15T04:00:00.122-05:00')).toBe(false)
    expect(isRevealed(r, '2027-03-15T04:00:00.123-05:00')).toBe(true)
    expect(isRevealed(r, '2027-03-15T04:00:00.123-0500')).toBe(true)
  })

  it.each([
    '',
    'yesterday',
    '2027-03-05',
    '2027-03-05T12:00:00',
    ' 2027-03-05T12:00:00Z',
    '2027-03-05T12:00:00Z (UTC)',
    '2027-13-05T12:00:00Z',
    '2027-02-30T12:00:00Z',
  ])('throws on %j rather than guess a time', (time) => {
    const message = `must be an ISO timestamp with a time zone, got ${JSON.stringify(time)}`

    expect(() => isRevealed(round(), time)).toThrow(new RangeError(`now ${message}`))
    expect(() => reviewDeadline(round({ openedAt: time }))).toThrow(
      new RangeError(`openedAt ${message}`),
    )
    for (const side of SIDES) {
      const reviews = changed(both(), side, (r) => ({ ...r, submittedAt: time })).reviews
      expect(() => revealTime(round({ reviews }))).toThrow(new RangeError(`submittedAt ${message}`))
    }
  })

  it('throws on a bad timestamp in every rule, rather than let a write through', () => {
    const bad = 'yesterday'
    const options = { round: answered(), side: 'client', now: bad } as const
    const request = { id: 'eng_1', clientOrgId: CLIENT, developerUserId: DEV } as const
    const engagement = { ...request, status: 'active', startDate: '2027-01-01' } as const
    const due = (rounds: ReviewRound[], now: string) =>
      reviewRoundDue(engagement, rounds, now, { intervalDays: 90 })

    for (const call of [
      () => due([], bad),
      () => checkReview(clientDraft, { round: round(), actor: client, now: bad }),
      () => checkReply('Thanks', { ...options, round: both(), actor: developer }),
      () => hideReview('Spam', { ...options, actor: staff }),
      () => viewReview(both(), 'client', developer, bad),
      () => profileReviews(DEV, [both()], bad),
      () => trackRecord(DEV, [], [both()], bad),
    ]) {
      expect(call).toThrow(/^now must be an ISO timestamp/)
    }
    const broken = round({ openedAt: bad })
    for (const call of [
      () => due([broken], OPENED),
      () => checkReview(clientDraft, { round: broken, actor: client, now: DURING }),
    ]) {
      expect(call).toThrow(/^openedAt must be an ISO timestamp/)
    }
  })
})

describe('viewReview', () => {
  const everyone: [string, ReviewActor | PublicViewer][] = [
    ['the client', client],
    ['a colleague', colleague],
    ['the developer', developer],
    ['a visitor', visitor],
    ['Scout', scout],
    ...outsiders,
  ]
  const strangers = [visitor, ...outsiders.map(([, actor]) => actor)]
  const ownSide = { client: [client, colleague], developer: [developer] } as const
  const isOwnSide = (viewer: ReviewActor | PublicViewer, side: ReviewSide) =>
    (ownSide[side] as readonly unknown[]).includes(viewer)

  /** A side's review as the other side reads it once it is revealed. */
  const asRead = (side: ReviewSide) => ({
    engagementId: 'eng_1',
    side,
    scores: drafts[side].scores,
    body: drafts[side].body,
    revealedAt: LATER,
    reply: null,
  })
  const own = { client: DURING, developer: LATER }

  it.each(everyone)('shows %s only their own side before the reveal', (_, viewer) => {
    for (const written of SIDES) {
      for (const side of SIDES) {
        const view = viewReview(only(written), side, viewer, LAST_MOMENT)

        expect(view !== null).toBe(side === written && isOwnSide(viewer, side))
      }
    }
  })

  it.each(SIDES)("shows the %s's review to the other side once both are in", (side) => {
    expect(viewReview(both(), side, subject[side], LATER)).toStrictEqual(asRead(side))
  })

  it.each(SIDES)("shows a lone review by the %s's side at the deadline", (side) => {
    expect(viewReview(only(side), side, subject[side], DEADLINE)).toEqual({
      ...asRead(side),
      revealedAt: DEADLINE,
    })
  })

  it.each(SIDES)(
    "shows the %s's side when it was sent, and the author what they told NXGP",
    (side) => {
      const mine = { submittedAt: own[side], origin: 'author', hidden: false }

      for (const viewer of ownSide[side]) {
        const { privateFeedback } = drafts[side]
        expect(viewReview(both(), side, viewer, LATER)).toEqual({
          ...asRead(side),
          own: viewer === writer[side] ? { ...mine, privateFeedback } : mine,
        })
      }
      expect(viewReview(only(side), side, writer[side], DURING)?.revealedAt).toBeNull()
    },
  )

  it.each(everyone)('never shows %s private feedback they did not write', (_, viewer) => {
    for (const side of SIDES) {
      const seen = JSON.stringify(viewReview(answered(), side, viewer, DEADLINE)) ?? ''

      expect(seen.includes(SECRET)).toBe(viewer === writer[side])
    }
  })

  it.each(everyone)('never shows %s who wrote a review or for which client', (_, viewer) => {
    for (const side of SIDES) {
      const seen = JSON.stringify(viewReview(answered(), side, viewer, DEADLINE)) ?? ''

      expect(seen).not.toMatch(/usr_|org_/)
    }
  })

  it('shows everyone the reviews of a developer, but not of a client', () => {
    for (const viewer of strangers) {
      expect(viewReview(both(), 'client', viewer, LATER)).toEqual(asRead('client'))
      expect(viewReview(both(), 'developer', viewer, DEADLINE)).toBeNull()
    }
  })

  it('shows an automated process nothing: it reads as the person it works for', () => {
    expect(viewReview(both(), 'client', scout, DEADLINE)).toBeNull()
    expect(viewReview(both(), 'developer', scout, DEADLINE)).toBeNull()
  })

  it.each(SIDES)("shows staff the whole record of the %s's review, sealed or not", (side) => {
    const [sealed, revealed] = [only(side), both()]

    expect(viewReview(sealed, side, staff, DURING)).toEqual({
      ...asRead(side),
      revealedAt: null,
      record: reviewIn(sealed, side),
    })
    expect(viewReview(revealed, side, staff, LATER)).toEqual({
      ...asRead(side),
      record: reviewIn(revealed, side),
    })
  })

  it('keeps the double-blind for staff who belong to the client, before they write', () => {
    const member = { ...staff, orgIds: [NXGP, CLIENT] }

    for (const side of SIDES) {
      expect(viewReview(only(side), side, member, LAST_MOMENT)).toBeNull()
      expect(viewReview(both(), side, member, LATER)).toEqual(
        viewReview(both(), side, visitor, LATER),
      )
    }
    expect(
      viewReview(only('developer'), 'developer', { ...member, orgIds: [OTHER_CLIENT] }, LATER),
    ).toMatchObject({ revealedAt: null, record: reviewIn(only('developer'), 'developer') })
  })

  it.each(NO_USABLE_ORG_LIST)(
    'counts no one as staff with %s as the list of organizations',
    (_, orgIds) => {
      const viewer = { ...staff, orgIds } as unknown as ReviewActor

      for (const side of SIDES) {
        expect(viewReview(only(side), side, viewer, DURING)).toBeNull()
        expect(viewReview(both(), side, viewer, LATER)).toEqual(
          viewReview(both(), side, visitor, LATER),
        )
      }
    },
  )

  it('keeps the double-blind for staff who are part of the engagement', () => {
    const asStaff = (userId: UserId) => ({ role: 'staff', userId, orgIds: [NXGP] }) as const

    expect(viewReview(only('client'), 'client', asStaff(DEV), LAST_MOMENT)).toBeNull()
    // A colleague answered for the client, so that all three of them are in the round.
    const r = replied(replied(both(), 'client'), 'developer', colleague)
    for (const userId of [DEV, BUYER, COLLEAGUE]) {
      for (const side of SIDES) {
        expect(viewReview(r, side, asStaff(userId), LATER)).toEqual(
          viewReview(r, side, visitor, LATER),
        )
      }
    }
  })

  it.each(SIDES)("takes the %s's hidden review away from all but its side and staff", (side) => {
    const r = hidden(answered(), side)

    for (const viewer of [subject[side], ...strangers]) {
      expect(viewReview(r, side, viewer, DEADLINE)).toBeNull()
    }
    expect(viewReview(r, side, writer[side], DEADLINE)?.own?.hidden).toBe(true)
    expect(JSON.stringify(viewReview(r, side, writer[side], DEADLINE))).not.toContain('patient')
    expect(viewReview(r, side, staff, DEADLINE)?.record).toEqual(reviewIn(r, side))
    expect(viewReview(r, OTHER[side], writer[side], DEADLINE)).not.toBeNull()
  })

  it.each(SIDES)('takes a hidden reply to the %s away from all but its side and staff', (side) => {
    const r = hidden(answered(), side, 'reply')
    const body = `REPLY-TEXT to the ${side}`

    expect(viewReview(answered(), side, writer[side], LATER)?.reply).toEqual({
      body,
      at: LATER,
      hidden: false,
    })
    for (const viewer of ownSide[side]) {
      expect(viewReview(r, side, viewer, LATER)).toMatchObject({ reply: null })
    }
    for (const viewer of [subject[side], staff]) {
      expect(viewReview(r, side, viewer, LATER)?.reply).toEqual({ body, at: LATER, hidden: true })
    }
    expect(JSON.stringify(viewReview(r, side, subject[side], LATER))).not.toContain('patient')
  })

  it('hands out a copy of the known scores only', () => {
    const r = both()
    const view = viewReview(r, 'client', visitor, LATER)
    if (view) view.scores.quality = 1
    expect(reviewIn(r, 'client')?.scores.quality).toBe(5)

    const scores = { quality: 5, note: SECRET }
    const odd = changed(r, 'client', (review) => ({ ...review, scores }))
    expect(viewReview(odd, 'client', visitor, LATER)?.scores).toEqual({ quality: 5 })
  })
})

describe('checkReply', () => {
  const reply = (
    side: ReviewSide,
    over: Partial<Parameters<typeof checkReply>[1]> = {},
    body: unknown = ' Thank you! ',
  ) => checkReply(body, { round: both(), side, actor: subject[side], now: DEADLINE, ...over })

  it.each(SIDES)("adds the one reply to the %s's review and changes nothing else", (side) => {
    const before = both()
    const copy = structuredClone(before)
    const result = reply(side, { round: before })

    const after = changed(copy, side, (r) => ({
      ...r,
      reply: {
        authorUserId: subject[side].userId,
        body: 'Thank you!',
        at: DEADLINE,
        hidden: null,
      },
    }))
    expect(result).toEqual({
      ok: true,
      value: {
        round: after,
        review: reviewIn(after, side),
        event: event('review.replied', side),
      },
    })
    expect(before).toEqual(copy)
  })

  it('is open to anyone in the client organization, as the review is about all of it', () => {
    expect(reply('developer', { actor: colleague }).ok).toBe(true)
  })

  it.each(SIDES)("allows one reply to the %s's review, even after staff hid it", (side) => {
    const once = replied(both(), side)

    for (const r of [once, hidden(once, side, 'reply')]) {
      expect(reply(side, { round: r })).toEqual({
        ok: false,
        problems: [{ field: 'round', message: 'This review already has its one reply.' }],
      })
    }
  })

  it.each(SIDES)("refuses a reply to the %s's review by anyone it is not about", (side) => {
    const nobody: ReviewActor = { ...client, userId: 'usr_x' as UserId }
    const others = [writer[side], staff, scout, nobody, ...outsiders.map(([, actor]) => actor)]

    for (const actor of others) {
      expect(reply(side, { actor })).toEqual({
        ok: false,
        problems: [
          {
            field: 'actor',
            message: 'Only the person or organization a review is about can reply to it.',
          },
        ],
      })
    }
  })

  it.each(SIDES)('answers alike for a sealed, missing or hidden review by the %s', (side) => {
    for (const r of [only(side), round(), hidden(both(), side)]) {
      expect(reply(side, { round: r, now: LAST_MOMENT })).toEqual({
        ok: false,
        problems: [{ field: 'round', message: 'There is no review here to reply to yet.' }],
      })
    }
    expect(reply(side, { round: only(side), now: DEADLINE }).ok).toBe(true)
  })

  it.each([null, '', ' \u200b ', 7])('needs text, not %j', (body) => {
    expect(messagesOf(reply('client', {}, body))).toEqual(['Write the reply first.'])
  })

  it('limits the length', () => {
    const longest = 'x'.repeat(MAX_REPLY_LENGTH)

    expect(reply('client', {}, longest).ok).toBe(true)
    expect(reply('client', {}, `${longest}x`)).toEqual({
      ok: false,
      problems: [{ field: 'body', message: 'Keep it to 2000 characters. It has 2001.' }],
    })
  })
})

describe('hideReview', () => {
  const hide = (
    over: Partial<Parameters<typeof hideReview>[1]> = {},
    reason: unknown = ' Abusive. ',
  ) => hideReview(reason, { round: answered(), side: 'client', actor: staff, now: LATER, ...over })
  const mark = { byUserId: STAFF, reason: 'Abusive.', at: LATER }

  it.each(SIDES)("hides the %s's review, says who, when and why, and keeps the rest", (side) => {
    const before = answered()
    const copy = structuredClone(before)
    const result = hide({ round: before, side })

    const after = changed(copy, side, (r) => ({ ...r, hidden: mark }))
    const value = {
      round: after,
      review: reviewIn(after, side),
      event: event('review.hidden', side),
    }
    expect(result).toEqual({ ok: true, value })
    expect(before).toEqual(copy)
  })

  it.each(SIDES)("can hide only the reply to the %s's review, which stays up", (side) => {
    const before = answered()
    const result = hide({ round: before, side, part: 'reply' })

    const after = changed(before, side, (r) => ({
      ...r,
      reply: r.reply && { ...r.reply, hidden: mark },
    }))
    expect(result).toEqual({
      ok: true,
      value: {
        round: after,
        review: reviewIn(after, side),
        event: event('review.reply_hidden', side),
      },
    })
    expect(trackRecord(DEV, [], [after], LATER)).toEqual(trackRecord(DEV, [], [before], LATER))
  })

  it.each(SIDES)("can hide both the %s's review and its reply, in either order", (side) => {
    const reviewFirst = hidden(hidden(answered(), side), side, 'reply')
    const replyFirst = hidden(hidden(answered(), side, 'reply'), side)

    expect(reviewFirst).toEqual(replyFirst)
    expect(reviewIn(reviewFirst, side)).toMatchObject({
      hidden: { byUserId: STAFF },
      reply: { hidden: { byUserId: STAFF } },
    })
  })

  it.each([
    ['the author', client],
    ['the developer', developer],
    ['an automated job', scout],
    ['a staff actor without a valid user id', { ...staff, userId: 'usr_x' as UserId }],
  ] as [string, ReviewActor][])('refuses %s', (_, actor) => {
    expect(hide({ actor })).toEqual({
      ok: false,
      problems: [{ field: 'actor', message: 'Only NXGP staff can hide a review or a reply.' }],
    })
  })

  it.each(NO_USABLE_ORG_LIST.filter(([, list]) => list !== CLIENT))(
    'refuses staff with %s as the list of organizations as not staff',
    (_, orgIds) => {
      const actor = { ...staff, orgIds } as unknown as ReviewActor

      for (const side of SIDES) {
        expect(hide({ side, actor })).toEqual({
          ok: false,
          problems: [{ field: 'actor', message: 'Only NXGP staff can hide a review or a reply.' }],
        })
      }
    },
  )

  it('leaves it to another staff member when one belongs to the client', () => {
    const member = { ...staff, orgIds: [CLIENT] }

    for (const side of SIDES) {
      expect(hide({ side, actor: member })).toEqual({
        ok: false,
        problems: [
          {
            field: 'actor',
            message: 'You are part of this engagement. Another staff member decides.',
          },
        ],
      })
    }
    expect(hide({ actor: { ...member, orgIds: [OTHER_CLIENT] } }).ok).toBe(true)
  })

  it('leaves it to another staff member when one is part of the engagement', () => {
    const r = replied(replied(both(), 'client'), 'developer', colleague)

    for (const userId of [DEV, BUYER, COLLEAGUE]) {
      for (const side of SIDES) {
        expect(hide({ round: r, side, actor: { ...staff, userId } })).toEqual({
          ok: false,
          problems: [
            {
              field: 'actor',
              message: 'You are part of this engagement. Another staff member decides.',
            },
          ],
        })
      }
    }
  })

  it.each(['Reply', 'both', null])('refuses to guess what to hide from %j', (part) => {
    expect(hide({ part: part as 'reply' })).toEqual({
      ok: false,
      problems: [
        { field: 'part', message: 'Choose whether to hide the review or only its reply.' },
      ],
    })
  })

  it.each([undefined, '', '  ', '\u200b', 5])('needs a reason, not %j', (reason) => {
    expect(hide({}, reason ?? null)).toEqual({
      ok: false,
      problems: [{ field: 'reason', message: 'Say which part of the review policy it breaks.' }],
    })
  })

  it('limits the length of the reason', () => {
    const longest = 'x'.repeat(MAX_REASON_LENGTH)

    expect(hide({}, longest).ok).toBe(true)
    expect(messagesOf(hide({}, `${longest}x`))).toEqual([
      'Keep it to 1000 characters. It has 1001.',
    ])
  })

  it.each(SIDES)('refuses what is missing or already hidden, for the %s', (side) => {
    const refusals: [ReviewRound, 'review' | 'reply', string][] = [
      [only(OTHER[side]), 'review', 'There is no review here to hide.'],
      [only(OTHER[side]), 'reply', 'There is no reply here to hide.'],
      [replied(both(), OTHER[side]), 'reply', 'There is no reply here to hide.'],
      [hidden(answered(), side), 'review', 'This review is already hidden.'],
      [hidden(answered(), side, 'reply'), 'reply', 'This reply is already hidden.'],
    ]

    for (const [r, part, message] of refusals) {
      expect(hide({ round: r, side, part })).toEqual({
        ok: false,
        problems: [{ field: 'round', message }],
      })
    }
  })

  it.each(SIDES)('changes neither the reveal nor whether the %s can write again', (side) => {
    const sealed = hidden(only(side), side)

    expect(revealTime(sealed)).toBe(DEADLINE)
    expect(
      fieldsOf(checkReview(drafts[side], { round: sealed, actor: writer[side], now: LATER })),
    ).toEqual(['round'])
    expect(revealTime(send(sealed, OTHER[side], LATER))).toBe(LATER)
  })
})

describe('profileReviews', () => {
  it('lists the latest reveal first, whichever round opened first', () => {
    const jan = (day: string) => `2027-01-${day}T00:00:00.000Z`
    // Opened first, but with no second review it waits for its deadline, 15 January.
    const lone = send(round({ engagementId: 'lone', openedAt: jan('01') }), 'client', jan('02'))
    const opened = round({ engagementId: 'pair', openedAt: jan('05') })
    const pair = send(send(opened, 'client', jan('05')), 'developer', jan('06'))

    for (const rounds of [
      [lone, pair],
      [pair, lone],
    ]) {
      const given = [...rounds]
      const list = profileReviews(DEV, rounds, OPENED)

      expect(list.map((r) => [r.engagementId, r.revealedAt])).toEqual([
        ['lone', jan('15')],
        ['pair', jan('06')],
      ])
      expect(rounds).toEqual(given)
    }
  })

  it('shows each one exactly as a visitor sees it, without a reply staff hid', () => {
    for (const r of [answered(), hidden(answered(), 'client', 'reply')]) {
      expect(profileReviews(DEV, [r], LATER)).toEqual([viewReview(r, 'client', visitor, LATER)])
    }
  })

  it("leaves out sealed and hidden reviews, the developer's own, and other developers'", () => {
    const rounds = [
      only('client'),
      only('developer'),
      hidden(both(), 'client'),
      { ...both(), developerUserId: OTHER_DEV },
    ]

    expect(profileReviews(DEV, rounds, LAST_MOMENT)).toEqual([])
  })
})

describe('trackRecord', () => {
  const engagement = (
    id: string,
    over: Partial<ReviewableEngagement> = {},
  ): ReviewableEngagement => ({
    id,
    clientOrgId: CLIENT,
    developerUserId: DEV,
    status: 'completed',
    startDate: '2026-01-01',
    ...over,
  })
  const reviewed = (
    [quality, communication, timeliness, aiFluency]: [number, number, number, number],
    to = round(),
  ) => {
    const scores = { quality, communication, timeliness, aiFluency }
    return send(to, 'client', DURING, { scores, body: 'Good work.' })
  }

  it('counts completed engagements and clients who came back', () => {
    const list = [
      engagement('a'),
      engagement('b'),
      engagement('c', { clientOrgId: OTHER_CLIENT }),
      engagement('d', { clientOrgId: OTHER_CLIENT, status: 'cancelled' }),
      engagement('e', { status: 'active' }),
      engagement('f', { developerUserId: OTHER_DEV }),
      engagement('g', { developerUserId: OTHER_DEV, clientOrgId: OTHER_CLIENT }),
    ]

    expect(trackRecord(DEV, list, [], DEADLINE)).toEqual({
      engagementsCompleted: 3,
      repeatClients: 1,
      reviewCount: 0,
      averageScore: null,
      averageByScore: { quality: null, communication: null, timeliness: null, aiFluency: null },
    })
  })

  it('averages each score over the revealed reviews, interim ones too, to one decimal', () => {
    const rounds = [
      reviewed([5, 4, 3, 2]),
      reviewed([5, 5, 4, 3], round({ kind: 'interim' })),
      reviewed([5, 5, 4, 3]),
    ]

    expect(trackRecord(DEV, [], rounds, DEADLINE)).toMatchObject({
      reviewCount: 3,
      averageScore: 4,
      averageByScore: { quality: 5, communication: 4.7, timeliness: 3.7, aiFluency: 2.7 },
    })
  })

  it('rounds a half up: 4.35 is 4.4, though a float holds it as a little less', () => {
    const twenty = Array.from({ length: 20 }, (_, i) =>
      reviewed(i < 7 ? [5, 5, 5, 5] : [4, 4, 4, 4]),
    )

    expect(trackRecord(DEV, [], twenty, DEADLINE)).toMatchObject({
      averageScore: 4.4,
      averageByScore: { quality: 4.4 },
    })
  })

  it('averages only the scores there are, rather than count a missing one as zero', () => {
    const full = reviewed([4, 4, 4, 4])
    const partial = changed(full, 'client', (r) => ({ ...r, scores: { quality: 5 } }))

    expect(trackRecord(DEV, [], [full, partial], DEADLINE)).toMatchObject({
      averageScore: 4.2,
      averageByScore: { quality: 4.5, aiFluency: 4 },
    })
  })

  it('gives nothing away before the reveal', () => {
    expect(trackRecord(DEV, [], [only('client')], LAST_MOMENT)).toEqual(
      trackRecord(DEV, [], [round()], LAST_MOMENT),
    )
    expect(trackRecord(DEV, [], [only('client')], DEADLINE).reviewCount).toBe(1)
  })

  it("leaves out hidden reviews, the developer's own, and other developers'", () => {
    const rounds = [
      hidden(both(), 'client'),
      only('developer'),
      { ...reviewed([1, 1, 1, 1]), developerUserId: OTHER_DEV },
      reviewed([4, 4, 4, 4]),
    ]

    expect(trackRecord(DEV, [], rounds, DEADLINE)).toMatchObject({
      reviewCount: 1,
      averageScore: 4,
    })
  })
})

describe('people decide', () => {
  it('lets no automated process send, answer or hide a review', () => {
    for (const side of SIDES) {
      const sent = checkReview(drafts[side], { round: round(), actor: scout, now: DURING })
      const options = { side, actor: scout, now: DEADLINE }

      expect(sent.ok).toBe(false)
      expect(checkReply('Thanks', { ...options, round: both() }).ok).toBe(false)
      for (const part of ['review', 'reply'] as const) {
        expect(hideReview('Spam', { ...options, round: answered(), part }).ok).toBe(false)
      }
    }
  })

  it('has no way to edit or delete a review', () => {
    expect(Object.keys(rules).filter((name) => /delete|remove|edit|update/i.test(name))).toEqual([])
  })
})

// Second review: each test below fails on a bug the suite above lets through.
describe('gaps', () => {
  const THIRD_CLIENT = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8Y' as OrganizationId
  const done = (id: string, clientOrgId = CLIENT): ReviewableEngagement => ({
    id,
    clientOrgId,
    developerUserId: DEV,
    status: 'completed',
    startDate: '2026-01-01',
  })
  const due = (over: Partial<ReviewableEngagement>, rounds: ReviewRound[], now: string) => {
    const on = { status: 'active', startDate: '2027-01-01' } as const
    return reviewRoundDue({ ...done('eng_1'), ...on, ...over }, rounds, now, { intervalDays: 90 })
  }
  const reviewed = (score: number) => {
    const scores = { quality: score, communication: score, timeliness: score, aiFluency: score }
    return send(round(), 'client', DURING, { scores, body: 'Good.' })
  }
  const asStaff = (userId: UserId) => ({ role: 'staff', userId, orgIds: [NXGP] }) as const

  it('counts a client who came back as one repeat client, and one-off clients not at all', () => {
    const list = [done('a'), done('b'), done('c'), done('d', OTHER_CLIENT), done('e', THIRD_CLIENT)]

    expect(trackRecord(DEV, list, [], DEADLINE)).toMatchObject({
      engagementsCompleted: 5,
      repeatClients: 1,
    })
  })

  it('rounds down below a half: 13 / 3 is 4.3', () => {
    const rounds = [reviewed(5), reviewed(4), reviewed(4)]

    expect(trackRecord(DEV, [], rounds, DEADLINE)).toMatchObject({
      averageScore: 4.3,
      averageByScore: { quality: 4.3 },
    })
  })

  it('counts the interval from the latest round, in whatever order the rounds come', () => {
    const first = round({ kind: 'interim', openedAt: '2027-04-01T00:00:00.000Z' })
    const late = round({ kind: 'interim', openedAt: '2027-07-10T00:00:00.000Z' })

    for (const rounds of [
      [first, late],
      [late, first],
    ]) {
      expect(due({}, rounds, '2027-10-07T23:59:59.999Z')).toBeNull()
      expect(due({}, rounds, '2027-10-08T00:00:00.000Z')?.round.kind).toBe('interim')
    }
  })

  it('asks for the final review once, in whatever order the rounds come', () => {
    const interim = round({ kind: 'interim', openedAt: '2027-02-01T00:00:00.000Z' })

    for (const rounds of [
      [interim, round()],
      [round(), interim],
    ]) {
      expect(due({ status: 'completed' }, rounds, DEADLINE)).toBeNull()
    }
  })

  it.each(SIDES)("reveals both when the second review comes after staff hid the %s's", (side) => {
    const options = { round: hidden(only(side), side), actor: writer[OTHER[side]], now: LATER }

    expect(accepted(checkReview(drafts[OTHER[side]], options)).events).toEqual([
      event('review.submitted', OTHER[side]),
      event('review.revealed'),
    ])
  })

  it('compares instants, and stores UTC, when a time comes in another zone', () => {
    const at = (now: string) => checkReview(clientDraft, { round: round(), actor: client, now })
    const opened = due({ status: 'completed' }, [], '2027-03-01T14:30:00.000+05:30')

    expect(at('2027-03-15T03:59:59.999-05:00')).toMatchObject({
      ok: true,
      value: { review: { submittedAt: LAST_MOMENT } },
    })
    expect(at('2027-03-15T04:00:00.000-05:00').ok).toBe(false)
    expect(opened?.round.openedAt).toBe(OPENED)
  })

  it('finds each side by its name, not by where it is stored', () => {
    const r = both()
    const stored = { ...r, reviews: [...r.reviews].reverse() }

    expect(revealTime(stored)).toBe(LATER)
    expect(reviewIn(hidden(stored, 'client'), 'developer')?.hidden).toBeNull()
  })

  it('keeps staff a party to the round after their own review or reply is hidden', () => {
    const ownHidden = hidden(both(), 'client')
    const replyHidden = hidden(replied(both(), 'developer', colleague), 'developer', 'reply')

    for (const [r, userId] of [
      [ownHidden, BUYER],
      [replyHidden, COLLEAGUE],
    ] as const) {
      const options = { round: r, side: 'developer', actor: asStaff(userId), now: LATER } as const
      expect(hideReview('Spam', options).ok).toBe(false)
    }
  })

  it.each(['usr_x', '', null])(
    'shows a staff viewer with the user id %j nothing sealed',
    (userId) => {
      const viewer = { ...staff, userId: userId as UserId }

      expect(viewReview(only('client'), 'client', viewer, DURING)).toBeNull()
    },
  )
})

describe('input the database or a form could get wrong', () => {
  const options = { round: round(), actor: client, now: DURING }

  it('drops NUL and half a surrogate pair, which the database can not store', () => {
    const draft = {
      ...clientDraft,
      body: 'a\u0000b\ud800c \ud83d\ude00',
      privateFeedback: '\udc00',
    }

    expect(accepted(checkReview(draft, options)).review).toMatchObject({
      body: 'abc \ud83d\ude00',
      privateFeedback: null,
    })
    for (const body of ['\u0000', '\ud800', '\u0000 \udc00']) {
      expect(fieldsOf(checkReview({ ...clientDraft, body }, options))).toEqual(['body'])
    }
  })

  it.each([null, undefined])('asks for everything when the draft is %s', (draft) => {
    expect(fieldsOf(checkReview(draft as unknown as ReviewDraft, options))).toEqual([
      'scores.quality',
      'scores.communication',
      'scores.timeliness',
      'scores.aiFluency',
      'body',
    ])
  })
})
