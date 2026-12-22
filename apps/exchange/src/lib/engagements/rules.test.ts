import { describe, expect, expectTypeOf, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import * as rules from './rules'
import {
  changeStatus,
  checkNewEngagement,
  ENGAGEMENT_STATUSES,
  type Engagement,
  type EngagementActor,
  type EngagementDraft,
  type EngagementEventType,
  type EngagementStatus,
  engagementsForHome,
  isIsoDate,
  MAX_BILLING_REFERENCE_LENGTH,
  MAX_HOURS_PER_WEEK,
  nextStatuses,
  RATE_UNITS,
  updateEngagement,
  weeklyAvailability,
} from './rules'

// Invented ids and data only.
const CLIENT = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as OrganizationId
const OTHER_CLIENT = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as OrganizationId
const DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as UserId
const OTHER_DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as UserId
const STAFF_ID = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Y' as UserId

const staff: EngagementActor = { role: 'staff', userId: STAFF_ID }
const scout: EngagementActor = { role: 'system', id: 'job:scout' }
const notStaff: [string, EngagementActor][] = [
  ['the client', { role: 'client', userId: STAFF_ID }],
  ['the developer', { role: 'developer', userId: DEV }],
  ['Scout', scout],
  ['a staff actor without a valid user id', { role: 'staff', userId: 'usr_x' as UserId }],
]

const draft: EngagementDraft = {
  clientOrgId: CLIENT,
  developerUserId: DEV,
  briefId: null,
  type: 'hourly',
  rateCents: 9500,
  currency: 'USD',
  hoursPerWeek: 30,
  startDate: '2027-01-04',
  plannedEndDate: '2027-04-30',
  source: 'nxgp_shortlist',
  billingReference: null,
}

const create = (changes: EngagementDraft = {}, actor: EngagementActor = staff) =>
  checkNewEngagement({ ...draft, ...changes }, { actor, status: 'proposed' })

function saved(overrides: Partial<Engagement> = {}): Engagement {
  const result = create()
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return { ...result.value.engagement, ...overrides }
}

const fieldsOf = (result: { ok: boolean; problems?: { field: string }[] }) =>
  result.ok ? [] : (result.problems ?? []).map((p) => p.field)
const messagesOf = (result: { ok: boolean; problems?: { message: string }[] }) =>
  result.ok ? [] : (result.problems ?? []).map((p) => p.message)

/** One key, sent the way a parsed JSON body would send it. */
const withKey = (key: string, value: unknown = 'x') =>
  JSON.parse(`{${JSON.stringify(key)}: ${JSON.stringify(value)}}`) as EngagementDraft

describe('checkNewEngagement', () => {
  it('saves a valid proposed placement, billed offline, saved by the staff member', () => {
    expect(create()).toEqual({
      ok: true,
      value: {
        engagement: {
          ...draft,
          status: 'proposed',
          billing: 'offline',
          origin: 'staff',
          savedBy: STAFF_ID,
        },
        event: {
          type: 'engagement.created',
          clientOrgId: CLIENT,
          developerUserId: DEV,
          status: 'proposed',
        },
      },
    })
  })

  it('saves an agreed placement as active, with one created event that says so', () => {
    const result = checkNewEngagement(draft, { actor: staff, status: 'active' })

    expect(result.ok && result.value.engagement.status).toBe('active')
    expect(result.ok && result.value.event).toMatchObject({ type: 'engagement.created', status: 'active' })
  })

  it.each(['paused', 'completed', 'cancelled', 'unknown', undefined])(
    'needs staff to choose proposed or active, not %j',
    (status) => {
      const result = checkNewEngagement(draft, { actor: staff, status: status as 'active' })

      expect(fieldsOf(result)).toEqual(['status'])
    },
  )

  it('keeps a Scout draft marked as one, saved by the staff member who checked it', () => {
    const result = checkNewEngagement(draft, { actor: staff, status: 'proposed', origin: 'scout_draft' })

    expect(result.ok && result.value.engagement).toMatchObject({ origin: 'scout_draft', savedBy: STAFF_ID })
  })

  it('refuses an origin it does not know', () => {
    const result = checkNewEngagement(draft, { actor: staff, status: 'proposed', origin: 'scout' as 'staff' })

    expect(fieldsOf(result)).toEqual(['origin'])
  })

  it.each(notStaff)('refuses a save by %s', (_, actor) => {
    const result = checkNewEngagement(draft, { actor, status: 'proposed', origin: 'scout_draft' })

    expect(result.ok).toBe(false)
    expect(fieldsOf(result)).toEqual(['actor'])
  })

  it('tells anyone else who tries that only staff save', () => {
    expect(messagesOf(create({}, { role: 'client', userId: STAFF_ID }))).toEqual([
      'Only NXGP staff can save or change a placement.',
    ])
  })

  it('says what to choose for a status or an origin it does not know', () => {
    const paused = checkNewEngagement(draft, { actor: staff, status: 'paused' as 'proposed' })
    const origin = 'scout' as 'staff'

    expect(messagesOf(paused)).toEqual([
      'Choose whether the placement starts as proposed or active.',
    ])
    const unknown = checkNewEngagement(draft, { actor: staff, status: 'proposed', origin })
    expect(messagesOf(unknown)).toEqual(['Say whether staff or Scout drafted the placement.'])
  })

  it('tells Scout that only staff save, in its own words', () => {
    expect(messagesOf(create({}, scout))).toEqual([
      'Scout and other automated jobs only draft a placement. A staff member checks and saves it.',
    ])
  })

  it('cleans up what a person or a draft types', () => {
    const result = create({
      briefId: '  brief-42 ',
      currency: ' usd ',
      billingReference: '  INV-2027-001  ',
      startDate: ' 2027-01-04 ',
      plannedEndDate: '',
    })

    expect(result.ok && result.value.engagement).toMatchObject({
      briefId: 'brief-42',
      currency: 'USD',
      billingReference: 'INV-2027-001',
      startDate: '2027-01-04',
      plannedEndDate: null,
    })
  })

  it.each([
    ['an empty brief', { briefId: '   ' }, { briefId: null }],
    ['an empty billing reference', { billingReference: '' }, { billingReference: null }],
    [
      'a reference of only invisible characters, as copy and paste can leave',
      { billingReference: ' \u200b\ufeff ' },
      { billingReference: null },
    ],
    [
      'a missing brief and reference',
      { briefId: undefined, billingReference: undefined },
      { briefId: null, billingReference: null },
    ],
    ['an empty planned end, as a form sends it', { plannedEndDate: '' }, { plannedEndDate: null }],
    ['a blank planned end', { plannedEndDate: '   ' }, { plannedEndDate: null }],
    ['no planned end', { plannedEndDate: null }, { plannedEndDate: null }],
    ['a one-day placement', { plannedEndDate: '2027-01-04' }, { plannedEndDate: '2027-01-04' }],
    ['the most hours allowed', { hoursPerWeek: MAX_HOURS_PER_WEEK }, { hoursPerWeek: MAX_HOURS_PER_WEEK }],
    ['one hour a week', { hoursPerWeek: 1 }, { hoursPerWeek: 1 }],
    ['one cent', { rateCents: 1 }, { rateCents: 1 }],
    ['a fixed price', { type: 'fixed', rateCents: 2_400_000 }, { type: 'fixed' }],
    ['a monthly retainer with no end', { type: 'retainer', plannedEndDate: null }, { type: 'retainer' }],
    ['a leap day', { startDate: '2028-02-29', plannedEndDate: null }, { startDate: '2028-02-29' }],
    ['the first and last dates allowed', { startDate: '2000-01-01', plannedEndDate: '2099-12-31' }, {}],
    ['a reference at the length limit', { billingReference: 'x'.repeat(MAX_BILLING_REFERENCE_LENGTH) }, {}],
    ['a brief id of 100 characters', { briefId: 'b'.repeat(100) }, { briefId: 'b'.repeat(100) }],
    ['80 hours a week', { hoursPerWeek: 80 }, { hoursPerWeek: 80 }],
    ["a client's own pick", { source: 'client_picked' }, { source: 'client_picked' }],
    ['NXGP-led work', { source: 'nxgp_led' }, { source: 'nxgp_led' }],
    [
      'a reference of only control characters',
      { billingReference: '\u0000\u0007' },
      { billingReference: null },
    ],
  ])('accepts %s', (_, change, expected) => {
    const result = create(change)

    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.ok && result.value.engagement).toMatchObject(expected)
  })

  it.each([
    ['clientOrgId', { clientOrgId: DEV }],
    ['clientOrgId', { clientOrgId: 'org_123' }],
    ['clientOrgId', { clientOrgId: undefined }],
    ['clientOrgId', { clientOrgId: ` ${CLIENT}` }],
    ['developerUserId', { developerUserId: CLIENT }],
    ['developerUserId', { developerUserId: DEV.toLowerCase() }],
    ['developerUserId', { developerUserId: 42 }],
    ['briefId', { briefId: 42 }],
    ['briefId', { briefId: 'b'.repeat(101) }],
    ['type', { type: 'Hourly' }],
    ['type', { type: 'subscription' }],
    ['type', { type: undefined }],
    ['rateCents', { rateCents: 0 }],
    ['rateCents', { rateCents: -9500 }],
    ['rateCents', { rateCents: 95.5 }],
    ['rateCents', { rateCents: '9500' }],
    ['rateCents', { rateCents: Number.NaN }],
    ['rateCents', { rateCents: Number.POSITIVE_INFINITY }],
    ['rateCents', { rateCents: Number.MAX_SAFE_INTEGER + 2 }],
    ['currency', { currency: 'US' }],
    ['currency', { currency: 'USDX' }],
    ['currency', { currency: '$' }],
    ['currency', { currency: 'U5D' }],
    ['currency', { currency: undefined }],
    ['hoursPerWeek', { hoursPerWeek: 0 }],
    ['hoursPerWeek', { hoursPerWeek: MAX_HOURS_PER_WEEK + 1 }],
    ['hoursPerWeek', { hoursPerWeek: 81 }],
    ['hoursPerWeek', { hoursPerWeek: 300 }],
    ['hoursPerWeek', { hoursPerWeek: 7.5 }],
    ['hoursPerWeek', { hoursPerWeek: '30' }],
    ['hoursPerWeek', { hoursPerWeek: undefined }],
    ['startDate', { startDate: '2027-02-30' }],
    ['startDate', { startDate: '2027-13-01' }],
    ['startDate', { startDate: '4 Jan 2027' }],
    ['startDate', { startDate: '2027-1-4' }],
    ['startDate', { startDate: '2027-01-04T00:00:00Z' }],
    ['startDate', { startDate: '0207-01-04', plannedEndDate: null }],
    ['startDate', { startDate: '1999-12-31', plannedEndDate: null }],
    ['startDate', { startDate: '' }],
    ['startDate', { startDate: undefined }],
    ['plannedEndDate', { plannedEndDate: '2027-01-03' }],
    ['plannedEndDate', { plannedEndDate: '2026-12-31' }],
    ['plannedEndDate', { plannedEndDate: '2027-04-31' }],
    ['plannedEndDate', { plannedEndDate: '2100-01-01' }],
    ['plannedEndDate', { plannedEndDate: 20270430 }],
    ['source', { source: 'linkedin' }],
    ['source', { source: undefined }],
    ['billingReference', { billingReference: 'x'.repeat(MAX_BILLING_REFERENCE_LENGTH + 1) }],
    ['billingReference', { billingReference: 12345 }],
  ])('refuses a bad %s: %j', (field, change) => {
    expect(fieldsOf(create(change))).toEqual([field])
  })

  it.each([
    [{ billingReference: 12345 }, 'Enter the invoice or PO reference as text.'],
    [{ billingReference: 'x'.repeat(501) }, 'Keep the invoice or PO reference to 500 characters.'],
    [{ plannedEndDate: '2027-01-03' }, "The planned end can't be before the start date."],
    [{ startDate: '2207-01-04' }, 'Enter the start date as YYYY-MM-DD, between 2000 and 2099.'],
    [
      { plannedEndDate: '2027-04-31' },
      'Enter the planned end as YYYY-MM-DD, between 2000 and 2099, or leave it empty.',
    ],
    [
      { briefId: 'b'.repeat(101) },
      'Choose the brief this placement came from, or leave it empty for an intro.',
    ],
  ])('says what to fix for %j', (change, message) => {
    expect(messagesOf(create(change))).toEqual([message])
  })

  it('reports every problem at once, each with a message that says how to fix it', () => {
    const result = checkNewEngagement({}, { actor: { role: 'client', userId: DEV }, status: 'proposed' })

    expect(fieldsOf(result)).toEqual([
      'actor',
      'clientOrgId',
      'developerUserId',
      'type',
      'rateCents',
      'currency',
      'hoursPerWeek',
      'startDate',
      'source',
    ])
    for (const message of messagesOf(result)) expect(message).toMatch(/^[A-Z].+\.$/)
  })

  it.each(['rate', 'billingRef', '__proto__'])(
    'refuses the unknown field %j, so a typo is not dropped without a word',
    (key) => {
      const result = create(withKey(key))

      expect(fieldsOf(result)).toEqual(['changes'])
      expect(messagesOf(result)).toEqual([`"${key}" is not a placement field.`])
    },
  )

  it.each(['status', 'savedBy', 'origin', 'billing'])('says %j is not entered in the form', (key) => {
    expect(messagesOf(create(withKey(key)))).toEqual([
      `"${key}" is set when the placement is saved, not entered.`,
    ])
  })

  it('ignores an unknown key sent as undefined, the same as an edit does', () => {
    expect(create({ notes: undefined } as EngagementDraft).ok).toBe(true)
  })

  it('shows a key of 40 characters in full, and cuts one of 41', () => {
    expect(messagesOf(create(withKey('k'.repeat(40))))).toEqual([
      `"${'k'.repeat(40)}" is not a placement field.`,
    ])
    expect(messagesOf(create(withKey('k'.repeat(41))))).toEqual([
      `"${'k'.repeat(40)}..." is not a placement field.`,
    ])
  })

  it('cuts a very long unknown key short in its message, without splitting a character', () => {
    const [long] = messagesOf(create(withKey('k'.repeat(5000))))
    const [emoji] = messagesOf(create(withKey('\u{1F600}'.repeat(50))))

    expect(long).toBe(`"${'k'.repeat(40)}..." is not a placement field.`)
    expect(emoji).toBe(`"${'\u{1F600}'.repeat(40)}..." is not a placement field.`)
  })

  it('does not change the draft it was given', () => {
    const copy = structuredClone(draft)
    create({ ...copy, currency: 'usd' })

    expect(copy).toEqual(draft)
  })
})

