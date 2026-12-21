import { describe, expect, it } from 'vitest'
import type { UserId } from '../../server/ids'
import {
  addBadge,
  type AttemptResult,
  type Badge,
  type BadgeActor,
  type BadgeAttempt,
  type BadgeCredential,
  type BadgeDraft,
  badgeFilters,
  type BadgePolicy,
  type BadgeStatus,
  checkPolicy,
  decideAttempt,
  type DeveloperTier,
  developerView,
  editBadge,
  liveCredentials,
  MAX_ALIASES,
  MAX_NAME_LENGTH,
  MAX_REASON_LENGTH,
  MAX_TASK_ID_LENGTH,
  nextAttemptAt,
  profileBadges,
  recordResult,
  remindersDue,
  renewableFrom,
  RESULTS_JOB,
  reviewReasons,
  type RuleResult,
  setBadgeStatus,
  startAttempt,
  suggestBadges,
  toolDemand,
  type VendorResult,
} from './rules'

// Invented ids and data only.
const DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8W' as UserId
const OTHER_DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8X' as UserId
const THIRD_DEV = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Y' as UserId
const STAFF = 'usr_01JF6Y8X2K9Q4M7V3T5R1N0P8Z' as UserId

const developer = { role: 'developer', userId: DEV, tier: 'certified' } as const
const staff = { role: 'staff', userId: STAFF } as const
const nobody = { role: 'staff', userId: 'usr_x' as UserId } as const
const scout = { role: 'system', id: 'scout' } as const
const resultsJob = { role: 'system', id: RESULTS_JOB } as const

// Example settings: the real ones are not decided yet.
const policy: BadgePolicy = { retryAfterDays: 30, renewFromDays: 60, remindAtDays: [60, 14] }

const NOW = '2027-03-01T09:00:00.000Z'
const IN_30_DAYS = '2027-03-31T09:00:00.000Z'
const JUST_BEFORE_30_DAYS = '2027-03-31T08:59:59.999Z'
const REPORT = 'https://vendor.example/report/1'

const badge = (id: string, name: string, over: Partial<Badge> = {}): Badge => ({
  id,
  name,
  aliases: [],
  taskId: `task-${id}`,
  passScore: 70,
  status: 'active',
  ...over,
})
const claudeCode = badge('b1', 'Claude Code')
const mcp = badge('b2', 'MCP server author', { aliases: ['MCP', 'MCP servers'] })
const codex = badge('b3', 'Codex', { status: 'retired' })
const catalog = [claudeCode, mcp, codex]

const attempt = (over: Partial<BadgeAttempt> = {}): BadgeAttempt => ({
  badgeId: 'b1',
  developerUserId: DEV,
  status: 'started',
  taskId: 'task-b1',
  passScore: 70,
  startedAt: NOW,
  result: null,
  decision: null,
  ...over,
})
const result = (over: Partial<AttemptResult> = {}): AttemptResult => ({
  score: 60,
  integrity: 'clean',
  reportUrl: REPORT,
  receivedAt: NOW,
  ...over,
})
const inReview = (over: Partial<AttemptResult> = {}) =>
  attempt({ status: 'in_review', result: result(over) })

const ISSUED = '2026-09-15T10:00:00.000Z'
const EXPIRES = '2027-09-15T10:00:00.000Z'
const credential = (over: Partial<BadgeCredential> = {}): BadgeCredential => ({
  kind: 'badge',
  badgeId: 'b1',
  developerUserId: DEV,
  issuedAt: ISSUED,
  expiresAt: EXPIRES,
  evidence: [REPORT],
  remindedAt: null,
  ...over,
})

const refused = (field: string, message: string) => ({ ok: false, problems: [{ field, message }] })
type Result = { ok: boolean; problems?: { field: string; message: string }[] }
const fieldsOf = (outcome: Result) => (outcome.problems ?? []).map((p) => p.field)

/** Every order of a list: a sorted answer has to be the same for each. */
const orders = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) => orders(items.toSpliced(i, 1)).map((rest) => [item, ...rest]))

/** What a write returns when it must be accepted. */
function accepted<T>(outcome: RuleResult<T>): T {
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems))
  return outcome.value
}

describe('addBadge', () => {
  const draft = { name: 'Terraform', aliases: ['TF'], taskId: 'task-9', passScore: 75 }
  const add = (over: Record<string, unknown> = {}, actor: BadgeActor = staff) =>
    addBadge({ ...draft, ...over }, { actor, catalog })

  it('adds a badge for a tool the code has never heard of, open at once', () => {
    const typed = {
      name: '  Agent\u200b  Kit\n',
      aliases: [' agent-kit ', 'AGENT-KIT', 'agent kit', ' ', null, undefined],
      taskId: ' task-9\u200b ',
    }

    expect(add(typed)).toEqual({
      ok: true,
      value: {
        badge: {
          name: 'Agent Kit',
          aliases: ['agent-kit'],
          taskId: 'task-9',
          passScore: 75,
          status: 'active',
        },
        event: { type: 'badge.added', status: 'active' },
      },
    })
  })

  it.each([
    ['a developer', developer],
    ['Scout', scout],
    ['staff without a valid user id', nobody],
  ] as [string, BadgeActor][])('refuses %s', (_, actor) => {
    expect(add({}, actor)).toEqual(
      refused('actor', 'Only NXGP staff can change the badge catalog.'),
    )
  })

  it.each([
    ['name', { name: 'claude  CODE' }, 'The badge "Claude Code" already covers "claude CODE".'],
    ['name', { name: 'mcp' }, 'The badge "MCP server author" already covers "mcp".'],
    [
      'name',
      { name: 'codex' },
      'The badge "Codex" already covers "codex". It is retired: bring it back instead.',
    ],
    [
      'aliases',
      { aliases: ['HCL', 'claude code'] },
      'The badge "Claude Code" already covers "claude code".',
    ],
    [
      'aliases',
      { aliases: ['TF', 'mcp  SERVERS'] },
      'The badge "MCP server author" already covers "mcp SERVERS".',
    ],
    ['taskId', { taskId: 'task-b3' }, 'The badge "Codex" already uses this task.'],
  ])('refuses a %s another badge has: %j', (field, change, message) => {
    expect(add(change)).toEqual(refused(field, message))
  })

  it.each([
    ['Agent\tKit', 'Agent Kit'],
    ['Agent\r\nKit', 'Agent Kit'],
    ['Agent\ud800 Kit', 'Agent Kit'],
    ['Age\u0007nt\u00ad Kit\ufeff', 'Agent Kit'],
  ])('saves %j as one tidy line', (name, saved) => {
    expect(accepted(add({ name })).badge.name).toBe(saved)
  })

  it.each([
    ['name', { name: '' }, 'Enter the name of the tool.'],
    ['name', { name: ' \u200b\u0007 ' }, 'Enter the name of the tool.'],
    ['name', { name: 42 }, 'Enter the name of the tool.'],
    ['name', { name: 'x'.repeat(61) }, 'Keep it to 60 characters. It has 61.'],
    ['taskId', { taskId: null }, "Enter the task's id at the assessment vendor."],
    ['taskId', { taskId: 'x'.repeat(201) }, 'Keep it to 200 characters. It has 201.'],
    ['draft', { tier: 1 }, '"tier" is not part of a badge.'],
    ['draft', { ['k'.repeat(40)]: 1 }, `"${'k'.repeat(40)}" is not part of a badge.`],
    ['draft', { ['k'.repeat(41)]: 1 }, `"${'k'.repeat(40)}..." is not part of a badge.`],
  ])('says what to fix in the %s', (field, change, message) => {
    expect(add(change)).toEqual(refused(field, message))
  })

  it.each([0, 101, 70.5, '70', Number.NaN, null, undefined])(
    'refuses a pass line of %j',
    (passScore) => {
      expect(add({ passScore })).toEqual(
        refused('passScore', 'Enter the pass line as a whole number from 1 to 100.'),
      )
    },
  )

  it.each([
    ['not a list', 'TF'],
    ['an item that is not text', ['TF', 7]],
    ['an item that is too long', ['x'.repeat(61)]],
    ['one too many', Array.from({ length: 21 }, (_, i) => `name ${i}`)],
  ])('refuses other names with %s', (_, aliases) => {
    expect(add({ aliases })).toEqual(
      refused(
        'aliases',
        'Enter the other names as a list of at most 20, each up to 60 characters.',
      ),
    )
  })

  it('accepts every field at its limit, and no other names', () => {
    const limits = {
      name: 'n'.repeat(MAX_NAME_LENGTH),
      aliases: Array.from({ length: MAX_ALIASES }, (_, i) => `${i} `.padEnd(MAX_NAME_LENGTH, 'a')),
      taskId: 't'.repeat(MAX_TASK_ID_LENGTH),
      passScore: 100,
    }

    expect(accepted(add(limits)).badge).toEqual({ ...limits, status: 'active' })
    expect(accepted(add({ passScore: 1 })).badge.passScore).toBe(1)
    for (const aliases of [undefined, null, []]) {
      expect(accepted(add({ aliases })).badge.aliases).toEqual([])
    }
  })

  it.each([{}, null, undefined])('asks for everything at once when sent %j', (sent) => {
    const outcome = addBadge(sent as BadgeDraft, { actor: staff, catalog })

    expect(fieldsOf(outcome)).toEqual(['name', 'taskId', 'passScore'])
  })
})

