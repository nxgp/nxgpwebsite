import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import {
  APPROVAL_JOB,
  EXPORT_COLUMNS,
  ITEM_STATES,
  MILESTONE_AUTO_APPROVE_DAYS,
  MAX_CRITERIA,
  MAX_NOTES_LENGTH,
  MAX_REASON_LENGTH,
  MAX_REFERENCE_LENGTH,
  approveMilestone,
  approveTimesheet,
  autoApprovals,
  autoApprove,
  checkNote,
  checkSettings,
  engagementTotals,
  financeExport,
  itemState,
  markInvoiced,
  markPaid,
  milestoneDueAt,
  queryTimesheet,
  readEngagement,
  readMilestone,
  readTimesheet,
  recordWarning,
  requestMilestoneChanges,
  submitMilestone,
  submitTimesheet,
  timesheetDueAt,
  viewItem,
  warningsDue,
  type ApprovalActor,
  type ApprovalSettings,
  type Milestone,
  type Timesheet,
} from './rules'

// Invented values throughout.
const usr = (n: number) => `usr_${String(n).padStart(26, '0')}` as UserId
const org = (n: number) => `org_${String(n).padStart(26, '0')}` as OrganizationId

const DEV = usr(10)
const OTHER_DEV = usr(11)
const APPROVER = usr(20)
const MEMBER = usr(21)
const STAFF = usr(30)
const BUYER = org(7)
const OTHER_BUYER = org(8)

const developer: ApprovalActor = { role: 'developer', userId: DEV }
const otherDeveloper: ApprovalActor = { role: 'developer', userId: OTHER_DEV }
const client: ApprovalActor = {
  role: 'client',
  userId: APPROVER,
  orgId: BUYER,
  membership: 'approver',
}
const owner: ApprovalActor = { role: 'client', userId: usr(22), orgId: BUYER, membership: 'owner' }
const member: ApprovalActor = { role: 'client', userId: MEMBER, orgId: BUYER, membership: 'member' }
const finance: ApprovalActor = {
  role: 'client',
  userId: usr(23),
  orgId: BUYER,
  membership: 'finance',
}
const staff: ApprovalActor = { role: 'staff', userId: STAFF }
const scout: ApprovalActor = { role: 'system', id: 'scout' }
const timer: ApprovalActor = { role: 'system', id: APPROVAL_JOB }

// 2027-03-01 is a Monday.
const NOW = '2027-03-10T12:00:00.000Z'
const HOUR = 60 * 60 * 1000
const at = (iso: string, plusHours = 0) =>
  new Date(Date.parse(iso) + plusHours * HOUR).toISOString()

const settings: ApprovalSettings = {
  timesheetDeadlineHours: 30,
  minReviewHours: 20,
  warnHoursBefore: [48, 12],
  minNoticeHours: 6,
}

const hourly = (over: object = {}) => ({
  id: 'eng_1',
  clientOrgId: BUYER,
  developerUserId: DEV,
  type: 'hourly',
  status: 'active',
  rateCents: 6000,
  currency: 'EUR',
  hoursPerWeek: 30,
  startDate: '2027-01-04',
  plannedEndDate: null,
  notAFitAt: null,
  ...over,
})
const fixed = (over: object = {}) => hourly({ type: 'fixed', ...over })

const common = (over: object = {}) => ({
  id: 'item_1',
  engagementId: 'eng_1',
  clientOrgId: BUYER,
  developerUserId: DEV,
  submittedAt: '2027-03-05T15:00:00.000Z',
  submittedBy: DEV,
  warnings: [],
  response: null,
  approval: null,
  invoice: null,
  payout: null,
  ...over,
})

const timesheet = (over: object = {}): Timesheet =>
  ({
    kind: 'timesheet',
    status: 'submitted',
    weekStart: '2027-03-01',
    hours: 20,
    notes: 'Worked on the app.',
    rateCents: 6000,
    amountCents: 120000,
    currency: 'EUR',
    ...common({ id: 'ts_1' }),
    ...over,
  }) as Timesheet

const milestone = (over: object = {}): Milestone =>
  ({
    kind: 'milestone',
    status: 'submitted',
    title: 'First release',
    amountCents: 500000,
    currency: 'EUR',
    acceptance: ['Login works', 'Data syncs'],
    deliverable: {
      summary: 'All done.',
      criteria: [
        { criterion: 'Login works', evidence: 'Demo recorded.' },
        { criterion: 'Data syncs', evidence: 'Test run passed.' },
      ],
    },
    ...common({ id: 'ms_1' }),
    ...over,
  }) as Milestone

const approval = (atTime = '2027-03-06T09:00:00.000Z', by: UserId | null = APPROVER) => ({
  at: atTime,
  by,
  auto: by === null,
})
const mark = (atTime: string, reference: string | null = null) => ({
  at: atTime,
  by: STAFF,
  reference,
})

// Each id gets a Monday of its own, since an engagement has one timesheet for a week.
const weeks = new Map<string, number>()
const weekFor = (id: string) => {
  if (!weeks.has(id)) weeks.set(id, weeks.size)
  return new Date(Date.parse('2026-12-28T00:00:00Z') + (weeks.get(id) as number) * 7 * 86400000)
    .toISOString()
    .slice(0, 10)
}