describe('isIsoDate', () => {
  it.each(['2027-01-04', '2028-02-29', '2000-02-29', '1999-12-31'])('accepts %j', (date) => {
    expect(isIsoDate(date)).toBe(true)
  })

  it.each([
    '2027-02-29',
    '1900-02-29',
    '2027-00-10',
    '2027-01-32',
    '27-01-04',
    'x2027-01-04',
    ' 2027-01-04',
    '2027-01-04 ',
    '0099-01-01',
    '',
    null,
    20270104,
  ])('refuses %j', (date) => {
    expect(isIsoDate(date)).toBe(false)
  })
})

describe('status changes', () => {
  const allowed: [EngagementStatus, EngagementStatus, EngagementEventType][] = [
    ['proposed', 'active', 'engagement.activated'],
    ['proposed', 'cancelled', 'engagement.cancelled'],
    ['active', 'paused', 'engagement.paused'],
    ['active', 'completed', 'engagement.completed'],
    ['active', 'cancelled', 'engagement.cancelled'],
    ['paused', 'active', 'engagement.resumed'],
    ['paused', 'completed', 'engagement.completed'],
    ['paused', 'cancelled', 'engagement.cancelled'],
  ]

  it.each(allowed)('%s can become %s, emitting %s', (from, to, type) => {
    const result = changeStatus(saved({ status: from }), to, staff)

    expect(result.ok).toBe(true)
    expect(result.ok && result.value.engagement.status).toBe(to)
    expect(result.ok && result.value.event).toEqual({
      type,
      clientOrgId: CLIENT,
      developerUserId: DEV,
      status: to,
      from,
    })
  })

  const refused = ENGAGEMENT_STATUSES.flatMap((from) =>
    ENGAGEMENT_STATUSES.filter((to) => !allowed.some(([f, t]) => f === from && t === to)).map(
      (to) => [from, to] as const,
    ),
  )

  it.each(refused)('%s can not become %s', (from, to) => {
    expect(fieldsOf(changeStatus(saved({ status: from }), to, staff))).toEqual(['status'])
  })

  it('agrees with nextStatuses', () => {
    for (const from of ENGAGEMENT_STATUSES) {
      expect([...nextStatuses(from)].sort()).toEqual(
        allowed
          .filter(([f]) => f === from)
          .map(([, to]) => to)
          .sort(),
      )
    }
  })

  it('has no next status for a value that is not a status', () => {
    expect(nextStatuses('constructor' as EngagementStatus)).toEqual([])
    expect(nextStatuses('toString' as EngagementStatus)).toEqual([])
  })

  it.each([
    [
      'proposed',
      'completed',
      "A proposed placement can't become completed. It can become active or cancelled.",
    ],
    [
      'active',
      'proposed',
      "An active placement can't become proposed. It can become paused, completed or cancelled.",
    ],
    ['active', 'active', 'This placement is already active.'],
    ['completed', 'active', "A completed placement can't change status."],
  ] as const)('explains why %s can not become %s', (from, to, message) => {
    expect(messagesOf(changeStatus(saved({ status: from }), to, staff))).toEqual([message])
  })

  it('refuses a status it does not know', () => {
    expect(fieldsOf(changeStatus(saved(), 'archived' as EngagementStatus, staff))).toEqual(['status'])
  })

  it('starts review requests only when a placement is completed, not when cancelled', () => {
    const completed = changeStatus(saved({ status: 'active' }), 'completed', staff)
    const cancelled = changeStatus(saved({ status: 'active' }), 'cancelled', staff)

    expect(completed.ok && completed.value.event.type).toBe('engagement.completed')
    expect(cancelled.ok && cancelled.value.event.type).toBe('engagement.cancelled')
  })

  it.each(notStaff)('refuses a status change by %s', (_, actor) => {
    expect(fieldsOf(changeStatus(saved({ status: 'active' }), 'completed', actor))).toEqual(['actor'])
  })

  it('keeps extra fields, such as the database id, and does not change the record it was given', () => {
    const record = { ...saved({ status: 'active' }), id: 'eng_01JF6Y8X2K9Q4M7V3T5R1N0P8W' }
    const copy = structuredClone(record)

    const result = changeStatus(record, 'paused', staff)

    expect(result.ok && result.value.engagement.id).toBe(record.id)
    expect(record).toEqual(copy)
  })

  it('types the result as any status, even when the record it was given had a narrower one', () => {
    const active = saved({ status: 'active' }) as Engagement & { status: 'active'; id: string }
    const result = changeStatus(active, 'completed', staff)

    if (result.ok) {
      expectTypeOf(result.value.engagement.status).toEqualTypeOf<EngagementStatus>()
      expectTypeOf(result.value.engagement.id).toEqualTypeOf<string>()
    }
  })
})

