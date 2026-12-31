import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import {
  autoApprovals,
  readMilestone,
  readTimesheet,
  type ApprovalSettings,
  type Milestone,
  type Timesheet,
} from '../approvals/rules'
import {
  GUARANTEE_BUSINESS_DAYS,
  MAX_DRAFT_LENGTH,
  MAX_EVIDENCE,
  MAX_MEDIATORS,
  MAX_SOURCES,
  MAX_STATEMENTS_PER_SIDE,
  SCOUT_LABEL,
  addStatement,
  assignReviewer,
  assuranceOption,
  caseFile,
  checkDisputeDraft,
  checkDisputeSettings,
  disputeNotice,
  disputesDue,
  draftDisputeSummary,
  escalate,
  flagNotAFit,
  guaranteeWindow,
  openDispute,
  readClaim,
  readDispute,
  recordReplacement,
  recordRuling,
  replacementsDue,
  rulingForFinance,
  takeMediation,
  upheldDisputeIds,
  type AssuranceClaim,
  type DeciderFacts,
  type Dispute,
  type DisputeActor,
  type DisputeSettings,
  type EvidenceFacts,
} from './rules'

const usr = (n: number) => `usr_${String(n).padStart(26, '0')}` as UserId
const org = (n: number) => `org_${String(n).padStart(26, '0')}` as OrganizationId

const DEV = usr(10)
const APPROVER = usr(20)
const MEMBER = usr(21)
const STAFF = usr(30)
const STAFF_2 = usr(31)
const REVIEWER = usr(40)
const BUYER = org(7)
const OTHER_ORG = org(8)

const client: DisputeActor = {
  role: 'client',
  userId: APPROVER,
  orgId: BUYER,
  membership: 'approver',
}
const member: DisputeActor = { role: 'client', userId: MEMBER, orgId: BUYER, membership: 'member' }
const developer: DisputeActor = { role: 'developer', userId: DEV }
const staff: DisputeActor = { role: 'staff', userId: STAFF }
const staff2: DisputeActor = { role: 'staff', userId: STAFF_2 }
const reviewer: DisputeActor = { role: 'reviewer', userId: REVIEWER }
const scout: DisputeActor = { role: 'system', id: 'scout' }

const settings: DisputeSettings = { reviewBusinessDays: 10, holidays: [] }
const approvalSettings: ApprovalSettings = {
  timesheetDeadlineHours: 72,
  minReviewHours: 48,
  warnHoursBefore: [48, 12],
  minNoticeHours: 12,
} as ApprovalSettings

// Monday 1 March 2027.
const engagement = (over: object = {}) => ({
  id: 'eng_1',
  clientOrgId: BUYER,
  developerUserId: DEV,
  type: 'hourly',
  status: 'active',
  rateCents: 6000,
  currency: 'EUR',
  hoursPerWeek: 30,
  startDate: '2027-03-01',
  plannedEndDate: null,
  notAFitAt: null,
  ...over,
})

const common = (over: object = {}) => ({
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
    id: 'ts_1',
    kind: 'timesheet',
    status: 'submitted',
    weekStart: '2027-03-01',
    hours: 20,
    notes: 'Worked on the app.',
    rateCents: 6000,
    amountCents: 120000,
    currency: 'EUR',
    ...common(),
    ...over,
  }) as Timesheet

const milestone = (over: object = {}): Milestone =>
  ({
    id: 'ms_1',
    kind: 'milestone',
    status: 'submitted',
    title: 'First release',
    amountCents: 500000,
    currency: 'EUR',
    acceptance: ['Login works'],
    deliverable: { summary: 'Done.', criteria: [{ criterion: 'Login works', evidence: 'Demo.' }] },
    ...common(),
    ...over,
  }) as Milestone

const approval = { at: '2027-03-06T09:00:00.000Z', by: APPROVER, auto: false }

const noEvidence: EvidenceFacts = { messageIds: [], fileIds: [], commitRefs: [], timesheetIds: [] }
const clear: DeciderFacts = { actorLinkedUserIds: [], actorOrgIds: [], actorLinkedOrgIds: [] }

// Friday 5 March 2027, 15:00 UTC.
const NOW = '2027-03-05T15:00:00.000Z'
const LATER = '2027-03-08T10:00:00.000Z'

/** A mediator as a record holds one, and a reviewer assigned by another staff member. */
const med = (userId: UserId, at = NOW) => ({ userId, at })
const rev = (userId: UserId) => ({ userId, by: STAFF_2, at: LATER })