describe('editBadge', () => {
  const stored = { ...mcp, createdAt: ISSUED }
  const edit = (changes: BadgeDraft, actor: BadgeActor = staff) =>
    editBadge(stored, changes, { actor, catalog })

  it('changes what was sent and keeps the rest, the database fields included', () => {
    const outcome = edit({ passScore: 80, name: undefined })

    expect(outcome).toEqual({
      ok: true,
      value: {
        badge: { ...stored, passScore: 80 },
        event: { type: 'badge.updated', badgeId: 'b2', status: 'active' },
      },
    })
    expect(accepted(outcome).badge.createdAt).toBe(ISSUED)
  })

  it.each([
    [{ name: 'MCP author' }, { name: 'MCP author' }],
    [{ aliases: null }, { aliases: [] }],
    [{ aliases: ['Model Context Protocol'] }, { aliases: ['Model Context Protocol'] }],
    [{ taskId: 'task-10' }, { taskId: 'task-10' }],
  ])('saves %j', (changes, saved) => {
    expect(accepted(edit(changes)).badge).toEqual({ ...stored, ...saved })
    expect(accepted(edit(changes)).event?.type).toBe('badge.updated')
  })

  it.each([{}, { name: ' MCP server  author' }, { aliases: ['MCP', 'mcp', 'MCP servers'] }, null])(
    'has no event when %j changes nothing',
    (changes) => {
      expect(edit(changes as BadgeDraft)).toEqual({
        ok: true,
        value: { badge: stored, event: null },
      })
    },
  )

  it('checks the result like a new badge, against the other ones', () => {
    expect(edit({ name: 'Claude Code' })).toEqual(
      refused('name', 'The badge "Claude Code" already covers "Claude Code".'),
    )
    expect(edit({ taskId: claudeCode.taskId })).toEqual(
      refused('taskId', 'The badge "Claude Code" already uses this task.'),
    )
    expect(fieldsOf(edit({ name: null, status: 'retired' } as BadgeDraft))).toEqual([
      'draft',
      'name',
    ])
  })

  it('reads a badge row with no other names as having none', () => {
    const row = { ...mcp, aliases: null as unknown as string[] }

    expect(editBadge(row, { name: ' MCP server  author' }, { actor: staff, catalog })).toEqual({
      ok: true,
      value: { badge: { ...row, aliases: [] }, event: null },
    })
    expect(editBadge(row, { aliases: ['MCP'] }, { actor: staff, catalog: [claudeCode] }).ok).toBe(
      true,
    )
    expect(toolDemand([{ briefId: '1', track: 'A', tools: ['mcp SERVER author'] }], [row])).toEqual(
      [{ tool: 'MCP server author', badge: row, briefs: 1 }],
    )
  })

  it('leaves a retired badge retired', () => {
    expect(editBadge(codex, { passScore: 80 }, { actor: staff, catalog })).toEqual({
      ok: true,
      value: {
        badge: { ...codex, passScore: 80 },
        event: { type: 'badge.updated', badgeId: 'b3', status: 'retired' },
      },
    })
  })

  it('refuses anyone but staff', () => {
    for (const actor of [developer, scout, nobody]) {
      expect(edit({ passScore: 1 }, actor)).toEqual(
        refused('actor', 'Only NXGP staff can change the badge catalog.'),
      )
    }
  })

  it('does not move the pass line of an attempt that has started', () => {
    const started = accepted(
      startAttempt(claudeCode, {
        actor: developer,
        attempts: [],
        credentials: [],
        now: NOW,
        policy,
      }),
    ).attempt
    const harder = accepted(editBadge(claudeCode, { passScore: 90 }, { actor: staff, catalog }))
    const passed = recordResult(
      started,
      { score: 75, integrity: 'clean', reportUrl: REPORT },
      { actor: resultsJob, now: NOW },
    )

    expect(harder.badge.passScore).toBe(90)
    expect(accepted(passed).attempt.status).toBe('passed')
  })
})

describe('setBadgeStatus', () => {
  it('retires a badge and brings it back, and changes nothing else', () => {
    const stored = { ...mcp, createdAt: ISSUED }
    const retired = { ...stored, status: 'retired' } as const

    expect(setBadgeStatus(stored, 'retired', staff)).toEqual({
      ok: true,
      value: {
        badge: retired,
        event: { type: 'badge.retired', badgeId: 'b2', status: 'retired' },
      },
    })
    expect(setBadgeStatus(retired, 'active', staff)).toEqual({
      ok: true,
      value: { badge: stored, event: { type: 'badge.restored', badgeId: 'b2', status: 'active' } },
    })
  })

  it('refuses a status it has or does not know', () => {
    expect(setBadgeStatus(mcp, 'active', staff)).toEqual(
      refused('status', 'This badge is already active.'),
    )
    expect(setBadgeStatus(codex, 'retired', staff)).toEqual(
      refused('status', 'This badge is already retired.'),
    )
    expect(setBadgeStatus(mcp, 'deleted' as BadgeStatus, staff)).toEqual(
      refused('status', 'Choose whether the badge is active or retired.'),
    )
  })

  it('refuses anyone but staff', () => {
    for (const actor of [developer, scout, nobody]) {
      expect(setBadgeStatus(mcp, 'retired', actor)).toEqual(
        refused('actor', 'Only NXGP staff can change the badge catalog.'),
      )
    }
  })
})