describe('updateEngagement', () => {
  const update = (record: Engagement, changes: EngagementDraft, actor: EngagementActor = staff) =>
    updateEngagement(record, changes, actor)
  const askForRate = {
    ok: false,
    problems: [
      {
        field: 'rateCents',
        message: 'Enter the rate again: it means something else for the new type.',
      },
    ],
  }
  const askIfSame = {
    ok: false,
    problems: [
      {
        field: 'rateCents',
        message:
          'That is the rate from before. Enter the rate for the new type, ' +
          'or confirm that it stays the same.',
      },
    ],
  }

  it('changes the given fields and says which ones changed', () => {
    const result = update(saved(), { rateCents: 10_000, hoursPerWeek: 25 })

    expect(result.ok && result.value.engagement).toMatchObject({ rateCents: 10_000, hoursPerWeek: 25 })
    expect(result.ok && result.value.changed).toEqual(['rateCents', 'hoursPerWeek'])
    expect(result.ok && result.value.event).toEqual({
      type: 'engagement.updated',
      clientOrgId: CLIENT,
      developerUserId: DEV,
      status: 'proposed',
      changed: ['rateCents', 'hoursPerWeek'],
    })
  })

  it('emits nothing when nothing changed, also when a form sends the same values back', () => {
    const record = saved({ plannedEndDate: null })
    const result = update(record, { ...draft, currency: 'usd', plannedEndDate: '', rateCents: undefined })

    expect(result).toEqual({ ok: true, value: { engagement: record, event: null, changed: [] } })
  })

  it('clears an optional field with null or an empty string, and keeps one left as undefined', () => {
    const record = saved({ billingReference: 'INV-1', briefId: 'brief-1' })
    const result = update(record, { billingReference: null, plannedEndDate: '', briefId: undefined })

    expect(result.ok && result.value.engagement).toMatchObject({
      billingReference: null,
      plannedEndDate: null,
      briefId: 'brief-1',
    })
    expect(result.ok && result.value.changed).toEqual(['plannedEndDate', 'billingReference'])
  })

  it('checks the record as a whole, so a new start after the planned end is refused', () => {
    expect(fieldsOf(update(saved(), { startDate: '2027-05-01' }))).toEqual(['plannedEndDate'])
  })

  it('needs a new rate when the type changes, since it means something else', () => {
    const withRate = update(saved(), { type: 'fixed', rateCents: 2_400_000 })
    const sameType = update(saved(), { ...draft, type: 'hourly' })

    expect(update(saved(), { type: 'fixed' })).toEqual(askForRate)
    expect(withRate.ok && withRate.value.changed).toEqual(['type', 'rateCents'])
    expect(sameType.ok && sameType.value.changed).toEqual([])
  })

  it.each(['fixed', 'retainer'] as const)(
    'does not keep the old rate when a form sends every field back with the type %s',
    (type) => {
      expect(update(saved(), { ...draft, type })).toEqual(askIfSame)
      expect(update(saved(), { ...draft, type, rateCents: 9500 })).toEqual(askIfSame)
      expect(update(saved(), { ...draft, type, rateCents: 9501 }).ok).toBe(true)
    },
  )

  it('keeps the same figure for a new type when staff confirm that it really is the same', () => {
    const sent = { ...draft, type: 'retainer' } as const
    const result = updateEngagement(saved(), sent, staff, { sameRateConfirmed: true })

    expect(result.ok && result.value.engagement).toMatchObject({
      type: 'retainer',
      rateCents: 9500,
    })
    expect(result.ok && result.value.changed).toEqual(['type'])
    expect(result.ok && result.value.event).toMatchObject({
      type: 'engagement.updated',
      changed: ['type'],
    })
  })

  it('takes the confirmation as a yes and nothing else, and only for a figure that stayed', () => {
    const sent = { ...draft, type: 'fixed' } as const
    const confirm = (value: unknown, changes: EngagementDraft = sent) =>
      updateEngagement(saved(), changes, staff, { sameRateConfirmed: value as boolean })

    expect(updateEngagement(saved(), sent, staff, null as never)).toEqual(askIfSame)
    for (const value of [false, undefined, 'true', 1, 'yes', {}]) {
      expect(confirm(value)).toEqual(askIfSame)
    }
    expect(confirm(true, { type: 'fixed' })).toEqual(askForRate)
    expect(confirm(true, { ...sent, rateCents: 2_400_000 }).ok).toBe(true)
    expect(confirm(true, { ...draft, hoursPerWeek: 25 }).ok).toBe(true)
  })

  it.each(['nope', null, 7])('asks only for the type when the new one is not valid: %j', (type) => {
    expect(fieldsOf(update(saved(), { type }))).toEqual(['type'])
  })

  it.each([
    ['clientOrgId', { clientOrgId: OTHER_CLIENT }],
    ['developerUserId', { developerUserId: OTHER_DEV }],
  ])('does not let %s change', (field, change) => {
    const result = update(saved(), change)

    expect(fieldsOf(result)).toEqual([field])
    expect(messagesOf(result)[0]).toMatch(/Cancel it and create a new one/)
  })

  it('accepts the same client and developer, as a full form sends them', () => {
    const result = update(saved(), { clientOrgId: CLIENT, developerUserId: DEV, hoursPerWeek: 20 })

    expect(result.ok && result.value.changed).toEqual(['hoursPerWeek'])
  })

  it('says how to change the status instead', () => {
    expect(messagesOf(update(saved(), { status: 'active' } as EngagementDraft))).toEqual([
      'Change the status with its own action, not as an edit.',
    ])
  })

  it('leaves status changes to changeStatus', () => {
    expect(fieldsOf(update(saved(), withKey('status', 'active')))).toEqual(['status'])
  })

  it.each(['rate', 'savedBy', 'origin', 'billing', '__proto__'])('refuses the field %j', (key) => {
    expect(fieldsOf(update(saved(), withKey(key)))).toEqual(['changes'])
  })

  it.each(['completed', 'cancelled'] as const)(
    'lets only the invoice reference change once a placement is %s',
    (status) => {
      const record = saved({ status })

      const reference = update(record, { billingReference: 'INV-2027-004' })
      const rate = update(record, { rateCents: 1, billingReference: 'INV-2027-004' })

      expect(reference.ok && reference.value.changed).toEqual(['billingReference'])
      expect(reference.ok && reference.value.event?.changed).toEqual(['billingReference'])
      expect(fieldsOf(rate)).toEqual(['changes'])
    },
  )

  it('takes a full form sent back for a finished placement, with only a new reference', () => {
    const record = saved({ status: 'completed', plannedEndDate: null })
    const result = update(record, { ...draft, currency: 'usd', plannedEndDate: '', billingReference: 'PO-9' })

    expect(result.ok && result.value.changed).toEqual(['billingReference'])
  })

  it('reads a brief and dates sent back with spaces as unchanged on a finished placement', () => {
    const record = saved({ status: 'completed', briefId: 'brief-1' })
    const sentBack = {
      ...draft,
      briefId: ' brief-1 ',
      currency: ' usd ',
      startDate: ' 2027-01-04 ',
      plannedEndDate: '2027-04-30 ',
      billingReference: 'PO-9',
    }

    const result = update(record, sentBack)

    expect(result.ok && result.value.changed).toEqual(['billingReference'])
    expect(messagesOf(update(record, { ...sentBack, startDate: '2027-01-05' }))).toEqual([
      'This placement is completed, so only its invoice or PO reference can change.',
    ])
  })

  it('reports the lock, not the value, for a bad value in a locked field', () => {
    const result = update(saved({ status: 'completed' }), { hoursPerWeek: 0 })

    expect(messagesOf(result)).toEqual([
      'This placement is completed, so only its invoice or PO reference can change.',
    ])
  })

  it('still takes the reference when a stored value fails a newer rule', () => {
    const old = saved({ status: 'completed', hoursPerWeek: 120, startDate: '1998-05-01' })

    const result = update(old, { billingReference: 'INV-1' })

    expect(result.ok && result.value.engagement).toMatchObject({
      billingReference: 'INV-1',
      hoursPerWeek: 120,
    })
  })

  it('keeps the reference of a finished placement when an edit does not send it', () => {
    const record = saved({ status: 'completed', billingReference: 'INV-1' })

    expect(update(record, { currency: 'usd' })).toEqual({
      ok: true,
      value: { engagement: record, event: null, changed: [] },
    })
  })

  it('checks the reference on a finished placement too', () => {
    expect(fieldsOf(update(saved({ status: 'completed' }), { billingReference: 99 }))).toEqual([
      'billingReference',
    ])
  })

  it.each(['proposed', 'active', 'paused'] as const)('lets every detail change while %s', (status) => {
    const result = update(saved({ status }), {
      type: 'retainer',
      rateCents: 800_000,
      plannedEndDate: null,
      source: 'nxgp_led',
    })

    expect(result.ok && result.value.changed).toEqual(['type', 'rateCents', 'plannedEndDate', 'source'])
  })

  it('refuses bad values the same way as a new placement', () => {
    expect(fieldsOf(update(saved(), { hoursPerWeek: 0, currency: 'dollars' }))).toEqual([
      'currency',
      'hoursPerWeek',
    ])
  })

  it.each(notStaff)('refuses an edit by %s', (_, actor) => {
    expect(fieldsOf(update(saved(), { hoursPerWeek: 20 }, actor))).toEqual(['actor'])
  })

  it('keeps extra fields and does not change the record it was given', () => {
    const record = { ...saved(), id: 'eng_01JF6Y8X2K9Q4M7V3T5R1N0P8W' }
    const copy = structuredClone(record)

    const result = updateEngagement(record, { hoursPerWeek: 20 }, staff)

    expect(result.ok && result.value.engagement.id).toBe(record.id)
    expect(record).toEqual(copy)
  })
})