const ok = <T>(result: { ok: true; value: T } | { ok: false; problems: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.problems)}`)
  return result.value
}
const message = (result: { ok: boolean; problems?: { message: string }[] }) => {
  if (result.ok) throw new Error('expected a refusal')
  return (result.problems ?? [])[0].message
}
const field = (result: { ok: boolean; problems?: { field: string }[] }) => {
  if (result.ok) throw new Error('expected a refusal')
  return (result.problems ?? [])[0].field
}

/** A dispute opened by `by` on `item`, saved with an id. */
function opened(
  item: Timesheet | Milestone = timesheet(),
  by: DisputeActor = client,
  facts: EvidenceFacts = noEvidence,
  now = NOW,
): Dispute {
  const value = ok(
    openDispute(
      item,
      engagement(item.kind === 'milestone' ? { type: 'fixed' } : {}),
      { reason: 'Hours look too high.' },
      facts,
      { actor: by, now },
      settings,
    ),
  )
  return { ...value.dispute, id: 'dsp_1' }
}

/** A dispute a mediator has taken. */
const mediated = (d: Dispute = opened(), now = NOW) =>
  ok(takeMediation(d, clear, { actor: staff, now })).dispute

/** A dispute escalated to stage 2 by its mediator. */
const escalated = (now = LATER) =>
  ok(
    escalate(
      mediated(),
      { reason: 'Needs a technical look.' },
      clear,
      { actor: staff, now },
      settings,
    ),
  ).dispute

/** A dispute at stage 2 with a reviewer. */
const withReviewer = () =>
  ok(
    assignReviewer(
      escalated(),
      { reviewerUserId: REVIEWER },
      { ...clear, reviewerLinkedUserIds: [], reviewerOrgIds: [], reviewerLinkedOrgIds: [] },
      { actor: staff, now: LATER },
    ),
  ).dispute

describe('settings', () => {
  it('accepts sound settings', () => {
    expect(() => checkDisputeSettings(settings)).not.toThrow()
    expect(() =>
      checkDisputeSettings({ reviewBusinessDays: 60, holidays: ['2027-12-25'] }),
    ).not.toThrow()
  })

  it.each([
    ['no object', null],
    ['no review days', { holidays: [] }],
    ['0 review days', { reviewBusinessDays: 0, holidays: [] }],
    ['too many review days', { reviewBusinessDays: 61, holidays: [] }],
    ['a fraction', { reviewBusinessDays: 2.5, holidays: [] }],
    ['a bigint', { reviewBusinessDays: 5n, holidays: [] }],
    ['no holiday list', { reviewBusinessDays: 5 }],
    ['a holiday that is not a day', { reviewBusinessDays: 5, holidays: ['2027-02-30'] }],
    ['a holiday as a time', { reviewBusinessDays: 5, holidays: ['2027-12-25T00:00:00Z'] }],
    ['too many holidays', { reviewBusinessDays: 5, holidays: Array(401).fill('2027-12-25') }],
  ])('throws for %s', (_name, value) => {
    expect(() => checkDisputeSettings(value as never)).toThrow(RangeError)
  })

  it('throws for a bad now everywhere it is read', () => {
    expect(() => assuranceOption(engagement(), client, 'soon', settings)).toThrow(RangeError)
    expect(() => replacementsDue([], '2027-03-05')).toThrow(RangeError)
    expect(() => disputesDue([], 'now')).toThrow(RangeError)
    expect(() =>
      openDispute(
        timesheet(),
        engagement(),
        { reason: 'x' },
        noEvidence,
        { actor: client, now: '' },
        settings,
      ),
    ).toThrow(RangeError)
  })
})

describe('Nx Assurance: the guarantee window', () => {
  it(`closes at the end of the ${GUARANTEE_BUSINESS_DAYS}th business day`, () => {
    // Mon 1 to Fri 12 March: ten business days.
    expect(guaranteeWindow(engagement(), settings)).toEqual({
      opensAt: '2027-03-01T00:00:00.000Z',
      closesAt: '2027-03-13T00:00:00.000Z',
    })
  })

  it('skips holidays, and counts from the next business day after a weekend start', () => {
    expect(guaranteeWindow(engagement(), { ...settings, holidays: ['2027-03-03'] })?.closesAt).toBe(
      '2027-03-16T00:00:00.000Z',
    )
    // Starts on Saturday 6 March: Mon 8 to Fri 19 March.
    expect(guaranteeWindow(engagement({ startDate: '2027-03-06' }), settings)?.closesAt).toBe(
      '2027-03-20T00:00:00.000Z',
    )
  })

  it('has no window for an engagement that does not read', () => {
    expect(guaranteeWindow({ ...engagement(), notAFitAt: undefined }, settings)).toBe(null)
    expect(guaranteeWindow(null, settings)).toBe(null)
  })

  it('shows the option to an owner or approver inside the window only', () => {
    expect(assuranceOption(engagement(), client, NOW, settings)).toEqual({
      visible: true,
      closesAt: '2027-03-13T00:00:00.000Z',
      reason: null,
    })
    expect(assuranceOption(engagement(), client, '2027-03-12T23:59:59Z', settings).visible).toBe(
      true,
    )
    const after = assuranceOption(engagement(), client, '2027-03-13T00:00:00Z', settings)
    expect(after.visible).toBe(false)
    expect(after.reason).toBe(
      'Nx Assurance is for the first 10 business days of an engagement, and they have passed.',
    )
    expect(assuranceOption(engagement(), client, '2027-02-28T23:59:59Z', settings).reason).toBe(
      'The engagement has not started yet.',
    )
  })

  it('does not show it to anyone else, or on an engagement that is not running or flagged', () => {
    const owner: DisputeActor = { ...client, membership: 'owner' } as DisputeActor
    expect(assuranceOption(engagement(), owner, NOW, settings).visible).toBe(true)
    expect(assuranceOption(engagement(), member, NOW, settings).reason).toBe(
      'Only an owner or an approver of the client can do this.',
    )
    expect(
      assuranceOption(engagement(), { ...client, orgId: OTHER_ORG } as DisputeActor, NOW, settings)
        .reason,
    ).toBe('This person does not act for the client on this engagement.')
    expect(
      assuranceOption(engagement(), { ...client, userId: DEV } as DisputeActor, NOW, settings)
        .reason,
    ).toBe('You are the developer on this engagement. Another person at the client decides.')
    for (const actor of [developer, staff, scout]) {
      expect(assuranceOption(engagement(), actor, NOW, settings).visible).toBe(false)
    }
    for (const status of ['proposed', 'completed', 'cancelled']) {
      expect(assuranceOption(engagement({ status }), client, NOW, settings).reason).toBe(
        'Nx Assurance is for an engagement that is running.',
      )
    }
    expect(assuranceOption(engagement({ status: 'paused' }), client, NOW, settings).visible).toBe(
      true,
    )
    expect(
      assuranceOption(engagement({ notAFitAt: '2027-03-04T10:00:00.000Z' }), client, NOW, settings)
        .reason,
    ).toBe('This engagement was flagged as not a fit already.')
    expect(assuranceOption({}, client, NOW, settings)).toEqual({
      visible: false,
      closesAt: null,
      reason: 'The engagement could not be read.',
    })
  })
})

describe('Nx Assurance: flagging not a fit', () => {
  const flag = (
    over: { reason?: unknown; actor?: DisputeActor; now?: string; eng?: object } = {},
  ) =>
    flagNotAFit(
      over.eng ?? engagement(),
      { reason: 'reason' in over ? over.reason : 'Not the skills we need.' },
      { actor: over.actor ?? client, now: over.now ?? NOW },
      settings,
    )

  it('marks the engagement, owes a replacement shortlist in 48 hours, and says nothing private', () => {
    const v = ok(flag())
    expect(v.engagement).toMatchObject({ id: 'eng_1', notAFitAt: NOW })
    expect(v.claim).toStrictEqual({
      engagementId: 'eng_1',
      clientOrgId: BUYER,
      developerUserId: DEV,
      flaggedBy: APPROVER,
      flaggedAt: NOW,
      reason: 'Not the skills we need.',
      replacementDueAt: '2027-03-07T15:00:00.000Z',
      replacement: null,
    })
    expect(v.event).toStrictEqual({
      type: 'assurance.not_a_fit',
      engagementId: 'eng_1',
      clientOrgId: BUYER,
      developerUserId: DEV,
      actorUserId: APPROVER,
    })
  })

  it('stops the approval timer for the engagement from then on', () => {
    const flagged = ok(flag()).engagement
    const warned = timesheet({
      warnings: [
        { at: '2027-03-07T06:05:00.000Z', hoursBefore: 48, forDueAt: '2027-03-11T15:00:00.000Z' },
        { at: '2027-03-08T18:05:00.000Z', hoursBefore: 12, forDueAt: '2027-03-11T15:00:00.000Z' },
      ],
    })
    const auto = autoApprovals(
      [{ item: warned, engagement: flagged }],
      '2027-04-01T00:00:00Z',
      approvalSettings,
    )
    expect(auto.ready).toEqual([])
  })

  it('refuses outside the window, a second time, or without a reason', () => {
    expect(message(flag({ now: '2027-03-13T00:00:00Z' }))).toBe(
      'Nx Assurance is for the first 10 business days of an engagement, and they have passed.',
    )
    expect(message(flag({ eng: engagement({ notAFitAt: NOW }) }))).toBe(
      'This engagement was flagged as not a fit already.',
    )
    for (const reason of [undefined, '', '   ', 5]) {
      expect(message(flag({ reason }))).toBe('Say why it is not a fit.')
    }
    expect(message(flag({ reason: 'x'.repeat(2001) }))).toBe(
      'Keep it to 2000 characters. It has 2001.',
    )
    expect(message(flag({ reason: '\u202eNot a fit\u202c' }))).toBe(
      'Take out the hidden characters: they change how the text reads.',
    )
  })

  it('refuses anyone but an owner or approver of the client, and Scout', () => {
    expect(message(flag({ actor: member }))).toBe(
      'Only an owner or an approver of the client can do this.',
    )
    expect(message(flag({ actor: developer }))).toBe('Only the client can do this.')
    expect(message(flag({ actor: staff }))).toBe('Only the client can do this.')
    expect(message(flag({ actor: scout }))).toBe(
      "Scout and other automated jobs can't do this. A person does.",
    )
    expect(field(flag({ eng: { id: 'eng_1' } }))).toBe('engagement')
  })
})

describe('Nx Assurance: the replacement shortlist', () => {
  const claim = (): AssuranceClaim =>
    ok(flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings)).claim

  it('is recorded by staff, on time or late', () => {
    const onTime = ok(
      recordReplacement(
        claim(),
        { shortlistId: 'sl_9' },
        { actor: staff, now: '2027-03-06T10:00:00Z' },
      ),
    )
    expect(onTime.claim.replacement).toStrictEqual({
      shortlistId: 'sl_9',
      sentBy: STAFF,
      sentAt: '2027-03-06T10:00:00.000Z',
    })
    expect(onTime.event).toMatchObject({ type: 'assurance.replacement_sent', late: false })
    const late = ok(
      recordReplacement(
        claim(),
        { shortlistId: 'sl_9' },
        { actor: staff, now: '2027-03-07T15:00:01Z' },
      ),
    )
    expect(late.event.late).toBe(true)
    // Exactly at the deadline is on time.
    expect(
      ok(
        recordReplacement(
          claim(),
          { shortlistId: 'sl_9' },
          { actor: staff, now: '2027-03-07T15:00:00Z' },
        ),
      ).event.late,
    ).toBe(false)
  })

  it('refuses anyone but staff, a second shortlist, a bad id, or a claim that does not read', () => {
    for (const actor of [client, developer, reviewer]) {
      expect(
        message(recordReplacement(claim(), { shortlistId: 'sl_9' }, { actor, now: LATER })),
      ).toBe('Only NXGP staff can send a replacement shortlist.')
    }
    expect(
      message(recordReplacement(claim(), { shortlistId: 'sl_9' }, { actor: scout, now: LATER })),
    ).toBe("Scout and other automated jobs can't do this. A person does.")
    const sent = ok(
      recordReplacement(claim(), { shortlistId: 'sl_9' }, { actor: staff, now: LATER }),
    ).claim
    expect(
      message(recordReplacement(sent, { shortlistId: 'sl_10' }, { actor: staff, now: LATER })),
    ).toBe('A replacement shortlist was sent already.')
    for (const shortlistId of [undefined, '', 'sl 9', 'sl\n9']) {
      expect(
        message(recordReplacement(claim(), { shortlistId }, { actor: staff, now: LATER })),
      ).toBe('Choose the shortlist that was sent.')
    }
    expect(
      message(
        recordReplacement(
          { ...claim(), replacementDueAt: NOW },
          { shortlistId: 'sl_9' },
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('The claim could not be read.')
    expect(
      message(
        recordReplacement(
          claim(),
          { shortlistId: 'sl_9' },
          { actor: staff, now: '2027-03-05T14:00:00Z' },
        ),
      ),
    ).toBe('The claim is dated after now.')
  })

  it('lists the claims waiting for one, soonest first, overdue marked, and unreadable ones apart', () => {
    const a = claim()
    const b = {
      ...a,
      engagementId: 'eng_2',
      flaggedAt: '2027-03-04T15:00:00.000Z',
      replacementDueAt: '2027-03-06T15:00:00.000Z',
    }
    const sent = ok(
      recordReplacement(
        { ...a, engagementId: 'eng_3' },
        { shortlistId: 'sl_1' },
        { actor: staff, now: LATER },
      ),
    ).claim
    const result = replacementsDue([a, b, sent, { broken: true }], '2027-03-07T00:00:00Z')
    expect(result.due).toEqual([
      { index: 1, engagementId: 'eng_2', dueAt: '2027-03-06T15:00:00.000Z', overdue: true },
      { index: 0, engagementId: 'eng_1', dueAt: '2027-03-07T15:00:00.000Z', overdue: false },
    ])
    expect(result.failures).toEqual([3])
    expect(readClaim(sent)?.replacement?.shortlistId).toBe('sl_1')
    expect(() => replacementsDue(null as never, NOW)).toThrow(RangeError)
  })
})

describe('opening a dispute', () => {
  const open = (
    over: {
      item?: Timesheet | Milestone
      eng?: object
      actor?: DisputeActor
      reason?: unknown
      facts?: unknown
      now?: string
    } = {},
  ) =>
    openDispute(
      over.item ?? timesheet(),
      over.eng ?? engagement(over.item?.kind === 'milestone' ? { type: 'fixed' } : {}),
      { reason: 'reason' in over ? over.reason : 'Hours look too high.' },
      ('facts' in over ? over.facts : noEvidence) as EvidenceFacts,
      { actor: over.actor ?? client, now: over.now ?? NOW },
      settings,
    )

  it('opens one from either side, sets the item disputed, and starts five business days of mediation', () => {
    const v = ok(open())
    expect(v.dispute).toStrictEqual({
      id: null,
      engagementId: 'eng_1',
      itemId: 'ts_1',
      itemKind: 'timesheet',
      clientOrgId: BUYER,
      developerUserId: DEV,
      openedBy: APPROVER,
      openedBySide: 'client',
      openedAt: NOW,
      reason: 'Hours look too high.',
      itemStatusBefore: 'submitted',
      amountCents: 120000,
      currency: 'EUR',
      evidence: [{ kind: 'timesheet', ref: 'ts_1' }],
      evidenceLeftOut: { timesheet: 0, deliverable: 0, message: 0, file: 0, commit: 0 },
      statements: [],
      stage: 'mediation',
      stageStartedAt: NOW,
      // Friday 15:00 plus five business days: the next Friday, 15:00.
      stageDueAt: '2027-03-12T15:00:00.000Z',
      mediators: [],
      escalation: null,
      reviewer: null,
      ruling: null,
    })
    expect(v.item.status).toBe('disputed')
    expect(v.event).toStrictEqual({
      type: 'dispute.opened',
      engagementId: 'eng_1',
      clientOrgId: BUYER,
      developerUserId: DEV,
      itemId: 'ts_1',
      itemKind: 'timesheet',
      side: 'client',
      actorUserId: APPROVER,
    })
    const byDeveloper = ok(
      open({
        item: timesheet({ status: 'queried', response: { at: NOW, by: APPROVER, reason: 'Why?' } }),
        actor: developer,
      }),
    )
    expect(byDeveloper.dispute).toMatchObject({
      openedBy: DEV,
      openedBySide: 'developer',
      itemStatusBefore: 'queried',
    })
  })

  it('pauses auto-approval: approvals reads the disputed item and the timer leaves it alone', () => {
    for (const item of [timesheet(), milestone()]) {
      const disputed = ok(open({ item })).item
      expect(
        disputed.kind === 'milestone' ? readMilestone(disputed) : readTimesheet(disputed),
      ).not.toBe(null)
      const eng = engagement(item.kind === 'milestone' ? { type: 'fixed' } : {})
      const auto = autoApprovals(
        [{ item: disputed, engagement: eng }],
        '2027-05-01T00:00:00Z',
        approvalSettings,
      )
      expect(auto).toEqual({ ready: [], needsPerson: [], failures: [] })
    }
  })

  it('refuses an item of a kind the engagement does not have', () => {
    expect(message(open({ item: milestone(), eng: engagement() }))).toBe(
      'This item is not part of this engagement.',
    )
    expect(message(open({ item: timesheet(), eng: engagement({ type: 'fixed' }) }))).toBe(
      'This item is not part of this engagement.',
    )
  })

  it('counts business days past holidays for the mediation deadline', () => {
    const d = ok(
      openDispute(
        timesheet(),
        engagement(),
        { reason: 'x' },
        noEvidence,
        { actor: client, now: NOW },
        {
          ...settings,
          holidays: ['2027-03-08', '2027-03-09'],
        },
      ),
    ).dispute
    expect(d.stageDueAt).toBe('2027-03-16T15:00:00.000Z')
  })

  it('attaches the item first, then the evidence the server read, once each, up to the limit', () => {
    const d = ok(
      open({
        item: milestone(),
        facts: {
          messageIds: ['m2', 'm1', 'm2'],
          fileIds: ['f1'],
          commitRefs: ['abc123'],
          timesheetIds: ['ts_9'],
        },
      }),
    ).dispute
    // One of each kind in turn, so a long chat can't crowd out the rest.
    expect(d.evidence).toEqual([
      { kind: 'deliverable', ref: 'ms_1' },
      { kind: 'message', ref: 'm2' },
      { kind: 'file', ref: 'f1' },
      { kind: 'commit', ref: 'abc123' },
      { kind: 'timesheet', ref: 'ts_9' },
      { kind: 'message', ref: 'm1' },
    ])
    const many = Array.from({ length: MAX_EVIDENCE + 20 }, (_, i) => `m${i}`)
    const capped = ok(open({ facts: { ...noEvidence, messageIds: many } })).dispute
    expect(capped.evidence).toHaveLength(MAX_EVIDENCE)
    expect(capped.evidence[0]).toEqual({ kind: 'timesheet', ref: 'ts_1' })
    expect(capped.evidenceLeftOut).toEqual({
      ...{ timesheet: 0, deliverable: 0, message: 0, file: 0, commit: 0 },
      message: 21,
    })
    // With many messages, the single file, commit and other timesheet are still attached.
    const mixed = ok(
      open({
        facts: { messageIds: many, fileIds: ['f1'], commitRefs: ['c1'], timesheetIds: ['ts_9'] },
      }),
    ).dispute
    expect(mixed.evidence).toHaveLength(MAX_EVIDENCE)
    expect(mixed.evidence.filter((e) => e.kind !== 'message')).toEqual([
      { kind: 'timesheet', ref: 'ts_1' },
      { kind: 'file', ref: 'f1' },
      { kind: 'commit', ref: 'c1' },
      { kind: 'timesheet', ref: 'ts_9' },
    ])
    expect(mixed.evidenceLeftOut).toEqual({
      ...{ timesheet: 0, deliverable: 0, message: 0, file: 0, commit: 0 },
      message: 24,
    })
  })

  it('refuses evidence lists that were not read, or that hold a bad id', () => {
    for (const facts of [
      null,
      { ...noEvidence, messageIds: undefined },
      { ...noEvidence, fileIds: null },
      { ...noEvidence, commitRefs: 'abc' },
      { ...noEvidence, timesheetIds: [5] },
      { ...noEvidence, messageIds: ['m 1'] },
      { ...noEvidence, messageIds: ['m\u200b1'] },
    ]) {
      expect(message(open({ facts }))).toBe('The evidence for this dispute could not be read.')
    }
  })

  it('refuses anyone but the developer, or an owner or approver of the client', () => {
    expect(message(open({ actor: member }))).toBe(
      'Only an owner or an approver of the client can do this.',
    )
    expect(message(open({ actor: { role: 'developer', userId: usr(11) } }))).toBe(
      'You are not the developer on this engagement.',
    )
    expect(message(open({ actor: { ...client, orgId: OTHER_ORG } as DisputeActor }))).toBe(
      'This person does not act for the client on this engagement.',
    )
    expect(message(open({ actor: staff }))).toBe(
      'Only the client or the developer on this engagement can do this. Staff mediate.',
    )
    expect(message(open({ actor: reviewer }))).toBe(
      'Only the client or the developer on this engagement can do this. Staff mediate.',
    )
    expect(message(open({ actor: scout }))).toBe(
      "Scout and other automated jobs can't do this. A person does.",
    )
  })

  it('refuses an item that is not disputable, or not part of the engagement', () => {
    const paid = { at: '2027-03-07T09:00:00.000Z', by: STAFF, reference: null }
    expect(message(open({ item: timesheet({ status: 'disputed' }) }))).toBe(
      'This is disputed already.',
    )
    expect(message(open({ item: timesheet({ status: 'approved', approval, payout: paid }) }))).toBe(
      'This was paid already. Staff handle a refund outside a dispute.',
    )
    expect(message(open({ item: milestone({ status: 'released', approval }) }))).toBe(
      'This was released already. Staff handle a refund outside a dispute.',
    )
    expect(
      message(
        open({
          item: milestone({
            status: 'funded',
            deliverable: null,
            submittedAt: null,
            submittedBy: null,
          }),
        }),
      ),
    ).toBe('Nothing was submitted to dispute yet.')
    expect(message(open({ item: timesheet({ engagementId: 'eng_2' }) }))).toBe(
      'This item is not part of this engagement.',
    )
    expect(message(open({ eng: engagement({ currency: 'USD' }) }))).toBe(
      'This item is not part of this engagement.',
    )
    expect(message(open({ item: { kind: 'timesheet' } as Timesheet }))).toBe(
      'The item could not be read.',
    )
    expect(message(open({ eng: { id: 'eng_1' } }))).toBe('The engagement could not be read.')
    expect(message(open({ now: '2027-03-05T14:54:59Z' }))).toBe(
      'This was submitted after now, so it can not be disputed yet.',
    )
    // Within five minutes, as approvals allows for two server clocks.
    expect(open({ now: '2027-03-05T14:55:00Z' }).ok).toBe(true)
    // An approved item that is not paid yet can be disputed.
    expect(
      ok(open({ item: milestone({ status: 'approved', approval }) })).dispute.itemStatusBefore,
    ).toBe('approved')
  })

  it('needs a reason with nothing hidden in it, and never puts it in the event', () => {
    expect(message(open({ reason: '  ' }))).toBe('Say what the dispute is about.')
    for (const reason of [
      '\u202edrow siht',
      'a\u200bb',
      '\u{e0041}tag',
      'one\u2028two',
      'a\u0007b',
    ]) {
      expect(message(open({ reason }))).toBe(
        'Take out the hidden characters: they change how the text reads.',
      )
    }
    const v = ok(open({ reason: 'Line one\r\nLine two\rthree' }))
    expect(v.dispute.reason).toBe('Line one\nLine two\nthree')
    expect(JSON.stringify(v.event)).not.toContain('Line')
  })
})

describe('statements', () => {
  it('lets each side add one, an owner or approver for the client', () => {
    const d = ok(
      addStatement(opened(), { text: 'We agreed 15 hours.' }, { actor: client, now: LATER }),
    ).dispute
    const both = ok(addStatement(d, { text: 'The scope grew.' }, { actor: developer, now: LATER }))
    expect(both.dispute.statements).toStrictEqual([
      { side: 'client', by: APPROVER, at: '2027-03-08T10:00:00.000Z', text: 'We agreed 15 hours.' },
      { side: 'developer', by: DEV, at: '2027-03-08T10:00:00.000Z', text: 'The scope grew.' },
    ])
    expect(both.event).toStrictEqual({
      type: 'dispute.statement_added',
      engagementId: 'eng_1',
      clientOrgId: BUYER,
      developerUserId: DEV,
      disputeId: 'dsp_1',
      itemId: 'ts_1',
      itemKind: 'timesheet',
      side: 'developer',
      actorUserId: DEV,
    })
  })

  it('refuses others, an empty statement, too many, and an unsaved or ruled dispute', () => {
    expect(message(addStatement(opened(), { text: 'x' }, { actor: member, now: LATER }))).toBe(
      'Only an owner or an approver of the client can do this.',
    )
    for (const actor of [staff, reviewer, { role: 'developer', userId: usr(11) } as DisputeActor]) {
      expect(message(addStatement(opened(), { text: 'x' }, { actor, now: LATER }))).toBe(
        'Only the client or the developer in this dispute can do this.',
      )
    }
    expect(message(addStatement(opened(), { text: 'x' }, { actor: scout, now: LATER }))).toBe(
      "Scout and other automated jobs can't do this. A person does.",
    )
    expect(message(addStatement(opened(), { text: ' ' }, { actor: client, now: LATER }))).toBe(
      'Write your statement.',
    )
    let d = opened()
    for (let i = 0; i < MAX_STATEMENTS_PER_SIDE; i++) {
      d = ok(addStatement(d, { text: `point ${i}` }, { actor: client, now: LATER })).dispute
    }
    expect(message(addStatement(d, { text: 'one more' }, { actor: client, now: LATER }))).toBe(
      'Each side can add up to 20 statements.',
    )
    // The other side still can.
    ok(addStatement(d, { text: 'reply' }, { actor: developer, now: LATER }))
    expect(
      message(
        addStatement({ ...opened(), id: null }, { text: 'x' }, { actor: client, now: LATER }),
      ),
    ).toBe('Save the dispute before acting on it.')
    const ruled = ok(
      recordRuling(mediated(), { outcome: 'approve', reason: 'Fine.' }, clear, {
        actor: staff,
        now: LATER,
      }),
    ).dispute
    expect(message(addStatement(ruled, { text: 'x' }, { actor: client, now: LATER }))).toBe(
      'This dispute has a ruling already.',
    )
    expect(
      message(
        addStatement(opened(), { text: 'x' }, { actor: client, now: '2027-03-05T14:00:00Z' }),
      ),
    ).toBe('The dispute is dated after now.')
  })
})

describe('stage 1: mediation', () => {
  it('lets a staff member with no tie take it, and keeps each who did', () => {
    const one = ok(takeMediation(opened(), clear, { actor: staff, now: LATER }))
    expect(one.dispute.mediators).toEqual([{ userId: STAFF, at: LATER }])
    expect(one.event.type).toBe('dispute.mediation_taken')
    const two = ok(takeMediation(one.dispute, clear, { actor: staff2, now: LATER })).dispute
    expect(two.mediators.map((m) => m.userId)).toEqual([STAFF, STAFF_2])
    expect(message(takeMediation(two, clear, { actor: staff, now: LATER }))).toBe(
      'You are mediating this already.',
    )
  })

  it('keeps out staff tied to a side, and anyone without the facts', () => {
    expect(
      message(
        takeMediation(
          opened(),
          { actorLinkedUserIds: [DEV], actorOrgIds: [], actorLinkedOrgIds: [] },
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('Your account is linked to a side of this dispute. Another person decides.')
    expect(
      message(
        takeMediation(
          opened(),
          { actorLinkedUserIds: [APPROVER], actorOrgIds: [], actorLinkedOrgIds: [] },
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('Your account is linked to a side of this dispute. Another person decides.')
    expect(
      message(
        takeMediation(
          opened(),
          { actorLinkedUserIds: [], actorOrgIds: [BUYER], actorLinkedOrgIds: [] },
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('You belong to the client in this dispute. Another person decides.')
    expect(
      message(
        takeMediation(opened(), clear, { actor: { role: 'staff', userId: DEV }, now: LATER }),
      ),
    ).toBe('This dispute is about work you are part of. Another person decides.')
    for (const facts of [
      undefined,
      null,
      { actorLinkedUserIds: [] },
      { actorLinkedUserIds: ['x'], actorOrgIds: [], actorLinkedOrgIds: [] },
      { actorLinkedUserIds: [], actorOrgIds: [usr(1)], actorLinkedOrgIds: [] },
    ]) {
      expect(message(takeMediation(opened(), facts as never, { actor: staff, now: LATER }))).toBe(
        'Who you are linked to could not be read, so nobody decides yet.',
      )
    }
    for (const actor of [client, developer, reviewer]) {
      expect(message(takeMediation(opened(), clear, { actor, now: LATER }))).toBe(
        'Only NXGP staff can do this.',
      )
    }
    expect(message(takeMediation(opened(), clear, { actor: scout, now: LATER }))).toBe(
      "Scout and other automated jobs can't do this. A person does.",
    )
    expect(message(takeMediation(escalated(), clear, { actor: staff2, now: LATER }))).toBe(
      'This dispute is with the reviewer now.',
    )
  })

  it('keeps out staff who gave a statement in it', () => {
    // A staff member who is also the client's approver gave a statement as the client.
    const d = ok(addStatement(opened(), { text: 'x' }, { actor: client, now: LATER })).dispute
    expect(
      message(takeMediation(d, clear, { actor: { role: 'staff', userId: APPROVER }, now: LATER })),
    ).toBe('This dispute is about work you are part of. Another person decides.')
  })

  it('escalates to stage 2 by a mediator, with a reason, and the reviewer gets the set business days', () => {
    const v = ok(
      escalate(
        mediated(),
        { reason: 'Needs a technical look.' },
        clear,
        { actor: staff, now: LATER },
        settings,
      ),
    )
    expect(v.dispute).toMatchObject({
      stage: 'review',
      stageStartedAt: '2027-03-08T10:00:00.000Z',
      // Monday 8 March plus ten business days: Monday 22 March.
      stageDueAt: '2027-03-22T10:00:00.000Z',
      escalation: { by: STAFF, at: '2027-03-08T10:00:00.000Z', reason: 'Needs a technical look.' },
    })
    expect(v.event).toMatchObject({ type: 'dispute.escalated', stage: 'review' })
    expect(JSON.stringify(v.event)).not.toContain('technical')
    const shorter = ok(
      escalate(
        mediated(),
        { reason: 'x' },
        clear,
        { actor: staff, now: LATER },
        { ...settings, reviewBusinessDays: 3 },
      ),
    )
    expect(shorter.dispute.stageDueAt).toBe('2027-03-11T10:00:00.000Z')
  })

  it('refuses to escalate without taking the mediation, twice, or without a reason', () => {
    expect(
      message(escalate(opened(), { reason: 'x' }, clear, { actor: staff, now: LATER }, settings)),
    ).toBe('Take the mediation before passing it on.')
    expect(
      message(
        escalate(escalated(), { reason: 'x' }, clear, { actor: staff, now: LATER }, settings),
      ),
    ).toBe('This dispute is with the reviewer already.')
    expect(
      message(escalate(mediated(), { reason: '' }, clear, { actor: staff, now: LATER }, settings)),
    ).toBe('Say why it needs a reviewer.')
  })
})

describe('stage 2: the independent reviewer', () => {
  const assign = (d: Dispute, who: unknown, facts: object = {}) =>
    assignReviewer(
      d,
      { reviewerUserId: who },
      {
        ...clear,
        reviewerLinkedUserIds: [],
        reviewerOrgIds: [],
        reviewerLinkedOrgIds: [],
        ...facts,
      },
      { actor: staff, now: LATER },
    )

  it('is assigned by staff, and can be replaced before a ruling', () => {
    const v = ok(assign(escalated(), REVIEWER))
    expect(v.dispute.reviewer).toEqual({ userId: REVIEWER, by: STAFF, at: LATER })
    expect(v.event.type).toBe('dispute.reviewer_assigned')
    expect(ok(assign(v.dispute, usr(41))).dispute.reviewer?.userId).toBe(usr(41))
    expect(message(assign(v.dispute, REVIEWER))).toBe('This reviewer is assigned already.')
  })

  it('is never a mediator, a side, linked to a side, or at the client', () => {
    expect(message(assign(escalated(), STAFF))).toBe(
      'This person mediated the dispute, so they are not independent.',
    )
    expect(message(assign(escalated(), DEV))).toBe(
      'This dispute is about work they are part of. Another person decides.',
    )
    expect(message(assign(escalated(), REVIEWER, { reviewerLinkedUserIds: [DEV] }))).toBe(
      'Their account is linked to a side of this dispute. Another person decides.',
    )
    expect(message(assign(escalated(), REVIEWER, { reviewerOrgIds: [BUYER] }))).toBe(
      'They belong to the client in this dispute. Another person decides.',
    )
    expect(message(assign(escalated(), REVIEWER, { reviewerOrgIds: undefined }))).toBe(
      'Who this person is linked to could not be read, so nobody decides yet.',
    )
    expect(message(assign(escalated(), 'someone'))).toBe('Choose the reviewer.')
    expect(message(assign(mediated(), REVIEWER))).toBe('A reviewer comes in at stage 2.')
  })
})

describe('the ruling', () => {
  const rule = (
    d: Dispute,
    input: object,
    actor: DisputeActor = staff,
    facts: DeciderFacts = clear,
  ) =>
    recordRuling(d, { reason: 'Hours match the commits.', ...input } as never, facts, {
      actor,
      now: LATER,
    })

  it('is recorded by a mediator at stage 1 with the amount each outcome pays', () => {
    const approve = ok(rule(mediated(), { outcome: 'approve' }))
    expect(approve.dispute.ruling).toStrictEqual({
      outcome: 'approve',
      approvedAmountCents: 120000,
      reason: 'Hours match the commits.',
      by: STAFF,
      at: '2027-03-08T10:00:00.000Z',
      stage: 'mediation',
    })
    expect(approve.event).toStrictEqual({
      type: 'dispute.ruled',
      engagementId: 'eng_1',
      clientOrgId: BUYER,
      developerUserId: DEV,
      disputeId: 'dsp_1',
      itemId: 'ts_1',
      itemKind: 'timesheet',
      stage: 'mediation',
      outcome: 'approve',
      approvedAmountCents: 120000,
      currency: 'EUR',
      actorUserId: STAFF,
    })
    expect(JSON.stringify(approve.event)).not.toContain('commits')
    expect(ok(rule(mediated(), { outcome: 'reject' })).dispute.ruling.approvedAmountCents).toBe(0)
    expect(
      ok(rule(mediated(), { outcome: 'partial_approval', approvedAmountCents: 90000 })).dispute
        .ruling,
    ).toMatchObject({
      outcome: 'partial_approval',
      approvedAmountCents: 90000,
    })
  })

  it('refuses an amount that does not fit the outcome', () => {
    for (const approvedAmountCents of [undefined, 0, 120000, -1, 1.5, 120001, '90000']) {
      expect(field(rule(mediated(), { outcome: 'partial_approval', approvedAmountCents }))).toBe(
        'amount',
      )
    }
    expect(message(rule(mediated(), { outcome: 'approve', approvedAmountCents: 5 }))).toBe(
      'An approval pays all of it and a rejection none: leave the amount out.',
    )
    expect(message(rule(mediated(), { outcome: 'reject', approvedAmountCents: 5 }))).toBe(
      'An approval pays all of it and a rejection none: leave the amount out.',
    )
    // The amount that matches is fine to send.
    ok(rule(mediated(), { outcome: 'approve', approvedAmountCents: 120000 }))
    ok(rule(mediated(), { outcome: 'reject', approvedAmountCents: 0 }))
    expect(message(rule(mediated(), { outcome: 'release' }))).toBe(
      'Choose approve, partial approval or reject.',
    )
    expect(message(rule(mediated(), { outcome: 'approve', reason: '' }))).toBe(
      'Say why, for both sides.',
    )
  })

  it('is never recorded by Scout, by staff who did not take the mediation, or by someone tied', () => {
    expect(message(rule(mediated(), { outcome: 'approve' }, scout))).toBe(
      'Scout drafts a summary. A person rules.',
    )
    expect(message(rule(mediated(), { outcome: 'approve' }, staff2))).toBe(
      'Take the mediation before ruling on it.',
    )
    expect(
      message(
        rule(mediated(), { outcome: 'approve' }, staff, {
          actorLinkedUserIds: [DEV],
          actorOrgIds: [],
          actorLinkedOrgIds: [],
        }),
      ),
    ).toBe('Your account is linked to a side of this dispute. Another person decides.')
    for (const actor of [client, developer, reviewer]) {
      expect(message(rule(mediated(), { outcome: 'approve' }, actor))).toBe(
        'Only NXGP staff can do this.',
      )
    }
  })

  it('at stage 2, is recorded only by the assigned reviewer', () => {
    const d = withReviewer()
    expect(message(rule(d, { outcome: 'approve' }, staff))).toBe(
      'At stage 2 only the assigned reviewer rules.',
    )
    expect(message(rule(d, { outcome: 'approve' }, { role: 'reviewer', userId: usr(41) }))).toBe(
      'You are not the reviewer assigned to this dispute.',
    )
    expect(message(rule(escalated(), { outcome: 'approve' }, reviewer))).toBe(
      'You are not the reviewer assigned to this dispute.',
    )
    expect(
      message(
        rule(d, { outcome: 'approve' }, reviewer, {
          actorLinkedUserIds: [],
          actorOrgIds: [BUYER],
          actorLinkedOrgIds: [],
        }),
      ),
    ).toBe('You belong to the client in this dispute. Another person decides.')
    const v = ok(rule(d, { outcome: 'partial_approval', approvedAmountCents: 60000 }, reviewer))
    expect(v.dispute.ruling).toMatchObject({
      by: REVIEWER,
      stage: 'review',
      approvedAmountCents: 60000,
    })
    expect(message(rule(v.dispute, { outcome: 'reject' }, reviewer))).toBe(
      'This dispute has a ruling already.',
    )
  })
})

describe('what each side sees, and the case file', () => {
  const ruled = () =>
    ok(
      recordRuling(
        mediated(),
        {
          outcome: 'partial_approval',
          approvedAmountCents: 90000,
          reason: 'Some hours were not agreed.',
        },
        clear,
        { actor: staff, now: LATER },
      ),
    ).dispute

  it('tells both sides the same outcome and reason, and anyone at the client can read it', () => {
    const views = [client, developer, member].map((actor) => ok(disputeNotice(ruled(), actor)))
    expect(views[0]).toStrictEqual({
      stage: 'mediation',
      status: 'ruled',
      openedAt: NOW,
      openedBySide: 'client',
      dueAt: null,
      ruling: {
        outcome: 'partial_approval',
        approvedAmountCents: 90000,
        currency: 'EUR',
        reason: 'Some hours were not agreed.',
        at: '2027-03-08T10:00:00.000Z',
      },
    })
    expect(views[1]).toStrictEqual(views[0])
    expect(views[2]).toStrictEqual(views[0])
    expect(JSON.stringify(views[0])).not.toContain(STAFF)
    expect(ok(disputeNotice(opened(), developer))).toMatchObject({
      status: 'open',
      dueAt: '2027-03-12T15:00:00.000Z',
      ruling: null,
    })
  })

  it('shows the notice to nobody else', () => {
    for (const actor of [
      staff,
      reviewer,
      { role: 'developer', userId: usr(11) } as DisputeActor,
      { ...client, orgId: OTHER_ORG } as DisputeActor,
    ]) {
      expect(message(disputeNotice(ruled(), actor))).toBe(
        'Only the client or the developer in this dispute can see this.',
      )
    }
    expect(message(disputeNotice({}, client))).toBe('The dispute could not be read.')
  })

  it('gives staff all the evidence, the statements and the timeline in one view', () => {
    let d = opened(milestone(), developer, {
      messageIds: ['m1', 'm2'],
      fileIds: ['f1'],
      commitRefs: [],
      timesheetIds: [],
    })
    d = ok(
      addStatement(
        d,
        { text: 'Delivered all.' },
        { actor: developer, now: '2027-03-06T08:00:00Z' },
      ),
    ).dispute
    d = ok(
      addStatement(d, { text: 'Login fails.' }, { actor: client, now: '2027-03-06T09:00:00Z' }),
    ).dispute
    const file = ok(caseFile(d, clear, { actor: staff, now: '2027-03-13T00:00:00Z' }))
    expect(file.evidence).toEqual({
      timesheet: [],
      deliverable: ['ms_1'],
      message: ['m1', 'm2'],
      file: ['f1'],
      commit: [],
    })
    expect(file.statements.client.map((s) => s.text)).toEqual(['Login fails.'])
    expect(file.statements.developer.map((s) => s.text)).toEqual(['Delivered all.'])
    expect(file.timeline.map((t) => t.what)).toEqual(['opened', 'statement', 'statement'])
    expect(file.timeline.map((t) => t.side)).toEqual(['developer', 'developer', 'client'])
    expect(file.overdue).toBe(true)
    expect(ok(caseFile(d, clear, { actor: staff, now: LATER })).overdue).toBe(false)
  })

  it('shows the case file to the assigned reviewer, and to nobody tied or outside', () => {
    ok(caseFile(withReviewer(), clear, { actor: reviewer, now: LATER }))
    expect(message(caseFile(escalated(), clear, { actor: reviewer, now: LATER }))).toBe(
      'Only NXGP staff and the assigned reviewer can see the case file.',
    )
    for (const actor of [client, developer]) {
      expect(message(caseFile(opened(), clear, { actor, now: LATER }))).toBe(
        'Only NXGP staff and the assigned reviewer can see the case file.',
      )
    }
    expect(message(caseFile(opened(), clear, { actor: scout, now: LATER }))).toBe(
      "Scout and other automated jobs can't do this. A person does.",
    )
    expect(
      message(
        caseFile(
          opened(),
          { actorLinkedUserIds: [], actorOrgIds: [BUYER], actorLinkedOrgIds: [] },
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('You belong to the client in this dispute. Another person decides.')
  })

  it('passes the ruling to finance with what is paid', () => {
    expect(ok(rulingForFinance(ruled()))).toStrictEqual({
      disputeId: 'dsp_1',
      engagementId: 'eng_1',
      itemId: 'ts_1',
      itemKind: 'timesheet',
      outcome: 'partial_approval',
      approvedAmountCents: 90000,
      itemAmountCents: 120000,
      currency: 'EUR',
      ruledAt: '2027-03-08T10:00:00.000Z',
    })
    expect(message(rulingForFinance(opened()))).toBe('This dispute has no ruling yet.')
  })
})

describe('the queue and the tier review', () => {
  it('lists open disputes by deadline, overdue marked, ruled ones out and unreadable ones apart', () => {
    const a = opened()
    const b = {
      ...opened(),
      id: 'dsp_2',
      engagementId: 'eng_2',
      openedAt: '2027-03-01T09:00:00.000Z',
      stageStartedAt: '2027-03-01T09:00:00.000Z',
      stageDueAt: '2027-03-08T09:00:00.000Z',
    }
    const ruled = {
      ...ok(
        recordRuling(mediated(), { outcome: 'approve', reason: 'ok' }, clear, {
          actor: staff,
          now: LATER,
        }),
      ).dispute,
      id: 'dsp_3',
      engagementId: 'eng_3',
    }
    const result = disputesDue([a, b, ruled, { nope: 1 }], LATER)
    expect(result.due).toEqual([
      {
        index: 1,
        disputeId: 'dsp_2',
        stage: 'mediation',
        dueAt: '2027-03-08T09:00:00.000Z',
        overdue: true,
      },
      {
        index: 0,
        disputeId: 'dsp_1',
        stage: 'mediation',
        dueAt: '2027-03-12T15:00:00.000Z',
        overdue: false,
      },
    ])
    expect(result.failures).toEqual([3])
  })

  // Each ruling is on an item of its own: an item is disputed once.
  const ruling = (id: string, outcome: string, amount?: number) => {
    const item = timesheet({ id: `ts_${id}` })
    const d = mediated({ ...opened(item), id })
    return ok(
      recordRuling(d, { outcome, approvedAmountCents: amount, reason: 'r' } as never, clear, {
        actor: staff,
        now: LATER,
      }),
    ).dispute
  }

  it('counts rulings other than a full approval against the developer, once each', () => {
    const b = ruling('dsp_b', 'reject')
    const list = [
      ruling('dsp_a', 'approve'),
      b,
      ruling('dsp_c', 'partial_approval', 1000),
      b,
      { ...opened(timesheet({ id: 'ts_d' })), id: 'dsp_d' },
    ]
    expect(ok(upheldDisputeIds(list, DEV))).toEqual(['dsp_b', 'dsp_c'])
    expect(ok(upheldDisputeIds(list, usr(12)))).toEqual([])
    expect(message(upheldDisputeIds([...list, { broken: true }], DEV))).toBe(
      'A dispute could not be read.',
    )
    expect(message(upheldDisputeIds([{ ...opened(), id: null }], DEV))).toBe(
      'A dispute could not be read.',
    )
    expect(message(upheldDisputeIds(null as never, DEV))).toBe('The disputes could not be read.')
    expect(message(upheldDisputeIds([], 'x' as UserId))).toBe(
      'Whose disputes these are is unknown.',
    )
  })

  it('refuses one id with two different rulings, and two disputes about one item', () => {
    const approved = ruling('dsp_x', 'approve')
    const rejected = { ...ruling('dsp_x', 'reject') }
    expect(message(upheldDisputeIds([approved, rejected], DEV))).toBe(
      'Two disputes share an id but differ.',
    )
    const first = ruling('dsp_1', 'reject')
    const second = { ...first, id: 'dsp_2' }
    expect(message(upheldDisputeIds([first, second], DEV))).toBe(
      'Two disputes are about the same item.',
    )
  })
})

describe('reading a dispute', () => {
  it('reads one that holds together', () => {
    expect(readDispute(opened())).toStrictEqual(opened())
    expect(readDispute(withReviewer())).not.toBe(null)
  })

  it.each([
    ['not a record', () => null],
    ['a bad id', () => ({ ...opened(), id: 'a b' })],
    ['a bad item kind', () => ({ ...opened(), itemKind: 'invoice' })],
    ['a side that does not match the opener', () => ({ ...opened(), openedBySide: 'developer' })],
    ['an empty reason', () => ({ ...opened(), reason: '' })],
    ['no amount', () => ({ ...opened(), amountCents: 0 })],
    ['a lower-case currency', () => ({ ...opened(), currency: 'eur' })],
    [
      'evidence without the item',
      () => ({ ...opened(), evidence: [{ kind: 'message', ref: 'm1' }] }),
    ],
    [
      'evidence twice',
      () => ({
        ...opened(),
        evidence: [
          { kind: 'timesheet', ref: 'ts_1' },
          { kind: 'timesheet', ref: 'ts_1' },
        ],
      }),
    ],
    [
      'a bad evidence kind',
      () => ({
        ...opened(),
        evidence: [
          { kind: 'timesheet', ref: 'ts_1' },
          { kind: 'email', ref: 'e' },
        ],
      }),
    ],
    ['evidence left out as a number', () => ({ ...opened(), evidenceLeftOut: 0 })],
    [
      'evidence left out as a fraction',
      () => ({ ...opened(), evidenceLeftOut: { ...opened().evidenceLeftOut, file: 0.5 } }),
    ],
    [
      'evidence left out with a kind missing',
      () => ({
        ...opened(),
        evidenceLeftOut: { timesheet: 0, deliverable: 0, message: 0, file: 0 },
      }),
    ],
    [
      'a statement before it opened',
      () => ({
        ...opened(),
        statements: [{ side: 'client', by: APPROVER, at: '2027-03-01T00:00:00Z', text: 'x' }],
      }),
    ],
    ['a bad stage', () => ({ ...opened(), stage: 'appeal' })],
    ['a deadline before its stage', () => ({ ...opened(), stageDueAt: NOW })],
    ['stage 2 without an escalation', () => ({ ...opened(), stage: 'review' })],
    [
      'an escalation at stage 1',
      () => ({
        ...opened(),
        escalation: { by: STAFF, at: LATER, reason: 'x' },
        mediators: [med(STAFF)],
      }),
    ],
    [
      'an escalation by someone who did not mediate',
      () => ({ ...escalated(), mediators: [med(STAFF_2)] }),
    ],
    ['a reviewer at stage 1', () => ({ ...opened(), reviewer: rev(REVIEWER) })],
    ['a mediator twice', () => ({ ...opened(), mediators: [med(STAFF), med(STAFF)] })],
    [
      'a ruling by someone who did not mediate',
      () => ({
        ...opened(),
        ruling: {
          outcome: 'approve',
          approvedAmountCents: 120000,
          reason: 'r',
          by: STAFF,
          at: LATER,
          stage: 'mediation',
        },
      }),
    ],
    [
      'a ruling whose amount does not fit',
      () => ({
        ...mediated(),
        ruling: {
          outcome: 'approve',
          approvedAmountCents: 1,
          reason: 'r',
          by: STAFF,
          at: LATER,
          stage: 'mediation',
        },
      }),
    ],
    [
      'a ruling from another stage',
      () => ({
        ...mediated(),
        ruling: {
          outcome: 'reject',
          approvedAmountCents: 0,
          reason: 'r',
          by: STAFF,
          at: LATER,
          stage: 'review',
        },
      }),
    ],
  ])('refuses %s', (_name, make) => {
    expect(readDispute(make())).toBe(null)
  })
})

describe('Scout', () => {
  it('outlines both sides, citing the reason, each statement and the evidence, quoting nobody', () => {
    let d = opened(milestone(), client, {
      messageIds: ['m1', 'm2'],
      fileIds: [],
      commitRefs: ['c1'],
      timesheetIds: [],
    })
    d = ok(
      addStatement(d, { text: 'Secret detail here.' }, { actor: developer, now: LATER }),
    ).dispute
    const draft = draftDisputeSummary(d)
    expect(draft).toStrictEqual({
      label: SCOUT_LABEL,
      notARuling: true,
      text:
        'A dispute about a milestone of 5000.00 EUR, opened by the client on 2027-03-05. ' +
        'It is at stage 1, staff mediation. ' +
        "The client's side: the reason it was opened [reason]. " +
        "The developer's side: 1 statement [statement-1]. " +
        'Evidence: 1 deliverable, 2 Workroom messages, 1 commit. A person rules.',
      sources: [
        { kind: 'reason', ref: 'reason' },
        { kind: 'statement', ref: 'statement-1' },
        { kind: 'deliverable', ref: 'ms_1' },
        { kind: 'message', ref: 'm1' },
        { kind: 'commit', ref: 'c1' },
        { kind: 'message', ref: 'm2' },
      ],
    })
    expect(draft.text).not.toContain('Secret')
    expect(draft.text).not.toContain('Hours look')
  })

  it('drafts a plain note for a dispute that does not read', () => {
    expect(draftDisputeSummary({})).toStrictEqual({
      label: SCOUT_LABEL,
      notARuling: true,
      text: 'This dispute could not be read. A person decides what happens next.',
      sources: [],
    })
  })
})

describe('what the review found', () => {
  const tied = (over: Partial<DeciderFacts>): DeciderFacts => ({ ...clear, ...over })

  it('keeps out staff linked to anyone who spoke in the dispute, or to anyone at the client', () => {
    // The developer opened it; a client owner then gave a statement.
    const owner: DisputeActor = {
      role: 'client',
      userId: usr(22),
      orgId: BUYER,
      membership: 'owner',
    }
    let d = opened(timesheet(), developer)
    d = ok(
      addStatement(d, { text: 'We did not agree this.' }, { actor: owner, now: LATER }),
    ).dispute
    const linkedToOwner = tied({ actorLinkedUserIds: [usr(22)] })
    const refusedTie = 'Your account is linked to a side of this dispute. Another person decides.'
    expect(message(takeMediation(d, linkedToOwner, { actor: staff, now: LATER }))).toBe(refusedTie)
    expect(message(caseFile(d, linkedToOwner, { actor: staff, now: LATER }))).toBe(refusedTie)
    const taken = ok(takeMediation(d, clear, { actor: staff, now: LATER })).dispute
    expect(
      message(
        recordRuling(taken, { outcome: 'reject', reason: 'r' }, linkedToOwner, {
          actor: staff,
          now: LATER,
        }),
      ),
    ).toBe(refusedTie)
    // Linked to someone else at the client, who never spoke: the server passes their organization.
    const linkedToClient = tied({ actorLinkedUserIds: [usr(23)], actorLinkedOrgIds: [BUYER] })
    expect(message(takeMediation(opened(), linkedToClient, { actor: staff, now: LATER }))).toBe(
      refusedTie,
    )
    expect(
      message(
        takeMediation(opened(), { actorLinkedUserIds: [], actorOrgIds: [] } as never, {
          actor: staff,
          now: LATER,
        }),
      ),
    ).toBe('Who you are linked to could not be read, so nobody decides yet.')
  })

  it('keeps out a reviewer linked to anyone at the client', () => {
    expect(
      message(
        assignReviewer(
          escalated(),
          { reviewerUserId: REVIEWER },
          {
            ...clear,
            reviewerLinkedUserIds: [],
            reviewerOrgIds: [],
            reviewerLinkedOrgIds: [BUYER],
          },
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('Their account is linked to a side of this dispute. Another person decides.')
  })

  it('refuses a dispute on an invoiced item, so a ruling never leaves a bill finance cannot see', () => {
    const invoiced = timesheet({
      status: 'approved',
      approval,
      invoice: { at: '2027-03-06T10:00:00.000Z', by: STAFF, reference: 'INV 1' },
    })
    expect(
      message(
        openDispute(
          invoiced,
          engagement(),
          { reason: 'x' },
          noEvidence,
          { actor: client, now: NOW },
          settings,
        ),
      ),
    ).toBe('This was invoiced already. Staff handle a credit outside a dispute.')
  })

  it('refuses a dispute on a proposed engagement', () => {
    expect(
      message(
        openDispute(
          timesheet(),
          engagement({ status: 'proposed' }),
          { reason: 'x' },
          noEvidence,
          { actor: client, now: NOW },
          settings,
        ),
      ),
    ).toBe('Nothing was agreed on this engagement yet.')
  })

  it('pauses auto-approval against a control: the same warned item would be approved if not disputed', () => {
    // Week of 1 March, submitted 5 March: due 72 hours after the week ends, 11 March 00:00.
    const DUE = '2027-03-11T00:00:00.000Z'
    const warnings = [
      { at: '2027-03-09T00:05:00.000Z', hoursBefore: 48, forDueAt: DUE },
      { at: '2027-03-10T12:05:00.000Z', hoursBefore: 12, forDueAt: DUE },
    ]
    const warned = timesheet({ warnings })
    const control = autoApprovals(
      [{ item: warned, engagement: engagement() }],
      '2027-03-12T00:00:00Z',
      approvalSettings,
    )
    expect(control.ready).toEqual([{ index: 0, itemId: 'ts_1' }])
    const disputed = ok(
      openDispute(
        warned,
        engagement(),
        { reason: 'x' },
        noEvidence,
        { actor: client, now: '2027-03-10T00:00:00Z' },
        settings,
      ),
    ).item
    const after = autoApprovals(
      [{ item: disputed, engagement: engagement() }],
      '2027-03-12T00:00:00Z',
      approvalSettings,
    )
    expect(after).toEqual({ ready: [], needsPerson: [], failures: [] })
  })

  it.each([
    ['a reviewer who mediated', () => ({ ...withReviewer(), reviewer: rev(STAFF) })],
    ['a reviewer who is the developer', () => ({ ...withReviewer(), reviewer: rev(DEV) })],
    ['a reviewer who opened it', () => ({ ...withReviewer(), reviewer: rev(APPROVER) })],
    ['a reason with hidden characters', () => ({ ...opened(), reason: 'a\u202eb' })],
    ['a reason that is too long', () => ({ ...opened(), reason: 'x'.repeat(2001) })],
    [
      'a statement with hidden characters',
      () => ({
        ...opened(),
        statements: [{ side: 'client', by: APPROVER, at: LATER, text: 'a\u200bb' }],
      }),
    ],
    [
      'a statement that is too long',
      () => ({
        ...opened(),
        statements: [{ side: 'client', by: APPROVER, at: LATER, text: 'x'.repeat(4001) }],
      }),
    ],
    [
      'too many statements for a side',
      () => ({
        ...opened(),
        statements: Array.from({ length: 21 }, () => ({
          side: 'client',
          by: APPROVER,
          at: LATER,
          text: 'x',
        })),
      }),
    ],
    [
      'an item status it could not have been disputed from',
      () => ({ ...opened(), itemStatusBefore: 'released' }),
    ],
    ['an amount larger than approvals reads', () => ({ ...opened(), amountCents: 2_147_483_648 })],
    [
      'an escalation at another time than its stage',
      () => ({
        ...escalated(),
        stageStartedAt: '2027-03-08T11:00:00.000Z',
        stageDueAt: '2027-03-22T11:00:00.000Z',
      }),
    ],
    [
      'a ruling before its stage started',
      () => ({
        ...mediated(),
        ruling: {
          outcome: 'approve',
          approvedAmountCents: 120000,
          reason: 'r',
          by: STAFF,
          at: '2000-01-01T00:00:00Z',
          stage: 'mediation',
        },
      }),
    ],
  ])('refuses to read %s', (_name, make) => {
    expect(readDispute(make())).toBe(null)
  })
})

describe('what the second review found', () => {
  it('pauses auto-approval of a milestone against a control', () => {
    // Submitted 5 March 15:00: due seven days later, 12 March 15:00.
    const DUE = '2027-03-12T15:00:00.000Z'
    const warned = milestone({
      warnings: [
        { at: '2027-03-10T15:05:00.000Z', hoursBefore: 48, forDueAt: DUE },
        { at: '2027-03-12T03:05:00.000Z', hoursBefore: 12, forDueAt: DUE },
      ],
    })
    const fixed = engagement({ type: 'fixed' })
    const at = '2027-03-13T00:00:00Z'
    expect(
      autoApprovals([{ item: warned, engagement: fixed }], at, approvalSettings).ready,
    ).toEqual([{ index: 0, itemId: 'ms_1' }])
    const disputed = ok(
      openDispute(
        warned,
        fixed,
        { reason: 'x' },
        noEvidence,
        { actor: client, now: '2027-03-11T00:00:00Z' },
        settings,
      ),
    ).item
    expect(autoApprovals([{ item: disputed, engagement: fixed }], at, approvalSettings)).toEqual({
      ready: [],
      needsPerson: [],
      failures: [],
    })
  })

  it('does not let a staff member assign themself as the reviewer', () => {
    expect(
      message(
        assignReviewer(
          escalated(),
          { reviewerUserId: STAFF_2 },
          { ...clear, reviewerLinkedUserIds: [], reviewerOrgIds: [], reviewerLinkedOrgIds: [] },
          { actor: staff2, now: LATER },
        ),
      ),
    ).toBe('You can not assign yourself. Another staff member assigns you.')
  })

  it('refuses to act at a time before the dispute last changed', () => {
    const d = ok(addStatement(mediated(), { text: 'x' }, { actor: client, now: LATER })).dispute
    const before = '2027-03-08T09:00:00Z'
    expect(
      message(
        recordRuling(d, { outcome: 'approve', reason: 'r' }, clear, { actor: staff, now: before }),
      ),
    ).toBe('The dispute is dated after now.')
    expect(
      message(escalate(d, { reason: 'r' }, clear, { actor: staff, now: before }, settings)),
    ).toBe('The dispute is dated after now.')
    expect(message(addStatement(d, { text: 'y' }, { actor: developer, now: before }))).toBe(
      'The dispute is dated after now.',
    )
  })

  it('refuses a byte order mark at either end of what a person writes', () => {
    for (const reason of ['\ufeffabc', 'abc\ufeff']) {
      expect(
        message(
          openDispute(
            timesheet(),
            engagement(),
            { reason },
            noEvidence,
            { actor: client, now: NOW },
            settings,
          ),
        ),
      ).toBe('Take out the hidden characters: they change how the text reads.')
    }
  })

  it('cites at most MAX_SOURCES sources, the reason and the item first', () => {
    const many = Array.from({ length: 100 }, (_, i) => `m${i}`)
    const d = opened(timesheet(), client, { ...noEvidence, messageIds: many })
    const draft = draftDisputeSummary(d)
    expect(draft.sources).toHaveLength(MAX_SOURCES)
    expect(draft.sources.slice(0, 2)).toEqual([
      { kind: 'reason', ref: 'reason' },
      { kind: 'timesheet', ref: 'ts_1' },
    ])
  })

  it('counts one row once whatever order its counts come in', () => {
    const d = ok(
      recordRuling(mediated(), { outcome: 'reject', reason: 'r' }, clear, {
        actor: staff,
        now: LATER,
      }),
    ).dispute
    const reordered = {
      ...d,
      evidenceLeftOut: { commit: 0, file: 0, message: 0, deliverable: 0, timesheet: 0 },
    }
    expect(ok(upheldDisputeIds([d, reordered], DEV))).toEqual(['dsp_1'])
  })

  it('reads no claim flagged by the developer', () => {
    const claim = ok(
      flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings),
    ).claim
    expect(readClaim(claim)).not.toBe(null)
    expect(readClaim({ ...claim, flaggedBy: DEV })).toBe(null)
  })

  it.each([
    ['a mediator who is the developer', () => ({ ...opened(), mediators: [med(DEV)] })],
    ['a mediator who opened it', () => ({ ...opened(), mediators: [med(APPROVER)] })],
    [
      'a mediator who spoke in it',
      () => ({
        ...opened(),
        statements: [{ side: 'client', by: usr(22), at: LATER, text: 'x' }],
        mediators: [med(usr(22))],
      }),
    ],
    [
      'a ruling by a mediator who is the developer',
      () => ({
        ...opened(),
        mediators: [med(DEV)],
        ruling: {
          outcome: 'approve',
          approvedAmountCents: 120000,
          reason: 'r',
          by: DEV,
          at: LATER,
          stage: 'mediation',
        },
      }),
    ],
    [
      "a client statement filed as the developer's",
      () => ({
        ...opened(),
        statements: [{ side: 'developer', by: APPROVER, at: LATER, text: 'x' }],
      }),
    ],
    [
      "a developer statement filed as the client's",
      () => ({ ...opened(), statements: [{ side: 'client', by: DEV, at: LATER, text: 'x' }] }),
    ],
    [
      'a mediation that started later than it opened',
      () => ({
        ...opened(),
        stageStartedAt: '2027-03-20T15:00:00.000Z',
        stageDueAt: '2027-04-20T15:00:00.000Z',
      }),
    ],
    [
      'a deliverable on a timesheet dispute',
      () => ({
        ...opened(),
        evidence: [
          { kind: 'timesheet', ref: 'ts_1' },
          { kind: 'deliverable', ref: 'ms_9' },
        ],
      }),
    ],
    [
      'a statement after the ruling',
      () => {
        const ruled = ok(
          recordRuling(mediated(), { outcome: 'approve', reason: 'r' }, clear, {
            actor: staff,
            now: LATER,
          }),
        ).dispute
        return {
          ...ruled,
          statements: [{ side: 'client', by: APPROVER, at: '2027-03-09T10:00:00.000Z', text: 'x' }],
        }
      },
    ],
  ])('refuses to read %s', (_name, make) => {
    expect(readDispute(make())).toBe(null)
  })
})

describe('gaps a mutation run found', () => {
  const owner: DisputeActor = { role: 'client', userId: usr(22), orgId: BUYER, membership: 'owner' }

  it('keeps out staff who gave a statement, though they did not open it', () => {
    const d = ok(
      addStatement(opened(timesheet(), developer), { text: 'No.' }, { actor: owner, now: LATER }),
    ).dispute
    const sameAccountAsStaff: DisputeActor = { role: 'staff', userId: usr(22) }
    expect(message(takeMediation(d, clear, { actor: sameAccountAsStaff, now: LATER }))).toBe(
      'You gave a statement in this dispute. Another person decides.',
    )
    expect(message(caseFile(d, clear, { actor: sameAccountAsStaff, now: LATER }))).toBe(
      'You gave a statement in this dispute. Another person decides.',
    )
  })

  it('throws for bad settings in every function that takes them', () => {
    const bad = { reviewBusinessDays: 0, holidays: [] }
    const facts = {
      ...clear,
      reviewerLinkedUserIds: [],
      reviewerOrgIds: [],
      reviewerLinkedOrgIds: [],
    }
    expect(() => guaranteeWindow(engagement(), bad)).toThrow(RangeError)
    expect(() => assuranceOption(engagement(), client, NOW, bad)).toThrow(RangeError)
    expect(() =>
      flagNotAFit(engagement(), { reason: 'x' }, { actor: client, now: NOW }, bad),
    ).toThrow(RangeError)
    expect(() =>
      openDispute(
        timesheet(),
        engagement(),
        { reason: 'x' },
        noEvidence,
        { actor: client, now: NOW },
        bad,
      ),
    ).toThrow(RangeError)
    expect(() =>
      escalate(mediated(), { reason: 'x' }, clear, { actor: staff, now: LATER }, bad),
    ).toThrow(RangeError)
    expect(() =>
      assignReviewer(escalated(), { reviewerUserId: REVIEWER }, facts, {
        actor: staff,
        now: LATER,
      }),
    ).not.toThrow()
  })

  it('acts up to five minutes behind the last change, and not a moment further', () => {
    const d = opened()
    ok(takeMediation(d, clear, { actor: staff, now: NOW }))
    ok(takeMediation(d, clear, { actor: staff, now: '2027-03-05T14:55:00.000Z' }))
    expect(
      message(takeMediation(d, clear, { actor: staff, now: '2027-03-05T14:54:59.999Z' })),
    ).toBe('The dispute is dated after now.')
    const claim = ok(
      flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings),
    ).claim
    ok(recordReplacement(claim, { shortlistId: 'sl_1' }, { actor: staff, now: NOW }))
    expect(
      message(
        recordReplacement(
          claim,
          { shortlistId: 'sl_1' },
          { actor: staff, now: '2027-03-05T14:54:59.999Z' },
        ),
      ),
    ).toBe('The claim is dated after now.')
    const sent = ok(
      recordReplacement(claim, { shortlistId: 'sl_1' }, { actor: staff, now: NOW }),
    ).claim
    expect(readClaim(sent)).not.toBe(null)
    expect(
      readClaim({
        ...sent,
        replacement: { ...sent.replacement, sentAt: '2027-03-05T14:59:59.000Z' },
      }),
    ).toBe(null)
  })

  it('shows the option from the first moment of the start day, and calls a stage overdue only after its deadline', () => {
    expect(assuranceOption(engagement(), client, '2027-03-01T00:00:00Z', settings).visible).toBe(
      true,
    )
    const d = opened()
    const due = '2027-03-12T15:00:00Z'
    expect(ok(caseFile(d, clear, { actor: staff, now: due })).overdue).toBe(false)
    expect(ok(caseFile(d, clear, { actor: staff, now: '2027-03-12T15:00:01Z' })).overdue).toBe(true)
    expect(disputesDue([d], due).due[0].overdue).toBe(false)
    expect(disputesDue([d], '2027-03-12T15:00:01Z').due[0].overdue).toBe(true)
    const claim = ok(
      flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings),
    ).claim
    expect(replacementsDue([claim], '2027-03-07T15:00:00Z').due[0].overdue).toBe(false)
    expect(replacementsDue([claim], '2027-03-07T15:00:01Z').due[0].overdue).toBe(true)
  })

  it('lets only the assigned reviewer see the case file, by their own account', () => {
    expect(
      message(
        caseFile(withReviewer(), clear, {
          actor: { role: 'reviewer', userId: usr(41) },
          now: LATER,
        }),
      ),
    ).toBe('Only NXGP staff and the assigned reviewer can see the case file.')
    expect(
      message(
        caseFile(withReviewer(), clear, {
          actor: { role: 'reviewer', userId: 'x' as UserId },
          now: LATER,
        }),
      ),
    ).toBe('Only NXGP staff and the assigned reviewer can see the case file.')
  })

  it('lists upheld ids in order whatever order the disputes come in', () => {
    const ruling = (id: string) => {
      const d = mediated({ ...opened(timesheet({ id: `ts_${id}` })), id })
      return ok(
        recordRuling(d, { outcome: 'reject', reason: 'r' }, clear, { actor: staff, now: LATER }),
      ).dispute
    }
    const list = [ruling('dsp_c'), ruling('dsp_a'), ruling('dsp_b')]
    expect(ok(upheldDisputeIds(list, DEV))).toEqual(['dsp_a', 'dsp_b', 'dsp_c'])
    expect(message(upheldDisputeIds(Array(10_001).fill(list[0]), DEV))).toBe(
      'The disputes could not be read.',
    )
    expect(() => disputesDue(Array(10_001).fill(list[0]), NOW)).toThrow(RangeError)
    expect(() => replacementsDue(Array(10_001).fill({}), NOW)).toThrow(RangeError)
  })

  it.each([
    ['a partial approval for nothing', { outcome: 'partial_approval', approvedAmountCents: 0 }],
    [
      'a partial approval for all of it',
      { outcome: 'partial_approval', approvedAmountCents: 120000 },
    ],
    ['an approval for less than all', { outcome: 'approve', approvedAmountCents: 100 }],
    ['a rejection that pays something', { outcome: 'reject', approvedAmountCents: 100 }],
  ])('refuses to read a stored ruling with %s', (_name, over) => {
    const ruling = { reason: 'r', by: STAFF, at: LATER, stage: 'mediation', ...over }
    expect(readDispute({ ...mediated(), ruling })).toBe(null)
    const good = { ...ruling, outcome: 'partial_approval', approvedAmountCents: 60000 }
    expect(readDispute({ ...mediated(), ruling: good })).not.toBe(null)
  })

  it('refuses to read too much evidence, too many statements, or counts with extra keys', () => {
    const items = Array.from({ length: MAX_EVIDENCE }, (_, i) => ({
      kind: 'message',
      ref: `m${i}`,
    }))
    const base = opened()
    expect(readDispute({ ...base, evidence: [{ kind: 'timesheet', ref: 'ts_1' }, ...items] })).toBe(
      null,
    )
    const said = (n: number) =>
      Array.from({ length: n }, () => ({ side: 'client', by: APPROVER, at: LATER, text: 'x' }))
    expect(readDispute({ ...base, statements: said(2 * MAX_STATEMENTS_PER_SIDE + 1) })).toBe(null)
    expect(readDispute({ ...base, statements: said(MAX_STATEMENTS_PER_SIDE) })).not.toBe(null)
    expect(readDispute({ ...base, evidenceLeftOut: { ...base.evidenceLeftOut, extra: 1 } })).toBe(
      null,
    )
  })
})

describe('what the final review found', () => {
  const ALT = usr(41)
  const reviewerFacts = (over: object = {}) => ({
    ...clear,
    reviewerLinkedUserIds: [],
    reviewerOrgIds: [],
    reviewerLinkedOrgIds: [],
    ...over,
  })
  /** Escalated by STAFF, who mediated it, and assigned a reviewer by STAFF_2. */
  const assignedByOther = (now = LATER) =>
    ok(
      assignReviewer(escalated(), { reviewerUserId: REVIEWER }, reviewerFacts(), {
        actor: staff2,
        now,
      }),
    ).dispute
  const rule = (d: Dispute, facts: DeciderFacts, now = LATER) =>
    recordRuling(d, { outcome: 'reject', reason: 'Not done.' }, facts, { actor: reviewer, now })
  const linkedToMediation =
    'Their account is linked to someone who mediated this dispute or assigned its reviewer. ' +
    'Another person decides.'

  it("refuses a reviewer who is the mediator-and-assigner's linked account, both ways", () => {
    // The mediator escalates and assigns their own second account.
    const both = assignReviewer(
      escalated(),
      { reviewerUserId: ALT },
      reviewerFacts({ actorLinkedUserIds: [ALT], reviewerLinkedUserIds: [STAFF] }),
      { actor: staff, now: LATER },
    )
    expect(both.ok).toBe(false)
    expect(
      message(
        assignReviewer(
          escalated(),
          { reviewerUserId: ALT },
          reviewerFacts({ actorLinkedUserIds: [ALT] }),
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe('Your account is linked to this person. Another staff member assigns.')
    expect(
      message(
        assignReviewer(
          escalated(),
          { reviewerUserId: ALT },
          reviewerFacts({ reviewerLinkedUserIds: [STAFF] }),
          { actor: staff, now: LATER },
        ),
      ),
    ).toBe(linkedToMediation)
    expect(
      ok(
        assignReviewer(escalated(), { reviewerUserId: ALT }, reviewerFacts(), {
          actor: staff,
          now: LATER,
        }),
      ).dispute.reviewer?.userId,
    ).toBe(ALT)
  })

  it('refuses a reviewer linked to a mediator, or to the staff member assigning them', () => {
    const assign = (over: object) =>
      assignReviewer(escalated(), { reviewerUserId: REVIEWER }, reviewerFacts(over), {
        actor: staff2,
        now: LATER,
      })
    expect(message(assign({ reviewerLinkedUserIds: [STAFF] }))).toBe(linkedToMediation)
    expect(message(assign({ reviewerLinkedUserIds: [STAFF_2] }))).toBe(linkedToMediation)
    expect(field(assign({ reviewerLinkedUserIds: [STAFF_2] }))).toBe('reviewer')
    expect(assign({ reviewerLinkedUserIds: [usr(99)] }).ok).toBe(true)
  })

  it('refuses a ruling by a reviewer linked, as the links stand now, to a mediator or the assigner', () => {
    const d = assignedByOther()
    expect(message(rule(d, { ...clear, actorLinkedUserIds: [STAFF] }))).toBe(
      'Your account is linked to someone who mediated this dispute or assigned its reviewer. ' +
        'Another person decides.',
    )
    expect(rule(d, { ...clear, actorLinkedUserIds: [STAFF_2] }).ok).toBe(false)
    expect(ok(rule(d, clear)).dispute.ruling.by).toBe(REVIEWER)
  })

  it('keeps who took the mediation and when, and says who acted in each event', () => {
    const taken = ok(takeMediation(opened(), clear, { actor: staff, now: LATER }))
    expect(taken.dispute.mediators).toEqual([{ userId: STAFF, at: LATER }])
    expect(taken.event.actorUserId).toBe(STAFF)
    const up = ok(
      escalate(
        taken.dispute,
        { reason: 'Technical.' },
        clear,
        { actor: staff, now: LATER },
        settings,
      ),
    )
    expect(up.event.actorUserId).toBe(STAFF)
    expect(JSON.stringify(up.event)).not.toContain('Technical')
  })

  it('keeps who assigned the reviewer and when, and names a replaced reviewer in the event', () => {
    const first = ok(
      assignReviewer(escalated(), { reviewerUserId: REVIEWER }, reviewerFacts(), {
        actor: staff2,
        now: LATER,
      }),
    )
    expect(first.dispute.reviewer).toEqual({ userId: REVIEWER, by: STAFF_2, at: LATER })
    expect(first.event).toMatchObject({ actorUserId: STAFF_2, reviewerUserId: REVIEWER })
    expect(first.event).not.toHaveProperty('replacedReviewerUserId')
    const swap = ok(
      assignReviewer(first.dispute, { reviewerUserId: ALT }, reviewerFacts(), {
        actor: staff2,
        now: '2027-03-09T10:00:00.000Z',
      }),
    )
    expect(swap.dispute.reviewer).toEqual({
      userId: ALT,
      by: STAFF_2,
      at: '2027-03-09T10:00:00.000Z',
    })
    expect(swap.event).toMatchObject({ reviewerUserId: ALT, replacedReviewerUserId: REVIEWER })
  })

  it('lets nobody deciding it add a statement, even as a client approver', () => {
    const asClient = (userId: UserId): DisputeActor => ({
      role: 'client',
      userId,
      orgId: BUYER,
      membership: 'approver',
    })
    const say = (d: Dispute, userId: UserId) =>
      addStatement(d, { text: 'Hi.' }, { actor: asClient(userId), now: LATER })
    const refused = 'You are deciding this dispute, so you can not add a statement to it.'
    expect(message(say(mediated(), STAFF))).toBe(refused)
    expect(message(say(assignedByOther(), REVIEWER))).toBe(refused)
    expect(message(say(assignedByOther(), STAFF_2))).toBe(refused)
    // Another approver at the client still speaks, and the record still reads.
    const spoke = ok(say(assignedByOther(), usr(22))).dispute
    expect(readDispute(spoke)).not.toBe(null)
  })

  it('puts the mediation and the assignment in the case file timeline', () => {
    const view = ok(caseFile(assignedByOther(), clear, { actor: staff2, now: LATER }))
    expect(view.timeline.map((t) => t.what)).toEqual([
      'opened',
      'mediation_taken',
      'escalated',
      'reviewer_assigned',
    ])
  })

  it('refuses a write dated before a mediator took it or a reviewer was assigned', () => {
    const d = mediated(opened(), LATER)
    expect(
      message(takeMediation(d, clear, { actor: staff2, now: '2027-03-05T16:00:00.000Z' })),
    ).toBe('The dispute is dated after now.')
    const late = assignedByOther('2027-03-09T10:00:00.000Z')
    expect(message(rule(late, clear, LATER))).toBe('The dispute is dated after now.')
    expect(rule(late, clear, '2027-03-09T10:00:00.000Z').ok).toBe(true)
  })

  it('lets at most MAX_MEDIATORS take one mediation', () => {
    let d = opened()
    for (let i = 0; i < MAX_MEDIATORS; i++) {
      d = ok(
        takeMediation(d, clear, { actor: { role: 'staff', userId: usr(50 + i) }, now: NOW }),
      ).dispute
    }
    expect(readDispute(d)).not.toBe(null)
    expect(message(takeMediation(d, clear, { actor: staff, now: NOW }))).toBe(
      `Up to ${MAX_MEDIATORS} staff members can mediate one dispute.`,
    )
    const extra = { ...d, mediators: [...d.mediators, med(STAFF)] }
    expect(readDispute(extra)).toBe(null)
  })

  const ruledAtReview = () => ok(rule(assignedByOther(), clear, '2027-03-09T10:00:00.000Z')).dispute

  it.each([
    [
      'a mediator taken before it was opened',
      () => ({
        ...opened(),
        mediators: [med(STAFF, '2027-03-05T14:00:00.000Z')],
      }),
    ],
    [
      'mediators out of order',
      () => ({
        ...opened(),
        mediators: [med(STAFF, LATER), med(STAFF_2, NOW)],
      }),
    ],
    [
      'a mediator taken after the escalation',
      () => ({
        ...escalated(),
        mediators: [med(STAFF), med(STAFF_2, '2027-03-09T00:00:00.000Z')],
      }),
    ],
    ['a mediator with no time', () => ({ ...opened(), mediators: [{ userId: STAFF }] })],
    [
      'a reviewer assigned before stage 2',
      () => ({
        ...assignedByOther(),
        reviewer: { userId: REVIEWER, by: STAFF_2, at: NOW },
      }),
    ],
    [
      'a reviewer who assigned themselves',
      () => ({
        ...assignedByOther(),
        reviewer: { userId: REVIEWER, by: REVIEWER, at: LATER },
      }),
    ],
    [
      'a reviewer assigned by the developer',
      () => ({
        ...assignedByOther(),
        reviewer: { userId: REVIEWER, by: DEV, at: LATER },
      }),
    ],
    [
      'a reviewer assigned after the ruling',
      () => {
        const d = ruledAtReview()
        return { ...d, reviewer: { ...d.reviewer, at: '2027-03-09T11:00:00.000Z' } }
      },
    ],
    [
      'a mediator taken after the ruling',
      () => {
        const d = ok(
          recordRuling(mediated(), { outcome: 'approve', reason: 'ok' }, clear, {
            actor: staff,
            now: LATER,
          }),
        ).dispute
        return { ...d, mediators: [...d.mediators, med(STAFF_2, '2027-03-09T00:00:00.000Z')] }
      },
    ],
  ])('refuses to read %s', (_name, make) => {
    expect(readDispute(make())).toBe(null)
  })

  it('reads the records the writes make', () => {
    expect(readDispute(assignedByOther())).not.toBe(null)
    expect(readDispute(ruledAtReview())).not.toBe(null)
  })

  it('lists each of two rows with one id, or about one item, as a failure in the queues', () => {
    const d = opened()
    expect(disputesDue([d, d], LATER)).toEqual({ due: [], failures: [0, 1] })
    const sameItem = { ...opened(), id: 'dsp_2' }
    expect(disputesDue([d, sameItem], LATER).failures).toEqual([0, 1])
    // One id on two different items is broken data as well.
    expect(disputesDue([d, { ...d, engagementId: 'eng_2' }], LATER).failures).toEqual([0, 1])
    const other = { ...opened(), id: 'dsp_2', engagementId: 'eng_2' }
    expect(disputesDue([d, other], LATER).due).toHaveLength(2)
    const c = ok(
      flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings),
    ).claim
    expect(replacementsDue([c, c], LATER)).toEqual({ due: [], failures: [0, 1] })
    expect(replacementsDue([c, { ...c, engagementId: 'eng_2' }], LATER).due).toHaveLength(2)
  })

  it('reads ids as approvals does, and commit refs that a spreadsheet can not run', () => {
    const d = opened()
    expect(readDispute({ ...d, id: '<img/src=x>' })).toBe(null)
    expect(readDispute({ ...d, engagementId: 'eng 1' })).toBe(null)
    const withRef = (kind: string, ref: string) =>
      readDispute({ ...d, evidence: [...d.evidence, { kind, ref }] })
    expect(withRef('message', "\"=HYPERLINK('x')")).toBe(null)
    expect(withRef('commit', '=1+1')).toBe(null)
    expect(withRef('commit', 'main@abc123')).not.toBe(null)
    expect(withRef('message', 'msg_1')).not.toBe(null)
    const bad = openDispute(
      timesheet(),
      engagement(),
      { reason: 'x' },
      { ...noEvidence, messageIds: ['=cmd'] },
      { actor: client, now: NOW },
      settings,
    )
    expect(message(bad)).toBe('The evidence for this dispute could not be read.')
    const c = ok(
      flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings),
    ).claim
    expect(message(recordReplacement(c, { shortlistId: '=1' }, { actor: staff, now: LATER }))).toBe(
      'Choose the shortlist that was sent.',
    )
    expect(
      readClaim({ ...c, replacement: { shortlistId: 'a b', sentBy: STAFF, sentAt: LATER } }),
    ).toBe(null)
  })

  it('refuses leftover counts that do not fit the evidence', () => {
    const d = opened()
    const left = (over: object) => ({ ...d, evidenceLeftOut: { ...d.evidenceLeftOut, ...over } })
    expect(readDispute(left({ message: 1 }))).toBe(null)
    const many = Array.from({ length: MAX_EVIDENCE + 5 }, (_, i) => `m${i}`)
    const full = opened(timesheet(), client, { ...noEvidence, messageIds: many })
    expect(full.evidenceLeftOut.message).toBe(6)
    expect(readDispute(full)).not.toBe(null)
    expect(
      readDispute({ ...full, evidenceLeftOut: { ...full.evidenceLeftOut, deliverable: 1 } }),
    ).toBe(null)
  })

  it('refuses a stage deadline these rules could not have set', () => {
    const d = opened()
    expect(readDispute({ ...d, stageDueAt: '2029-03-09T15:00:00.000Z' })).toBe(null)
    expect(readDispute({ ...d, stageDueAt: '2027-03-12T16:00:00.000Z' })).toBe(null)
    expect(readDispute({ ...d, stageDueAt: '2027-03-13T15:00:00.000Z' })).toBe(null)
    expect(readDispute({ ...d, stageDueAt: '2027-03-11T15:00:00.000Z' })).toBe(null)
    // A holiday moves it on a day, which reads.
    const withHoliday = ok(
      openDispute(
        timesheet(),
        engagement(),
        { reason: 'x' },
        noEvidence,
        { actor: client, now: NOW },
        {
          reviewBusinessDays: 10,
          holidays: ['2027-03-08'],
        },
      ),
    ).dispute
    expect(withHoliday.stageDueAt).toBe('2027-03-15T15:00:00.000Z')
    expect(readDispute({ ...withHoliday, id: 'dsp_1' })).not.toBe(null)
  })

  it('does not let the developer dispute their own approved item; the client can', () => {
    const approved = timesheet({ status: 'approved', approval })
    const by = (actor: DisputeActor) =>
      openDispute(
        approved,
        engagement(),
        { reason: 'x' },
        noEvidence,
        { actor, now: LATER },
        settings,
      )
    expect(message(by(developer))).toBe(
      'This was approved, so there is nothing for you to dispute.',
    )
    expect(by(client).ok).toBe(true)
    const queried = timesheet({
      status: 'queried',
      response: { at: '2027-03-06T09:00:00.000Z', by: APPROVER, reason: 'Why?' },
    })
    const byDev = openDispute(
      queried,
      engagement(),
      { reason: 'x' },
      noEvidence,
      {
        actor: developer,
        now: LATER,
      },
      settings,
    )
    expect(byDev.ok).toBe(true)
  })

  it("writes the amount in the currency's own minor unit", () => {
    const yen = ok(
      openDispute(
        timesheet({ currency: 'JPY' }),
        engagement({ currency: 'JPY' }),
        { reason: 'x' },
        noEvidence,
        { actor: client, now: NOW },
        settings,
      ),
    ).dispute
    const d = readDispute(yen) as Dispute
    expect(draftDisputeSummary(d).text).toContain('of 120000 JPY,')
    expect(draftDisputeSummary(opened()).text).toContain('of 1200.00 EUR,')
  })
})

describe('checking an AI-written Scout draft', () => {
  const spoke = () =>
    ok(addStatement(opened(), { text: 'It was done.' }, { actor: developer, now: LATER })).dispute
  const draft = (over: object = {}) => ({
    label: SCOUT_LABEL,
    notARuling: true,
    text: 'The client says the hours are high; the developer says the work was done.',
    sources: [
      { kind: 'reason', ref: 'reason' },
      { kind: 'statement', ref: 'statement-1' },
      { kind: 'timesheet', ref: 'ts_1' },
    ],
    ...over,
  })

  it('accepts a draft that cites both sides from this dispute, and returns it clean', () => {
    const value = ok(checkDisputeDraft(draft({ text: '  Both sides.\r\nDone.  ' }), spoke()))
    expect(value).toStrictEqual({
      label: SCOUT_LABEL,
      notARuling: true,
      text: 'Both sides.\nDone.',
      sources: [
        { kind: 'reason', ref: 'reason' },
        { kind: 'statement', ref: 'statement-1' },
        { kind: 'timesheet', ref: 'ts_1' },
      ],
    })
  })

  it('accepts the outline Scout drafts itself', () => {
    const d = spoke()
    expect(checkDisputeDraft(draftDisputeSummary(d), d).ok).toBe(true)
    expect(checkDisputeDraft(draftDisputeSummary(opened()), opened()).ok).toBe(true)
  })

  it('needs only the side that has spoken', () => {
    const d = opened()
    expect(checkDisputeDraft(draft({ sources: [{ kind: 'reason', ref: 'reason' }] }), d).ok).toBe(
      true,
    )
    expect(
      message(checkDisputeDraft(draft({ sources: [{ kind: 'timesheet', ref: 'ts_1' }] }), d)),
    ).toBe("Cite the client's side too: their reason or a statement.")
  })

  it.each([
    ['another label', { label: 'Summary' }, 'text'],
    ['no not-a-ruling mark', { notARuling: false }, 'text'],
    ['hidden characters', { text: 'a\u202eb' }, 'text'],
    ['no text', { text: '   ' }, 'text'],
    ['too long a text', { text: 'x'.repeat(MAX_DRAFT_LENGTH + 1) }, 'text'],
    ['no sources', { sources: [] }, 'sources'],
    ['sources that are not a list', { sources: 'reason' }, 'sources'],
    ['a source from elsewhere', { sources: [{ kind: 'message', ref: 'm_other' }] }, 'sources'],
    [
      'a statement that is not there',
      { sources: [{ kind: 'statement', ref: 'statement-2' }] },
      'sources',
    ],
    [
      'a source twice',
      {
        sources: [
          { kind: 'reason', ref: 'reason' },
          { kind: 'statement', ref: 'statement-1' },
          { kind: 'reason', ref: 'reason' },
        ],
      },
      'sources',
    ],
    [
      'too many sources',
      { sources: Array(MAX_SOURCES + 1).fill({ kind: 'reason', ref: 'reason' }) },
      'sources',
    ],
    ['only the client cited', { sources: [{ kind: 'reason', ref: 'reason' }] }, 'sources'],
    [
      'only the developer cited',
      { sources: [{ kind: 'statement', ref: 'statement-1' }] },
      'sources',
    ],
  ])('refuses %s', (_name, over, where) => {
    expect(field(checkDisputeDraft(draft(over), spoke()))).toBe(where)
  })

  it('refuses a draft for a dispute that does not read, or that is not an object', () => {
    expect(message(checkDisputeDraft(draft(), {}))).toBe('The dispute could not be read.')
    expect(field(checkDisputeDraft(null, spoke()))).toBe('text')
  })
})

describe('what the last full read found', () => {
  // Ten seconds after the opening, and a request that took its time just before that.
  const TAKEN = '2027-03-05T15:00:10.700Z'
  const BEHIND = '2027-03-05T15:00:10.500Z'
  // Recorded just after what it followed.
  const NEXT = '2027-03-05T15:00:10.701Z'

  it('opens a dispute however long the Workroom is', () => {
    const many = Array.from({ length: 120_000 }, (_, i) => `m${i}`)
    const d = opened(timesheet(), client, { ...noEvidence, messageIds: many, fileIds: ['f1'] })
    expect(d.evidence).toHaveLength(MAX_EVIDENCE)
    expect(d.evidence).toContainEqual({ kind: 'file', ref: 'f1' })
    // The timesheet and the file take two places.
    expect(d.evidenceLeftOut.message).toBe(120_000 - (MAX_EVIDENCE - 2))
    expect(readDispute(d)).not.toBe(null)
  })

  it('takes two people acting at once, and keeps the record in order', () => {
    const d = mediated(opened(), TAKEN)
    const said = ok(addStatement(d, { text: 'x' }, { actor: client, now: BEHIND })).dispute
    expect(said.statements[0].at).toBe(NEXT)
    const second = ok(takeMediation(d, clear, { actor: staff2, now: BEHIND })).dispute
    expect(second.mediators[1].at).toBe(NEXT)
    const ruled = ok(
      recordRuling(d, { outcome: 'approve', reason: 'r' }, clear, { actor: staff, now: BEHIND }),
    ).dispute
    expect(ruled.ruling.at).toBe(NEXT)
    const up = ok(
      escalate(d, { reason: 'r' }, clear, { actor: staff, now: BEHIND }, settings),
    ).dispute
    expect(up.escalation?.at).toBe(NEXT)
    expect(up.stageStartedAt).toBe(NEXT)
    // The deadline keeps the time that was recorded.
    expect(up.stageDueAt).toBe('2027-03-19T15:00:10.701Z')
    const assigned = ok(
      assignReviewer(
        up,
        { reviewerUserId: REVIEWER },
        { ...clear, reviewerLinkedUserIds: [], reviewerOrgIds: [], reviewerLinkedOrgIds: [] },
        { actor: staff, now: BEHIND },
      ),
    ).dispute
    // After the escalation, though nothing else is dated later than it.
    expect(assigned.reviewer?.at).toBe('2027-03-05T15:00:10.702Z')
    for (const each of [said, second, ruled, up, assigned]) {
      expect(readDispute(each)).not.toBe(null)
    }
  })

  it('shows what came after what in the case file, when clocks were behind', () => {
    const facts = { reviewerLinkedUserIds: [], reviewerOrgIds: [], reviewerLinkedOrgIds: [] }
    const up = ok(
      escalate(mediated(), { reason: 'r' }, clear, { actor: staff, now: LATER }, settings),
    ).dispute
    const behind = '2027-03-08T09:59:30.000Z'
    const assigned = ok(
      assignReviewer(
        up,
        { reviewerUserId: REVIEWER },
        { ...clear, ...facts },
        { actor: staff, now: behind },
      ),
    ).dispute
    const said = ok(addStatement(assigned, { text: 'x' }, { actor: client, now: behind })).dispute
    const view = ok(caseFile(said, clear, { actor: staff, now: LATER }))
    expect(view.timeline.map((t) => t.what)).toEqual([
      'opened',
      'mediation_taken',
      'escalated',
      'reviewer_assigned',
      'statement',
    ])
  })

  it.each([
    ['an object that is not text', JSON.parse('{"toString":1,"valueOf":1}'), 'an object'],
    ['a list', ['2027-12-25'], 'a list'],
    ['a bigint', 5n, '5n'],
    ['nothing', null, 'null'],
    ['text', 'soon', 'soon'],
  ])('says what a holiday that is %s was, as a RangeError', (_name, day, got) => {
    const bad = { reviewBusinessDays: 5, holidays: [day] } as DisputeSettings
    expect(() => checkDisputeSettings(bad)).toThrow(RangeError)
    expect(() => checkDisputeSettings(bad)).toThrow(`YYYY-MM-DD days, got ${got}`)
  })

  it('records a write after the last change at its own time', () => {
    const d = mediated(opened(), TAKEN)
    const said = ok(addStatement(d, { text: 'x' }, { actor: client, now: LATER })).dispute
    expect(said.statements[0].at).toBe(LATER)
  })

  it('takes a replacement recorded just behind the flag, and keeps it readable', () => {
    const claim = ok(
      flagNotAFit(engagement(), { reason: 'No.' }, { actor: client, now: NOW }, settings),
    ).claim
    const sent = ok(
      recordReplacement(
        claim,
        { shortlistId: 'sl_1' },
        { actor: staff, now: '2027-03-05T14:59:59Z' },
      ),
    )
    expect(sent.claim.replacement.sentAt).toBe('2027-03-05T15:00:00.001Z')
    expect(sent.event.late).toBe(false)
    expect(readClaim(sent.claim)).not.toBe(null)
  })

  it.each([
    ['an object that is not text', JSON.parse('{"kind":{"toString":1,"valueOf":1},"ref":"x"}')],
    ['a list that spells a source', { kind: ['reason'], ref: ['reason'] }],
    ['nothing', null],
    ['text', 'reason'],
  ])('refuses, and does not throw on, a draft source that is %s', (_name, source) => {
    const draft = { label: SCOUT_LABEL, notARuling: true, text: 'a', sources: [source] }
    expect(field(checkDisputeDraft(draft, opened()))).toBe('sources')
  })

  it('reads no dispute the developer opened on an approved item', () => {
    const byDeveloper = { ...opened(), openedBySide: 'developer', openedBy: DEV }
    expect(readDispute({ ...byDeveloper, itemStatusBefore: 'queried' })).not.toBe(null)
    expect(readDispute({ ...byDeveloper, itemStatusBefore: 'approved' })).toBe(null)
    expect(readDispute({ ...opened(), itemStatusBefore: 'approved' })).not.toBe(null)
  })

  it('says the day it was opened in UTC, however the time is written', () => {
    const at = '2027-03-06T01:00:00.000+10:00'
    const draft = draftDisputeSummary({ ...opened(), openedAt: at, stageStartedAt: at })
    expect(draft.text).toContain('on 2027-03-05.')
  })

  it('counts weekdays right on both sides of 1970', () => {
    // 27 and 28 December 1969 were a weekend: ten business days end on Friday 9 January 1970.
    for (const startDate of ['1969-12-27', '1969-12-28', '1969-12-29']) {
      expect(guaranteeWindow(engagement({ startDate }), settings)?.closesAt).toBe(
        '1970-01-10T00:00:00.000Z',
      )
    }
    for (let i = 0; i < 14; i++) {
      const startDate = new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10)
      const closes = guaranteeWindow(engagement({ startDate }), settings)?.closesAt as string
      const last = new Date(Date.parse(closes) - 1).getUTCDay()
      expect([1, 2, 3, 4, 5]).toContain(last)
    }
  })

  it('says how many rows a queue takes', () => {
    const rows = Array.from({ length: 10_001 }, () => null)
    expect(() => disputesDue(rows, NOW)).toThrow('disputes must be a list of at most 10000')
    expect(() => replacementsDue(rows, NOW)).toThrow('claims must be a list of at most 10000')
  })
})