const ok = <T>(result: { ok: true; value: T } | { ok: false; problems: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.problems)}`)
  return result.value
}
const problems = (result: { ok: boolean; problems?: { field: string; message: string }[] }) => {
  if (result.ok) throw new Error('expected problems')
  return result.problems ?? []
}
const fields = (result: { ok: boolean; problems?: { field: string }[] }) =>
  problems(result as never).map((p) => p.field)

const ctx = (actor: ApprovalActor, now = NOW) => ({ actor, now })

describe('checkSettings', () => {
  it('accepts sound settings', () => {
    expect(() => checkSettings(settings)).not.toThrow()
  })

  it.each([
    ['null', null, 'settings are required: the deadlines and the warnings'],
    [
      'deadline 0',
      { ...settings, timesheetDeadlineHours: 0 },
      'timesheetDeadlineHours must be a whole number of hours from 1 to 336',
    ],
    ['deadline 337', { ...settings, timesheetDeadlineHours: 337 }, 'timesheetDeadlineHours'],
    ['deadline fraction', { ...settings, timesheetDeadlineHours: 1.5 }, 'timesheetDeadlineHours'],
    ['deadline as text', { ...settings, timesheetDeadlineHours: '30' }, 'timesheetDeadlineHours'],
    [
      'review 0',
      { ...settings, minReviewHours: 0 },
      'minReviewHours must be a whole number of hours from 1 to 336',
    ],
    ['review 337', { ...settings, minReviewHours: 337 }, 'minReviewHours'],
    [
      'no warnings',
      { ...settings, warnHoursBefore: [] },
      'warnHoursBefore must list 1 to 5 different whole numbers of hours',
    ],
    [
      'six warnings',
      { ...settings, warnHoursBefore: [1, 2, 3, 4, 5, 6], minNoticeHours: 1 },
      'warnHoursBefore',
    ],
    ['warnings repeated', { ...settings, warnHoursBefore: [12, 12] }, 'warnHoursBefore'],
    ['warning 721', { ...settings, warnHoursBefore: [721], minNoticeHours: 1 }, 'warnHoursBefore'],
    ['warning 0', { ...settings, warnHoursBefore: [0] }, 'warnHoursBefore'],
    ['warnings not a list', { ...settings, warnHoursBefore: 12 }, 'warnHoursBefore'],
    [
      'notice 0',
      { ...settings, minNoticeHours: 0 },
      'minNoticeHours must be at least 1 and no more than the shortest warning',
    ],
    ['notice above the shortest warning', { ...settings, minNoticeHours: 13 }, 'minNoticeHours'],
    [
      'notice above the timesheet deadline',
      { ...settings, timesheetDeadlineHours: 5 },
      'minNoticeHours must be no more than the time a client has',
    ],
    [
      'notice above the minimum review',
      { ...settings, minReviewHours: 5 },
      'minNoticeHours must be no more than the time a client has',
    ],
    [
      'notice above the seven milestone days',
      {
        timesheetDeadlineHours: 336,
        minReviewHours: 336,
        warnHoursBefore: [169],
        minNoticeHours: 169,
      },
      'minNoticeHours must be no more than the time a client has',
    ],
  ])('throws for %s', (_name, value, message) => {
    expect(() => checkSettings(value as ApprovalSettings)).toThrow(RangeError)
    expect(() => checkSettings(value as ApprovalSettings)).toThrow(message)
  })

  it('accepts the edges', () => {
    for (const s of [
      { ...settings, timesheetDeadlineHours: 1, minNoticeHours: 1 },
      { ...settings, timesheetDeadlineHours: 6 },
      { ...settings, timesheetDeadlineHours: 336 },
      { ...settings, minReviewHours: 1, minNoticeHours: 1 },
      { ...settings, minReviewHours: 6 },
      { ...settings, minReviewHours: 336 },
      {
        timesheetDeadlineHours: 336,
        minReviewHours: 336,
        warnHoursBefore: [336, 168],
        minNoticeHours: 168,
      },
      { ...settings, warnHoursBefore: [5, 4, 3, 2, 1], minNoticeHours: 1 },
      { ...settings, minNoticeHours: 12 },
    ]) {
      expect(() => checkSettings(s)).not.toThrow()
    }
  })
})

describe('reading records', () => {
  it('reads a timesheet and a milestone, and ignores nothing it needs', () => {
    expect(readTimesheet(timesheet())).toEqual(timesheet())
    expect(readMilestone(milestone())).toEqual(milestone())
  })

  it('returns copies', () => {
    const m = milestone()
    const read = readMilestone(m) as Milestone
    expect(read.acceptance).not.toBe(m.acceptance)
    expect(read.deliverable).not.toBe(m.deliverable)
    const t = timesheet({ warnings: [{ at: NOW, hoursBefore: 12, forDueAt: NOW }] })
    expect((readTimesheet(t) as Timesheet).warnings).not.toBe(t.warnings)
  })

  it('reads an engagement', () => {
    expect(readEngagement(hourly())).toEqual(hourly())
    expect(readEngagement(fixed({ plannedEndDate: '2027-12-31' }))).toMatchObject({
      type: 'fixed',
      plannedEndDate: '2027-12-31',
    })
  })

  it.each([
    ['not a record', null],
    ['a bad id', hourly({ id: 'a b' })],
    ['a bad org', hourly({ clientOrgId: 'org_x' })],
    ['a bad developer', hourly({ developerUserId: 'usr_x' })],
    ['a bad type', hourly({ type: 'weekly' })],
    ['a bad status', hourly({ status: 'open' })],
    ['a rate of 0', hourly({ rateCents: 0 })],
    ['a rate in fractions', hourly({ rateCents: 10.5 })],
    ['a rate that is too large', hourly({ rateCents: 2_147_483_648 })],
    ['hours of 0', hourly({ hoursPerWeek: 0 })],
    ['hours over the limit', hourly({ hoursPerWeek: 81 })],
    ['a lower-case currency', hourly({ currency: 'eur' })],
    ['a start that is not a day', hourly({ startDate: '2027-02-30' })],
    ['an end before the start', hourly({ plannedEndDate: '2027-01-03' })],
    ['an end that is not a day', hourly({ plannedEndDate: 'soon' })],
    ['an end that is missing', hourly({ plannedEndDate: undefined })],
  ])('refuses an engagement with %s', (_name, value) => {
    expect(readEngagement(value)).toBe(null)
  })

  it.each([
    ['not a record', null],
    ['another kind', { ...timesheet(), kind: 'milestone' }],
    ['a bad status', timesheet({ status: 'open' })],
    ['a week that is not a Monday', timesheet({ weekStart: '2027-03-02' })],
    ['a week that is not a day', timesheet({ weekStart: '2027-02-30' })],
    ['hours of 0', timesheet({ hours: 0, amountCents: 1 })],
    ['hours over the limit', timesheet({ hours: 80.25 })],
    ['hours in fractions of a quarter', timesheet({ hours: 7.1 })],
    ['hours as text', timesheet({ hours: '20' })],
    ['notes that are empty', timesheet({ notes: ' ' })],
    ['a rate of 0', timesheet({ rateCents: 0 })],
    ['an amount that is not the hours at the rate', timesheet({ amountCents: 120001 })],
    ['a lower-case currency', timesheet({ currency: 'eur' })],
    ['a bad id', timesheet({ id: 'a b' })],
    ['a bad org', timesheet({ clientOrgId: 'org_x' })],
    ['a submitter with no time', timesheet({ submittedAt: null })],
    ['a time with no submitter', timesheet({ submittedBy: null })],
    ['a submit time that does not read', timesheet({ submittedAt: 'x' })],
    ['a submitter who does not read', timesheet({ submittedBy: 'usr_x' })],
    ['a draft that was submitted', timesheet({ status: 'draft' })],
    [
      'a submitted one that was never submitted',
      timesheet({ submittedAt: null, submittedBy: null }),
    ],
    ['warnings that are not a list', timesheet({ warnings: null })],
    [
      'too many warnings',
      timesheet({
        warnings: Array.from({ length: 6 }, () => ({ at: NOW, hoursBefore: 1, forDueAt: NOW })),
      }),
    ],
    [
      'a warning that does not read',
      timesheet({ warnings: [{ at: 'x', hoursBefore: 1, forDueAt: NOW }] }),
    ],
    [
      'a warning with odd hours',
      timesheet({ warnings: [{ at: NOW, hoursBefore: 0, forDueAt: NOW }] }),
    ],
    [
      'a warning with no deadline',
      timesheet({ warnings: [{ at: NOW, hoursBefore: 1, forDueAt: 'x' }] }),
    ],
    ['an approved one with no approval', timesheet({ status: 'approved' })],
    ['an approval on one that is not approved', timesheet({ approval: approval() })],
    [
      'an approval by nobody that is not automatic',
      timesheet({ status: 'approved', approval: { at: NOW, by: null, auto: false } }),
    ],
    [
      'an automatic approval by a person',
      timesheet({ status: 'approved', approval: { at: NOW, by: APPROVER, auto: true } }),
    ],
    [
      'an approval with a bad time',
      timesheet({ status: 'approved', approval: { at: 'x', by: APPROVER, auto: false } }),
    ],
    [
      'an approval with auto as text',
      timesheet({ status: 'approved', approval: { at: NOW, by: APPROVER, auto: 'no' } }),
    ],
    [
      'a query on one that is waiting',
      timesheet({ response: { at: NOW, by: APPROVER, reason: 'Why?' } }),
    ],
    ['a queried one with no query', timesheet({ status: 'queried' })],
    [
      'a query with no reason',
      timesheet({ status: 'queried', response: { at: NOW, by: APPROVER, reason: ' ' } }),
    ],
    [
      'a query by someone odd',
      timesheet({ status: 'queried', response: { at: NOW, by: 'usr_x', reason: 'Why?' } }),
    ],
    ['an invoice on one that is not approved', timesheet({ invoice: mark(NOW) })],
    ['a payout on one that is not approved', timesheet({ payout: mark(NOW) })],
    [
      'an invoice dated before the approval',
      timesheet({
        status: 'approved',
        approval: approval('2027-03-06T09:00:00Z'),
        invoice: mark('2027-03-06T08:00:00Z'),
      }),
    ],
    [
      'a payout dated before the approval',
      timesheet({
        status: 'approved',
        approval: approval('2027-03-06T09:00:00Z'),
        payout: mark('2027-03-06T08:00:00Z'),
      }),
    ],
    [
      'a mark by someone odd',
      timesheet({
        status: 'approved',
        approval: approval(),
        invoice: { at: NOW, by: 'usr_x', reference: null },
      }),
    ],
    [
      'a mark with a reference on two lines',
      timesheet({
        status: 'approved',
        approval: approval(),
        invoice: { at: NOW, by: STAFF, reference: 'a\nb' },
      }),
    ],
    [
      'a mark with a reference that is not text',
      timesheet({
        status: 'approved',
        approval: approval(),
        invoice: { at: NOW, by: STAFF, reference: 4 },
      }),
    ],
    [
      'a mark with a time that does not read',
      timesheet({
        status: 'approved',
        approval: approval(),
        invoice: { at: 'x', by: STAFF, reference: null },
      }),
    ],
  ])('refuses a timesheet with %s', (_name, value) => {
    expect(readTimesheet(value)).toBe(null)
  })

  it('reads timesheets in every state', () => {
    expect(readTimesheet(timesheet({ status: 'submitted' }))).not.toBe(null)
    expect(
      readTimesheet(
        timesheet({ status: 'queried', response: { at: NOW, by: APPROVER, reason: 'Why?' } }),
      ),
    ).not.toBe(null)
    expect(readTimesheet(timesheet({ status: 'approved', approval: approval() }))).not.toBe(null)
    expect(
      readTimesheet(
        timesheet({
          status: 'approved',
          approval: approval(),
          invoice: mark('2027-03-07T09:00:00Z', 'INV 1'),
          payout: mark('2027-03-08T09:00:00Z'),
        }),
      ),
    ).not.toBe(null)
    // A timesheet is made when it is submitted: there is no stored draft.
    expect(
      readTimesheet(timesheet({ status: 'draft', submittedAt: null, submittedBy: null })),
    ).toBe(null)
  })

  it('reads an amount that rounds a part of a cent', () => {
    // 7.25 hours at 3333 cents is 24164.25, which is 24164.
    expect(readTimesheet(timesheet({ hours: 7.25, rateCents: 3333, amountCents: 24164 }))).not.toBe(
      null,
    )
    // 0.25 hours at 3 cents is 0.75, which is 1.
    expect(readTimesheet(timesheet({ hours: 0.25, rateCents: 3, amountCents: 1 }))).not.toBe(null)
    // 0.25 hours at 2 cents is 0.5, which rounds half up to 1.
    expect(readTimesheet(timesheet({ hours: 0.25, rateCents: 2, amountCents: 1 }))).not.toBe(null)
    expect(readTimesheet(timesheet({ hours: 0.25, rateCents: 2, amountCents: 0 }))).toBe(null)
  })

  it.each([
    ['not a record', null],
    ['a bad status', milestone({ status: 'open' })],
    ['a title on two lines', milestone({ title: 'a\nb' })],
    ['an empty title', milestone({ title: ' ' })],
    ['a title that is too long', milestone({ title: 'x'.repeat(201) })],
    ['an amount of 0', milestone({ amountCents: 0 })],
    ['an amount in fractions', milestone({ amountCents: 1.5 })],
    ['a lower-case currency', milestone({ currency: 'eur' })],
    ['no criteria', milestone({ acceptance: [], deliverable: { summary: 'x', criteria: [] } })],
    ['criteria that are not a list', milestone({ acceptance: 'x' })],
    [
      'too many criteria',
      milestone({
        acceptance: Array.from({ length: MAX_CRITERIA + 1 }, (_, i) => `C${i}`),
        deliverable: null,
        status: 'draft',
        submittedAt: null,
        submittedBy: null,
      }),
    ],
    ['a criterion that is empty', milestone({ acceptance: ['Login works', ' '] })],
    ['a criterion repeated', milestone({ acceptance: ['Login works', 'Login works'] })],
    [
      'a deliverable on a draft',
      milestone({ status: 'draft', submittedAt: null, submittedBy: null }),
    ],
    ['no deliverable once submitted', milestone({ deliverable: null })],
    [
      'a deliverable with another criterion',
      milestone({
        deliverable: {
          summary: 'x',
          criteria: [
            { criterion: 'Other', evidence: 'x' },
            { criterion: 'Data syncs', evidence: 'x' },
          ],
        },
      }),
    ],
    [
      'a deliverable with too few criteria',
      milestone({
        deliverable: { summary: 'x', criteria: [{ criterion: 'Login works', evidence: 'x' }] },
      }),
    ],
    [
      'a deliverable with no evidence',
      milestone({
        deliverable: {
          summary: 'x',
          criteria: [
            { criterion: 'Login works', evidence: ' ' },
            { criterion: 'Data syncs', evidence: 'x' },
          ],
        },
      }),
    ],
    [
      'a deliverable with no summary',
      milestone({
        deliverable: {
          summary: ' ',
          criteria: [
            { criterion: 'Login works', evidence: 'x' },
            { criterion: 'Data syncs', evidence: 'x' },
          ],
        },
      }),
    ],
    ['a deliverable that is not a record', milestone({ deliverable: 'x' })],
    [
      'a deliverable with criteria that are not a list',
      milestone({ deliverable: { summary: 'x', criteria: null } }),
    ],
    [
      'an entry that is not a record',
      milestone({ deliverable: { summary: 'x', criteria: [null, null] } }),
    ],
    ['an approved one with no approval', milestone({ status: 'approved' })],
    ['a released one with no approval', milestone({ status: 'released' })],
    ['an approval on one that is not approved', milestone({ approval: approval() })],
    ['a sent-back one with no reason', milestone({ status: 'changes_requested' })],
    [
      'a reason on one that was not sent back',
      milestone({ response: { at: NOW, by: APPROVER, reason: 'Fix it.' } }),
    ],
    [
      'a submitted one that was never submitted',
      milestone({ submittedAt: null, submittedBy: null }),
    ],
    ['an invoice with no approval', milestone({ invoice: mark(NOW) })],
  ])('refuses a milestone with %s', (_name, value) => {
    expect(readMilestone(value)).toBe(null)
  })

  it('reads milestones in every state', () => {
    const draft = { status: 'draft', deliverable: null, submittedAt: null, submittedBy: null }
    expect(readMilestone(milestone(draft))).not.toBe(null)
    expect(readMilestone(milestone({ ...draft, status: 'funded' }))).not.toBe(null)
    expect(readMilestone(milestone())).not.toBe(null)
    expect(
      readMilestone(
        milestone({
          status: 'changes_requested',
          response: { at: NOW, by: APPROVER, reason: 'Fix it.' },
        }),
      ),
    ).not.toBe(null)
    expect(readMilestone(milestone({ status: 'approved', approval: approval() }))).not.toBe(null)
    expect(readMilestone(milestone({ status: 'released', approval: approval() }))).not.toBe(null)
    expect(readMilestone(milestone({ status: 'disputed' }))).not.toBe(null)
    expect(readMilestone(milestone({ status: 'disputed', approval: approval() }))).not.toBe(null)
  })
})

describe('checkNote', () => {
  it('accepts a note, with line breaks', () => {
    expect(checkNote('Worked on the sync.\nFixed two bugs.')).toEqual([])
    expect(checkNote('Line one.\r\nLine two.')).toEqual([])
    expect(checkNote('a'.repeat(MAX_NOTES_LENGTH))).toEqual([])
  })

  it.each([
    [4, 'The notes must be text.'],
    ['', 'The notes is empty.'],
    ['   ', 'The notes is empty.'],
    ['\u3164\u2800', 'The notes is empty.'],
    [
      'a'.repeat(MAX_NOTES_LENGTH + 1),
      `The notes must be ${MAX_NOTES_LENGTH} characters or fewer.`,
    ],
    [
      'hidden\u202e',
      'The notes holds characters that are hidden or that change how the text reads.',
    ],
    [
      'joined\u200d',
      'The notes holds characters that are hidden or that change how the text reads.',
    ],
    ['tab\there', 'The notes holds characters that are hidden or that change how the text reads.'],
    ['null\0', 'The notes holds characters that are hidden or that change how the text reads.'],
  ])('refuses %j', (value, message) => {
    expect(checkNote(value)).toEqual([{ field: 'notes', message }])
  })
})

describe('deadlines', () => {
  it('gives a timesheet the end of its week plus the deadline hours', () => {
    // The week ends Mar 8 00:00Z; 30 hours later is Mar 9 06:00Z.
    expect(timesheetDueAt(timesheet(), settings)).toBe('2027-03-09T06:00:00.000Z')
    expect(timesheetDueAt(timesheet(), { ...settings, timesheetDeadlineHours: 24 })).toBe(
      '2027-03-09T00:00:00.000Z',
    )
  })

  it('gives a late timesheet the minimum time to look', () => {
    const late = timesheet({ submittedAt: '2027-03-10T12:00:00.000Z' })
    expect(timesheetDueAt(late, settings)).toBe('2027-03-11T08:00:00.000Z')
    // Exactly as long as the week deadline: the same either way.
    const edge = timesheet({ submittedAt: '2027-03-08T10:00:00.000Z' })
    expect(timesheetDueAt(edge, settings)).toBe('2027-03-09T06:00:00.000Z')
    const after = timesheet({ submittedAt: '2027-03-08T10:00:01.000Z' })
    expect(timesheetDueAt(after, settings)).toBe('2027-03-09T06:00:01.000Z')
  })

  it('gives a milestone seven days after it was submitted, whatever the settings', () => {
    expect(MILESTONE_AUTO_APPROVE_DAYS).toBe(7)
    expect(milestoneDueAt(milestone(), settings)).toBe('2027-03-12T15:00:00.000Z')
    const other = { ...settings, timesheetDeadlineHours: 100, minReviewHours: 100 }
    expect(milestoneDueAt(milestone(), other)).toBe('2027-03-12T15:00:00.000Z')
  })

  it('reads the time in other zones', () => {
    const t = timesheet({ submittedAt: '2027-03-05T20:30:00+05:30' })
    expect(milestoneDueAt(t, settings)).toBe('2027-03-12T15:00:00.000Z')
  })

  it('throws for what it needs and does not have', () => {
    expect(() => timesheetDueAt({ weekStart: '2027-03-02', submittedAt: NOW }, settings)).toThrow(
      RangeError,
    )
    expect(() => timesheetDueAt({ weekStart: '2027-03-01', submittedAt: null }, settings)).toThrow(
      'a timesheet needs a Monday weekStart and a submittedAt',
    )
    expect(() => timesheetDueAt(null as never, settings)).toThrow(RangeError)
    expect(() => milestoneDueAt({ submittedAt: null }, settings)).toThrow(
      'a milestone needs a submittedAt',
    )
    expect(() => milestoneDueAt({ submittedAt: 'x' }, settings)).toThrow(RangeError)
    expect(() => timesheetDueAt(timesheet(), { ...settings, minReviewHours: 0 })).toThrow(
      RangeError,
    )
  })
})

describe('submitTimesheet', () => {
  const input = { weekStart: '2027-03-01', hours: 20, notes: 'Worked on the sync.' }

  it('submits a week, fixing the rate and the amount', () => {
    const value = ok(submitTimesheet(hourly(), [], input, ctx(developer)))
    expect(value.timesheet).toEqual({
      id: null,
      kind: 'timesheet',
      status: 'submitted',
      engagementId: 'eng_1',
      clientOrgId: BUYER,
      developerUserId: DEV,
      weekStart: '2027-03-01',
      hours: 20,
      notes: 'Worked on the sync.',
      rateCents: 6000,
      amountCents: 120000,
      currency: 'EUR',
      submittedAt: NOW,
      submittedBy: DEV,
      warnings: [],
      response: null,
      approval: null,
      invoice: null,
      payout: null,
    })
    expect(value.event).toEqual({
      type: 'timesheet.submitted',
      clientOrgId: BUYER,
      developerUserId: DEV,
      engagementId: 'eng_1',
    })
    // What it makes reads back.
    expect(readTimesheet({ ...value.timesheet, id: 'ts_9' })).not.toBe(null)
  })

  it('rounds the amount of quarter hours to the nearest cent, half up', () => {
    const t = (hours: number, rateCents: number) =>
      ok(submitTimesheet(hourly({ rateCents }), [], { ...input, hours }, ctx(developer))).timesheet
        .amountCents
    expect(t(7.25, 3333)).toBe(24164)
    // 0.25 hours at 2 cents is half a cent, which rounds up to 1.
    expect(t(0.25, 2)).toBe(1)
    expect(t(0.25, 3)).toBe(1)
    expect(t(0.5, 3)).toBe(2)
    expect(t(80, 26_843_545)).toBe(2_147_483_600)
  })

  it('refuses hours that come to less than a cent', () => {
    expect(
      problems(
        submitTimesheet(hourly({ rateCents: 1 }), [], { ...input, hours: 0.25 }, ctx(developer)),
      ),
    ).toEqual([{ field: 'hours', message: 'These hours come to less than one cent.' }])
  })

  it('refuses hours that come to more than a rate can hold', () => {
    const big = hourly({ rateCents: 2_147_483_647 })
    expect(problems(submitTimesheet(big, [], { ...input, hours: 2 }, ctx(developer)))).toEqual([
      { field: 'hours', message: 'The amount for these hours is too large.' },
    ])
    expect(submitTimesheet(big, [], { ...input, hours: 1 }, ctx(developer)).ok).toBe(true)
  })

  it('keeps the new notes with plain line breaks', () => {
    const value = ok(
      submitTimesheet(hourly(), [], { ...input, notes: 'a\r\nb\rc' }, ctx(developer)),
    )
    expect(value.timesheet.notes).toBe('a\nb\nc')
  })

  it('submits a week the client queried again, on the same record', () => {
    const queried = timesheet({
      status: 'queried',
      response: { at: NOW, by: APPROVER, reason: 'Why 20?' },
      warnings: [{ at: NOW, hoursBefore: 12, forDueAt: NOW }],
    })
    const value = ok(
      submitTimesheet(
        hourly(),
        [queried],
        { ...input, hours: 18, notes: 'Corrected.' },
        ctx(developer),
      ),
    )
    expect(value.timesheet).toMatchObject({
      id: 'ts_1',
      status: 'submitted',
      hours: 18,
      amountCents: 108000,
      warnings: [],
      response: null,
      submittedAt: NOW,
    })
    expect(value.event).toMatchObject({ itemId: 'ts_1' })
  })

  it('refuses a week that is disputed, and says so', () => {
    expect(
      problems(
        submitTimesheet(hourly(), [timesheet({ status: 'disputed' })], input, ctx(developer)),
      ),
    ).toEqual([
      { field: 'weekStart', message: 'This week is disputed, so it can no longer change.' },
    ])
  })

  it('refuses a week that is waiting, or approved', () => {
    expect(problems(submitTimesheet(hourly(), [timesheet()], input, ctx(developer)))).toEqual([
      {
        field: 'weekStart',
        message: 'This week was submitted already and is waiting for the client.',
      },
    ])
    expect(
      problems(
        submitTimesheet(
          hourly(),
          [timesheet({ status: 'approved', approval: approval() })],
          input,
          ctx(developer),
        ),
      ),
    ).toEqual([
      { field: 'weekStart', message: 'This week was approved, so it can no longer change.' },
    ])
  })

  it('does not mind timesheets of other engagements, or other weeks', () => {
    const other = timesheet({ id: 'ts_2', engagementId: 'eng_2', clientOrgId: BUYER })
    const earlier = timesheet({ id: 'ts_3', weekStart: '2027-02-22' })
    expect(submitTimesheet(hourly(), [other, earlier], input, ctx(developer)).ok).toBe(true)
  })

  it('refuses earlier timesheets that do not read, or that repeat a week', () => {
    expect(problems(submitTimesheet(hourly(), [{ nope: 1 }], input, ctx(developer)))).toEqual([
      { field: 'timesheets', message: 'An earlier timesheet could not be read.' },
    ])
    expect(
      problems(
        submitTimesheet(
          hourly(),
          [timesheet({ id: 'a' }), timesheet({ id: 'b' })],
          { ...input, weekStart: '2027-03-08' },
          ctx(developer),
        ),
      ),
    ).toEqual([{ field: 'timesheets', message: 'The engagement has two timesheets for one week.' }])
    expect(problems(submitTimesheet(hourly(), null as never, input, ctx(developer)))).toEqual([
      { field: 'timesheets', message: 'The earlier timesheets could not be read.' },
    ])
  })

  it('lets only the developer on the engagement submit', () => {
    const refusal = 'Only the developer on this engagement can do this.'
    for (const actor of [otherDeveloper, client, staff, member]) {
      expect(problems(submitTimesheet(hourly(), [], input, ctx(actor)))).toEqual([
        { field: 'actor', message: refusal },
      ])
    }
    expect(problems(submitTimesheet(hourly(), [], input, ctx(scout)))).toEqual([
      {
        field: 'actor',
        message: "Scout and other automated jobs can't do this. The developer or the client does.",
      },
    ])
    expect(problems(submitTimesheet(hourly(), [], input, ctx(timer)))).toEqual([
      {
        field: 'actor',
        message: "Scout and other automated jobs can't do this. The developer or the client does.",
      },
    ])
    expect(
      fields(
        submitTimesheet(hourly(), [], input, ctx({ role: 'developer', userId: 'usr_x' as UserId })),
      ),
    ).toEqual(['actor'])
    expect(problems(submitTimesheet(hourly(), [], input, ctx(null as never)))).toEqual([
      { field: 'actor', message: 'Who is acting could not be read.' },
    ])
  })

  it('is for hourly engagements that have started', () => {
    expect(problems(submitTimesheet(fixed(), [], input, ctx(developer)))).toEqual([
      { field: 'engagement', message: 'Timesheets are for hourly engagements.' },
    ])
    for (const status of ['proposed', 'cancelled']) {
      expect(problems(submitTimesheet(hourly({ status }), [], input, ctx(developer)))).toEqual([
        {
          field: 'engagement',
          message: 'Hours can only be submitted for an engagement that has started.',
        },
      ])
    }
    for (const status of ['active', 'paused', 'completed']) {
      expect(submitTimesheet(hourly({ status }), [], input, ctx(developer)).ok).toBe(true)
    }
    expect(problems(submitTimesheet({ id: 'x' }, [], input, ctx(developer)))).toEqual([
      { field: 'engagement', message: 'The engagement could not be read.' },
    ])
  })

  it.each([
    [{ weekStart: '2027-03-02' }, 'weekStart', 'weekStart must be a Monday, such as 2027-03-01.'],
    [{ weekStart: 'soon' }, 'weekStart', 'weekStart must be a Monday, such as 2027-03-01.'],
    [{ weekStart: 20270301 }, 'weekStart', 'weekStart must be a Monday, such as 2027-03-01.'],
    [{ weekStart: '2027-03-15' }, 'weekStart', 'This week has not started yet.'],
    [{ weekStart: '2026-12-21' }, 'weekStart', 'This week is before the engagement started.'],
    [{ hours: 0 }, 'hours', 'hours must be more than 0.'],
    [{ hours: -2 }, 'hours', 'hours must be more than 0.'],
    [{ hours: Number.NaN }, 'hours', 'hours must be more than 0.'],
    [{ hours: Infinity }, 'hours', 'hours must be more than 0.'],
    [{ hours: '20' }, 'hours', 'hours must be more than 0.'],
    [{ hours: 80.25 }, 'hours', "hours can't be more than 80 in a week."],
    [{ hours: 7.1 }, 'hours', 'hours must be in quarter hours, such as 7.25.'],
    [{ notes: '' }, 'notes', 'The notes is empty.'],
    [
      { notes: 'x\u200e' },
      'notes',
      'The notes holds characters that are hidden or that change how the text reads.',
    ],
  ])('refuses %j', (over, field, message) => {
    expect(problems(submitTimesheet(hourly(), [], { ...input, ...over }, ctx(developer)))).toEqual([
      { field, message },
    ])
  })

  it('accepts the edges of the hours and of the week', () => {
    for (const hours of [0.25, 80]) {
      expect(submitTimesheet(hourly(), [], { ...input, hours }, ctx(developer)).ok).toBe(true)
    }
    // The week of the day after the start counts; today's own Monday counts too.
    expect(
      submitTimesheet(
        hourly(),
        [],
        { ...input, weekStart: '2027-03-08' },
        ctx(developer, '2027-03-08T00:00:00Z'),
      ).ok,
    ).toBe(true)
    expect(
      problems(
        submitTimesheet(
          hourly(),
          [],
          { ...input, weekStart: '2027-03-08' },
          ctx(developer, '2027-03-07T23:59:59Z'),
        ),
      ),
    ).toEqual([{ field: 'weekStart', message: 'This week has not started yet.' }])
    // A week that ends the day the engagement starts is before it; one that touches it is not.
    const week = { ...input, weekStart: '2027-03-01' }
    const startsMonday = hourly({ startDate: '2027-03-08' })
    expect(problems(submitTimesheet(startsMonday, [], week, ctx(developer)))).toEqual([
      { field: 'weekStart', message: 'This week is before the engagement started.' },
    ])
    const startsSunday = hourly({ startDate: '2027-03-07' })
    expect(submitTimesheet(startsSunday, [], week, ctx(developer)).ok).toBe(true)
    const startsLater = hourly({ startDate: '2027-03-15' })
    expect(fields(submitTimesheet(startsLater, [], week, ctx(developer)))).toEqual(['weekStart'])
  })

  it('refuses a week after the planned end', () => {
    const ended = hourly({ plannedEndDate: '2027-02-28' })
    expect(problems(submitTimesheet(ended, [], input, ctx(developer)))).toEqual([
      { field: 'weekStart', message: 'This week is after the engagement ended.' },
    ])
    // A week that starts on the end day still counts.
    const endsMonday = hourly({ plannedEndDate: '2027-03-01' })
    expect(submitTimesheet(endsMonday, [], input, ctx(developer)).ok).toBe(true)
  })

  it('lists every problem at once', () => {
    expect(
      fields(
        submitTimesheet(hourly(), [], { weekStart: 'x', hours: 0, notes: '' }, ctx(developer)),
      ),
    ).toEqual(['weekStart', 'hours', 'notes'])
    expect(problems(submitTimesheet(hourly(), [], null as never, ctx(developer)))).toEqual([
      { field: 'timesheet', message: 'The timesheet could not be read.' },
    ])
  })

  it('throws without a context or with a bad now', () => {
    expect(() => submitTimesheet(hourly(), [], input, null as never)).toThrow(
      'context is required: the actor and now',
    )
    expect(() => submitTimesheet(hourly(), [], input, ctx(developer, '2027-03-10'))).toThrow(
      RangeError,
    )
    expect(() =>
      submitTimesheet(hourly(), [], input, ctx(developer, '2027-03-10T24:00:00Z')),
    ).toThrow(RangeError)
  })
})

describe('answering a timesheet', () => {
  it('lets an owner or an approver approve, fixing who and when', () => {
    for (const actor of [client, owner]) {
      const value = ok(approveTimesheet(timesheet(), hourly(), ctx(actor)))
      expect(value.timesheet.status).toBe('approved')
      expect(value.timesheet.approval).toEqual({
        at: NOW,
        by: (actor as { userId: UserId }).userId,
        auto: false,
      })
      expect(value.event).toEqual({
        type: 'timesheet.approved',
        clientOrgId: BUYER,
        developerUserId: DEV,
        engagementId: 'eng_1',
        itemId: 'ts_1',
        auto: false,
      })
      expect(readTimesheet(value.timesheet)).not.toBe(null)
    }
  })

  it('keeps the fields it was given, and does not change the input', () => {
    const t = { ...timesheet(), extra: 1 }
    const value = ok(approveTimesheet(t, hourly(), ctx(client)))
    expect(value.timesheet).toMatchObject({ extra: 1, hours: 20, amountCents: 120000 })
    expect(t.status).toBe('submitted')
  })

  it('approves what was submitted even when the engagement rate has changed since', () => {
    const value = ok(approveTimesheet(timesheet(), hourly({ rateCents: 9000 }), ctx(client)))
    expect(value.timesheet.amountCents).toBe(120000)
  })

  it('refuses anyone else', () => {
    const refusal = (message: string) => [{ field: 'actor', message }]
    expect(problems(approveTimesheet(timesheet(), hourly(), ctx(member)))).toEqual(
      refusal('Only an owner or an approver of the client can do this.'),
    )
    expect(problems(approveTimesheet(timesheet(), hourly(), ctx(finance)))).toEqual(
      refusal('Only an owner or an approver of the client can do this.'),
    )
    for (const actor of [developer, staff]) {
      expect(problems(approveTimesheet(timesheet(), hourly(), ctx(actor)))).toEqual(
        refusal('Only the client can do this.'),
      )
    }
    const other = { ...client, orgId: OTHER_BUYER }
    expect(problems(approveTimesheet(timesheet(), hourly(), ctx(other)))).toEqual(
      refusal('This person does not act for the client on this engagement.'),
    )
    for (const actor of [scout, timer]) {
      expect(problems(approveTimesheet(timesheet(), hourly(), ctx(actor)))).toEqual(
        refusal("Scout and other automated jobs can't do this. The developer or the client does."),
      )
    }
    expect(
      fields(
        approveTimesheet(timesheet(), hourly(), ctx({ ...client, userId: 'usr_x' as UserId })),
      ),
    ).toEqual(['actor'])
    expect(
      fields(
        approveTimesheet(
          timesheet(),
          hourly(),
          ctx({ ...client, orgId: 'org_x' as OrganizationId }),
        ),
      ),
    ).toEqual(['actor'])
    expect(
      fields(
        approveTimesheet(timesheet(), hourly(), ctx({ ...client, membership: 'boss' } as never)),
      ),
    ).toEqual(['actor'])
    expect(problems(approveTimesheet(timesheet(), hourly(), ctx(null as never)))).toEqual(
      refusal('Who is acting could not be read.'),
    )
  })

  it('only answers what is waiting', () => {
    expect(
      problems(
        approveTimesheet(
          timesheet({ status: 'approved', approval: approval() }),
          hourly(),
          ctx(client),
        ),
      ),
    ).toEqual([{ field: 'status', message: 'This was approved already.' }])
    const queried = timesheet({
      status: 'queried',
      response: { at: NOW, by: APPROVER, reason: 'Why?' },
    })
    expect(problems(approveTimesheet(queried, hourly(), ctx(client)))).toEqual([
      { field: 'status', message: 'This is not waiting for the client.' },
    ])
    expect(fields(queryTimesheet(queried, hourly(), 'Again?', ctx(client)))).toEqual(['status'])
  })

  it('refuses what does not read, or is not about this engagement', () => {
    expect(problems(approveTimesheet({ nope: 1 } as never, hourly(), ctx(client)))).toEqual([
      { field: 'item', message: 'The item could not be read.' },
    ])
    expect(
      fields(
        approveTimesheet(
          timesheet({ submittedAt: at(NOW, 1), submittedBy: DEV }),
          hourly(),
          ctx(client),
        ),
      ),
    ).toEqual(['item'])
    expect(problems(approveTimesheet(timesheet(), fixed(), ctx(client)))).toEqual([
      { field: 'engagement', message: 'Timesheets are for hourly engagements.' },
    ])
    for (const over of [
      { id: 'eng_2' },
      { clientOrgId: OTHER_BUYER },
      { developerUserId: OTHER_DEV },
      { currency: 'USD' },
    ]) {
      expect(problems(approveTimesheet(timesheet(), hourly(over), ctx(client)))).toEqual([
        { field: 'engagement', message: 'This item is not about this engagement.' },
      ])
    }
    expect(fields(approveTimesheet(timesheet(), null, ctx(client)))).toEqual(['engagement'])
  })

  it('can answer a timesheet of an engagement that was cancelled', () => {
    expect(approveTimesheet(timesheet(), hourly({ status: 'cancelled' }), ctx(client)).ok).toBe(
      true,
    )
  })

  it('sends a timesheet back with a reason', () => {
    const value = ok(
      queryTimesheet(timesheet(), hourly(), 'Why so many hours on Friday?', ctx(client)),
    )
    expect(value.timesheet.status).toBe('queried')
    expect(value.timesheet.response).toEqual({
      at: NOW,
      by: APPROVER,
      reason: 'Why so many hours on Friday?',
    })
    expect(value.event).toEqual({
      type: 'timesheet.queried',
      clientOrgId: BUYER,
      developerUserId: DEV,
      engagementId: 'eng_1',
      itemId: 'ts_1',
    })
    expect(readTimesheet(value.timesheet)).not.toBe(null)
    expect(
      ok(queryTimesheet(timesheet(), hourly(), 'a\r\nb', ctx(client))).timesheet.response?.reason,
    ).toBe('a\nb')
  })

  it.each([
    ['', 'The reason is empty.'],
    [4, 'The reason must be text.'],
    [
      'x'.repeat(MAX_REASON_LENGTH + 1),
      `The reason must be ${MAX_REASON_LENGTH} characters or fewer.`,
    ],
    [
      'hidden\u202e',
      'The reason holds characters that are hidden or that change how the text reads.',
    ],
  ])('refuses a query with the reason %j', (reason, message) => {
    expect(problems(queryTimesheet(timesheet(), hourly(), reason, ctx(client)))).toEqual([
      { field: 'reason', message },
    ])
    expect(
      queryTimesheet(timesheet(), hourly(), 'x'.repeat(MAX_REASON_LENGTH), ctx(client)).ok,
    ).toBe(true)
  })

  it('refuses a query from the wrong people', () => {
    for (const actor of [member, developer, staff, scout, timer]) {
      expect(fields(queryTimesheet(timesheet(), hourly(), 'Why?', ctx(actor)))).toEqual(['actor'])
    }
  })

  it('throws without a context', () => {
    expect(() => approveTimesheet(timesheet(), hourly(), null as never)).toThrow(RangeError)
    expect(() => queryTimesheet(timesheet(), hourly(), 'x', ctx(client, 'later'))).toThrow(
      RangeError,
    )
  })
})

describe('milestones', () => {
  const draft = (over: object = {}) =>
    milestone({ status: 'draft', deliverable: null, submittedAt: null, submittedBy: null, ...over })
  const deliverable = {
    summary: 'All done.',
    criteria: [
      { criterion: 'Login works', evidence: 'Demo recorded.' },
      { criterion: 'Data syncs', evidence: 'Test run passed.' },
    ],
  }

  it('submits a deliverable against every criterion', () => {
    for (const status of ['draft', 'funded']) {
      const value = ok(submitMilestone(draft({ status }), fixed(), deliverable, ctx(developer)))
      expect(value.milestone).toMatchObject({
        status: 'submitted',
        submittedAt: NOW,
        submittedBy: DEV,
        warnings: [],
        response: null,
        deliverable,
      })
      expect(value.event).toEqual({
        type: 'milestone.submitted',
        clientOrgId: BUYER,
        developerUserId: DEV,
        engagementId: 'eng_1',
        itemId: 'ms_1',
      })
      expect(readMilestone(value.milestone)).not.toBe(null)
    }
  })

  it('submits again after changes were requested, clearing the old warnings and reason', () => {
    const back = milestone({
      status: 'changes_requested',
      response: { at: NOW, by: APPROVER, reason: 'Sync fails offline.' },
      warnings: [{ at: NOW, hoursBefore: 12, forDueAt: NOW }],
    })
    const value = ok(
      submitMilestone(
        back,
        fixed(),
        { ...deliverable, summary: 'Fixed.' },
        ctx(developer, '2027-03-12T09:00:00Z'),
      ),
    )
    expect(value.milestone).toMatchObject({
      status: 'submitted',
      submittedAt: '2027-03-12T09:00:00.000Z',
      warnings: [],
      response: null,
      deliverable: { summary: 'Fixed.' },
    })
  })

  it('keeps plain line breaks in what was written', () => {
    const d = {
      summary: 'a\r\nb',
      criteria: deliverable.criteria.map((c) => ({ ...c, evidence: 'x\ry' })),
    }
    const value = ok(submitMilestone(draft(), fixed(), d, ctx(developer)))
    expect(value.milestone.deliverable?.summary).toBe('a\nb')
    expect(value.milestone.deliverable?.criteria[0]?.evidence).toBe('x\ny')
  })

  it('names each criterion that has a problem', () => {
    const d = {
      summary: '',
      criteria: [
        { criterion: 'Login works', evidence: '' },
        { criterion: 'Something else', evidence: 'x' },
      ],
    }
    expect(problems(submitMilestone(draft(), fixed(), d, ctx(developer)))).toEqual([
      { field: 'summary', message: 'The summary is empty.' },
      { field: 'criteria[0].evidence', message: 'What shows it is met is empty.' },
      { field: 'criteria[1]', message: 'This is not the criterion that was agreed here.' },
    ])
  })

  it.each([
    [{ ...deliverable, criteria: [deliverable.criteria[0]] }],
    [{ ...deliverable, criteria: [...deliverable.criteria, deliverable.criteria[0]] }],
    [{ ...deliverable, criteria: null }],
    [{ ...deliverable, criteria: 'x' }],
  ])('needs an entry for every criterion: %j', (d) => {
    expect(problems(submitMilestone(draft(), fixed(), d as never, ctx(developer)))).toEqual([
      { field: 'criteria', message: 'Say how each of the 2 acceptance criteria is met.' },
    ])
  })

  it('refuses entries in another order, or that are not records', () => {
    const swapped = { ...deliverable, criteria: [deliverable.criteria[1], deliverable.criteria[0]] }
    expect(fields(submitMilestone(draft(), fixed(), swapped, ctx(developer)))).toEqual([
      'criteria[0]',
      'criteria[1]',
    ])
    expect(
      fields(
        submitMilestone(
          draft(),
          fixed(),
          { ...deliverable, criteria: [null, null] },
          ctx(developer),
        ),
      ),
    ).toEqual(['criteria[0]', 'criteria[1]'])
    expect(problems(submitMilestone(draft(), fixed(), null as never, ctx(developer)))).toEqual([
      { field: 'deliverable', message: 'The deliverable could not be read.' },
    ])
  })

  it('refuses evidence that is too long, hidden, or empty-looking', () => {
    for (const evidence of ['x'.repeat(1001), 'a\u200eb', '\u3164']) {
      const d = {
        ...deliverable,
        criteria: [{ ...deliverable.criteria[0], evidence }, deliverable.criteria[1]],
      }
      expect(fields(submitMilestone(draft(), fixed(), d, ctx(developer)))).toEqual([
        'criteria[0].evidence',
      ])
    }
    expect(
      fields(
        submitMilestone(
          draft(),
          fixed(),
          { ...deliverable, summary: 'x'.repeat(2001) },
          ctx(developer),
        ),
      ),
    ).toEqual(['summary'])
  })

  it('only the developer submits', () => {
    for (const actor of [otherDeveloper, client, staff, scout, timer]) {
      expect(fields(submitMilestone(draft(), fixed(), deliverable, ctx(actor)))).toEqual(['actor'])
    }
  })

  it('only submits a milestone that is open, for an engagement that has started', () => {
    expect(problems(submitMilestone(milestone(), fixed(), deliverable, ctx(developer)))).toEqual([
      {
        field: 'status',
        message: 'This deliverable was submitted already and is waiting for the client.',
      },
    ])
    for (const status of ['approved', 'released', 'disputed']) {
      expect(
        problems(
          submitMilestone(
            milestone({ status, approval: approval() }),
            fixed(),
            deliverable,
            ctx(developer),
          ),
        ),
      ).toEqual([{ field: 'status', message: 'This milestone can no longer be submitted.' }])
    }
    for (const status of ['proposed', 'cancelled']) {
      expect(
        problems(submitMilestone(draft(), fixed({ status }), deliverable, ctx(developer))),
      ).toEqual([
        {
          field: 'engagement',
          message: 'A deliverable can only be submitted for an engagement that has started.',
        },
      ])
    }
    expect(problems(submitMilestone(draft(), hourly(), deliverable, ctx(developer)))).toEqual([
      { field: 'engagement', message: 'Milestones are for fixed-price engagements.' },
    ])
    expect(
      problems(submitMilestone({ nope: 1 } as never, fixed(), deliverable, ctx(developer))),
    ).toEqual([{ field: 'milestone', message: 'The milestone could not be read.' }])
    expect(
      fields(submitMilestone(draft(), fixed({ currency: 'USD' }), deliverable, ctx(developer))),
    ).toEqual(['engagement'])
  })

  it('lets the client approve, or send it back with what has to change', () => {
    const approved = ok(approveMilestone(milestone(), fixed(), ctx(client)))
    expect(approved.milestone).toMatchObject({
      status: 'approved',
      approval: { at: NOW, by: APPROVER, auto: false },
    })
    expect(approved.event).toEqual({
      type: 'milestone.approved',
      clientOrgId: BUYER,
      developerUserId: DEV,
      engagementId: 'eng_1',
      itemId: 'ms_1',
      auto: false,
    })
    expect(readMilestone(approved.milestone)).not.toBe(null)
    const back = ok(
      requestMilestoneChanges(milestone(), fixed(), 'The sync fails offline.', ctx(owner)),
    )
    expect(back.milestone).toMatchObject({
      status: 'changes_requested',
      response: { at: NOW, by: usr(22), reason: 'The sync fails offline.' },
    })
    expect(back.event.type).toBe('milestone.changes_requested')
    expect(readMilestone(back.milestone)).not.toBe(null)
  })

  it('refuses the same people and states as for a timesheet', () => {
    for (const actor of [member, finance, developer, staff, scout, timer]) {
      expect(fields(approveMilestone(milestone(), fixed(), ctx(actor)))).toEqual(['actor'])
      expect(fields(requestMilestoneChanges(milestone(), fixed(), 'Fix.', ctx(actor)))).toEqual([
        'actor',
      ])
    }
    expect(
      problems(
        approveMilestone(
          milestone({ status: 'approved', approval: approval() }),
          fixed(),
          ctx(client),
        ),
      ),
    ).toEqual([{ field: 'status', message: 'This was approved already.' }])
    expect(fields(approveMilestone(draft(), fixed(), ctx(client)))).toEqual(['status'])
    const back = milestone({
      status: 'changes_requested',
      response: { at: NOW, by: APPROVER, reason: 'x' },
    })
    expect(fields(approveMilestone(back, fixed(), ctx(client)))).toEqual(['status'])
    expect(fields(requestMilestoneChanges(back, fixed(), 'Again.', ctx(client)))).toEqual([
      'status',
    ])
    expect(problems(requestMilestoneChanges(milestone(), fixed(), '', ctx(client)))).toEqual([
      { field: 'reason', message: 'The reason is empty.' },
    ])
    expect(fields(approveMilestone(milestone(), hourly(), ctx(client)))).toEqual(['engagement'])
    expect(fields(approveMilestone({ nope: 1 } as never, fixed(), ctx(client)))).toEqual(['item'])
  })
})

describe('warnings', () => {
  // A timesheet submitted Mar 5 15:00Z for the week of Mar 1 is due Mar 9 06:00Z.
  const DUE = '2027-03-09T06:00:00.000Z'
  const pair = (item: object = timesheet(), engagement: object = hourly()) => ({ item, engagement })
  const warn = (hoursBefore: number, atTime: string, forDueAt = DUE) => ({
    at: atTime,
    hoursBefore,
    forDueAt,
  })

  it('is due once the time before auto-approval is within the hours, one at a time', () => {
    // 48 hours before is Mar 7 06:00Z; 12 hours before is Mar 8 18:00Z.
    expect(warningsDue([pair()], '2027-03-07T05:59:59Z', settings).due).toEqual([])
    const first = warningsDue([pair()], '2027-03-07T06:00:00Z', settings)
    expect(first.due).toEqual([
      {
        itemId: 'ts_1',
        kind: 'timesheet',
        engagementId: 'eng_1',
        clientOrgId: BUYER,
        developerUserId: DEV,
        hoursBefore: 48,
        dueAt: DUE,
      },
    ])
    expect(first.failures).toEqual([])
    // Both times have come: one warning goes out, for how near the deadline is now.
    expect(
      warningsDue([pair()], '2027-03-08T20:00:00Z', settings).due.map((d) => d.hoursBefore),
    ).toEqual([12])
  })

  it('moves on to the next warning once the first is recorded for this deadline', () => {
    const warned = timesheet({ warnings: [warn(48, '2027-03-07T06:05:00Z')] })
    expect(warningsDue([pair(warned)], '2027-03-08T17:59:59Z', settings).due).toEqual([])
    expect(
      warningsDue([pair(warned)], '2027-03-08T18:00:00Z', settings).due.map((d) => d.hoursBefore),
    ).toEqual([12])
    const both = timesheet({
      warnings: [warn(48, '2027-03-07T06:05:00Z'), warn(12, '2027-03-08T18:05:00Z')],
    })
    expect(warningsDue([pair(both)], '2027-03-09T05:00:00Z', settings).due).toEqual([])
  })

  it('does not count a warning sent for an earlier deadline', () => {
    const old = timesheet({
      warnings: [warn(48, '2027-03-07T06:05:00Z', '2027-03-08T06:00:00.000Z')],
    })
    expect(
      warningsDue([pair(old)], '2027-03-07T07:00:00Z', settings).due.map((d) => d.hoursBefore),
    ).toEqual([48])
  })

  it('warns after the deadline too, once, until a warning has gone out', () => {
    const late = '2027-03-12T00:00:00Z'
    expect(warningsDue([pair()], late, settings).due.map((d) => d.hoursBefore)).toEqual([12])
    const warned = timesheet({ warnings: [warn(12, '2027-03-09T07:00:00Z')] })
    expect(warningsDue([pair(warned)], late, settings).due).toEqual([])
  })

  it('does not warn about what will not be auto-approved, or is not waiting', () => {
    const over = pair(timesheet({ hours: 31, amountCents: 186000 }))
    const queried = timesheet({
      status: 'queried',
      response: { at: NOW, by: APPROVER, reason: 'Why?' },
    })
    const approved = timesheet({ status: 'approved', approval: approval() })
    const cancelled = pair(timesheet(), hourly({ status: 'cancelled' }))
    const proposed = pair(timesheet(), hourly({ status: 'proposed' }))
    for (const p of [over, pair(queried), pair(approved), cancelled, proposed]) {
      expect(warningsDue([p], '2027-03-08T20:00:00Z', settings)).toEqual({ due: [], failures: [] })
    }
  })

  it('warns about a milestone the same way', () => {
    // Due seven days after Mar 5 15:00Z, on Mar 12 15:00Z; 48 hours before is Mar 10 15:00Z.
    expect(warningsDue([pair(milestone(), fixed())], '2027-03-10T14:59:59Z', settings).due).toEqual(
      [],
    )
    expect(
      warningsDue([pair(milestone(), fixed())], '2027-03-10T15:00:00Z', settings).due,
    ).toMatchObject([
      { itemId: 'ms_1', kind: 'milestone', hoursBefore: 48, dueAt: '2027-03-12T15:00:00.000Z' },
    ])
  })

  it('lists rows that do not read, and keeps the rest', () => {
    const result = warningsDue(
      [
        pair(),
        { item: null, engagement: hourly() },
        null as never,
        {
          item: timesheet({ id: 'odd', weekStart: '2027-01-04', hours: 0 }),
          engagement: hourly(),
        },
        pair(timesheet({ id: 'ts_2', weekStart: '2027-01-11' }), hourly({ id: 'eng_9' })),
        pair(timesheet({ id: 'ts_3', weekStart: '2027-01-18' }), fixed()),
        pair(
          timesheet({ id: 'ts_4', weekStart: '2027-01-25' }),
          hourly({ clientOrgId: OTHER_BUYER }),
        ),
        pair(
          timesheet({ id: 'ts_5', weekStart: '2027-02-01' }),
          hourly({ developerUserId: OTHER_DEV }),
        ),
        pair(timesheet({ id: 'ts_6', weekStart: '2027-02-08' }), null as never),
        pair(timesheet({ id: 'future', weekStart: '2027-02-15', submittedAt: at(NOW, 2) })),
        pair(timesheet({ id: 'dup', weekStart: '2027-02-22' })),
        // A week of its own for the twin, so only the id makes them the same.
        pair(timesheet({ id: 'dup', weekStart: '2027-03-15' })),
      ],
      '2027-03-07T06:00:00Z',
      settings,
    )
    expect(result.due.map((d) => d.itemId)).toEqual(['ts_1'])
    expect(result.failures).toEqual([
      { index: 1, itemId: null },
      { index: 2, itemId: null },
      { index: 3, itemId: 'odd' },
      { index: 4, itemId: 'ts_2' },
      { index: 5, itemId: 'ts_3' },
      { index: 6, itemId: 'ts_4' },
      { index: 7, itemId: 'ts_5' },
      { index: 8, itemId: 'ts_6' },
      { index: 9, itemId: 'future' },
      { index: 10, itemId: 'dup' },
      { index: 11, itemId: 'dup' },
    ])
  })

  it('treats a timesheet and a milestone with the same id as two items', () => {
    const result = warningsDue(
      [pair(timesheet({ id: 'same' })), pair(milestone({ id: 'same' }), fixed())],
      '2027-03-10T16:00:00Z',
      settings,
    )
    expect(result.failures).toEqual([])
    expect(result.due.map((d) => d.kind)).toEqual(['timesheet', 'milestone'])
  })

  it('throws for bad settings, now or list', () => {
    expect(() => warningsDue([], NOW, { ...settings, minNoticeHours: 0 })).toThrow(RangeError)
    expect(() => warningsDue([], 'later', settings)).toThrow(RangeError)
    expect(() => warningsDue(null as never, NOW, settings)).toThrow('pairs must be a list')
  })

  describe('recordWarning', () => {
    const due = { hoursBefore: 48, dueAt: DUE }
    const tick = '2027-03-07T06:30:00Z'

    it('records a warning that is due, for the timer only', () => {
      const value = ok(recordWarning(timesheet(), hourly(), due, settings, ctx(timer, tick)))
      expect(value.item.warnings).toEqual([warn(48, '2027-03-07T06:30:00.000Z')])
      expect(value.event).toEqual({
        type: 'approval.warning',
        clientOrgId: BUYER,
        developerUserId: DEV,
        engagementId: 'eng_1',
        itemId: 'ts_1',
      })
      expect(readTimesheet(value.item)).not.toBe(null)
    })

    it('keeps the earlier warnings, in order', () => {
      const first = ok(recordWarning(timesheet(), hourly(), due, settings, ctx(timer, tick))).item
      const second = ok(
        recordWarning(
          first,
          hourly(),
          { hoursBefore: 12, dueAt: DUE },
          settings,
          ctx(timer, '2027-03-08T18:10:00Z'),
        ),
      ).item
      expect(second.warnings.map((w) => w.hoursBefore)).toEqual([48, 12])
    })

    it('is for the timer, not Scout, staff or the sides', () => {
      for (const actor of [
        scout,
        staff,
        developer,
        client,
        { role: 'system', id: 'other-job' } as ApprovalActor,
      ]) {
        expect(
          problems(recordWarning(timesheet(), hourly(), due, settings, ctx(actor, tick))),
        ).toEqual([{ field: 'actor', message: 'Only the approval timer records a warning.' }])
      }
    })

    it('refuses a warning out of date, too early, not set, or sent already', () => {
      expect(
        problems(
          recordWarning(
            timesheet(),
            hourly(),
            { hoursBefore: 48, dueAt: '2027-03-10T06:00:00.000Z' },
            settings,
            ctx(timer, tick),
          ),
        ),
      ).toEqual([
        { field: 'dueAt', message: 'The deadline changed, so this warning is out of date.' },
      ])
      expect(
        problems(
          recordWarning(
            timesheet(),
            hourly(),
            { hoursBefore: 24, dueAt: DUE },
            settings,
            ctx(timer, tick),
          ),
        ),
      ).toEqual([
        { field: 'hoursBefore', message: 'This is not one of the warnings that are set.' },
      ])
      expect(
        problems(
          recordWarning(timesheet(), hourly(), due, settings, ctx(timer, '2027-03-07T05:59:59Z')),
        ),
      ).toEqual([{ field: 'hoursBefore', message: 'It is too early for this warning.' }])
      const sent = timesheet({ warnings: [warn(48, '2027-03-07T06:05:00Z')] })
      expect(problems(recordWarning(sent, hourly(), due, settings, ctx(timer, tick)))).toEqual([
        { field: 'hoursBefore', message: 'This warning went out already.' },
      ])
      expect(
        fields(recordWarning(timesheet(), hourly(), null as never, settings, ctx(timer, tick))),
      ).toEqual(['dueAt'])
    })

    it('refuses an item that is not waiting, needs a person, or does not read', () => {
      const approved = timesheet({ status: 'approved', approval: approval() })
      expect(problems(recordWarning(approved, hourly(), due, settings, ctx(timer, tick)))).toEqual([
        { field: 'status', message: 'This is not waiting for the client.' },
      ])
      const over = timesheet({ hours: 31, amountCents: 186000 })
      expect(problems(recordWarning(over, hourly(), due, settings, ctx(timer, tick)))).toEqual([
        {
          field: 'item',
          message: 'The hours are more than were agreed, so the client has to decide.',
        },
      ])
      expect(
        problems(recordWarning({ nope: 1 } as never, hourly(), due, settings, ctx(timer, tick))),
      ).toEqual([{ field: 'item', message: 'The item could not be read.' }])
      expect(fields(recordWarning(timesheet(), fixed(), due, settings, ctx(timer, tick)))).toEqual([
        'item',
      ])
    })

    it('throws for bad settings or context', () => {
      expect(() =>
        recordWarning(
          timesheet(),
          hourly(),
          due,
          { ...settings, minNoticeHours: 0 },
          ctx(timer, tick),
        ),
      ).toThrow(RangeError)
      expect(() => recordWarning(timesheet(), hourly(), due, settings, null as never)).toThrow(
        RangeError,
      )
    })
  })
})

describe('auto-approval', () => {
  const DUE = '2027-03-09T06:00:00.000Z'
  const warned = (over: object = {}) =>
    timesheet({
      warnings: [
        { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: DUE },
        { at: '2027-03-08T18:05:00.000Z', hoursBefore: 12, forDueAt: DUE },
      ],
      ...over,
    })
  const pair = (item: object, engagement: object = hourly()) => ({ item, engagement })
  const AFTER = '2027-03-09T06:00:00Z'

  it('approves a timesheet past its deadline that both sides were warned about, by the timer', () => {
    const value = ok(autoApprove(warned(), hourly(), settings, ctx(timer, AFTER)))
    expect(value.item.status).toBe('approved')
    expect(value.item.approval).toEqual({ at: '2027-03-09T06:00:00.000Z', by: null, auto: true })
    expect(value.event).toEqual({
      type: 'timesheet.approved',
      clientOrgId: BUYER,
      developerUserId: DEV,
      engagementId: 'eng_1',
      itemId: 'ts_1',
      auto: true,
    })
    expect(readTimesheet(value.item)).not.toBe(null)
    expect(value.item.amountCents).toBe(120000)
  })

  it('approves a milestone the same way', () => {
    const m = milestone({
      warnings: [
        { at: '2027-03-10T16:00:00.000Z', hoursBefore: 48, forDueAt: '2027-03-12T15:00:00.000Z' },
      ],
    })
    expect(fields(autoApprove(m, fixed(), settings, ctx(timer, '2027-03-12T14:59:59Z')))).toEqual([
      'item',
    ])
    const value = ok(autoApprove(m, fixed(), settings, ctx(timer, '2027-03-12T15:00:00Z')))
    expect(value.item.approval).toEqual({ at: '2027-03-12T15:00:00.000Z', by: null, auto: true })
    expect(value.event.type).toBe('milestone.approved')
    expect(readMilestone(value.item)).not.toBe(null)
  })

  it('is only the timer: never Scout, staff, the developer or the client', () => {
    for (const actor of [
      scout,
      staff,
      developer,
      client,
      owner,
      { role: 'system', id: 'other-job' } as ApprovalActor,
      null as never,
    ]) {
      expect(problems(autoApprove(warned(), hourly(), settings, ctx(actor, AFTER)))).toEqual([
        {
          field: 'actor',
          message: 'Only the approval timer can approve on its own. Scout never approves.',
        },
      ])
    }
  })

  it('waits for the deadline', () => {
    expect(
      problems(autoApprove(warned(), hourly(), settings, ctx(timer, '2027-03-09T05:59:59Z'))),
    ).toEqual([{ field: 'item', message: 'The deadline has not come yet.' }])
  })

  it('needs a warning for this deadline, sent at least the minimum notice ago', () => {
    const none = timesheet()
    expect(problems(autoApprove(none, hourly(), settings, ctx(timer, AFTER)))).toEqual([
      { field: 'item', message: 'The client and the developer have not been warned in time.' },
    ])
    // Warned only 5 hours before the time it fires: not enough notice yet.
    const late = timesheet({
      warnings: [{ at: '2027-03-09T01:00:00.000Z', hoursBefore: 12, forDueAt: DUE }],
    })
    expect(
      fields(autoApprove(late, hourly(), settings, ctx(timer, '2027-03-09T06:59:59Z'))),
    ).toEqual(['item'])
    expect(autoApprove(late, hourly(), settings, ctx(timer, '2027-03-09T07:00:00Z')).ok).toBe(true)
    // A warning for another deadline does not count.
    const old = timesheet({
      warnings: [
        { at: '2027-03-07T06:00:00.000Z', hoursBefore: 48, forDueAt: '2027-03-08T06:00:00.000Z' },
      ],
    })
    expect(fields(autoApprove(old, hourly(), settings, ctx(timer, AFTER)))).toEqual(['item'])
  })

  it('does not approve what the client queried, or what is not waiting', () => {
    const queried = warned({
      status: 'queried',
      response: { at: NOW, by: APPROVER, reason: 'Why?' },
    })
    expect(problems(autoApprove(queried, hourly(), settings, ctx(timer, AFTER)))).toEqual([
      { field: 'item', message: 'This is not waiting for the client.' },
    ])
    const approved = warned({ status: 'approved', approval: approval() })
    expect(fields(autoApprove(approved, hourly(), settings, ctx(timer, AFTER)))).toEqual(['item'])
    const back = milestone({
      status: 'changes_requested',
      response: { at: NOW, by: APPROVER, reason: 'x' },
    })
    expect(
      fields(autoApprove(back, fixed(), settings, ctx(timer, '2027-03-20T00:00:00Z'))),
    ).toEqual(['item'])
  })

  it('leaves to a person hours over what was agreed, and an engagement that is not running', () => {
    const over = warned({ hours: 30.25, amountCents: 181500 })
    expect(problems(autoApprove(over, hourly(), settings, ctx(timer, AFTER)))).toEqual([
      {
        field: 'item',
        message: 'The hours are more than were agreed, so the client has to decide.',
      },
    ])
    expect(
      autoApprove(warned({ hours: 30, amountCents: 180000 }), hourly(), settings, ctx(timer, AFTER))
        .ok,
    ).toBe(true)
    for (const status of ['cancelled', 'proposed']) {
      expect(
        problems(autoApprove(warned(), hourly({ status }), settings, ctx(timer, AFTER))),
      ).toEqual([
        { field: 'item', message: 'The engagement is not running, so a person has to decide.' },
      ])
    }
    for (const status of ['active', 'paused', 'completed']) {
      expect(autoApprove(warned(), hourly({ status }), settings, ctx(timer, AFTER)).ok).toBe(true)
    }
  })

  it('refuses what does not read or fit its engagement', () => {
    expect(
      fields(autoApprove({ nope: 1 } as never, hourly(), settings, ctx(timer, AFTER))),
    ).toEqual(['item'])
    expect(
      fields(autoApprove(warned(), hourly({ id: 'eng_2' }), settings, ctx(timer, AFTER))),
    ).toEqual(['item'])
    expect(fields(autoApprove(warned(), fixed(), settings, ctx(timer, AFTER)))).toEqual(['item'])
    expect(() =>
      autoApprove(warned(), hourly(), { ...settings, minNoticeHours: 0 }, ctx(timer, AFTER)),
    ).toThrow(RangeError)
    expect(() => autoApprove(warned(), hourly(), settings, null as never)).toThrow(RangeError)
  })

  it('works out which items the timer should approve now', () => {
    const result = autoApprovals(
      [
        pair(warned()),
        pair(timesheet({ id: 'not_warned', weekStart: '2027-01-04' })),
        pair(
          warned({
            id: 'not_due',
            weekStart: '2027-03-08',
            submittedAt: '2027-03-08T10:00:00.000Z',
            submittedBy: DEV,
          }),
        ),
        pair(warned({ id: 'over', weekStart: '2027-01-11', hours: 31, amountCents: 186000 })),
        pair(warned({ id: 'cancelled', weekStart: '2027-01-18' }), hourly({ status: 'cancelled' })),
        pair(
          warned({
            id: 'queried',
            weekStart: '2027-01-25',
            status: 'queried',
            response: { at: NOW, by: APPROVER, reason: 'Why?' },
          }),
        ),
        pair(
          warned({
            id: 'approved',
            weekStart: '2027-02-01',
            status: 'approved',
            approval: approval(),
          }),
        ),
        { item: { nope: 1 }, engagement: hourly() },
        pair(warned({ id: 'dup', weekStart: '2027-02-08' })),
        // A week of its own for the twin, so only the id makes them the same.
        pair(warned({ id: 'dup', weekStart: '2027-03-15' })),
      ],
      AFTER,
      settings,
    )
    expect(result.ready).toEqual([{ index: 0, itemId: 'ts_1' }])
    expect(result.needsPerson).toEqual([
      {
        index: 3,
        itemId: 'over',
        reason: 'The hours are more than were agreed, so the client has to decide.',
      },
      {
        index: 4,
        itemId: 'cancelled',
        reason: 'The engagement is not running, so a person has to decide.',
      },
    ])
    expect(result.failures).toEqual([
      { index: 7, itemId: null },
      { index: 8, itemId: 'dup' },
      { index: 9, itemId: 'dup' },
    ])
  })

  it('does not list a person-only item before its deadline', () => {
    const over = pair(warned({ id: 'over', hours: 31, amountCents: 186000 }))
    expect(autoApprovals([over], '2027-03-09T05:59:59Z', settings).needsPerson).toEqual([])
  })

  it('every item it says is ready can be approved', () => {
    const items = [
      warned(),
      warned({
        id: 'ts_2',
        weekStart: '2027-02-22',
        submittedAt: '2027-03-01T00:00:00.000Z',
        submittedBy: DEV,
      }),
    ]
    const result = autoApprovals(
      items.map((item) => pair(item)),
      '2027-03-10T00:00:00Z',
      settings,
    )
    for (const { index } of result.ready) {
      expect(
        autoApprove(
          items[index] as Timesheet,
          hourly(),
          settings,
          ctx(timer, '2027-03-10T00:00:00Z'),
        ).ok,
      ).toBe(true)
    }
  })

  it('throws for bad settings, now or list', () => {
    expect(() => autoApprovals([], NOW, { ...settings, minNoticeHours: 0 })).toThrow(RangeError)
    expect(() => autoApprovals([], 'later', settings)).toThrow(RangeError)
    expect(() => autoApprovals(null as never, NOW, settings)).toThrow('pairs must be a list')
  })
})

describe('finance', () => {
  const approvedAt = '2027-03-06T09:00:00.000Z'
  const done = (over: object = {}) =>
    timesheet({ status: 'approved', approval: approval(approvedAt), ...over })
  const doneMs = (over: object = {}) =>
    milestone({ status: 'approved', approval: approval(approvedAt), ...over })

  it('marks an approved item invoiced, then paid, by staff', () => {
    const invoiced = ok(markInvoiced(done(), { reference: 'INV 1001' }, ctx(staff)))
    expect(invoiced.item.invoice).toEqual({ at: NOW, by: STAFF, reference: 'INV 1001' })
    expect(invoiced.event).toEqual({
      type: 'finance.invoiced',
      clientOrgId: BUYER,
      developerUserId: DEV,
      engagementId: 'eng_1',
      itemId: 'ts_1',
    })
    const paid = ok(
      markPaid(invoiced.item, { reference: null }, ctx(staff, '2027-03-12T10:00:00Z')),
    )
    expect(paid.item.payout).toEqual({ at: '2027-03-12T10:00:00.000Z', by: STAFF, reference: null })
    expect(paid.event.type).toBe('finance.paid')
    expect(readTimesheet(paid.item)).not.toBe(null)
    expect(
      ok(markPaid(doneMs(), { reference: undefined }, ctx(staff))).item.payout?.reference,
    ).toBe(null)
  })

  it('lets a developer be paid before the client is invoiced, and the other way round', () => {
    expect(markPaid(done(), { reference: null }, ctx(staff)).ok).toBe(true)
    expect(
      markInvoiced(done({ payout: mark('2027-03-07T09:00:00Z') }), { reference: null }, ctx(staff))
        .ok,
    ).toBe(true)
  })

  it('marks an item once', () => {
    const invoiced = done({ invoice: mark('2027-03-07T09:00:00Z') })
    expect(problems(markInvoiced(invoiced, { reference: null }, ctx(staff)))).toEqual([
      { field: 'item', message: 'This was marked invoiced already.' },
    ])
    const paid = done({ payout: mark('2027-03-07T09:00:00Z') })
    expect(problems(markPaid(paid, { reference: null }, ctx(staff)))).toEqual([
      { field: 'item', message: 'This was marked paid already.' },
    ])
  })

  it('only marks what was approved, and not what is disputed', () => {
    for (const item of [timesheet(), milestone(), milestone({ status: 'disputed' })]) {
      expect(problems(markInvoiced(item, { reference: null }, ctx(staff)))).toEqual([
        { field: 'item', message: 'Only an approved item can be marked.' },
      ])
    }
    expect(
      fields(markPaid(doneMs({ status: 'disputed' }), { reference: null }, ctx(staff))),
    ).toEqual(['item'])
    expect(markInvoiced(doneMs({ status: 'released' }), { reference: null }, ctx(staff)).ok).toBe(
      true,
    )
    expect(problems(markInvoiced({ nope: 1 } as never, { reference: null }, ctx(staff)))).toEqual([
      { field: 'item', message: 'The item could not be read.' },
    ])
  })

  it('refuses a mark dated before the approval', () => {
    expect(
      problems(markInvoiced(done(), { reference: null }, ctx(staff, '2027-03-06T08:59:59Z'))),
    ).toEqual([
      { field: 'item', message: 'This was approved after now, so it can not be marked yet.' },
    ])
    expect(markInvoiced(done(), { reference: null }, ctx(staff, approvedAt)).ok).toBe(true)
  })

  it('is for NXGP staff only', () => {
    for (const actor of [client, owner, finance, developer]) {
      expect(problems(markInvoiced(done(), { reference: null }, ctx(actor)))).toEqual([
        { field: 'actor', message: 'Only NXGP staff can do this.' },
      ])
      expect(fields(markPaid(done(), { reference: null }, ctx(actor)))).toEqual(['actor'])
    }
    for (const actor of [scout, timer]) {
      expect(problems(markInvoiced(done(), { reference: null }, ctx(actor)))).toEqual([
        {
          field: 'actor',
          message:
            "Scout and other automated jobs can't do this. The developer or the client does.",
        },
      ])
    }
    expect(
      fields(
        markInvoiced(done(), { reference: null }, ctx({ role: 'staff', userId: 'usr_x' } as never)),
      ),
    ).toEqual(['actor'])
    expect(fields(markInvoiced(done(), { reference: null }, ctx(null as never)))).toEqual(['actor'])
  })

  it.each([
    ['a\nb', 'The reference must be on one line.'],
    ['', 'The reference is empty.'],
    [4, 'The reference must be text.'],
    [
      'x'.repeat(MAX_REFERENCE_LENGTH + 1),
      `The reference must be ${MAX_REFERENCE_LENGTH} characters or fewer.`,
    ],
    [
      'a\u200eb',
      'The reference holds characters that are hidden or that change how the text reads.',
    ],
  ])('refuses the reference %j', (reference, message) => {
    expect(problems(markInvoiced(done(), { reference }, ctx(staff)))).toEqual([
      { field: 'reference', message },
    ])
    expect(
      markInvoiced(done(), { reference: 'x'.repeat(MAX_REFERENCE_LENGTH) }, ctx(staff)).ok,
    ).toBe(true)
  })

  it('throws without a context', () => {
    expect(() => markInvoiced(done(), { reference: null }, null as never)).toThrow(RangeError)
    expect(() => markPaid(done(), { reference: null }, ctx(staff, 'later'))).toThrow(RangeError)
  })

  it('names the state of every item', () => {
    expect(itemState(timesheet({ status: 'draft', submittedAt: null, submittedBy: null }))).toBe(
      null,
    )
    expect(
      itemState(
        milestone({ status: 'funded', deliverable: null, submittedAt: null, submittedBy: null }),
      ),
    ).toBe('draft')
    expect(itemState(timesheet())).toBe('waiting_for_client')
    expect(itemState(milestone())).toBe('waiting_for_client')
    expect(
      itemState(
        timesheet({ status: 'queried', response: { at: NOW, by: APPROVER, reason: 'Why?' } }),
      ),
    ).toBe('sent_back')
    expect(
      itemState(
        milestone({
          status: 'changes_requested',
          response: { at: NOW, by: APPROVER, reason: 'x' },
        }),
      ),
    ).toBe('sent_back')
    expect(itemState(done())).toBe('approved')
    expect(itemState(done({ approval: approval(approvedAt, null) }))).toBe('auto_approved')
    expect(itemState(done({ invoice: mark('2027-03-07T09:00:00Z') }))).toBe('invoiced')
    expect(itemState(done({ payout: mark('2027-03-07T09:00:00Z') }))).toBe('paid')
    expect(
      itemState(
        done({ invoice: mark('2027-03-07T09:00:00Z'), payout: mark('2027-03-07T09:00:00Z') }),
      ),
    ).toBe('invoiced_and_paid')
    expect(itemState(doneMs({ status: 'released' }))).toBe('approved')
    expect(itemState(milestone({ status: 'disputed' }))).toBe('disputed')
    expect(itemState(doneMs({ status: 'disputed' }))).toBe('disputed')
    expect(itemState({ nope: 1 })).toBe(null)
    expect(itemState(null)).toBe(null)
    expect(ITEM_STATES).toHaveLength(9)
  })
})

describe('what both sides see', () => {
  const approvedAt = '2027-03-06T09:00:00.000Z'
  const done = (over: object = {}) =>
    timesheet({ status: 'approved', approval: approval(approvedAt), ...over })

  it('shows a waiting item with when it will be approved', () => {
    for (const viewer of [client, member, finance, developer, staff]) {
      expect(ok(viewItem(timesheet(), hourly(), viewer, settings))).toEqual({
        itemId: 'ts_1',
        kind: 'timesheet',
        engagementId: 'eng_1',
        state: 'waiting_for_client',
        weekStart: '2027-03-01',
        hours: 20,
        amountCents: 120000,
        currency: 'EUR',
        submittedAt: '2027-03-05T15:00:00.000Z',
        autoApprovesAt: '2027-03-09T06:00:00.000Z',
        approvedAt: null,
        autoApproved: false,
        sentBackReason: null,
        invoicedAt: null,
        paidAt: null,
      })
    }
    expect(ok(viewItem(milestone(), fixed(), client, settings))).toMatchObject({
      kind: 'milestone',
      weekStart: null,
      hours: null,
      amountCents: 500000,
      autoApprovesAt: '2027-03-12T15:00:00.000Z',
    })
  })

  it('shows no auto-approval time for what a person has to decide', () => {
    const over = timesheet({ hours: 31, amountCents: 186000 })
    expect(ok(viewItem(over, hourly(), client, settings)).autoApprovesAt).toBe(null)
    expect(
      ok(viewItem(timesheet(), hourly({ status: 'cancelled' }), client, settings)).autoApprovesAt,
    ).toBe(null)
    expect(ok(viewItem(done(), hourly(), client, settings)).autoApprovesAt).toBe(null)
  })

  it('shows both sides when it was invoiced and paid, and leaves out the references and who', () => {
    const item = done({
      invoice: mark('2027-03-07T09:00:00.000Z', 'INV 1001'),
      payout: mark('2027-03-08T09:00:00.000Z', 'PAY 77'),
    })
    for (const viewer of [client, developer]) {
      const view = ok(viewItem(item, hourly(), viewer, settings))
      expect(view).toMatchObject({
        state: 'invoiced_and_paid',
        approvedAt,
        invoicedAt: '2027-03-07T09:00:00.000Z',
        paidAt: '2027-03-08T09:00:00.000Z',
      })
      expect(JSON.stringify(view)).not.toMatch(/INV 1001|PAY 77|usr_/)
    }
  })

  it('shows an automatic approval as such, and what the client wrote when sending back', () => {
    const auto = done({ approval: approval(approvedAt, null) })
    expect(ok(viewItem(auto, hourly(), developer, settings))).toMatchObject({
      state: 'auto_approved',
      autoApproved: true,
    })
    const queried = timesheet({
      status: 'queried',
      response: { at: NOW, by: APPROVER, reason: 'Why 20 hours?' },
    })
    expect(ok(viewItem(queried, hourly(), developer, settings))).toMatchObject({
      state: 'sent_back',
      sentBackReason: 'Why 20 hours?',
    })
  })

  it('is for the client, the developer and staff on the engagement only', () => {
    const message = 'This is for the client, the developer and NXGP staff on it.'
    const other = { ...client, orgId: OTHER_BUYER }
    for (const viewer of [
      otherDeveloper,
      other,
      scout,
      timer,
      null as never,
      { role: 'staff', userId: 'usr_x' } as never,
    ]) {
      expect(problems(viewItem(timesheet(), hourly(), viewer, settings))).toEqual([
        { field: 'viewer', message },
      ])
    }
  })

  it('refuses an item that does not read, or an engagement that does not fit', () => {
    expect(problems(viewItem({ nope: 1 }, hourly(), client, settings))).toEqual([
      { field: 'item', message: 'The item could not be read.' },
    ])
    for (const e of [
      null,
      hourly({ id: 'eng_2' }),
      hourly({ clientOrgId: OTHER_BUYER }),
      hourly({ developerUserId: OTHER_DEV }),
    ]) {
      expect(problems(viewItem(timesheet(), e, client, settings))).toEqual([
        { field: 'engagement', message: 'The engagement could not be read.' },
      ])
    }
    expect(() =>
      viewItem(timesheet(), hourly(), client, { ...settings, minNoticeHours: 0 }),
    ).toThrow(RangeError)
  })
})

describe('engagementTotals', () => {
  const approvedAt = '2027-03-06T09:00:00.000Z'
  const done = (id: string, hours: number, over: object = {}) =>
    timesheet({
      id,
      weekStart: id === 'a' ? '2027-02-22' : id === 'b' ? '2027-03-01' : '2027-03-08',
      hours,
      amountCents: hours * 6000,
      status: 'approved',
      approval: approval(approvedAt),
      ...over,
    })

  it('adds up approved hours and amounts, what is invoiced, paid and still to invoice', () => {
    const items = [
      done('a', 20),
      done('b', 10.5, { invoice: mark('2027-03-07T09:00:00Z') }),
      done('c', 4, { invoice: mark('2027-03-07T09:00:00Z'), payout: mark('2027-03-08T09:00:00Z') }),
      timesheet({ id: 'w1', weekStart: '2027-03-15' }),
      timesheet({ id: 'w2', weekStart: '2027-03-22', hours: 5, amountCents: 30000 }),
      timesheet({
        id: 'q1',
        weekStart: '2027-03-29',
        status: 'queried',
        response: { at: NOW, by: APPROVER, reason: 'Why?' },
      }),
    ]
    expect(ok(engagementTotals(hourly(), items))).toEqual({
      engagementId: 'eng_1',
      currency: 'EUR',
      approvedHours: 34.5,
      approvedAmountCents: 120000 + 63000 + 24000,
      invoicedAmountCents: 63000 + 24000,
      toInvoiceCents: 120000,
      paidAmountCents: 24000,
      waitingCount: 2,
      waitingAmountCents: 120000 + 30000,
    })
  })

  it('adds up milestones, which have no hours', () => {
    const items = [
      milestone({
        id: 'm1',
        status: 'approved',
        approval: approval(approvedAt),
        invoice: mark('2027-03-07T09:00:00Z'),
      }),
      milestone({
        id: 'm2',
        status: 'released',
        approval: approval(approvedAt),
        amountCents: 250000,
      }),
      milestone({ id: 'm3' }),
      milestone({
        id: 'm4',
        status: 'draft',
        deliverable: null,
        submittedAt: null,
        submittedBy: null,
      }),
    ]
    expect(ok(engagementTotals(fixed(), items))).toMatchObject({
      approvedHours: 0,
      approvedAmountCents: 750000,
      invoicedAmountCents: 500000,
      toInvoiceCents: 250000,
      waitingCount: 1,
      waitingAmountCents: 500000,
    })
  })

  it('does not count a disputed milestone as approved', () => {
    const items = [
      milestone({ id: 'm1', status: 'disputed', approval: approval(approvedAt) }),
      milestone({ id: 'm2', status: 'disputed' }),
    ]
    expect(ok(engagementTotals(fixed(), items))).toMatchObject({
      approvedAmountCents: 0,
      toInvoiceCents: 0,
      waitingCount: 0,
    })
  })

  it('is empty with no items', () => {
    expect(ok(engagementTotals(hourly(), []))).toMatchObject({
      approvedHours: 0,
      approvedAmountCents: 0,
      toInvoiceCents: 0,
    })
  })

  it('fails rather than count wrong when an item does not read, comes twice or is someone else’s', () => {
    const message = 'This item could not be counted.'
    expect(problems(engagementTotals(hourly(), [done('a', 1), { nope: 1 }]))).toEqual([
      { field: 'items[1]', message },
    ])
    expect(problems(engagementTotals(hourly(), [done('a', 1), done('a', 1)]))).toEqual([
      { field: 'items[1]', message },
    ])
    expect(fields(engagementTotals(hourly(), [done('a', 1, { engagementId: 'eng_2' })]))).toEqual([
      'items[0]',
    ])
    expect(
      fields(engagementTotals(hourly(), [done('a', 1, { clientOrgId: OTHER_BUYER })])),
    ).toEqual(['items[0]'])
    expect(
      fields(engagementTotals(hourly(), [done('a', 1, { developerUserId: OTHER_DEV })])),
    ).toEqual(['items[0]'])
    expect(fields(engagementTotals(hourly(), [done('a', 1, { currency: 'USD' })]))).toEqual([
      'items[0]',
    ])
    expect(fields(engagementTotals(hourly(), [milestone()]))).toEqual(['items[0]'])
    expect(fields(engagementTotals(fixed(), [timesheet()]))).toEqual(['items[0]'])
    // A timesheet and a milestone with one id are different items.
    expect(engagementTotals(hourly(), [done('a', 1)]).ok).toBe(true)
  })

  it('refuses an engagement or a list that does not read', () => {
    expect(problems(engagementTotals(null, []))).toEqual([
      { field: 'engagement', message: 'The engagement could not be read.' },
    ])
    expect(problems(engagementTotals(hourly(), null as never))).toEqual([
      { field: 'items', message: 'The items could not be read.' },
    ])
  })
})

describe('financeExport', () => {
  const approvedAt = '2027-03-06T09:00:00.000Z'
  const done = (id: string, over: object = {}) =>
    timesheet({
      id,
      weekStart: weekFor(id),
      status: 'approved',
      approval: approval(approvedAt),
      ...over,
    })
  const doneMs = (id: string, over: object = {}) =>
    milestone({ id, status: 'approved', approval: approval(approvedAt), ...over })
  const run = (
    items: unknown[],
    only: 'all' | 'not_invoiced' | 'not_paid' = 'all',
    actor = staff,
  ) => ok(financeExport(items, { only }, ctx(actor)))

  it('has a header and one row for every approved item, with both parties, amounts and dates', () => {
    const result = run([
      done('ts_a', {
        weekStart: '2027-03-01',
        invoice: mark('2027-03-07T09:00:00.000Z', 'INV 1'),
        payout: mark('2027-03-08T09:00:00.000Z', 'PAY 1'),
      }),
      doneMs('ms_a'),
    ])
    expect(result.complete).toBe(true)
    expect(result.failures).toEqual([])
    expect(result.event).toEqual({ type: 'finance.exported', count: 2 })
    expect(result.rows).toEqual([
      {
        type: 'milestone',
        item_id: 'ms_a',
        engagement_id: 'eng_1',
        client_org_id: BUYER,
        developer_user_id: DEV,
        period: 'First release',
        hours: '',
        amount_cents: '500000',
        currency: 'EUR',
        approved_at: approvedAt,
        approved_by: APPROVER,
        auto_approved: 'no',
        invoiced_at: '',
        invoice_reference: '',
        paid_at: '',
        payout_reference: '',
      },
      {
        type: 'timesheet',
        item_id: 'ts_a',
        engagement_id: 'eng_1',
        client_org_id: BUYER,
        developer_user_id: DEV,
        period: '2027-03-01',
        hours: '20',
        amount_cents: '120000',
        currency: 'EUR',
        approved_at: approvedAt,
        approved_by: APPROVER,
        auto_approved: 'no',
        invoiced_at: '2027-03-07T09:00:00.000Z',
        invoice_reference: 'INV 1',
        paid_at: '2027-03-08T09:00:00.000Z',
        payout_reference: 'PAY 1',
      },
    ])
    const lines = result.csv.split('\r\n')
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(','))
    expect(lines).toHaveLength(4)
    expect(lines[3]).toBe('')
    expect(lines[2]?.split(',')).toHaveLength(EXPORT_COLUMNS.length)
    expect(lines[2]).toContain(`${DEV},2027-03-01,20,120000,EUR,${approvedAt},${APPROVER},no,`)
  })

  it('has just the header when nothing is approved', () => {
    const result = run([timesheet(), milestone()])
    expect(result.rows).toEqual([])
    expect(result.csv).toBe(`${EXPORT_COLUMNS.join(',')}\r\n`)
    expect(result.complete).toBe(true)
    expect(run([]).event.count).toBe(0)
  })

  it('shows an automatic approval, and orders by approval time then id', () => {
    const result = run([
      done('b', { approval: approval('2027-03-06T10:00:00.000Z') }),
      done('c', { approval: approval('2027-03-06T09:00:00.000Z', null) }),
      done('a', { approval: approval('2027-03-06T09:00:00.000Z') }),
    ])
    expect(result.rows.map((r) => [r.item_id, r.approved_by, r.auto_approved])).toEqual([
      ['a', APPROVER, 'no'],
      ['c', 'auto', 'yes'],
      ['b', APPROVER, 'no'],
    ])
    // The same whatever order they come in.
    expect(run([done('a'), done('c', { approval: approval(approvedAt, null) })]).csv).toBe(
      run([done('c', { approval: approval(approvedAt, null) }), done('a')]).csv,
    )
  })

  it('chooses what finance asks for', () => {
    const items = [
      done('plain'),
      done('invoiced', { invoice: mark('2027-03-07T09:00:00Z') }),
      done('paid', { payout: mark('2027-03-07T09:00:00Z') }),
      done('both', { invoice: mark('2027-03-07T09:00:00Z'), payout: mark('2027-03-07T09:00:00Z') }),
    ]
    expect(
      run(items, 'all')
        .rows.map((r) => r.item_id)
        .sort(),
    ).toEqual(['both', 'invoiced', 'paid', 'plain'])
    expect(
      run(items, 'not_invoiced')
        .rows.map((r) => r.item_id)
        .sort(),
    ).toEqual(['paid', 'plain'])
    expect(
      run(items, 'not_paid')
        .rows.map((r) => r.item_id)
        .sort(),
    ).toEqual(['invoiced', 'plain'])
  })

  it('leaves out an item that is disputed, and has every other approved one once', () => {
    const result = run([
      doneMs('m1', { status: 'disputed' }),
      doneMs('m2', { status: 'released' }),
      done('t1'),
    ])
    expect(result.rows.map((r) => r.item_id).sort()).toEqual(['m2', 't1'])
  })

  it('lists a row that does not read, or comes twice, and says the file is not complete', () => {
    const result = run([
      done('ok'),
      { nope: 1 },
      null,
      done('dup'),
      done('dup'),
      done('bad', { amountCents: 5 }),
      doneMs('ok'),
    ])
    expect(result.rows.map((r) => `${r.type}:${r.item_id}`).sort()).toEqual([
      'milestone:ok',
      'timesheet:ok',
    ])
    expect(result.failures).toEqual([
      { index: 1, itemId: null },
      { index: 2, itemId: null },
      { index: 3, itemId: 'dup' },
      { index: 4, itemId: 'dup' },
      { index: 5, itemId: 'bad' },
    ])
    expect(result.complete).toBe(false)
  })

  it('quotes cells that need it, and stops a spreadsheet running text as a formula', () => {
    const result = run([
      doneMs('m1', { title: 'Phase 1, "beta"' }),
      doneMs('m2', { title: '=HYPERLINK("http://x.example","go")' }),
      doneMs('m3', { title: '+SUM(1,2)' }),
      doneMs('m4', { title: '-2+3' }),
      doneMs('m5', { title: '@cmd' }),
      done('t1', { invoice: mark('2027-03-07T09:00:00Z', '=1+1') }),
    ])
    const byId = Object.fromEntries(result.rows.map((r) => [r.item_id, r]))
    expect(byId.m1?.period).toBe('Phase 1, "beta"')
    expect(result.csv).toContain('"Phase 1, ""beta"""')
    expect(result.csv).toContain(`"'=HYPERLINK(""http://x.example"",""go"")"`)
    expect(result.csv).toContain(`"'+SUM(1,2)"`)
    expect(result.csv).toContain(`'-2+3`)
    expect(result.csv).toContain(`'@cmd`)
    expect(result.csv).toContain(`'=1+1`)
    // No line of the file begins a cell with a formula character.
    for (const cell of result.csv.split(/\r\n/).flatMap((line) => line.split(','))) {
      expect(cell.replace(/^"/, '')).not.toMatch(/^[=+\-@]/)
    }
  })

  it('has a row for each item even when a title holds a comma', () => {
    const result = run([doneMs('m1', { title: 'a,b,c' }), doneMs('m2')])
    expect(result.csv.split('\r\n').filter((l) => l !== '')).toHaveLength(3)
  })

  it('is for NXGP staff only', () => {
    for (const actor of [client, owner, finance, developer]) {
      expect(problems(financeExport([done('a')], { only: 'all' }, ctx(actor)))).toEqual([
        { field: 'actor', message: 'Only NXGP staff can do this.' },
      ])
    }
    for (const actor of [scout, timer]) {
      expect(fields(financeExport([done('a')], { only: 'all' }, ctx(actor)))).toEqual(['actor'])
    }
  })

  it('refuses odd options and lists', () => {
    for (const only of ['paid', '', undefined, 4]) {
      expect(problems(financeExport([], { only } as never, ctx(staff)))).toEqual([
        { field: 'only', message: 'only must be "all", "not_invoiced" or "not_paid".' },
      ])
    }
    expect(fields(financeExport([], null as never, ctx(staff)))).toEqual(['only'])
    expect(problems(financeExport(null as never, { only: 'all' }, ctx(staff)))).toEqual([
      { field: 'items', message: 'The items could not be read.' },
    ])
    expect(() => financeExport([], { only: 'all' }, null as never)).toThrow(RangeError)
    expect(() => financeExport([], { only: 'all' }, ctx(staff, 'later'))).toThrow(RangeError)
  })

  it('exports every approved item once, in the totals as well', () => {
    const items = [done('a'), done('b', { weekStart: '2027-03-08' }), doneMs('c')]
    const totalsHourly = ok(engagementTotals(hourly(), [items[0], items[1]]))
    const exported = run(items)
    const sum = exported.rows
      .filter((r) => r.type === 'timesheet')
      .reduce((s, r) => s + Number(r.amount_cents), 0)
    expect(sum).toBe(totalsHourly.approvedAmountCents)
    expect(new Set(exported.rows.map((r) => `${r.type}:${r.item_id}`)).size).toBe(
      exported.rows.length,
    )
  })
})