describe('weeklyAvailability', () => {
  // The design's example: 30 hours a week, a 30-hour placement from Jan 4.
  const maya = saved({
    status: 'active',
    hoursPerWeek: 30,
    startDate: '2027-01-04',
    plannedEndDate: '2027-04-30',
  })

  it('drops to 0 hours from the start date of an active placement', () => {
    expect(weeklyAvailability(30, [maya], DEV, '2027-01-03').availableHours).toBe(30)
    expect(weeklyAvailability(30, [maya], DEV, '2027-01-04').availableHours).toBe(0)
    expect(weeklyAvailability(30, [maya], DEV, '2027-04-30').availableHours).toBe(0)
  })

  it('keeps the hours taken after the planned end, until staff close the placement', () => {
    expect(weeklyAvailability(30, [maya], DEV, '2027-05-01').availableHours).toBe(0)
    const closed = { ...maya, status: 'completed' as const }

    expect(weeklyAvailability(30, [closed], DEV, '2027-05-01').availableHours).toBe(30)
  })

  it('adds up every active placement on the date', () => {
    const second = { ...maya, hoursPerWeek: 10, startDate: '2027-02-01', plannedEndDate: null }

    expect(weeklyAvailability(40, [maya, second], DEV, '2027-01-15').committedHours).toBe(30)
    expect(weeklyAvailability(40, [maya, second], DEV, '2027-03-01')).toEqual({
      committedHours: 40,
      availableHours: 0,
      overbookedBy: 0,
    })
  })

  it('takes no hours for proposed, paused, completed or cancelled placements', () => {
    const others = (['proposed', 'paused', 'completed', 'cancelled'] as const).map((status) => ({
      ...maya,
      status,
    }))

    expect(weeklyAvailability(30, others, DEV, '2027-02-01').availableHours).toBe(30)
  })

  it("ignores other developers' placements", () => {
    const theirs = { ...maya, developerUserId: OTHER_DEV }

    expect(weeklyAvailability(30, [theirs], DEV, '2027-02-01').availableHours).toBe(30)
  })

  it('never goes below zero and says how far over the hours go', () => {
    const extra = { ...maya, hoursPerWeek: 15 }

    expect(weeklyAvailability(30, [maya, extra], DEV, '2027-02-01')).toEqual({
      committedHours: 45,
      availableHours: 0,
      overbookedBy: 15,
    })
  })

  it.each([Number.NaN, -5, Number.POSITIVE_INFINITY])('treats a bad own-hours figure (%s) as none', (own) => {
    expect(weeklyAvailability(own, [], DEV, '2027-02-01').availableHours).toBe(0)
  })

  it('ignores a bad hours figure on a stored placement', () => {
    for (const hoursPerWeek of [Number.NaN, -10, 0]) {
      const bad = { ...maya, hoursPerWeek }

      expect(weeklyAvailability(30, [bad, maya], DEV, '2027-02-01').committedHours).toBe(30)
    }
  })

  it.each(['2027-02-30', 'tomorrow', ''])('throws on a date that is not YYYY-MM-DD: %j', (date) => {
    expect(() => weeklyAvailability(30, [maya], DEV, date)).toThrow(
      new RangeError(`date must be YYYY-MM-DD, got ${JSON.stringify(date)}`),
    )
  })
})