type StartOptions = Parameters<typeof startAttempt>[1]
const start = (over: Partial<StartOptions> = {}, from = claudeCode) =>
  startAttempt(from, {
    actor: developer,
    attempts: [],
    credentials: [],
    now: NOW,
    policy,
    ...over,
  })

describe('startAttempt', () => {
  it('lets a certified developer start a task', () => {
    expect(start()).toEqual({
      ok: true,
      value: {
        attempt: attempt(),
        event: {
          type: 'badge.task_started',
          badgeId: 'b1',
          developerUserId: DEV,
          status: 'started',
        },
      },
    })
  })

  it('takes the task and the pass line from the badge', () => {
    const hard = badge('b4', 'Temporal', { taskId: 'vendor-77', passScore: 85 })
    const { attempt: started } = accepted(start({}, hard))
    const statusAt = (score: number) => {
      const sent = { score, integrity: 'clean', reportUrl: REPORT }
      return accepted(recordResult(started, sent, { actor: resultsJob, now: NOW })).attempt.status
    }

    expect(started).toEqual(attempt({ badgeId: 'b4', taskId: 'vendor-77', passScore: 85 }))
    expect([statusAt(84), statusAt(85)]).toEqual(['in_review', 'passed'])
  })

  it.each(['verified', 'certified', 'core'] as const)('is open to the %s tier', (tier) => {
    expect(start({ actor: { ...developer, tier } }).ok).toBe(true)
  })

  it.each([null, 'applicant' as DeveloperTier])('is closed to a tier of %j', (tier) => {
    expect(start({ actor: { ...developer, tier } })).toEqual(
      refused('actor', 'Badge tasks open once you pass the identity check and the skills screen.'),
    )
  })

  it.each([
    ['staff', staff],
    ['Scout', scout],
    ['a developer without a valid user id', { ...developer, userId: 'usr_x' as UserId }],
  ] as [string, BadgeActor][])('refuses %s', (_, actor) => {
    expect(start({ actor })).toEqual(
      refused('actor', 'Only a developer can take a badge task, for themself.'),
    )
  })

  it('refuses a retired badge', () => {
    expect(start({}, codex)).toEqual(
      refused('badge', 'This badge is retired, so its task is closed.'),
    )
  })

  const later = '2027-03-20T09:00:00.000Z'
  const decision = { byUserId: STAFF, reason: 'Because.', at: later }
  it.each([
    ['was never finished', attempt()],
    ['waits for staff', inReview({ receivedAt: later })],
    ['was flagged', inReview({ receivedAt: later, integrity: 'flagged' })],
    ['was failed late', { ...inReview({ receivedAt: later }), status: 'failed', decision }],
    ['was passed late', { ...inReview({ receivedAt: later }), status: 'passed', decision }],
  ] as [string, BadgeAttempt][])(
    'opens again 30 days after the start of one that %s',
    (_, last) => {
      const attempts = [last]

      expect(nextAttemptAt('b1', DEV, attempts, policy)).toBe(IN_30_DAYS)
      expect(start({ attempts, now: JUST_BEFORE_30_DAYS })).toEqual(
        refused('badge', 'You can try this badge again from 2027-03-31 09:00 UTC.'),
      )
      expect(accepted(start({ attempts, now: IN_30_DAYS })).attempt).toEqual(
        attempt({ startedAt: IN_30_DAYS }),
      )
    },
  )

  it('counts from the latest attempt, in whatever order they come', () => {
    const first = attempt({ startedAt: '2027-01-01T09:00:00Z' })

    for (const attempts of [
      [first, attempt()],
      [attempt(), first],
    ]) {
      expect(start({ attempts, now: JUST_BEFORE_30_DAYS }).ok).toBe(false)
      expect(start({ attempts, now: IN_30_DAYS }).ok).toBe(true)
    }
  })

  it("ignores other developers' and other badges' attempts and credentials", () => {
    const attempts = [attempt({ developerUserId: OTHER_DEV }), attempt({ badgeId: 'b2' })]
    const credentials = [credential({ developerUserId: OTHER_DEV }), credential({ badgeId: 'b2' })]

    expect(start({ attempts, credentials }).ok).toBe(true)
  })

  it('opens to a holder when the badge can be renewed, to the moment', () => {
    const credentials = [credential()]

    expect(start({ credentials, now: '2027-07-17T09:59:59.999Z' })).toEqual(
      refused('badge', 'You hold this badge. You can renew it from 2027-07-17 10:00 UTC.'),
    )
    expect(start({ credentials, now: '2027-07-17T10:00:00.000Z' }).ok).toBe(true)
    expect(start({ credentials, now: '2028-01-01T00:00:00.000Z' }).ok).toBe(true)
  })

  it('counts the renewed badge, not the old one that is about to expire', () => {
    const old = credential({ expiresAt: '2027-03-10T00:00:00Z' })

    for (const credentials of [
      [old, credential()],
      [credential(), old],
    ]) {
      expect(start({ credentials }).ok).toBe(false)
    }
    expect(start({ credentials: [old] }).ok).toBe(true)
  })

  it('names the later date when the settings changed after the last attempt', () => {
    const changed = { retryAfterDays: 90, renewFromDays: 60, remindAtDays: [14] }
    const held = { credentials: [credential()], policy: changed }
    const at = (startedAt: string, now: string) =>
      start({ ...held, attempts: [attempt({ startedAt })], now })

    // Renewal opens on 17 July. The wait ends on 15 September, or on 30 June.
    expect(at('2027-06-17T10:00:00Z', '2027-06-20T00:00:00Z')).toEqual(
      refused('badge', 'You hold this badge. You can renew it from 2027-09-15 10:00 UTC.'),
    )
    expect(at('2027-06-17T10:00:00Z', '2027-07-20T00:00:00Z')).toEqual(
      refused('badge', 'You can try this badge again from 2027-09-15 10:00 UTC.'),
    )
    expect(at('2027-04-01T10:00:00Z', '2027-06-20T00:00:00Z')).toEqual(
      refused('badge', 'You hold this badge. You can renew it from 2027-07-17 10:00 UTC.'),
    )
  })

  it('never says a time that is too early', () => {
    const attempts = [attempt({ startedAt: '2027-03-01T09:00:00.001Z' })]

    expect(start({ attempts })).toEqual(
      refused('badge', 'You can try this badge again from 2027-03-31 09:01 UTC.'),
    )
  })
})

describe('nextAttemptAt and renewableFrom', () => {
  it('give the page the dates to show', () => {
    const attempts = [attempt(), attempt({ badgeId: 'b2', startedAt: IN_30_DAYS })]

    expect(nextAttemptAt('b1', DEV, attempts, policy)).toBe(IN_30_DAYS)
    expect(nextAttemptAt('b1', OTHER_DEV, attempts, policy)).toBeNull()
    expect(nextAttemptAt('b3', DEV, attempts, policy)).toBeNull()
    expect(renewableFrom(credential(), policy)).toBe('2027-07-17T10:00:00.000Z')
  })
})