describe('what Scout can not do', () => {
  const d = { weekStart: '2027-03-01', hours: 20, notes: 'Worked on the sync.' }
  const warnedTs = timesheet({
    warnings: [
      { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: '2027-03-09T06:00:00.000Z' },
    ],
  })
  const approvedTs = timesheet({ status: 'approved', approval: approval() })

  it.each([
    ['fill in the hours', () => submitTimesheet(hourly(), [], d, ctx(scout))],
    [
      'submit a deliverable',
      () =>
        submitMilestone(
          milestone({ status: 'draft', deliverable: null, submittedAt: null, submittedBy: null }),
          fixed(),
          { summary: 'x', criteria: [] },
          ctx(scout),
        ),
    ],
    ['approve a timesheet', () => approveTimesheet(timesheet(), hourly(), ctx(scout))],
    ['query a timesheet', () => queryTimesheet(timesheet(), hourly(), 'Why?', ctx(scout))],
    ['approve a milestone', () => approveMilestone(milestone(), fixed(), ctx(scout))],
    [
      'send a milestone back',
      () => requestMilestoneChanges(milestone(), fixed(), 'Fix.', ctx(scout)),
    ],
    [
      'approve on a timer’s behalf',
      () => autoApprove(warnedTs, hourly(), settings, ctx(scout, '2027-03-09T06:00:00Z')),
    ],
    [
      'record a warning',
      () =>
        recordWarning(
          timesheet(),
          hourly(),
          { hoursBefore: 48, dueAt: '2027-03-09T06:00:00.000Z' },
          settings,
          ctx(scout, '2027-03-07T07:00:00Z'),
        ),
    ],
    ['mark invoiced', () => markInvoiced(approvedTs, { reference: null }, ctx(scout))],
    ['mark paid', () => markPaid(approvedTs, { reference: null }, ctx(scout))],
    ['export for finance', () => financeExport([approvedTs], { only: 'all' }, ctx(scout))],
  ])('refuses to %s', (_name, act) => {
    const result = act()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problems.map((p) => p.field)).toEqual(['actor'])
  })

  it('can still check a note it drafted', () => {
    expect(checkNote('Worked on the sync, from the commits.')).toEqual([])
    expect(checkNote('')).not.toEqual([])
  })
})