describe('engagementsForHome', () => {
  // `id` stands in for the database id, which the function must carry through.
  const at = (
    status: EngagementStatus,
    startDate: string,
    plannedEndDate: string | null,
    extra: { id: string } & Partial<Engagement>,
  ) => ({ ...saved({ status, startDate, plannedEndDate }), ...extra })

  const list = [
    at('completed', '2026-01-05', '2026-03-01', { id: 'eng_a' }),
    at('active', '2026-11-03', '2027-02-02', { id: 'eng_b' }),
    at('proposed', '2027-01-06', null, { id: 'eng_c' }),
    // Started after eng_a but ended before it, so the two orders differ.
    at('cancelled', '2026-02-01', '2026-02-15', { id: 'eng_d' }),
    at('paused', '2026-09-01', '2027-01-31', { id: 'eng_e' }),
    // The same developer at another client.
    at('active', '2026-10-01', null, { id: 'eng_f', clientOrgId: OTHER_CLIENT }),
    // Another developer at the same client.
    at('active', '2026-08-01', null, { id: 'eng_g', developerUserId: OTHER_DEV }),
    // Neither.
    at('completed', '2025-01-01', '2025-06-30', {
      id: 'eng_h',
      clientOrgId: OTHER_CLIENT,
      developerUserId: OTHER_DEV,
    }),
  ]
  const ids = (items: { id: string }[]) => items.map((e) => e.id)

  it('gives a client every placement at their organization, whoever the developer is', () => {
    const home = engagementsForHome(list, { kind: 'client', orgId: CLIENT })

    expect(ids(home.current)).toEqual(['eng_g', 'eng_e', 'eng_b', 'eng_c'])
    expect(ids(home.past)).toEqual(['eng_a', 'eng_d'])
  })

  it('gives a developer every placement of theirs, at whichever client', () => {
    const home = engagementsForHome(list, { kind: 'developer', userId: DEV })

    expect(ids(home.current)).toEqual(['eng_e', 'eng_f', 'eng_b', 'eng_c'])
    expect(ids(home.past)).toEqual(['eng_a', 'eng_d'])
  })

  it("never gives a party another party's placements", () => {
    const other = engagementsForHome(list, { kind: 'developer', userId: OTHER_DEV })
    const stranger = 'org_01JF6Y8X2K9Q4M7V3T5R1N0P8Z' as OrganizationId

    expect(ids(other.current)).toEqual(['eng_g'])
    expect(ids(other.past)).toEqual(['eng_h'])
    expect(engagementsForHome(list, { kind: 'client', orgId: stranger })).toEqual({ current: [], past: [] })
  })

  it('sorts a past placement without a planned end by its start', () => {
    const past = [
      at('cancelled', '2026-05-01', null, { id: 'late' }),
      at('completed', '2026-01-01', '2026-04-01', { id: 'early' }),
    ]

    expect(ids(engagementsForHome(past, { kind: 'developer', userId: DEV }).past)).toEqual(['late', 'early'])
  })

  it('does not reorder the list it was given', () => {
    // A fresh copy: the earlier tests would already have sorted a shared list.
    const given = list.map((e) => ({ ...e })).reverse()
    const before = ids(given)

    engagementsForHome(given, { kind: 'client', orgId: CLIENT })
    engagementsForHome(given, { kind: 'developer', userId: DEV })

    expect(ids(given)).toEqual(before)
  })

  it('works on a frozen list, so it can not sort in place', () => {
    const frozen = Object.freeze([...list])

    expect(ids(engagementsForHome(frozen, { kind: 'client', orgId: CLIENT }).past)).toEqual([
      'eng_a',
      'eng_d',
    ])
  })
})

describe('RATE_UNITS', () => {
  it('says what each type of rate pays for', () => {
    expect(RATE_UNITS).toEqual({ hourly: 'hour', fixed: 'project', retainer: 'month' })
  })
})

describe('people decide', () => {
  it('lets no automated process save or change a placement', () => {
    const record = saved({ status: 'active' })

    const options = { actor: scout, status: 'proposed', origin: 'scout_draft' } as const

    expect(checkNewEngagement(draft, options).ok).toBe(false)
    expect(changeStatus(record, 'completed', scout).ok).toBe(false)
    expect(updateEngagement(record, { hoursPerWeek: 10 }, scout).ok).toBe(false)
  })

  it('exports nothing named like a payment or a decision about a person', () => {
    const forbidden = /pay|charge|invoice|refund|reject|approve|suspend|downgrad/i

    expect(Object.keys(rules).filter((name) => forbidden.test(name))).toEqual([])
  })
})