describe('recordResult', () => {
  const clear: VendorResult = { score: 88, integrity: 'clean', reportUrl: REPORT }
  const record = (
    sent: VendorResult = clear,
    actor: BadgeActor = resultsJob,
    to = attempt(),
    now = IN_30_DAYS,
  ) => recordResult(to, sent, { actor, now })

  it('issues the badge on a clear pass, for 12 months, with its evidence', () => {
    const outcome = recordResult({ ...attempt(), id: 'att_1' }, clear, {
      actor: resultsJob,
      now: IN_30_DAYS,
    })

    expect(outcome).toEqual({
      ok: true,
      value: {
        attempt: {
          ...attempt({
            status: 'passed',
            result: { ...clear, receivedAt: IN_30_DAYS } as AttemptResult,
          }),
          id: 'att_1',
        },
        credential: credential({ issuedAt: IN_30_DAYS, expiresAt: '2028-03-31T09:00:00.000Z' }),
        events: [
          {
            type: 'badge.task_completed',
            badgeId: 'b1',
            developerUserId: DEV,
            status: 'passed',
          },
          { type: 'credential.issued', badgeId: 'b1', developerUserId: DEV },
        ],
      },
    })
    expect(accepted(outcome).attempt.id).toBe('att_1')
  })

  it.each([
    ['2028-02-29T12:00:00.000Z', '2029-02-28T12:00:00.000Z'],
    ['2027-02-28T12:00:00.000Z', '2028-02-28T12:00:00.000Z'],
    ['2027-12-31T23:59:59.999Z', '2028-12-31T23:59:59.999Z'],
    ['2027-12-31T22:00:00.000-05:00', '2029-01-01T03:00:00.000Z'],
  ])('a badge issued at %s expires at %s', (now, expiresAt) => {
    const { credential: issued } = accepted(record(clear, resultsJob, attempt(), now))

    expect(issued?.expiresAt).toBe(expiresAt)
  })

  it.each([
    ['a score on the pass line', { score: 70 }, 'passed', []],
    [
      'a score just under it',
      { score: 69.9 },
      'in_review',
      ['The score is 69.9 and the pass line is 70.'],
    ],
    [
      'a flagged session',
      { integrity: 'flagged' },
      'in_review',
      ['The vendor flagged the session. Look at it before drawing conclusions.'],
    ],
    [
      'no integrity result',
      { integrity: undefined },
      'in_review',
      ['The vendor gave no integrity result.'],
    ],
    ['no report', { reportUrl: null }, 'in_review', ['There is no link to the task report.']],
    [
      'nothing at all',
      { score: null, integrity: null, reportUrl: undefined },
      'in_review',
      [
        'The vendor sent no usable score.',
        'The vendor gave no integrity result.',
        'There is no link to the task report.',
      ],
    ],
  ])('%s is %j', (_, change, status, reasons) => {
    const value = accepted(record({ ...clear, ...change }))

    expect(value.attempt.status).toBe(status)
    expect(reviewReasons(value.attempt)).toEqual(reasons)
    expect(value.credential !== null).toBe(status === 'passed')
    expect(value.events.map((e) => e.type)).toEqual(
      status === 'passed'
        ? ['badge.task_completed', 'credential.issued']
        : ['badge.task_completed'],
    )
    expect(value.events[0]?.status).toBe(status)
  })

  it.each(['88', Number.NaN, Number.POSITIVE_INFINITY, -1, 100.1, true, [88]])(
    'keeps no score when the vendor sends %j',
    (score) => {
      expect(accepted(record({ ...clear, score })).attempt.result?.score).toBeNull()
    },
  )

  it.each(['CLEAN', '', 1, true, null])('reads an integrity of %j as unknown', (integrity) => {
    expect(accepted(record({ ...clear, integrity })).attempt.result?.integrity).toBe('unknown')
  })

  it.each([
    'http://vendor.example/report/1',
    'javascript:alert(1)',
    'vendor.example/report/1',
    '',
    42,
    REPORT.padEnd(2001, 'x'),
    `https://vendor.example/${'é'.repeat(400)}`,
    'https://user@vendor.example/report/1',
    'https://:secret@vendor.example/report/1',
  ])('does not keep %j as a link to the report', (reportUrl) => {
    expect(accepted(record({ ...clear, reportUrl })).attempt.result?.reportUrl).toBeNull()
  })

  it('accepts 0 and 100, and tidies a link of up to 2000 characters', () => {
    const longest = REPORT.padEnd(2000, 'x')

    expect(accepted(record({ ...clear, reportUrl: longest })).credential?.evidence).toEqual([
      longest,
    ])
    expect(accepted(record({ ...clear, score: 0 })).attempt.result?.score).toBe(0)
    expect(accepted(record({ ...clear, score: 100 })).attempt.status).toBe('passed')
    expect(accepted(record({ ...clear, reportUrl: ` ${REPORT}\n` })).credential?.evidence).toEqual([
      REPORT,
    ])
  })

  it('sends a message without a body to a person rather than fail', () => {
    for (const sent of [null, undefined]) {
      const outcome = recordResult(attempt(), sent as unknown as VendorResult, {
        actor: resultsJob,
        now: NOW,
      })
      expect(accepted(outcome).attempt).toEqual(
        attempt({
          status: 'in_review',
          result: { score: null, integrity: 'unknown', reportUrl: null, receivedAt: NOW },
        }),
      )
    }
  })

  it.each(['in_review', 'passed', 'failed'] as const)(
    'takes one result, so a repeat after %s can not issue a second badge',
    (status) => {
      expect(record(clear, resultsJob, attempt({ status, result: result() }))).toEqual(
        refused('status', 'This attempt already has a result.'),
      )
    },
  )

  it('takes a result from its own job only: not from Scout, and staff decide instead', () => {
    // The form the audit log accepts for the name of a job.
    expect(RESULTS_JOB).toMatch(/^[a-z][a-z0-9_.:-]{0,63}$/)
    const jobs = ['', 'outbox-relay', `${RESULTS_JOB}-2`].map(
      (id) => ({ role: 'system', id }) as const,
    )
    const others = [scout, ...jobs, staff, developer]

    for (const actor of others) {
      expect(record(clear, actor)).toEqual(
        refused('actor', 'Only the job that reads the vendor can record a result.'),
      )
    }
  })

  it('does not change what it was given', () => {
    const given = Object.freeze(attempt())

    expect(record(Object.freeze({ ...clear }), resultsJob, given).ok).toBe(true)
    expect(given).toEqual(attempt())
  })
})

describe('reviewReasons', () => {
  it('never reads as a pass before there is a result', () => {
    expect(reviewReasons(attempt())).toEqual(['There is no result yet.'])
  })

  it('never reads a gap in the stored data as a pass', () => {
    const passed = { passScore: 70, result: result({ score: 100 }) }
    expect(reviewReasons(passed)).toEqual([])

    for (const passScore of [null, undefined, Number.NaN, 0, '', '70']) {
      expect(reviewReasons({ ...passed, passScore: passScore as number })).toEqual([
        'The attempt has no usable pass line.',
      ])
    }
    for (const gap of [{ score: undefined }, { integrity: undefined }, { reportUrl: '' }]) {
      const broken = { ...passed.result, ...gap } as AttemptResult
      expect(reviewReasons({ ...passed, result: broken })).toHaveLength(1)
    }
  })
})