describe('the whole flow', () => {
  it('goes from a submitted week to an invoice and a payout, with the totals and the export agreeing', () => {
    const e = hourly()
    const sub = ok(
      submitTimesheet(
        e,
        [],
        { weekStart: '2027-03-01', hours: 20, notes: 'Built the sync.' },
        ctx(developer, '2027-03-05T15:00:00Z'),
      ),
    )
    let t = { ...sub.timesheet, id: 'ts_1' } as Timesheet
    // The client has a question; the developer answers by submitting again.
    t = ok(queryTimesheet(t, e, 'Why 20 hours?', ctx(client, '2027-03-06T10:00:00Z'))).timesheet
    expect(itemState(t)).toBe('sent_back')
    t = ok(
      submitTimesheet(
        e,
        [t],
        { weekStart: '2027-03-01', hours: 18, notes: 'Corrected, sorry.' },
        ctx(developer, '2027-03-06T12:00:00Z'),
      ),
    ).timesheet as Timesheet
    t = { ...t, id: 'ts_1' }
    // Nobody answers. The timer warns, then approves.
    const dueAt = timesheetDueAt(t, settings)
    expect(dueAt).toBe('2027-03-09T06:00:00.000Z')
    const w1 = warningsDue([{ item: t, engagement: e }], '2027-03-07T07:00:00Z', settings).due[0]
    expect(w1?.hoursBefore).toBe(48)
    t = ok(recordWarning(t, e, w1 as never, settings, ctx(timer, '2027-03-07T07:00:00Z'))).item
    expect(
      autoApprovals([{ item: t, engagement: e }], '2027-03-09T06:00:00Z', settings).ready,
    ).toHaveLength(1)
    t = ok(autoApprove(t, e, settings, ctx(timer, '2027-03-09T06:00:00Z'))).item
    expect(itemState(t)).toBe('auto_approved')
    expect(t.amountCents).toBe(108000)
    // Finance exports, invoices and pays.
    expect(
      ok(financeExport([t], { only: 'not_invoiced' }, ctx(staff, '2027-03-10T09:00:00Z'))).rows,
    ).toHaveLength(1)
    t = ok(markInvoiced(t, { reference: 'INV 5' }, ctx(staff, '2027-03-10T10:00:00Z'))).item
    t = ok(markPaid(t, { reference: null }, ctx(staff, '2027-03-12T10:00:00Z'))).item
    expect(ok(viewItem(t, e, developer, settings))).toMatchObject({ state: 'invoiced_and_paid' })
    expect(ok(financeExport([t], { only: 'not_invoiced' }, ctx(staff))).rows).toHaveLength(0)
    expect(ok(engagementTotals(e, [t]))).toMatchObject({
      approvedHours: 18,
      approvedAmountCents: 108000,
      invoicedAmountCents: 108000,
      toInvoiceCents: 0,
      paidAmountCents: 108000,
    })
  })

  it('goes from a draft milestone to approval by the client, and shows up once in the export', () => {
    const e = fixed()
    let m = milestone({ status: 'funded', deliverable: null, submittedAt: null, submittedBy: null })
    m = ok(
      submitMilestone(
        m,
        e,
        {
          summary: 'Built.',
          criteria: [
            { criterion: 'Login works', evidence: 'Demo.' },
            { criterion: 'Data syncs', evidence: 'Run.' },
          ],
        },
        ctx(developer, '2027-03-05T15:00:00Z'),
      ),
    ).milestone
    m = ok(
      requestMilestoneChanges(m, e, 'Sync fails offline.', ctx(client, '2027-03-06T10:00:00Z')),
    ).milestone
    m = ok(
      submitMilestone(
        m,
        e,
        {
          summary: 'Fixed.',
          criteria: [
            { criterion: 'Login works', evidence: 'Demo.' },
            { criterion: 'Data syncs', evidence: 'Offline run.' },
          ],
        },
        ctx(developer, '2027-03-07T10:00:00Z'),
      ),
    ).milestone
    m = ok(approveMilestone(m, e, ctx(owner, '2027-03-08T10:00:00Z'))).milestone
    expect(itemState(m)).toBe('approved')
    const exported = ok(
      financeExport([m, m === m ? { ...m, id: 'ms_2' } : m], { only: 'all' }, ctx(staff)),
    )
    expect(exported.rows.map((r) => r.item_id)).toEqual(['ms_1', 'ms_2'])
  })
})

describe('edges the mutation run found', () => {
  const amountFor = (hours: number, rate: number) => Math.floor((2 * hours * 4 * rate + 4) / 8)
  const draft = (over: object = {}) =>
    milestone({ status: 'draft', deliverable: null, submittedAt: null, submittedBy: null, ...over })

  it('pins the limits and names that are exported', () => {
    expect(APPROVAL_JOB).toBe('approval-timer')
    expect([MAX_NOTES_LENGTH, MAX_REASON_LENGTH, MAX_REFERENCE_LENGTH, MAX_CRITERIA]).toEqual([
      2000, 1000, 200, 20,
    ])
  })

  it('pins the limits that are not exported', () => {
    // A title of 200 characters, a criterion of 500, evidence of 1000 and a summary of 2000.
    expect(readMilestone(milestone({ title: 'x'.repeat(200) }))).not.toBe(null)
    expect(readMilestone(milestone({ title: 'x'.repeat(201) }))).toBe(null)
    const long = 'c'.repeat(500)
    const withCriterion = (criterion: string) => ({
      acceptance: [criterion, 'Data syncs'],
      deliverable: {
        summary: 'All done.',
        criteria: [
          { criterion, evidence: 'Demo recorded.' },
          { criterion: 'Data syncs', evidence: 'Test run passed.' },
        ],
      },
    })
    expect(readMilestone(milestone(withCriterion(long)))).not.toBe(null)
    expect(readMilestone(milestone(withCriterion(`${long}c`)))).toBe(null)
    const body = {
      criteria: [
        { criterion: 'Login works', evidence: 'e' },
        { criterion: 'Data syncs', evidence: 'e' },
      ],
    }
    const evidence = (n: number) => ({
      summary: 's',
      criteria: body.criteria.map((c) => ({ ...c, evidence: 'e'.repeat(n) })),
    })
    expect(submitMilestone(draft(), fixed(), evidence(1000), ctx(developer)).ok).toBe(true)
    expect(submitMilestone(draft(), fixed(), evidence(1001), ctx(developer)).ok).toBe(false)
    expect(
      submitMilestone(draft(), fixed(), { ...body, summary: 's'.repeat(2000) }, ctx(developer)).ok,
    ).toBe(true)
    expect(
      submitMilestone(draft(), fixed(), { ...body, summary: 's'.repeat(2001) }, ctx(developer)).ok,
    ).toBe(false)
    expect(readTimesheet(timesheet({ notes: 'n'.repeat(2000) }))).not.toBe(null)
    expect(readTimesheet(timesheet({ notes: 'n'.repeat(2001) }))).toBe(null)
  })

  it('takes at most 100,000 rows at a time', () => {
    const rows = (n: number) => new Array(n).fill(null)
    expect(warningsDue(rows(100_000), NOW, settings).failures).toHaveLength(100_000)
    expect(() => warningsDue(rows(100_001), NOW, settings)).toThrow('pairs must be a list')
    expect(autoApprovals(rows(100_000), NOW, settings).failures).toHaveLength(100_000)
    expect(() => autoApprovals(rows(100_001), NOW, settings)).toThrow('pairs must be a list')
    expect(fields(engagementTotals(hourly(), rows(100_000)))[0]).toBe('items[0]')
    expect(problems(engagementTotals(hourly(), rows(100_001)))).toEqual([
      { field: 'items', message: 'The items could not be read.' },
    ])
    expect(financeExport(rows(100_000), { only: 'all' }, ctx(staff)).ok).toBe(true)
    expect(problems(financeExport(rows(100_001), { only: 'all' }, ctx(staff)))).toEqual([
      { field: 'items', message: 'The items could not be read.' },
    ])
  })

  it('allows five minutes of clock drift on a submit time, and no more', () => {
    const submitted = (ms: number) =>
      timesheet({ submittedAt: new Date(Date.parse(NOW) + ms).toISOString() })
    expect(approveTimesheet(submitted(5 * 60 * 1000), hourly(), ctx(client)).ok).toBe(true)
    expect(problems(approveTimesheet(submitted(5 * 60 * 1000 + 1), hourly(), ctx(client)))).toEqual(
      [{ field: 'item', message: 'The item could not be read.' }],
    )
    expect(fields(approveTimesheet(submitted(60 * 1000 * 6), hourly(), ctx(client)))).toEqual([
      'item',
    ])
    // The same for a pair read by the timer.
    const result = warningsDue(
      [{ item: submitted(5 * 60 * 1000 + 1), engagement: hourly() }],
      NOW,
      settings,
    )
    expect(result.failures).toHaveLength(1)
  })

  it('reads times with any offset, and not with anything around them', () => {
    for (const submittedAt of [
      '2027-03-05T15:00:00+0530',
      '2027-03-05T15:00:00-05:00',
      '2027-03-05T15:00:00-0500',
      '2027-03-05T15:00:00.5Z',
      '2027-03-05T15:00:00+05:30',
    ]) {
      expect(readTimesheet(timesheet({ submittedAt }))).not.toBe(null)
    }
    for (const submittedAt of [
      'x2027-03-05T15:00:00Z',
      '2027-03-05T15:00:00Zx',
      '2027-03-05T15:00:00+99:99',
      '2027-13-05T15:00:00Z',
      '2027-03-05T15:00:00',
      '2027-03-05T15:00:00+5',
    ]) {
      expect(readTimesheet(timesheet({ submittedAt }))).toBe(null)
    }
    for (const now of [
      'x2027-03-10T12:00:00Z',
      '2027-03-10T12:00:00Zx',
      '2027-03-10T12:00:00+99:99',
      '2027-13-10T12:00:00Z',
    ]) {
      expect(() => approveTimesheet(timesheet(), hourly(), ctx(client, now))).toThrow(
        `now must be an ISO timestamp string with a time zone, got ${now}`,
      )
    }
  })

  it('reads days that are real, and not with anything around them', () => {
    for (const startDate of [
      '2027-13-01',
      '2027-02-30',
      '2027-1-01',
      'x2027-01-04',
      '2027-01-04x',
      '2027-01-044',
    ]) {
      expect(readEngagement(hourly({ startDate }))).toBe(null)
    }
    for (const weekStart of ['2027-13-01', 'x2027-03-01', '2027-03-01x', '2027-3-01']) {
      expect(readTimesheet(timesheet({ weekStart }))).toBe(null)
    }
    expect(readEngagement(hourly({ plannedEndDate: '2027-01-04' }))).not.toBe(null)
  })

  it('reads currencies of three capital letters only', () => {
    for (const currency of ['XEUR', 'EURX', 'EU', 'eur', 'E1R', '']) {
      expect(readEngagement(hourly({ currency }))).toBe(null)
      expect(readTimesheet(timesheet({ currency }))).toBe(null)
      expect(readMilestone(milestone({ currency }))).toBe(null)
    }
  })

  it('reads engagements at their edges, and the retainer type', () => {
    expect(readEngagement(hourly({ type: 'retainer' }))).toMatchObject({ type: 'retainer' })
    expect(readEngagement(hourly({ hoursPerWeek: 1 }))).not.toBe(null)
    expect(readEngagement(hourly({ hoursPerWeek: 80 }))).not.toBe(null)
    expect(readEngagement(hourly({ rateCents: 1 }))).not.toBe(null)
    expect(readEngagement(hourly({ rateCents: 2_147_483_647 }))).not.toBe(null)
    for (const status of ['proposed', 'active', 'paused', 'completed', 'cancelled']) {
      expect(readEngagement(hourly({ status }))).not.toBe(null)
    }
    // A retainer has neither timesheets nor milestones here.
    expect(
      fields(
        submitTimesheet(
          hourly({ type: 'retainer' }),
          [],
          { weekStart: '2027-03-01', hours: 1, notes: 'x' },
          ctx(developer),
        ),
      ),
    ).toEqual(['engagement'])
  })

  it('takes settings that are not an object', () => {
    for (const value of ['x', 4, true, undefined]) {
      expect(() => checkSettings(value as never)).toThrow(
        'settings are required: the deadlines and the warnings',
      )
    }
    expect(() => checkSettings({ ...settings, warnHoursBefore: [12, 0] })).toThrow(RangeError)
    expect(() => checkSettings({ ...settings, warnHoursBefore: [12, 721] })).toThrow(RangeError)
    expect(() => checkSettings({ ...settings, warnHoursBefore: [12, 1.5] })).toThrow(RangeError)
    expect(() => checkSettings({ ...settings, warnHoursBefore: [12, '6'] as never })).toThrow(
      RangeError,
    )
  })

  it('reads items with the parts that go together', () => {
    // A submitter with no submit time, on a draft.
    expect(readMilestone(draft({ submittedBy: DEV }))).toBe(null)
    // Five warnings, and one of 1 and of 720 hours.
    const w = (hoursBefore: number) => ({ at: NOW, hoursBefore, forDueAt: NOW })
    expect(readTimesheet(timesheet({ warnings: [1, 2, 3, 4, 5].map(w) }))).not.toBe(null)
    expect(readTimesheet(timesheet({ warnings: [w(1), w(720)] }))).not.toBe(null)
    expect(readTimesheet(timesheet({ warnings: [w(721)] }))).toBe(null)
    // A reply with a time that does not read.
    expect(
      readTimesheet(
        timesheet({ status: 'queried', response: { at: 'x', by: APPROVER, reason: 'Why?' } }),
      ),
    ).toBe(null)
    expect(
      readMilestone(
        milestone({
          status: 'changes_requested',
          response: { at: 'x', by: APPROVER, reason: 'Fix.' },
        }),
      ),
    ).toBe(null)
    // An invoice dated the very moment of the approval is fine; a moment before is not.
    const approved = { status: 'approved', approval: approval('2027-03-06T09:00:00.000Z') }
    expect(
      readTimesheet(timesheet({ ...approved, invoice: mark('2027-03-06T09:00:00.000Z') })),
    ).not.toBe(null)
    expect(
      readTimesheet(timesheet({ ...approved, invoice: mark('2027-03-06T08:59:59.999Z') })),
    ).toBe(null)
    expect(
      readTimesheet(timesheet({ ...approved, payout: mark('2027-03-06T09:00:00.000Z') })),
    ).not.toBe(null)
  })

  it('does not read a reply on an item that was approved or is waiting', () => {
    const reply = { at: NOW, by: APPROVER, reason: 'Why?' }
    expect(
      readTimesheet(timesheet({ status: 'approved', approval: approval(), response: reply })),
    ).toBe(null)
    expect(readTimesheet(timesheet({ response: reply }))).toBe(null)
    expect(
      readMilestone(milestone({ status: 'approved', approval: approval(), response: reply })),
    ).toBe(null)
    expect(readMilestone(milestone({ response: reply }))).toBe(null)
    expect(readMilestone(draft({ response: reply }))).toBe(null)
    expect(readMilestone(draft({ status: 'funded', response: reply }))).toBe(null)
    expect(
      readMilestone(milestone({ status: 'released', approval: approval(), response: reply })),
    ).toBe(null)
  })

  it('reads hours that only the hours rules refuse', () => {
    const t = (hours: number) =>
      readTimesheet(timesheet({ hours, amountCents: amountFor(hours, 6000) }))
    expect(t(80)).not.toBe(null)
    expect(t(0.25)).not.toBe(null)
    expect(t(80.25)).toBe(null)
    expect(t(7.1)).toBe(null)
    expect(t(7.5)).not.toBe(null)
    expect(t(100)).toBe(null)
  })

  it('does not read a milestone as a timesheet, or the other way round', () => {
    expect(readMilestone(timesheet())).toBe(null)
    expect(readTimesheet(milestone())).toBe(null)
    expect(itemState({ ...timesheet(), kind: 'other' })).toBe(null)
  })

  it('reads milestones at their edges', () => {
    expect(readMilestone(milestone({ amountCents: 1 }))).not.toBe(null)
    expect(readMilestone(milestone({ amountCents: 2_147_483_647 }))).not.toBe(null)
    expect(readMilestone(milestone({ amountCents: 2_147_483_648 }))).toBe(null)
    const criteria = (n: number) => Array.from({ length: n }, (_, i) => `Criterion ${i}`)
    expect(readMilestone(draft({ acceptance: criteria(1) }))).not.toBe(null)
    expect(readMilestone(draft({ acceptance: criteria(MAX_CRITERIA) }))).not.toBe(null)
    expect(readMilestone(draft({ acceptance: criteria(MAX_CRITERIA + 1) }))).toBe(null)
    expect(readMilestone(draft({ acceptance: [] }))).toBe(null)
    // The same criterion twice, on a milestone with no deliverable to disagree with it.
    expect(readMilestone(draft({ acceptance: ['Same', 'Same'] }))).toBe(null)
  })

  it('refuses an engagement whose end is the day before its start, and takes the same day', () => {
    expect(readEngagement(hourly({ plannedEndDate: '2027-01-03' }))).toBe(null)
    expect(readEngagement(hourly({ plannedEndDate: '2027-01-04' }))).not.toBe(null)
  })

  it('refuses people in the wrong role even with the right id', () => {
    const asDev = (role: string) =>
      ({ role, userId: DEV, orgId: BUYER, membership: 'owner' }) as never
    for (const role of ['client', 'staff', 'system']) {
      expect(
        fields(
          submitTimesheet(
            hourly(),
            [],
            { weekStart: '2027-03-01', hours: 1, notes: 'x' },
            ctx(asDev(role)),
          ),
        ),
      ).toEqual(['actor'])
      expect(
        fields(submitMilestone(draft(), fixed(), { summary: 's', criteria: [] }, ctx(asDev(role)))),
      ).toEqual(['actor'])
    }
    const asClient = (role: string) =>
      ({ role, userId: APPROVER, orgId: BUYER, membership: 'owner' }) as never
    for (const role of ['developer', 'staff']) {
      expect(problems(approveTimesheet(timesheet(), hourly(), ctx(asClient(role))))).toEqual([
        { field: 'actor', message: 'Only the client can do this.' },
      ])
    }
    expect(
      fields(approveTimesheet(timesheet(), hourly(), ctx({ ...client, orgId: 'org_x' } as never))),
    ).toEqual(['actor'])
  })

  it('does not read an actor that is an array', () => {
    expect(
      fields(
        submitTimesheet(
          hourly(),
          [],
          { weekStart: '2027-03-01', hours: 1, notes: 'x' },
          ctx([] as never),
        ),
      ),
    ).toEqual(['actor'])
    expect(fields(approveTimesheet(timesheet(), hourly(), ctx([] as never)))).toEqual(['actor'])
    expect(
      fields(
        markInvoiced(
          timesheet({ status: 'approved', approval: approval() }),
          { reference: null },
          ctx([] as never),
        ),
      ),
    ).toEqual(['actor'])
    expect(problems(submitTimesheet(hourly(), [], [] as never, ctx(developer)))).toEqual([
      { field: 'timesheet', message: 'The timesheet could not be read.' },
    ])
    expect(problems(submitMilestone(draft(), fixed(), [] as never, ctx(developer)))).toEqual([
      { field: 'deliverable', message: 'The deliverable could not be read.' },
    ])
    expect(fields(financeExport([], [] as never, ctx(staff)))).toEqual(['only'])
    expect(() => submitTimesheet(hourly(), [], {} as never, [] as never)).toThrow(
      'context is required: the actor and now',
    )
  })

  it('says exactly why it can not read an item', () => {
    const message = 'The item could not be read.'
    const ahead = timesheet({ submittedAt: at(NOW, 2) })
    expect(problems(approveTimesheet(ahead, hourly(), ctx(client)))).toEqual([
      { field: 'item', message },
    ])
    expect(problems(autoApprove({ nope: 1 } as never, hourly(), settings, ctx(timer)))).toEqual([
      { field: 'item', message },
    ])
    expect(
      problems(
        recordWarning(
          { nope: 1 } as never,
          hourly(),
          { hoursBefore: 48, dueAt: NOW },
          settings,
          ctx(timer),
        ),
      ),
    ).toEqual([{ field: 'item', message }])
    expect(problems(viewItem({ nope: 1 }, hourly(), client, settings))).toEqual([
      { field: 'item', message },
    ])
  })

  it('checks the settings even when the item is refused first', () => {
    const bad = { ...settings, minNoticeHours: 0 }
    const approved = timesheet({ status: 'approved', approval: approval() })
    expect(() => viewItem(approved, hourly(), client, bad)).toThrow(RangeError)
    expect(() => autoApprove(approved, hourly(), bad, ctx(timer))).toThrow(RangeError)
    expect(() =>
      recordWarning(approved, hourly(), { hoursBefore: 48, dueAt: NOW }, bad, ctx(timer)),
    ).toThrow(RangeError)
    expect(() => milestoneDueAt(milestone(), bad)).toThrow(RangeError)
    expect(() => timesheetDueAt(timesheet(), bad)).toThrow(RangeError)
    expect(() => milestoneDueAt(null as never, settings)).toThrow('a milestone needs a submittedAt')
    expect(() => milestoneDueAt({ submittedAt: 'x' } as never, settings)).toThrow(RangeError)
  })

  it('does not warn about a draft, and does not fail it', () => {
    const d = milestone({
      status: 'draft',
      deliverable: null,
      submittedAt: null,
      submittedBy: null,
    })
    expect(warningsDue([{ item: d, engagement: fixed() }], NOW, settings)).toEqual({
      due: [],
      failures: [],
    })
    expect(autoApprovals([{ item: d, engagement: fixed() }], NOW, settings)).toEqual({
      ready: [],
      needsPerson: [],
      failures: [],
    })
  })

  it('does not list an item that was answered as needing a person', () => {
    const answered = (over: object) =>
      timesheet({
        hours: 31,
        amountCents: 186000,
        submittedAt: '2027-03-01T00:00:00.000Z',
        ...over,
      })
    const result = autoApprovals(
      [
        {
          item: answered({
            id: 'a',
            weekStart: '2027-01-04',
            status: 'approved',
            approval: approval(),
          }),
          engagement: hourly(),
        },
        {
          item: answered({
            id: 'q',
            weekStart: '2027-01-11',
            status: 'queried',
            response: { at: NOW, by: APPROVER, reason: 'Why?' },
          }),
          engagement: hourly(),
        },
        { item: answered({ id: 'w' }), engagement: hourly() },
      ],
      '2027-03-20T00:00:00Z',
      settings,
    )
    expect(result.needsPerson.map((n) => n.itemId)).toEqual(['w'])
  })

  it('records a warning at the very moment it is due, and not a warning for an old deadline twice', () => {
    const due = { hoursBefore: 48, dueAt: '2027-03-09T06:00:00.000Z' }
    expect(
      recordWarning(timesheet(), hourly(), due, settings, ctx(timer, '2027-03-07T06:00:00Z')).ok,
    ).toBe(true)
    // A warning of 48 hours that was sent for an earlier deadline does not block this one.
    const old = timesheet({
      warnings: [
        { at: '2027-03-06T06:00:00.000Z', hoursBefore: 48, forDueAt: '2027-03-08T06:00:00.000Z' },
      ],
    })
    expect(recordWarning(old, hourly(), due, settings, ctx(timer, '2027-03-07T07:00:00Z')).ok).toBe(
      true,
    )
  })

  it('marks with no options, or options that are null', () => {
    const approved = timesheet({
      status: 'approved',
      approval: approval('2027-03-06T09:00:00.000Z'),
    })
    for (const options of [null, undefined, {}] as never[]) {
      expect(ok(markInvoiced(approved, options, ctx(staff))).item.invoice?.reference).toBe(null)
    }
  })

  it('lets a client with a bad id see nothing', () => {
    expect(
      fields(viewItem(timesheet(), hourly(), { ...client, userId: 'usr_x' as UserId }, settings)),
    ).toEqual(['viewer'])
    expect(
      fields(viewItem(timesheet(), hourly(), { ...developer, role: 'client' } as never, settings)),
    ).toEqual(['viewer'])
  })

  it('orders items approved at the same moment by their id, whatever order they come in', () => {
    const items = [
      timesheet({ id: 'b', weekStart: weekFor('b'), status: 'approved', approval: approval() }),
      milestone({ id: 'b', status: 'approved', approval: approval() }),
      timesheet({ id: 'a', weekStart: weekFor('a'), status: 'approved', approval: approval() }),
      milestone({ id: 'c', status: 'approved', approval: approval() }),
      timesheet({ id: 'c', weekStart: weekFor('c'), status: 'approved', approval: approval() }),
    ]
    const order = (list: unknown[]) =>
      ok(financeExport(list, { only: 'all' }, ctx(staff))).rows.map((r) => `${r.type}:${r.item_id}`)
    const expected = ['milestone:b', 'milestone:c', 'timesheet:a', 'timesheet:b', 'timesheet:c']
    expect(order(items)).toEqual(expected)
    expect(order([...items].reverse())).toEqual(expected)
    expect(order([items[3], items[0], items[4], items[2], items[1]])).toEqual(expected)
    expect(order([items[2], items[4], items[1], items[0], items[3]])).toEqual(expected)
  })

  it('reads the kind, not only the other fields', () => {
    expect(readMilestone({ ...milestone(), kind: 'timesheet' })).toBe(null)
    expect(readTimesheet({ ...timesheet(), kind: 'milestone' })).toBe(null)
    expect(readMilestone({ ...milestone(), kind: undefined })).toBe(null)
    expect(readTimesheet({ ...timesheet(), kind: undefined })).toBe(null)
  })

  it('reads a disputed milestone that still holds the reason it was sent back', () => {
    const reason = { at: NOW, by: APPROVER, reason: 'Fix.' }
    expect(readMilestone(milestone({ status: 'disputed', response: reason }))).not.toBe(null)
    expect(readMilestone(milestone({ status: 'disputed', response: null }))).not.toBe(null)
  })

  it('matches a warning to its deadline by the moment, however the time is written', () => {
    const DUE = '2027-03-09T06:00:00.000Z'
    const forms = ['2027-03-09T06:00:00+00:00', '2027-03-09T06:00:00Z', '2027-03-09T11:30:00+05:30']
    for (const forDueAt of forms) {
      const warned = timesheet({
        warnings: [
          { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt },
          { at: '2027-03-08T18:05:00.000Z', hoursBefore: 12, forDueAt },
        ],
      })
      expect(autoApprove(warned, hourly(), settings, ctx(timer, DUE)).ok).toBe(true)
      // No warning is sent again for a deadline it was sent for.
      const one = timesheet({
        warnings: [{ at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt }],
      })
      expect(
        warningsDue([{ item: one, engagement: hourly() }], '2027-03-08T00:00:00Z', settings).due,
      ).toEqual([])
      expect(
        problems(
          recordWarning(
            one,
            hourly(),
            { hoursBefore: 48, dueAt: DUE },
            settings,
            ctx(timer, '2027-03-08T00:00:00Z'),
          ),
        ),
      ).toEqual([{ field: 'hoursBefore', message: 'This warning went out already.' }])
    }
    // Another moment is another deadline, whatever it looks like.
    const other = timesheet({
      warnings: [
        { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: '2027-03-09T06:00:01+00:00' },
      ],
    })
    expect(
      fields(autoApprove(other, hourly(), settings, ctx(timer, '2027-03-10T00:00:00Z'))),
    ).toEqual(['item'])
  })

  it('counts one timesheet for a week, whatever its id', () => {
    const week = (id: string, weekStart = '2027-03-01', over: object = {}) =>
      timesheet({
        id,
        weekStart,
        status: 'approved',
        approval: approval('2027-03-06T09:00:00.000Z'),
        ...over,
      })
    const two = [week('a'), week('b')]
    expect(problems(engagementTotals(hourly(), two))).toEqual([
      { field: 'items[1]', message: 'This item could not be counted.' },
    ])
    const exported = ok(financeExport(two, { only: 'all' }, ctx(staff)))
    expect(exported.rows).toEqual([])
    expect(exported.failures).toEqual([
      { index: 0, itemId: 'a' },
      { index: 1, itemId: 'b' },
    ])
    expect(exported.complete).toBe(false)
    // Another week, or another engagement, is not a second one.
    const fine = [
      week('a'),
      week('b', '2027-03-08'),
      week('c', '2027-03-01', { engagementId: 'eng_2' }),
    ]
    expect(ok(financeExport(fine, { only: 'all' }, ctx(staff))).complete).toBe(true)
    expect(engagementTotals(hourly(), [week('a'), week('b', '2027-03-08')]).ok).toBe(true)
    // A waiting one and an approved one for the same week are still two for one week.
    expect(fields(engagementTotals(hourly(), [week('a'), timesheet({ id: 'b' })]))).toEqual([
      'items[1]',
    ])
  })

  it('does not keep a timesheet as a draft', () => {
    const input = { weekStart: '2027-03-01', hours: 20, notes: 'Worked on the sync.' }
    const earlier = timesheet({ status: 'draft', submittedAt: null, submittedBy: null })
    expect(problems(submitTimesheet(hourly(), [earlier], input, ctx(developer)))).toEqual([
      { field: 'timesheets', message: 'An earlier timesheet could not be read.' },
    ])
  })

  it('holds the notice to the time a client has, at its edges', () => {
    const roomy = { ...settings, timesheetDeadlineHours: 336, minReviewHours: 336 }
    // The seven milestone days: a notice of 168 hours fits, and 169 does not.
    expect(() =>
      checkSettings({ ...roomy, warnHoursBefore: [200, 168], minNoticeHours: 168 }),
    ).not.toThrow()
    expect(() =>
      checkSettings({ ...roomy, warnHoursBefore: [200, 169], minNoticeHours: 169 }),
    ).toThrow('minNoticeHours must be no more than the time a client has')
    // Each of the other two alone, at its edge.
    const wide = { ...settings, warnHoursBefore: [48, 12] }
    expect(() =>
      checkSettings({
        ...wide,
        timesheetDeadlineHours: 12,
        minReviewHours: 336,
        minNoticeHours: 12,
      }),
    ).not.toThrow()
    expect(() =>
      checkSettings({
        ...wide,
        timesheetDeadlineHours: 11,
        minReviewHours: 336,
        minNoticeHours: 12,
      }),
    ).toThrow(RangeError)
    expect(() =>
      checkSettings({
        ...wide,
        timesheetDeadlineHours: 336,
        minReviewHours: 12,
        minNoticeHours: 12,
      }),
    ).not.toThrow()
    expect(() =>
      checkSettings({
        ...wide,
        timesheetDeadlineHours: 336,
        minReviewHours: 11,
        minNoticeHours: 12,
      }),
    ).toThrow(RangeError)
  })

  it('takes a warning of 720 hours, and not of 721', () => {
    expect(() => checkSettings({ ...settings, warnHoursBefore: [720, 12] })).not.toThrow()
    expect(() => checkSettings({ ...settings, warnHoursBefore: [721, 12] })).toThrow(RangeError)
  })

  it('counts an id once, even for timesheets of different weeks', () => {
    const t = (week: string) =>
      timesheet({
        id: 'same',
        weekStart: week,
        status: 'approved',
        approval: approval('2027-03-06T09:00:00.000Z'),
      })
    const two = [t('2027-02-22'), t('2027-03-01')]
    expect(problems(engagementTotals(hourly(), two))).toEqual([
      { field: 'items[1]', message: 'This item could not be counted.' },
    ])
    const exported = ok(financeExport(two, { only: 'all' }, ctx(staff)))
    expect(exported.rows).toEqual([])
    expect(exported.failures).toEqual([
      { index: 0, itemId: 'same' },
      { index: 1, itemId: 'same' },
    ])
  })

  it('counts milestones for a fixed-price engagement only, and timesheets for an hourly one', () => {
    const retainer = hourly({ type: 'retainer' })
    expect(fields(engagementTotals(retainer, [milestone()]))).toEqual(['items[0]'])
    expect(fields(engagementTotals(retainer, [timesheet()]))).toEqual(['items[0]'])
    expect(engagementTotals(retainer, []).ok).toBe(true)
    expect(engagementTotals(fixed(), [milestone()]).ok).toBe(true)
    expect(engagementTotals(hourly(), [timesheet()]).ok).toBe(true)
  })

  it('reads a disputed milestone only when its parts hold together', () => {
    const approvedAt = '2027-03-06T09:00:00.000Z'
    // Disputed before or after the approval.
    expect(readMilestone(milestone({ status: 'disputed' }))).not.toBe(null)
    expect(
      readMilestone(milestone({ status: 'disputed', approval: approval(approvedAt) })),
    ).not.toBe(null)
    expect(
      readMilestone(
        milestone({
          status: 'disputed',
          approval: approval(approvedAt),
          invoice: mark('2027-03-07T09:00:00Z'),
        }),
      ),
    ).not.toBe(null)
    // Never submitted, invoiced with no approval, or invoiced before it was approved.
    expect(
      readMilestone(milestone({ status: 'disputed', submittedAt: null, submittedBy: null })),
    ).toBe(null)
    expect(
      readMilestone(milestone({ status: 'disputed', invoice: mark('2027-03-07T09:00:00Z') })),
    ).toBe(null)
    expect(
      readMilestone(
        milestone({
          status: 'disputed',
          approval: approval(approvedAt),
          invoice: mark('2027-03-06T08:00:00Z'),
        }),
      ),
    ).toBe(null)
  })

  it('takes the deadline of a warning however its time is written', () => {
    const tick = '2027-03-07T06:30:00Z'
    for (const dueAt of [
      '2027-03-09T06:00:00+00:00',
      '2027-03-09T06:00:00Z',
      '2027-03-09T11:30:00+05:30',
    ]) {
      const value = ok(
        recordWarning(
          timesheet(),
          hourly(),
          { hoursBefore: 48, dueAt },
          settings,
          ctx(timer, tick),
        ),
      )
      expect(value.item.warnings).toEqual([
        { at: '2027-03-07T06:30:00.000Z', hoursBefore: 48, forDueAt: '2027-03-09T06:00:00.000Z' },
      ])
    }
    expect(
      problems(
        recordWarning(
          timesheet(),
          hourly(),
          { hoursBefore: 48, dueAt: '2027-03-09T06:00:01Z' },
          settings,
          ctx(timer, tick),
        ),
      ),
    ).toEqual([
      { field: 'dueAt', message: 'The deadline changed, so this warning is out of date.' },
    ])
    expect(
      fields(
        recordWarning(
          timesheet(),
          hourly(),
          { hoursBefore: 48, dueAt: 'x' } as never,
          settings,
          ctx(timer, tick),
        ),
      ),
    ).toEqual(['dueAt'])
  })

  it('drops warnings for a deadline that no longer applies, so they never pile up', () => {
    const stale = Array.from({ length: 5 }, (_, i) => ({
      at: '2027-03-06T06:00:00.000Z',
      hoursBefore: i + 1,
      forDueAt: '2027-03-08T06:00:00.000Z',
    }))
    const value = ok(
      recordWarning(
        timesheet({ warnings: stale }),
        hourly(),
        { hoursBefore: 48, dueAt: '2027-03-09T06:00:00.000Z' },
        settings,
        ctx(timer, '2027-03-07T06:30:00Z'),
      ),
    )
    expect(value.item.warnings).toEqual([
      { at: '2027-03-07T06:30:00.000Z', hoursBefore: 48, forDueAt: '2027-03-09T06:00:00.000Z' },
    ])
    expect(readTimesheet(value.item)).not.toBe(null)
    // A warning for this deadline is kept.
    const kept = timesheet({
      warnings: [
        { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: '2027-03-09T06:00:00+00:00' },
      ],
    })
    const next = ok(
      recordWarning(
        kept,
        hourly(),
        { hoursBefore: 12, dueAt: '2027-03-09T06:00:00.000Z' },
        settings,
        ctx(timer, '2027-03-08T18:10:00Z'),
      ),
    )
    expect(next.item.warnings.map((w) => w.hoursBefore)).toEqual([48, 12])
  })

  it('shows an item only with an engagement of its own type', () => {
    expect(fields(viewItem(timesheet(), fixed(), client, settings))).toEqual(['engagement'])
    expect(fields(viewItem(milestone(), hourly(), client, settings))).toEqual(['engagement'])
    expect(fields(viewItem(timesheet(), hourly({ type: 'retainer' }), client, settings))).toEqual([
      'engagement',
    ])
    expect(viewItem(milestone(), fixed(), client, settings).ok).toBe(true)
  })
})