describe('decideAttempt', () => {
  const decide = (
    decision: Parameters<typeof decideAttempt>[1],
    of = inReview(),
    actor: BadgeActor = staff,
  ) => decideAttempt({ ...of, id: 'att_1' }, decision, { actor, now: IN_30_DAYS })
  const made = (reason: string) => ({ byUserId: STAFF, reason, at: IN_30_DAYS })

  it('issues the badge when staff pass an attempt', () => {
    const outcome = decide({ outcome: 'passed', reason: ' Right approach,\nslow tests. ' })

    expect(outcome).toEqual({
      ok: true,
      value: {
        attempt: {
          ...inReview(),
          id: 'att_1',
          status: 'passed',
          decision: made('Right approach,\nslow tests.'),
        },
        credential: credential({ issuedAt: IN_30_DAYS, expiresAt: '2028-03-31T09:00:00.000Z' }),
        events: [
          { type: 'badge.task_decided', badgeId: 'b1', developerUserId: DEV, status: 'passed' },
          { type: 'credential.issued', badgeId: 'b1', developerUserId: DEV },
        ],
      },
    })
  })

  it('issues nothing when staff fail one, and says who decided and why', () => {
    expect(decide({ outcome: 'failed', reason: 'Two of five parts work.' })).toEqual({
      ok: true,
      value: {
        attempt: {
          ...inReview(),
          id: 'att_1',
          status: 'failed',
          decision: made('Two of five parts work.'),
        },
        credential: null,
        events: [
          { type: 'badge.task_decided', badgeId: 'b1', developerUserId: DEV, status: 'failed' },
        ],
      },
    })
  })

  it.each([
    ['the developer', developer, 'Only NXGP staff can decide whether an attempt passed.'],
    ['an automated job', resultsJob, 'Only NXGP staff can decide whether an attempt passed.'],
    ['staff without a valid id', nobody, 'Only NXGP staff can decide whether an attempt passed.'],
    [
      'staff who took the task',
      { role: 'staff', userId: DEV },
      'You took this task yourself. Another staff member decides.',
    ],
  ] as [string, BadgeActor, string][])('refuses %s', (_, actor, message) => {
    for (const outcome of ['passed', 'failed']) {
      expect(decide({ outcome, reason: 'Because.' }, inReview(), actor)).toEqual(
        refused('actor', message),
      )
    }
  })

  it.each([
    ['a flagged session', { score: 90, integrity: 'flagged' }],
    ['no integrity result', { score: 90, integrity: 'unknown' }],
    ['no score', { score: null }],
  ] as [string, Partial<AttemptResult>][])('can go either way after %s', (_, over) => {
    for (const outcome of ['passed', 'failed'] as const) {
      const value = accepted(decide({ outcome, reason: 'Seen.' }, inReview(over)))

      expect(value.attempt.status).toBe(outcome)
      expect(value.credential !== null).toBe(outcome === 'passed')
    }
  })

  it('can pass an attempt whose stored pass line is missing', () => {
    const broken = { ...inReview(), passScore: null as unknown as number }

    expect(accepted(decide({ outcome: 'passed', reason: 'Seen.' }, broken)).credential).toEqual(
      credential({ issuedAt: IN_30_DAYS, expiresAt: '2028-03-31T09:00:00.000Z' }),
    )
  })

  it('decides only what is waiting for a decision', () => {
    const fine = { outcome: 'passed', reason: 'Fine.' }

    expect(decide(fine, attempt())).toEqual(refused('status', 'This attempt has no result yet.'))
    expect(decide(fine, attempt({ status: 'in_review' }))).toEqual(
      refused('status', 'This attempt has no result yet.'),
    )
    for (const status of ['passed', 'failed'] as const) {
      expect(decide(fine, { ...inReview(), status })).toEqual(
        refused('status', 'This attempt is already decided.'),
      )
    }
  })

  it('asks for a result and a reason', () => {
    const ask = 'Say why you decided so.'

    for (const outcome of [undefined, null, 'pass', 'in_review', 'started']) {
      expect(decide({ outcome, reason: 'Fine.' })).toEqual(
        refused('outcome', 'Choose whether the attempt passed or failed.'),
      )
    }
    for (const reason of [undefined, null, '', ' \u200b\n', '\u0000', 7]) {
      expect(decide({ outcome: 'failed', reason })).toEqual(refused('reason', ask))
    }
    expect(decide({ outcome: 'failed', reason: 'x'.repeat(MAX_REASON_LENGTH + 1) })).toEqual(
      refused('reason', 'Keep it to 1000 characters. It has 1001.'),
    )
    expect(decide({ outcome: 'failed', reason: 'x'.repeat(MAX_REASON_LENGTH) }).ok).toBe(true)
    for (const nothing of [{}, null, undefined]) {
      expect(fieldsOf(decide(nothing as Parameters<typeof decideAttempt>[1]))).toEqual([
        'outcome',
        'reason',
      ])
    }
  })

  it('keeps a reason in any script, without what the database can not store', () => {
    const reason = 'می\u200cشود\u0000\ud800 \u0000\ud800👩\u200d💻'

    expect(accepted(decide({ outcome: 'failed', reason })).attempt.decision?.reason).toBe(
      'می\u200cشود 👩\u200d💻',
    )
  })

  it('passes nobody without evidence, and lets staff add it', () => {
    const noReport = inReview({ reportUrl: null })
    const ask = 'Add the https link to the task report. A badge needs evidence behind it.'
    const pass = { outcome: 'passed', reason: 'Fine.' }

    expect(decide(pass, noReport)).toEqual(refused('reportUrl', ask))
    expect(decide({ ...pass, reportUrl: 'javascript:alert(1)' }, noReport)).toEqual(
      refused('reportUrl', ask),
    )
    const added = accepted(decide({ ...pass, reportUrl: REPORT }, noReport))
    expect(added.attempt.result?.reportUrl).toBe(REPORT)
    expect(added.credential?.evidence).toEqual([REPORT])
    expect(decide({ outcome: 'failed', reason: 'No.' }, noReport).ok).toBe(true)
    expect(decide(pass, inReview({ reportUrl: '' }))).toEqual(refused('reportUrl', ask))
  })

  it("does not replace the vendor's report", () => {
    const decision = { outcome: 'passed', reason: 'Fine.', reportUrl: 'https://other.example/' }

    expect(accepted(decide(decision)).credential?.evidence).toEqual([REPORT])
  })

  it('takes nothing away when a renewal fails', () => {
    const held = [credential({ expiresAt: '2027-04-15T00:00:00Z' })]
    const failed = accepted(decide({ outcome: 'failed', reason: 'Not this time.' }))

    expect(failed.credential).toBeNull()
    expect(profileBadges(DEV, held, catalog, IN_30_DAYS)).toHaveLength(1)
  })
})

describe('developerView', () => {
  it('shows the status and the date to try again, and nothing a developer must not see', () => {
    const decision = { byUserId: STAFF, reason: 'STAFF-REASON', at: NOW }
    const flagged = { ...inReview({ integrity: 'flagged', score: 12 }), decision }
    const stored = { ...flagged, id: 'att_1', taskId: 'task-secret' }

    expect(developerView(stored, policy)).toEqual({
      badgeId: 'b1',
      status: 'in_review',
      startedAt: NOW,
      nextAttemptAt: IN_30_DAYS,
    })
    expect(JSON.stringify(developerView(stored, policy))).not.toMatch(
      /STAFF|flagged|12|vendor|secret|att_1/,
    )
  })

  it('gives the same date as nextAttemptAt, in UTC, for every status', () => {
    const startedAt = '2027-03-01T14:30:00.000+05:30'

    for (const status of ['started', 'in_review', 'passed', 'failed'] as const) {
      const view = developerView(attempt({ status, startedAt }), policy)

      expect(view.startedAt).toBe(NOW)
      expect(view.nextAttemptAt).toBe(nextAttemptAt('b1', DEV, [attempt({ startedAt })], policy))
    }
    expect(() => developerView(attempt({ startedAt: 'yesterday' }), policy)).toThrow(
      /^startedAt must/,
    )
    expect(() => developerView(attempt(), { ...policy, retryAfterDays: 0 })).toThrow(
      new RangeError('retryAfterDays must be whole days from 1 to 305, got 0'),
    )
  })
})