describe('the developer, the currency and the week', () => {
  const DUE = '2027-03-09T06:00:00.000Z'
  const AFTER = '2027-03-09T06:00:00Z'
  const warned = (over: object = {}) =>
    timesheet({
      warnings: [
        { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: DUE },
        { at: '2027-03-08T18:05:00.000Z', hoursBefore: 12, forDueAt: DUE },
      ],
      ...over,
    })
  // The developer, who also belongs to the client as an approver or an owner.
  const selfApprover: ApprovalActor = {
    role: 'client',
    userId: DEV,
    orgId: BUYER,
    membership: 'approver',
  }
  const selfOwner: ApprovalActor = { ...selfApprover, membership: 'owner' }
  const SELF = 'You are the developer on this engagement. Another approver at the client decides.'

  it('does not let the developer approve or send back their own timesheet', () => {
    for (const actor of [selfApprover, selfOwner]) {
      expect(problems(approveTimesheet(timesheet(), hourly(), ctx(actor)))).toEqual([
        { field: 'actor', message: SELF },
      ])
      expect(problems(queryTimesheet(timesheet(), hourly(), 'Why?', ctx(actor)))).toEqual([
        { field: 'actor', message: SELF },
      ])
    }
    ok(approveTimesheet(timesheet(), hourly(), ctx(client)))
  })

  it('does not let the developer approve or send back their own milestone', () => {
    for (const actor of [selfApprover, selfOwner]) {
      expect(problems(approveMilestone(milestone(), fixed(), ctx(actor)))).toEqual([
        { field: 'actor', message: SELF },
      ])
      expect(
        problems(requestMilestoneChanges(milestone(), fixed(), 'Not yet.', ctx(actor))),
      ).toEqual([{ field: 'actor', message: SELF }])
    }
  })

  it('does not read a stored item the developer approved or answered themself', () => {
    expect(
      readTimesheet(timesheet({ status: 'approved', approval: approval(undefined, DEV) })),
    ).toBeNull()
    expect(
      readTimesheet(
        timesheet({ status: 'queried', response: { at: NOW, by: DEV, reason: 'Why?' } }),
      ),
    ).toBeNull()
    expect(
      readMilestone(milestone({ status: 'approved', approval: approval(undefined, DEV) })),
    ).toBeNull()
    expect(readTimesheet(timesheet({ status: 'approved', approval: approval() }))).not.toBeNull()
    expect(
      readTimesheet(timesheet({ status: 'approved', approval: approval(undefined, null) })),
    ).not.toBeNull()
  })

  it('does not warn about or auto-approve an item in another currency', () => {
    const usd = hourly({ currency: 'USD' })
    const auto = autoApprovals([{ item: warned(), engagement: usd }], AFTER, settings)
    expect(auto.ready).toEqual([])
    expect(auto.failures).toEqual([{ index: 0, itemId: 'ts_1' }])
    const due = warningsDue(
      [{ item: timesheet(), engagement: usd }],
      '2027-03-07T06:00:00Z',
      settings,
    )
    expect(due.due).toEqual([])
    expect(due.failures).toEqual([{ index: 0, itemId: 'ts_1' }])
    expect(fields(viewItem(timesheet(), usd, client, settings))).toEqual(['engagement'])
    expect(fields(viewItem(milestone(), fixed({ currency: 'USD' }), client, settings))).toEqual([
      'engagement',
    ])
    ok(viewItem(timesheet(), hourly(), client, settings))
  })

  it('auto-approves neither of two timesheets for the same week', () => {
    const result = autoApprovals(
      [
        { item: warned({ id: 'ts_a' }), engagement: hourly() },
        { item: warned({ id: 'ts_b' }), engagement: hourly() },
      ],
      AFTER,
      settings,
    )
    expect(result.ready).toEqual([])
    expect(result.failures).toEqual([
      { index: 0, itemId: 'ts_a' },
      { index: 1, itemId: 'ts_b' },
    ])
    const warnings = warningsDue(
      [
        { item: timesheet({ id: 'ts_a' }), engagement: hourly() },
        { item: timesheet({ id: 'ts_b' }), engagement: hourly() },
      ],
      '2027-03-07T06:00:00Z',
      settings,
    )
    expect(warnings.due).toEqual([])
    expect(warnings.failures.map((f) => f.itemId)).toEqual(['ts_a', 'ts_b'])
  })

  it('auto-approves neither of two milestones with one id', () => {
    const due = (over: object) =>
      milestone({
        submittedAt: '2027-02-01T09:00:00.000Z',
        warnings: [
          { at: '2027-02-05T09:00:00.000Z', hoursBefore: 48, forDueAt: '2027-02-08T09:00:00.000Z' },
        ],
        ...over,
      })
    const result = autoApprovals(
      [
        { item: due({ id: 'ms_x' }), engagement: fixed() },
        { item: due({ id: 'ms_x' }), engagement: fixed() },
      ],
      '2027-02-09T09:00:00Z',
      settings,
    )
    expect(result.ready).toEqual([])
    expect(result.failures.map((f) => f.itemId)).toEqual(['ms_x', 'ms_x'])
  })

  it('says so when an item is in another currency than its engagement', () => {
    expect(problems(viewItem(timesheet(), hourly({ currency: 'USD' }), client, settings))).toEqual([
      {
        field: 'engagement',
        message:
          'This item is in another currency than its engagement, so staff have to look at it.',
      },
    ])
  })

  it('still auto-approves the same week on two engagements, and a milestone beside a timesheet', () => {
    const result = autoApprovals(
      [
        { item: warned({ id: 'ts_a' }), engagement: hourly() },
        {
          item: warned({ id: 'ts_b', engagementId: 'eng_2' }),
          engagement: hourly({ id: 'eng_2' }),
        },
      ],
      AFTER,
      settings,
    )
    expect(result.ready.map((r) => r.itemId)).toEqual(['ts_a', 'ts_b'])
  })

  it('stops a formula behind spaces or other blank characters', () => {
    const approvedAt = '2027-03-06T09:00:00.000Z'
    const done = (id: string, reference: string) =>
      timesheet({
        id,
        weekStart: weekFor(`csv-${id}`),
        status: 'approved',
        approval: approval(approvedAt),
        invoice: mark('2027-03-07T09:00:00Z', reference),
      })
    const result = ok(
      financeExport(
        [
          done('a', ' =HYPERLINK("http://x.example","go")'),
          done('b', '  +SUM(1,2)'),
          done('c', '\u00a0-2+3'),
          done('d', 'INV 1001'),
        ],
        { only: 'all' },
        ctx(staff),
      ),
    )
    expect(result.csv).toContain(`"' =HYPERLINK(""http://x.example"",""go"")"`)
    expect(result.csv).toContain(`"'  +SUM(1,2)"`)
    expect(result.csv).toContain(`'\u00a0-2+3`)
    expect(result.csv).toContain(',INV 1001,')
  })
})