describe('liveCredentials', () => {
  it('drops a badge the moment it expires', () => {
    const one = [credential()]

    expect(liveCredentials(one, '2027-09-15T09:59:59.999Z')).toEqual(one)
    expect(liveCredentials(one, EXPIRES)).toEqual([])
    expect(liveCredentials(one, '2027-09-15T05:00:00.000-05:00')).toEqual([])
  })

  it('counts a badge from the moment it is issued, with evidence behind it', () => {
    expect(liveCredentials([credential()], ISSUED)).toHaveLength(1)
    expect(liveCredentials([credential()], '2026-09-15T09:59:59.999Z')).toEqual([])
    for (const evidence of [[], [' ']]) {
      expect(liveCredentials([credential({ evidence })], NOW)).toEqual([])
    }
    expect(liveCredentials([credential({ evidence: [' ', REPORT] })], NOW)).toHaveLength(1)
  })

  it('counts a renewal 12 months from the new pass, not from the old expiry', () => {
    const old = credential({ expiresAt: '2027-04-15T00:00:00Z' })
    const sent = { score: 90, integrity: 'clean', reportUrl: REPORT }
    const passed = accepted(recordResult(attempt(), sent, { actor: resultsJob, now: NOW }))
    const renewed = passed.credential

    expect(renewed?.expiresAt).toBe('2028-03-01T09:00:00.000Z')
    expect(liveCredentials(renewed ? [old, renewed] : [], '2027-04-20T00:00:00Z')).toEqual(
      renewed ? [renewed] : [],
    )
  })

  it('does not let one row with no evidence column break the rest', () => {
    const broken = credential({ badgeId: 'b2', evidence: null as unknown as string[] })

    expect(liveCredentials([broken, credential()], NOW)).toEqual([credential()])
    expect(profileBadges(DEV, [broken, credential()], catalog, NOW)).toHaveLength(1)
  })

  it('keeps the longer one after a renewal, one for each developer and badge', () => {
    const renewed = { ...credential({ expiresAt: '2028-01-01T00:00:00Z' }), id: 'crd_2' }
    const old = { ...credential(), id: 'crd_1' }
    const others = [
      { ...credential({ badgeId: 'b2' }), id: 'crd_3' },
      { ...credential({ developerUserId: OTHER_DEV }), id: 'crd_4' },
    ]

    for (const held of [
      [old, renewed, ...others],
      [renewed, old, ...others],
    ]) {
      expect(liveCredentials(held, NOW).map((c) => c.id)).toEqual(['crd_2', 'crd_3', 'crd_4'])
    }
  })
})

describe('remindersDue', () => {
  const remind = (
    credentials: BadgeCredential[],
    now: string,
    over: Partial<Parameters<typeof remindersDue>[1]> = {},
  ) => remindersDue(credentials, { catalog, attempts: [], now, policy, ...over })
  const AT_60 = '2027-07-17T10:00:00.000Z'
  const AT_14 = '2027-09-01T10:00:00.000Z'

  it('goes out on the day, to the moment, with the credential to save', () => {
    const stored = { ...credential(), id: 'crd_1' }
    const options = { catalog, attempts: [], now: AT_60, policy }

    expect(remind([credential()], '2027-07-17T09:59:59.999Z')).toEqual([])
    expect(remindersDue([stored], options)).toEqual([
      {
        credential: { ...stored, remindedAt: AT_60 },
        renewFrom: AT_60,
        event: { type: 'credential.expiring', badgeId: 'b1', developerUserId: DEV },
      },
    ])
    expect(remindersDue([stored], options)[0]?.credential.id).toBe('crd_1')
    expect(stored.remindedAt).toBeNull()
  })

  it.each([[[60, 14]], [[14, 60]]])('goes out once for each of the days %j', (remindAtDays) => {
    const over = { policy: { ...policy, remindAtDays } }
    const first = credential({ remindedAt: AT_60 })
    const second = credential({ remindedAt: AT_14 })

    expect(remind([first], '2027-09-01T09:59:59.999Z', over)).toEqual([])
    expect(remind([first], AT_14, over)).toHaveLength(1)
    expect(remind([second], '2027-09-15T09:59:59.999Z', over)).toEqual([])
  })

  it('sends one after a gap, not one for each day missed', () => {
    const [sent] = remind([credential()], '2027-09-10T00:00:00.000Z')

    expect(sent?.credential.remindedAt).toBe('2027-09-10T00:00:00.000Z')
    expect(remind(sent ? [sent.credential] : [], '2027-09-10T00:00:00.001Z')).toEqual([])
  })

  it('sends none once the badge was renewed or has expired', () => {
    const renewed = credential({ expiresAt: '2028-09-01T00:00:00Z' })

    expect(remind([credential(), renewed], AT_60)).toEqual([])
    expect(remind([credential()], EXPIRES)).toEqual([])
  })

  it('does not offer to renew a badge that is retired or gone', () => {
    const held = ['b3', 'b2', 'b7'].map((badgeId) => credential({ badgeId }))

    expect(remind(held, AT_60).map((r) => [r.credential.badgeId, r.renewFrom])).toEqual([
      ['b3', null],
      ['b2', AT_60],
      ['b7', null],
    ])
  })

  it.each(['started', 'in_review', 'passed', 'failed'] as const)(
    'still goes out when the wait after one that is %s ends after the badge',
    (status) => {
      const attempts = [attempt({ status, startedAt: '2027-08-25T10:00:00.000Z' })]

      expect(remind([credential()], AT_14, { attempts }).map((r) => r.renewFrom)).toEqual([
        '2027-09-24T10:00:00.000Z',
      ])
    },
  )

  it('says when a renewal can start, the same moment as startAttempt', () => {
    const tried = attempt({ startedAt: '2027-08-11T10:00:00.000Z' })
    const others = [
      attempt({ developerUserId: OTHER_DEV, startedAt: AT_14 }),
      attempt({ badgeId: 'b2', startedAt: AT_14 }),
      tried,
    ]
    const [due] = remind([credential()], AT_14, { attempts: others })
    const at = (now: string) => start({ now, attempts: [tried], credentials: [credential()] }).ok

    expect(due?.renewFrom).toBe('2027-09-10T10:00:00.000Z')
    expect(at('2027-09-10T09:59:59.999Z')).toBe(false)
    expect(at('2027-09-10T10:00:00.000Z')).toBe(true)
    for (const startedAt of ['2027-08-02T10:00:00.000Z', '2027-07-20T10:00:00.000Z']) {
      const over = { attempts: [attempt({ startedAt })] }
      expect(remind([credential()], AT_14, over)[0]?.renewFrom).toBe(AT_14)
    }
  })
})