describe('disputes and Nx Assurance (NXGP-56)', () => {
  // A timesheet submitted Mar 5 15:00Z for the week of Mar 1 is due Mar 9 06:00Z.
  const DUE = '2027-03-09T06:00:00.000Z'
  const AFTER = '2027-03-09T06:00:00Z'
  const warnings = [
    { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: DUE },
    { at: '2027-03-08T18:05:00.000Z', hoursBefore: 12, forDueAt: DUE },
  ]
  const reason = { at: '2027-03-06T09:00:00.000Z', by: APPROVER, reason: 'Why so many?' }

  it('reads a disputed timesheet, from a submission, a query or an approval', () => {
    expect(readTimesheet(timesheet({ status: 'disputed' }))).not.toBe(null)
    expect(readTimesheet(timesheet({ status: 'disputed', response: reason }))).not.toBe(null)
    expect(readTimesheet(timesheet({ status: 'disputed', approval: approval() }))).not.toBe(null)
    // Never one that was not submitted, or that was marked before it was approved.
    expect(readTimesheet(timesheet({ status: 'disputed', submittedAt: null }))).toBe(null)
    expect(
      readTimesheet(
        timesheet({
          status: 'disputed',
          approval: approval('2027-03-06T09:00:00.000Z'),
          invoice: { at: '2027-03-06T08:00:00.000Z', by: STAFF, reference: null },
        }),
      ),
    ).toBe(null)
  })

  it('neither warns about nor auto-approves a disputed timesheet or milestone', () => {
    const ts = timesheet({ status: 'disputed', warnings })
    expect(
      warningsDue([{ item: ts, engagement: hourly() }], '2027-03-07T06:00:00Z', settings).due,
    ).toEqual([])
    const auto = autoApprovals([{ item: ts, engagement: hourly() }], AFTER, settings)
    expect(auto).toEqual({ ready: [], needsPerson: [], failures: [] })
    expect(fields(autoApprove(ts, hourly(), settings, ctx(timer, AFTER)))).toEqual(['item'])
    // The same timesheet, not disputed, would have been approved: the dispute is what stops it.
    expect(
      autoApprovals([{ item: timesheet({ warnings }), engagement: hourly() }], AFTER, settings)
        .ready,
    ).toEqual([{ index: 0, itemId: 'ts_1' }])
    const ms = milestone({ status: 'disputed' })
    expect(
      autoApprovals([{ item: ms, engagement: fixed() }], '2027-04-01T00:00:00Z', settings).ready,
    ).toEqual([])
  })

  it('does not bill, mark or count as approved a disputed timesheet', () => {
    const ts = timesheet({ status: 'disputed', approval: approval() })
    expect(itemState(ts)).toBe('disputed')
    expect(fields(markInvoiced(ts, { reference: null }, ctx(staff)))).toEqual(['item'])
    expect(fields(markPaid(ts, { reference: null }, ctx(staff)))).toEqual(['item'])
    const totals = ok(engagementTotals(hourly(), [ts]))
    expect(totals).toMatchObject({ approvedHours: 0, approvedAmountCents: 0, waitingCount: 0 })
    // The item is read, and left out of the file because it is disputed, not because it failed.
    const exported = ok(financeExport([ts], { only: 'all' }, ctx(staff)))
    expect(exported.rows).toEqual([])
    expect(exported.failures).toEqual([])
    const notDisputed = ok(
      financeExport(
        [timesheet({ status: 'approved', approval: approval() })],
        { only: 'all' },
        ctx(staff),
      ),
    )
    expect(notDisputed.rows).toHaveLength(1)
  })

  it('reads when an engagement was flagged as not a fit, and refuses it left out or broken', () => {
    expect(readEngagement(hourly({ notAFitAt: '2027-03-08T10:00:00.000Z' }))).toMatchObject({
      notAFitAt: '2027-03-08T10:00:00.000Z',
    })
    for (const notAFitAt of [undefined, '', 'soon', 5, '2027-03-08']) {
      expect(readEngagement(hourly({ notAFitAt }))).toBe(null)
    }
  })

  it('auto-approves nothing on an engagement flagged as not a fit, and says a person decides', () => {
    const flagged = hourly({ notAFitAt: '2027-03-08T10:00:00.000Z' })
    const item = timesheet({ warnings })
    const auto = autoApprovals([{ item, engagement: flagged }], AFTER, settings)
    expect(auto.ready).toEqual([])
    expect(auto.needsPerson).toEqual([
      {
        index: 0,
        itemId: 'ts_1',
        reason:
          'The client flagged this engagement as not a fit, so work not approved is not billed.',
      },
    ])
    expect(problems(autoApprove(item, flagged, settings, ctx(timer, AFTER)))[0].message).toBe(
      'The client flagged this engagement as not a fit, so work not approved is not billed.',
    )
    expect(
      warningsDue([{ item: timesheet(), engagement: flagged }], '2027-03-07T06:00:00Z', settings)
        .due,
    ).toEqual([])
    // The same timesheet on an engagement that is not flagged is warned about.
    expect(
      warningsDue([{ item: timesheet(), engagement: hourly() }], '2027-03-07T06:00:00Z', settings)
        .due,
    ).toHaveLength(1)
  })
})