describe('profileBadges', () => {
  it('shows the live badges of one developer, latest first, then by name', () => {
    const held = [
      credential(),
      credential({ badgeId: 'b2', issuedAt: '2026-12-01T00:00:00Z' }),
      credential({ badgeId: 'b3' }),
      credential({ badgeId: 'b2', developerUserId: OTHER_DEV }),
    ]
    const latest = '2026-12-01T00:00:00Z'

    for (const order of orders(held)) {
      const given = Object.freeze([...order])

      expect(profileBadges(DEV, given, catalog, NOW)).toEqual([
        { badgeId: 'b2', name: 'MCP server author', issuedAt: latest, expiresAt: EXPIRES },
        { badgeId: 'b1', name: 'Claude Code', issuedAt: ISSUED, expiresAt: EXPIRES },
        { badgeId: 'b3', name: 'Codex', issuedAt: ISSUED, expiresAt: EXPIRES },
      ])
    }
  })

  it('drops an expired badge from the profile and from search at the same moment', () => {
    const just = '2027-09-15T09:59:59.999Z'

    expect(profileBadges(DEV, [credential()], catalog, just)).toHaveLength(1)
    expect(badgeFilters([credential()], catalog, just)).toHaveLength(1)
    expect(profileBadges(DEV, [credential()], catalog, EXPIRES)).toEqual([])
    expect(badgeFilters([credential()], catalog, EXPIRES)).toEqual([])
  })

  it('gives away neither the report nor the pass line', () => {
    const shown = JSON.stringify(profileBadges(DEV, [credential()], catalog, NOW))

    expect(shown).not.toMatch(/vendor|https|task|70/)
  })

  it('leaves out a badge it has no name for', () => {
    expect(profileBadges(DEV, [credential({ badgeId: 'gone' })], catalog, NOW)).toEqual([])
  })
})

describe('badgeFilters', () => {
  it('counts the developers who hold each badge, most held first, then by name', () => {
    const held = [
      credential({ badgeId: 'b3' }),
      credential(),
      credential({ badgeId: 'b2' }),
      credential({ badgeId: 'b2', developerUserId: OTHER_DEV }),
      credential({ badgeId: 'b2', developerUserId: OTHER_DEV, expiresAt: '2028-01-01T00:00:00Z' }),
      credential({ developerUserId: THIRD_DEV, expiresAt: NOW }),
    ]
    const unheld = badge('b4', 'Temporal')

    for (const order of orders([unheld, codex, mcp, claudeCode])) {
      expect(badgeFilters(held, order, NOW)).toEqual([
        { badgeId: 'b2', name: 'MCP server author', developers: 2 },
        { badgeId: 'b1', name: 'Claude Code', developers: 1 },
        { badgeId: 'b3', name: 'Codex', developers: 1 },
      ])
    }
  })
})

describe('toolDemand', () => {
  const brief = (briefId: string, tools: string[], track = 'Mobile') => ({ briefId, track, tools })

  it('counts the briefs that ask for each tool, most asked first, then by name', () => {
    const briefs = [
      brief('1', ['Zod', 'mcp', 'Detox ', 'claude code']),
      brief('2', ['MCP servers', 'MCP server author', 'detox', 'DETOX']),
      brief('3', ['Ｃｌａｕｄｅ\u00a0Code', 'MCP', ' ', '\u200b', 'codex']),
      brief('3', ['MCP']),
    ]

    expect(toolDemand(briefs, catalog)).toEqual([
      { tool: 'MCP server author', badge: mcp, briefs: 3 },
      { tool: 'Claude Code', badge: claudeCode, briefs: 2 },
      { tool: 'Detox', badge: null, briefs: 2 },
      { tool: 'Codex', badge: codex, briefs: 1 },
      { tool: 'Zod', badge: null, briefs: 1 },
    ])
    for (const order of orders(['dbt', 'Codex', 'Claude Code', 'Zod'])) {
      const names = toolDemand([brief('1', order)], catalog).map(({ tool }) => tool)
      expect(names).toEqual(['Claude Code', 'Codex', 'Zod', 'dbt'])
    }
  })

  it('keeps tools apart that differ by a sign', () => {
    const tools = toolDemand([brief('1', ['C', 'C++', 'C#'])], catalog).map(({ tool }) => tool)

    expect(tools).toEqual(['C', 'C#', 'C++'])
  })

  it('cuts a long text short, and is empty without briefs', () => {
    const [long] = toolDemand([brief('1', ['x'.repeat(50)])], catalog)

    expect(long?.tool).toBe(`${'x'.repeat(40)}...`)
    expect(toolDemand([], catalog)).toEqual([])
  })
})

describe('suggestBadges', () => {
  const temporal = badge('b4', 'Temporal')
  const all = [...catalog, temporal]
  const briefs = [
    { briefId: '1', track: 'Mobile', tools: ['Temporal', 'Claude Code', 'Codex', 'Detox'] },
    { briefId: '2', track: 'Mobile', tools: ['Temporal', 'Codex'] },
    { briefId: '3', track: 'Agents', tools: ['MCP', 'Claude Code'] },
    { briefId: '4', track: 'Agents', tools: ['MCP', 'Claude Code'] },
    { briefId: '5', track: 'Data', tools: ['MCP'] },
  ]
  const suggest = (tracks: string[], over: Partial<Parameters<typeof suggestBadges>[0]> = {}) =>
    suggestBadges({
      actor: developer,
      attempts: [],
      credentials: [],
      now: NOW,
      policy,
      catalog: all,
      tracks,
      briefs,
      ...over,
    })
  const ids = (found: { badgeId: string }[]) => found.map(({ badgeId }) => badgeId)

  it("suggests what briefs in the developer's tracks ask for, most asked first", () => {
    expect(suggest(['Mobile'])).toEqual([
      { badgeId: 'b4', name: 'Temporal', briefs: 2 },
      { badgeId: 'b1', name: 'Claude Code', briefs: 1 },
    ])
    expect(suggest(['Mobile', 'Agents'])).toEqual([
      { badgeId: 'b1', name: 'Claude Code', briefs: 3 },
      { badgeId: 'b2', name: 'MCP server author', briefs: 2 },
      { badgeId: 'b4', name: 'Temporal', briefs: 2 },
    ])
    expect(suggest([])).toEqual([])
  })

  it('leaves out a badge they hold, even one they can renew', () => {
    const renewable = credential({ expiresAt: '2027-03-20T00:00:00Z' })

    expect(ids(suggest(['Mobile'], { credentials: [credential()] }))).toEqual(['b4'])
    expect(ids(suggest(['Mobile'], { credentials: [renewable] }))).toEqual(['b4'])
    expect(
      ids(suggest(['Mobile'], { credentials: [credential({ developerUserId: OTHER_DEV })] })),
    ).toEqual(['b4', 'b1'])
  })

  it('leaves out a task they have to wait for', () => {
    const attempts = [attempt()]

    expect(ids(suggest(['Mobile'], { attempts }))).toEqual(['b4'])
    expect(ids(suggest(['Mobile'], { attempts, now: IN_30_DAYS }))).toEqual(['b4', 'b1'])
  })

  it('has nothing for someone who can not take a task', () => {
    expect(suggest(['Mobile'], { actor: { ...developer, tier: null } })).toEqual([])
    expect(suggest(['Mobile'], { actor: staff })).toEqual([])
    expect(suggest(['Mobile'], { actor: scout })).toEqual([])
  })
})

describe('settings and times', () => {
  it.each([
    [{ retryAfterDays: 0 }, 'retryAfterDays must be whole days from 1 to 305, got 0'],
    [{ retryAfterDays: 306 }, 'retryAfterDays must be whole days from 1 to 305, got 306'],
    [{ retryAfterDays: 1.5 }, 'retryAfterDays must be whole days from 1 to 305, got 1.5'],
    [{ renewFromDays: 365 }, 'renewFromDays must be whole days from 1 to 364, got 365'],
    [{ renewFromDays: Number.NaN }, 'renewFromDays must be whole days from 1 to 364, got NaN'],
    [
      { retryAfterDays: 306, remindAtDays: [14] },
      'retryAfterDays must be whole days from 1 to 305, got 306',
    ],
    [{ remindAtDays: [] }, 'remindAtDays must name at least one day'],
    [{ remindAtDays: [14, 0] }, 'remindAtDays must be whole days from 1 to 60, got 0'],
    [{ remindAtDays: [61] }, 'remindAtDays must be whole days from 1 to 60, got 61'],
  ])('throws on settings of %j', (change, message) => {
    const bad = { ...policy, ...change }

    for (const call of [
      () => checkPolicy(bad),
      () => start({ policy: bad }),
      () => nextAttemptAt('b1', DEV, [], bad),
      () => renewableFrom(credential(), bad),
      () => remindersDue([], { catalog, attempts: [], now: NOW, policy: bad }),
    ]) {
      expect(call).toThrow(new RangeError(message))
    }
  })

  it('accepts settings at their limits, where a new badge can be renewed as promised', () => {
    const passed = attempt({ status: 'passed', result: result({ score: 90 }) })
    const held = credential({ issuedAt: NOW, expiresAt: '2028-03-01T09:00:00.000Z' })

    for (const [retryAfterDays, renewFromDays] of [
      [1, 364],
      [364, 1],
      [305, 60],
    ] as const) {
      const limits = { retryAfterDays, renewFromDays, remindAtDays: [renewFromDays, 1] }
      const from = renewableFrom(held, limits)
      const renew = { attempts: [passed], credentials: [held], policy: limits, now: from }

      expect(() => checkPolicy(limits)).not.toThrow()
      expect(start(renew).ok).toBe(true)
    }
  })

  it.each([
    '',
    'yesterday',
    '2027-03-01',
    '2027-03-01T09:00:00',
    '2027-02-30T09:00:00Z',
    '2027-13-01T09:00:00Z',
  ])('throws on a `now` of %j in every rule, rather than guess', (now) => {
    const got = JSON.stringify(now)
    const message = `now must be an ISO timestamp string with a time zone, got ${got}`

    for (const call of [
      () => start({ now }),
      () => recordResult(attempt(), {}, { actor: resultsJob, now }),
      () => decideAttempt(inReview(), { outcome: 'failed', reason: 'No.' }, { actor: staff, now }),
      () => liveCredentials([], now),
      () => remindersDue([], { catalog, attempts: [], now, policy }),
      () => profileBadges(DEV, [], catalog, now),
      () => badgeFilters([], catalog, now),
    ]) {
      expect(call).toThrow(new RangeError(message))
    }
  })

  it('says what it got when a time is not a string, as a Date from a driver is', () => {
    const date = new Date(NOW) as unknown as string

    expect(() => start({ now: date })).toThrow(
      new RangeError(
        'now must be an ISO timestamp string with a time zone, got object, not a string',
      ),
    )
    for (const now of ['2027-03-01 09:00:00+00', '2027-03-01T09:00:00+00']) {
      expect(() => start({ now })).toThrow(/^now must be an ISO timestamp string with a time/)
    }
    expect(start({ now: '2027-03-01T09:00:00.000000+00:00' }).ok).toBe(true)
  })

  it('names the stored time that is broken', () => {
    const bad = 'yesterday'

    expect(() => start({ attempts: [attempt({ startedAt: bad })] })).toThrow(/^startedAt must/)
    expect(() => liveCredentials([credential({ issuedAt: bad })], NOW)).toThrow(/^issuedAt must/)
    expect(() => liveCredentials([credential({ expiresAt: bad })], NOW)).toThrow(/^expiresAt must/)
    expect(() => renewableFrom(credential({ expiresAt: bad }), policy)).toThrow(/^expiresAt must/)
    expect(() =>
      remindersDue([credential({ remindedAt: bad })], {
        catalog,
        attempts: [],
        now: NOW,
        policy,
      }),
    ).toThrow(/^remindedAt must/)
  })

  it('compares instants and stores UTC when a time comes in another zone', () => {
    const attempts = [attempt({ startedAt: '2027-03-01T14:30:00.123456+05:30' })]

    expect(start({ attempts, now: '2027-03-31T04:00:00.122-05:00' }).ok).toBe(false)
    expect(accepted(start({ attempts, now: '2027-03-31T04:00:00.123-0500' })).attempt).toEqual(
      attempt({ startedAt: '2027-03-31T09:00:00.123Z' }),
    )

    const now = '2027-03-01T14:30:00.000+05:30'
    const sent = { score: 90, integrity: 'clean', reportUrl: REPORT }
    const passed = accepted(recordResult(attempt(), sent, { actor: resultsJob, now }))
    const fine = { outcome: 'passed', reason: 'Fine.' }
    const byStaff = accepted(decideAttempt(inReview(), fine, { actor: staff, now }))
    const soon = credential({ expiresAt: '2027-03-10T00:00:00Z' })
    const [reminder] = remindersDue([soon], { catalog, attempts: [], now, policy })
    expect([
      passed.attempt.result?.receivedAt,
      passed.credential?.issuedAt,
      byStaff.attempt.decision?.at,
      byStaff.credential?.issuedAt,
      reminder?.credential.remindedAt,
      reminder?.renewFrom,
    ]).toEqual(Array(6).fill(NOW))
  })
})

describe('people decide', () => {
  it('lets no automated process record a fail, whatever the vendor sends', () => {
    for (const score of [0, 69, 70, 100, null]) {
      for (const integrity of ['clean', 'flagged', 'unknown']) {
        for (const reportUrl of [REPORT, null]) {
          const sent = { score, integrity, reportUrl }
          const { attempt: saved } = accepted(
            recordResult(attempt(), sent, { actor: resultsJob, now: NOW }),
          )

          expect(['passed', 'in_review']).toContain(saved.status)
          expect(saved.decision).toBeNull()
        }
      }
    }
  })
})

it('needs no code change for a new tool, from the catalog to search and back', () => {
  const added = accepted(
    addBadge({ name: 'Detox', taskId: 'task-d', passScore: 60 }, { actor: staff, catalog }),
  )
  const detox: Badge = { ...added.badge, id: 'b9' }
  const all = [...catalog, detox]
  const { attempt: started } = accepted(start({}, detox))
  const sent = { score: 91, integrity: 'clean', reportUrl: REPORT }
  const passed = accepted(recordResult(started, sent, { actor: resultsJob, now: NOW }))
  const held = passed.credential ? [passed.credential] : []

  expect(profileBadges(DEV, held, all, NOW)).toEqual([
    { badgeId: 'b9', name: 'Detox', issuedAt: NOW, expiresAt: '2028-03-01T09:00:00.000Z' },
  ])
  expect(badgeFilters(held, all, NOW)).toEqual([{ badgeId: 'b9', name: 'Detox', developers: 1 }])

  const retired = accepted(setBadgeStatus(detox, 'retired', staff)).badge
  const after = [...catalog, retired]
  expect(start({ now: IN_30_DAYS }, retired).ok).toBe(false)
  expect(profileBadges(DEV, held, after, IN_30_DAYS)).toHaveLength(1)
  expect(badgeFilters(held, after, '2028-03-01T09:00:00.000Z')).toEqual([])
})
