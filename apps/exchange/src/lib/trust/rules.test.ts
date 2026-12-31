import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import type { Standing } from '../certification/rules'
import * as rules from './rules'
import {
  ACTIONS,
  type ActionRequest,
  type CaseFacts,
  type NoteFacts,
  type AccountLink,
  type AccountStanding,
  type CaseAction,
  type Evidence,
  PLAYBOOK,
  PUBLIC_SURFACES,
  REPORT_ACKNOWLEDGEMENT,
  SCOUT_LABEL,
  SIGNAL_TYPES,
  type Signal,
  type TrustActor,
  type TrustCase,
  canShowOn,
  detectContactBeforeContract,
  detectIdentityMismatch,
  detectLinkedAccounts,
  detectLocationAnomaly,
  detectReviewCollusion,
  draftScoutSummary,
  fileReport,
  isPublic,
  openCase,
  playbook,
  playbookFor,
  publicOnly,
  queue,
  recordScoutNote,
  takeAction,
  showInSearchAndMatching,
  subjectView,
  SUSPENDED_NOTICE,
  MAX_EARLIER_MESSAGES,
  MAX_EVIDENCE_PER_SIGNAL,
  MAX_LISTED_REPORTERS,
  MAX_REPORTS_PER_CASE,
  MAX_PREVIOUS_CASES,
  visibleSurfaces,
} from './rules'

// Invented ids and data only.
const uid = (n: number) => `usr_${String(n).padStart(26, '0')}` as UserId
const SUBJECT = uid(1)
const STAFF = uid(2)
const OTHER_STAFF = uid(3)
const REPORTER = uid(4)
const NOW = '2027-03-10T12:00:00Z'
const EARLIER = '2027-03-09T12:00:00Z'
const POLICY_LOC = { hopWindowHours: 24, hopMinCountries: 3 }
const POLICY_REPORT = { maxReportsPerDay: 3, escalateAtReporters: 3 }

const staff = (userId: UserId = STAFF): TrustActor => ({ role: 'staff', userId })
const scout: TrustActor = { role: 'system', id: 'scout' }

function signal(over: Partial<Signal> = {}): Signal {
  return {
    type: 'identity_mismatch',
    subjectUserId: SUBJECT,
    item: null,
    evidence: [{ kind: 'interview', ref: 'int_1', detail: 'face does not match' }],
    severity: 'high',
    detectedAt: EARLIER,
    ...over,
  }
}

function opened(over: Partial<Signal> = {}, id = 'case_1'): TrustCase {
  const result = openCase(signal(over), { existingCases: [], now: NOW })
  if (!result.ok || result.value.outcome !== 'created') throw new Error('setup failed')
  return { id, ...result.value.case }
}

/** The queue, for tests that expect it to read. */
const listQueue = (...args: Parameters<typeof queue>) => ok(queue(...args))

type WithFacts = ActionRequest &
  Partial<Omit<CaseFacts, 'actorLinkedUserIds' | 'subjectTiedUserIds'>>

/**
 * Runs an action, splitting off the facts the server reads from the database. Facts a test
 * leaves out are the plain ones: no links or ties, no paused listings, no organizations in
 * common, so each test says only what it is about.
 */
function perform<T extends TrustCase>(
  c: T,
  request: WithFacts,
  options: {
    actor: TrustActor
    reason: unknown
    now: string
    linked?: readonly UserId[]
    tied?: readonly UserId[]
    everyReporter?: readonly UserId[]
  },
) {
  // A request that isn't a record is passed on as it is, to test how it is refused.
  const {
    account,
    ownedListingIds,
    pausedListingIds,
    talentListing,
    caseReviewIds,
    actorOrgIds,
    caseOrgIds,
    reviewClientOrgIds,
    ...rest
  } = (request ?? {}) as WithFacts & Partial<CaseFacts>
  const asked = typeof request === 'object' && request !== null ? rest : request
  return takeAction(c, asked as ActionRequest, {
    actor: options.actor,
    reason: options.reason,
    now: options.now,
    facts: {
      actorLinkedUserIds: options.linked ?? [],
      subjectTiedUserIds: options.tied ?? [],
      everyReporterUserIds: options.everyReporter,
      account,
      ownedListingIds,
      pausedListingIds: pausedListingIds ?? [],
      talentListing,
      caseReviewIds,
      actorOrgIds: actorOrgIds ?? [],
      caseOrgIds: caseOrgIds ?? [],
      reviewClientOrgIds: reviewClientOrgIds ?? [],
    },
  })
}

/** What the server reads for a staff member's note: no ties anywhere. */
const NOTE_FACTS: NoteFacts = {
  actorLinkedUserIds: [],
  subjectTiedUserIds: [],
  actorOrgIds: [],
  caseOrgIds: [],
}

/**
 * Files a report from one object, as the tests write it: the parts the server reads from the
 * database (the item's owner and who it is about, the cases, the reporter's recent reports)
 * go to `facts`, the rest is the request.
 */
function report(input: Record<string, unknown>) {
  const { item, existingCases, reporterReportTimes, ...rest } = input
  const record = typeof item === 'object' && item !== null
  const { ownerUserId, aboutUserId, ...ref } = (record ? item : {}) as Record<string, unknown>
  // A review or message names who else it is about; tests that don't say mean no one.
  const about = record && 'aboutUserId' in (item as object) ? aboutUserId : null
  return fileReport(
    { ...rest, item: record ? ref : item } as never,
    {
      ownerUserId,
      aboutUserId: about,
      existingCases,
      reporterReportTimes,
    } as never,
  )
}

const ok = <T>(r: { ok: boolean } & ({ ok: true; value: T } | { ok: false })): T => {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`)
  return (r as { ok: true; value: T }).value
}
const problems = (r: { ok: boolean; problems?: { field: string; message: string }[] }) => {
  if (r.ok) throw new Error('expected a refusal')
  return r.problems ?? []
}

describe('openCase', () => {
  it.each(SIGNAL_TYPES.filter((t) => t !== 'user_report'))(
    'creates a case with the evidence attached for %s',
    (type) => {
      const value = ok(openCase(signal({ type }), { existingCases: [], now: NOW }))
      expect(value.outcome).toBe('created')
      expect(value.case).toMatchObject({
        type,
        status: 'open',
        severity: 'high',
        subjectUserId: SUBJECT,
        evidence: [{ kind: 'interview', ref: 'int_1', detail: 'face does not match' }],
        openedAt: '2027-03-09T12:00:00.000Z',
        updatedAt: '2027-03-10T12:00:00.000Z',
        actions: [],
        scoutNotes: [],
        closed: null,
      })
      expect(value.event).toEqual({
        type: 'trust.case_opened',
        subjectUserId: SUBJECT,
        signalType: type,
        severity: 'high',
      })
    },
  )

  it('leaves reports to fileReport, which acknowledges and limits them', () => {
    expect(
      message(openCase(signal({ type: 'user_report' }), { existingCases: [], now: NOW })),
    ).toBe('Reports are filed with fileReport, not opened as a signal.')
  })

  it('refuses a signal without evidence', () => {
    for (const evidence of [[], null, undefined, 'x'] as never[]) {
      expect(
        problems(openCase(signal({ evidence }), { existingCases: [], now: NOW }))[0].field,
      ).toBe('evidence')
    }
  })

  it('refuses evidence it cannot read, and keeps only known fields', () => {
    const bad: unknown[] = [
      { kind: 'nope', ref: 'a' },
      { kind: 'login', ref: '' },
      { kind: 'login', ref: ' padded ' },
      { kind: 'login', ref: 'x'.repeat(201) },
      { kind: 'login', ref: 'a', detail: '' },
      { kind: 'login', ref: 'a', detail: 'x'.repeat(301) },
      null,
      'login',
    ]
    for (const e of bad) {
      expect(
        problems(
          openCase(signal({ evidence: [e as Evidence] }), { existingCases: [], now: NOW }),
        )[0].field,
      ).toBe('evidence')
    }
    const value = ok(
      openCase(
        signal({ evidence: [{ kind: 'login', ref: 'a', extra: 'secret' } as unknown as Evidence] }),
        { existingCases: [], now: NOW },
      ),
    )
    expect(value.case).toMatchObject({ evidence: [{ kind: 'login', ref: 'a' }] })
    expect(JSON.stringify(value.case)).not.toContain('secret')
  })

  it('refuses too much evidence and drops repeats', () => {
    const many = Array.from(
      { length: 101 },
      (_, i) => ({ kind: 'login', ref: `l${i}` }) as Evidence,
    )
    expect(
      problems(openCase(signal({ evidence: many }), { existingCases: [], now: NOW })),
    ).toHaveLength(1)
    const dup = ok(
      openCase(
        signal({
          evidence: [
            { kind: 'login', ref: 'a' },
            { kind: 'login', ref: 'a', detail: 'again' },
          ],
        }),
        { existingCases: [], now: NOW },
      ),
    )
    expect(dup.case.evidence).toHaveLength(1)
  })

  it('refuses an unknown type, severity, subject, item or time, and says which', () => {
    const time = 'When the signal was found could not be read, or is in the future.'
    const cases: [Partial<Signal>, string, string][] = [
      [{ type: 'bogus' as never }, 'signal', 'This is not a known signal.'],
      [{ severity: 'severe' as never }, 'signal', 'The signal has no severity.'],
      [{ subjectUserId: 'usr_x' as UserId }, 'signal', 'Whose account this is about is unknown.'],
      [
        { item: { kind: 'bogus', id: 'a' } as never },
        'item',
        'The item needs a known kind and its id.',
      ],
      [{ item: { kind: 'message', id: '' } }, 'item', 'The item needs a known kind and its id.'],
      [{ detectedAt: '2027-03-09 12:00:00' }, 'signal', time],
      [{ detectedAt: '2027-02-30T12:00:00Z' }, 'signal', time],
      [{ detectedAt: '2027-03-10T12:30:00Z' }, 'signal', time],
    ]
    for (const [over, field, text] of cases) {
      expect(problems(openCase(signal(over), { existingCases: [], now: NOW }))).toEqual([
        { field, message: text },
      ])
    }
  })

  it('accepts a time a few minutes ahead (clock drift)', () => {
    ok(openCase(signal({ detectedAt: '2027-03-10T12:04:00Z' }), { existingCases: [], now: NOW }))
  })

  it('refuses when the existing cases could not be read', () => {
    const r = openCase(signal(), { existingCases: null, now: NOW })
    expect(problems(r)[0].field).toBe('cases')
  })

  it('throws on a bad now', () => {
    for (const now of ['', '2027-03-10', 'noon', 5 as never]) {
      expect(() => openCase(signal(), { existingCases: [], now })).toThrow(RangeError)
    }
  })

  it('adds evidence to the open case for the same subject, type and item', () => {
    const existing = opened()
    const value = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_2' }], severity: 'medium' }), {
        existingCases: [existing],
        now: NOW,
      }),
    )
    expect(value.outcome).toBe('merged')
    expect(value.case).toMatchObject({ id: 'case_1', severity: 'high' })
    expect(value.case.evidence.map((e) => e.ref)).toEqual(['int_1', 'int_2'])
    expect(value.event).toEqual({
      type: 'trust.case_updated',
      caseId: 'case_1',
      subjectUserId: SUBJECT,
      signalType: 'identity_mismatch',
      severity: 'high',
    })
  })

  it('raises the severity but never lowers it', () => {
    const low = opened({ severity: 'low' })
    const up = ok(openCase(signal({ severity: 'critical' }), { existingCases: [low], now: NOW }))
    expect(up.case).toMatchObject({ severity: 'critical' })
    const down = ok(
      openCase(signal({ severity: 'low', evidence: [{ kind: 'interview', ref: 'int_9' }] }), {
        existingCases: [{ ...low, severity: 'high' }],
        now: NOW,
      }),
    )
    expect(down.case).toMatchObject({ severity: 'high' })
  })

  it('does nothing when the signal adds nothing', () => {
    const value = ok(openCase(signal(), { existingCases: [opened()], now: NOW }))
    expect(value.outcome).toBe('unchanged')
    expect(value.event).toBeNull()
  })

  it('opens a new case after the old one was closed only for something new, or for another subject, type or item', () => {
    const closed = { ...opened(), status: 'closed' as const }
    // The same evidence again was settled when the case was closed.
    const again = ok(openCase(signal(), { existingCases: [closed], now: NOW }))
    expect(again).toEqual({ outcome: 'unchanged', case: closed, event: null })
    // New evidence opens a case carrying the signal, the new piece first.
    const fresh = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_2' }] }), {
        existingCases: [closed],
        now: NOW,
      }),
    )
    expect(fresh.outcome).toBe('created')
    expect(fresh.case.evidence).toEqual([{ kind: 'interview', ref: 'int_2' }])
    const open = opened()
    for (const over of [
      { subjectUserId: uid(9) },
      { type: 'location_anomaly' as const },
      { item: { kind: 'message' as const, id: 'm1' } },
    ]) {
      expect(ok(openCase(signal(over), { existingCases: [open], now: NOW })).outcome).toBe(
        'created',
      )
    }
  })

  it('stops adding evidence to a case that holds the most', () => {
    const many = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ kind: 'login', ref: `l${from + i}` }) as Evidence)
    let existing = opened({ evidence: many(0, 100) })
    for (let k = 1; k < 5; k++) {
      existing = ok(
        openCase(signal({ evidence: many(k * 100, 100) }), { existingCases: [existing], now: NOW }),
      ).case as TrustCase
    }
    expect(existing.evidence).toHaveLength(500)
    // New pieces no longer fit. The case is not marked updated for them: the next run would
    // bring them again and mark it again, for ever. Closing it lets a follow-up case take them.
    const more = ok(
      openCase(signal({ evidence: many(900, 5) }), { existingCases: [existing], now: LATER }),
    )
    expect(more).toEqual({ outcome: 'unchanged', case: existing, event: null })
    const closed = { ...existing, status: 'closed' as const }
    const followUp = ok(
      openCase(signal({ evidence: many(900, 5) }), { existingCases: [closed], now: LATER }),
    )
    expect(followUp.outcome).toBe('created')
    expect(followUp.case.evidence.slice(0, 5).map((e) => e.ref)).toEqual(
      many(900, 5).map((e) => e.ref),
    )
  })

  it('keeps the reports on a case when a signal adds evidence to it', () => {
    const report = { reporterUserId: REPORTER, reason: 'other', details: null, at: EARLIER }
    const existing = { ...opened(), reports: [report] } as TrustCase
    const value = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_7' }] }), {
        existingCases: [existing],
        now: NOW,
      }),
    )
    expect(value.outcome).toBe('merged')
    expect((value.case as TrustCase).reports).toEqual([report])
  })

  it('refuses to add to an open case whose lists cannot be read, rather than wipe them', () => {
    for (const over of [{ evidence: 'x' }, { reports: null }]) {
      const broken = { ...opened(), ...over } as unknown as TrustCase
      expect(
        message(
          openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_2' }] }), {
            existingCases: [broken],
            now: NOW,
          }),
        ),
      ).toBe('The open case for this could not be read, so nothing was added to it.')
    }
  })

  it('treats a case with an unreadable status as open, so no twin is made', () => {
    const odd = { ...opened(), status: undefined as never }
    expect(ok(openCase(signal(), { existingCases: [odd], now: NOW })).outcome).toBe('unchanged')
  })

  it('matches items by kind and id', () => {
    const withItem = opened({ item: { kind: 'message', id: 'm1' } })
    expect(
      ok(
        openCase(signal({ item: { kind: 'message', id: 'm1' } }), {
          existingCases: [withItem],
          now: NOW,
        }),
      ).outcome,
    ).toBe('unchanged')
    expect(
      ok(
        openCase(signal({ item: { kind: 'review', id: 'm1' } }), {
          existingCases: [withItem],
          now: NOW,
        }),
      ).outcome,
    ).toBe('created')
  })
})

describe('queue', () => {
  const make = (id: string, severity: TrustCase['severity'], openedAt: string): TrustCase => ({
    ...opened(),
    id,
    severity,
    openedAt,
  })

  it('lists open cases worst first, then oldest first, then by id', () => {
    const list = listQueue(
      [
        make('c', 'low', '2027-03-01T00:00:00Z'),
        make('b', 'high', '2027-03-09T00:00:00Z'),
        make('a', 'high', '2027-03-08T00:00:00Z'),
        make('d', 'critical', '2027-03-10T00:00:00Z'),
        make('e', 'high', '2027-03-08T00:00:00Z'),
        { ...make('x', 'critical', '2027-03-01T00:00:00Z'), status: 'closed' },
      ],
      NOW,
    )
    expect(list.map((e) => e.case.id)).toEqual(['d', 'a', 'e', 'b', 'c'])
    expect(list[0].ageHours).toBe(12)
  })

  it('still lists a case whose time cannot be read, as the oldest of its severity', () => {
    const list = listQueue(
      [make('a', 'high', '2027-03-01T00:00:00Z'), make('z', 'high', 'garbage')],
      NOW,
    )
    expect(list.map((e) => e.case.id)).toEqual(['z', 'a'])
    expect(list[0].ageHours).toBeNull()
  })

  it('skips a row that is not a record, and puts an unknown severity first', () => {
    const list = listQueue(
      [
        null as never,
        make('a', 'critical', '2027-03-01T00:00:00Z'),
        { ...make('b', 'low', '2027-03-01T00:00:00Z'), severity: 'constructor' as never },
      ],
      NOW,
    )
    expect(list.map((e) => e.case.id)).toEqual(['b', 'a'])
  })

  it('throws on a bad now, and does not trust a time in the future', () => {
    expect(() => listQueue([], 'x')).toThrow(RangeError)
    // A hand-edited future time sorts as unreadable, first, not last.
    const list = listQueue(
      [make('old', 'low', '2027-03-01T00:00:00Z'), make('future', 'low', '2099-01-01T00:00:00Z')],
      NOW,
    )
    expect(list.map((e) => [e.case.id, e.ageHours])).toEqual([
      ['future', null],
      ['old', 228],
    ])
    // A few minutes ahead is clock drift, and reads as age 0.
    expect(listQueue([make('a', 'low', '2027-03-10T12:04:00Z')], NOW)[0].ageHours).toBe(0)
  })
})

describe('detectIdentityMismatch', () => {
  const base = { userId: SUBJECT, interviewId: 'int_1', detectedAt: EARLIER }

  it('finds nothing on a match', () => {
    expect(ok(detectIdentityMismatch({ ...base, result: 'match' }))).toBeNull()
  })

  it('raises a high signal on a mismatch, with the interview as evidence', () => {
    const s = ok(detectIdentityMismatch({ ...base, result: 'mismatch' }))
    expect(s).toMatchObject({
      type: 'identity_mismatch',
      severity: 'high',
      subjectUserId: SUBJECT,
      evidence: [{ kind: 'interview', ref: 'int_1' }],
    })
  })

  it('sends a check that could not be made, or any other answer, to staff as medium', () => {
    for (const result of ['unclear', 'error', undefined, null] as never[]) {
      expect(ok(detectIdentityMismatch({ ...base, result }))).toMatchObject({ severity: 'medium' })
    }
  })

  it('refuses without a user or an interview id', () => {
    expect(
      problems(detectIdentityMismatch({ ...base, userId: 'x' as UserId, result: 'mismatch' })),
    ).toHaveLength(1)
    expect(
      problems(detectIdentityMismatch({ ...base, interviewId: '', result: 'mismatch' })),
    ).toHaveLength(1)
  })

  it('makes a signal that opens a case', () => {
    const s = ok(detectIdentityMismatch({ ...base, result: 'mismatch' })) as Signal
    expect(ok(openCase(s, { existingCases: [], now: NOW })).outcome).toBe('created')
  })
})

describe('detectLocationAnomaly', () => {
  const login = (id: string, at: string, country: string | null, over = {}) => ({
    id,
    at,
    country,
    vpn: false,
    remoteAccessTool: false,
    ...over,
  })
  const run = (logins: unknown, declaredCountry: string | null = 'US', policy = POLICY_LOC) =>
    detectLocationAnomaly({
      userId: SUBJECT,
      declaredCountry,
      logins: logins as never,
      detectedAt: EARLIER,
      policy,
    })

  it('finds nothing for logins from the declared country', () => {
    expect(ok(run([login('l1', EARLIER, 'US'), login('l2', NOW, 'us')]))).toBeNull()
    expect(ok(run([]))).toBeNull()
  })

  it('flags a remote-access tool as high', () => {
    const s = ok(run([login('l1', EARLIER, 'US', { remoteAccessTool: true })]))
    expect(s).toMatchObject({
      type: 'location_anomaly',
      severity: 'high',
      evidence: [{ kind: 'login', ref: 'l1' }],
    })
  })

  it('flags a country that differs from the declared one as medium', () => {
    const s = ok(run([login('l1', EARLIER, 'IN')]))
    expect(s).toMatchObject({ severity: 'medium', evidence: [{ kind: 'login', ref: 'l1' }] })
  })

  it('does not count a VPN login toward a country mismatch', () => {
    expect(ok(run([login('l1', EARLIER, 'IN', { vpn: true })]))).toBeNull()
  })

  it('cannot check the country without a declared one', () => {
    expect(ok(run([login('l1', EARLIER, 'IN')], null))).toBeNull()
  })

  it('refuses a declared country it cannot read, rather than find nothing', () => {
    for (const declared of ['', 'USA', 'United Kingdom', 5 as never]) {
      expect(problems(run([login('l1', EARLIER, 'IN')], declared))[0].field).toBe('signal')
    }
  })

  it('flags VPN hopping across enough countries inside the window', () => {
    const logins = [
      login('l1', '2027-03-09T00:00:00Z', 'DE', { vpn: true }),
      login('l2', '2027-03-09T10:00:00Z', 'JP', { vpn: true }),
      login('l3', '2027-03-09T20:00:00Z', 'BR', { vpn: true }),
    ]
    const s = ok(run(logins))
    expect(s).toMatchObject({ severity: 'medium' })
    expect(s?.evidence.map((e) => e.ref)).toEqual(['l3', 'l2', 'l1'])
  })

  it('does not call it hopping when it is too slow, too few countries, or the same country', () => {
    const slow = [
      login('l1', '2027-03-01T00:00:00Z', 'DE', { vpn: true }),
      login('l2', '2027-03-05T00:00:00Z', 'JP', { vpn: true }),
      login('l3', '2027-03-09T00:00:00Z', 'BR', { vpn: true }),
    ]
    expect(ok(run(slow))).toBeNull()
    const two = slow.slice(0, 2).map((l, i) => ({ ...l, at: `2027-03-09T0${i}:00:00Z` }))
    expect(ok(run(two))).toBeNull()
    const same = [1, 2, 3].map((i) =>
      login(`l${i}`, `2027-03-09T0${i}:00:00Z`, 'DE', { vpn: true }),
    )
    expect(ok(run(same))).toBeNull()
  })

  it('counts the window edge as inside and a login just past it as outside', () => {
    const edge = [
      login('l1', '2027-03-09T00:00:00Z', 'DE', { vpn: true }),
      login('l2', '2027-03-09T12:00:00Z', 'JP', { vpn: true }),
      login('l3', '2027-03-10T00:00:00Z', 'BR', { vpn: true }),
    ]
    expect(ok(run(edge))).not.toBeNull()
    expect(ok(run([{ ...edge[2], at: '2027-03-10T00:00:01Z' }, edge[0], edge[1]]))).toBeNull()
  })

  it('finds hopping whatever order the logins arrive in', () => {
    const logins = [
      login('l3', '2027-03-09T20:00:00Z', 'BR', { vpn: true }),
      login('l1', '2027-03-09T00:00:00Z', 'DE', { vpn: true }),
      login('l2', '2027-03-09T10:00:00Z', 'JP', { vpn: true }),
    ]
    expect(ok(run(logins))).not.toBeNull()
  })

  it('makes it high when more than one kind shows, and keeps one piece of evidence per login', () => {
    const s = ok(
      run([login('l1', EARLIER, 'IN'), login('l2', NOW, 'IN', { remoteAccessTool: true })]),
    )
    expect(s).toMatchObject({ severity: 'high' })
    // The remote-access tool weighs most, so its login comes first.
    expect(s?.evidence.map((e) => e.ref)).toEqual(['l2', 'l1'])
    const both = ok(run([login('l1', EARLIER, 'IN', { remoteAccessTool: true })]))
    expect(both?.evidence).toHaveLength(1)
  })

  it('refuses logins it cannot read', () => {
    expect(problems(run(null))[0].field).toBe('logins')
    expect(problems(run('x'))[0].field).toBe('logins')
    const bad: unknown[] = [
      null,
      { ...login('l1', EARLIER, 'US'), id: '' },
      { ...login('l1', EARLIER, 'US'), at: 'yesterday' },
      { ...login('l1', EARLIER, 'USA') },
      { ...login('l1', EARLIER, 'US'), vpn: 'no' },
      { ...login('l1', EARLIER, 'US'), remoteAccessTool: undefined },
    ]
    for (const row of bad) {
      expect(problems(run([login('l0', EARLIER, 'US'), row]))[0].field).toBe('logins')
    }
  })

  it('accepts a login whose country is not known', () => {
    expect(ok(run([login('l1', EARLIER, null)]))).toBeNull()
  })

  it('refuses when the user is unknown, and throws on a bad policy', () => {
    expect(
      problems(
        detectLocationAnomaly({
          userId: 'x' as UserId,
          declaredCountry: 'US',
          logins: [],
          detectedAt: EARLIER,
          policy: POLICY_LOC,
        }),
      ),
    ).toHaveLength(1)
    for (const policy of [
      { hopWindowHours: 0, hopMinCountries: 3 },
      { hopWindowHours: 337, hopMinCountries: 3 },
      { hopWindowHours: 1.5, hopMinCountries: 3 },
      { hopWindowHours: 24, hopMinCountries: 1 },
      { hopWindowHours: 24, hopMinCountries: 21 },
      { hopWindowHours: 24 } as never,
    ]) {
      expect(() => run([], 'US', policy)).toThrow(RangeError)
    }
    expect(() =>
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: 'US',
        logins: [],
        detectedAt: EARLIER,
        policy: undefined as never,
      }),
    ).toThrow(RangeError)
    // A list, an object or one whose toString throws is named plainly, still as a RangeError.
    for (const bad of [
      [3],
      Object.create(null),
      {
        toString: () => {
          throw new Error('x')
        },
      },
    ]) {
      expect(() => run([], 'US', { hopWindowHours: bad as never, hopMinCountries: 3 })).toThrow(
        RangeError,
      )
    }
    // A bigint is named as one, not as the number it looks like.
    expect(() => run([], 'US', { hopWindowHours: 3n as never, hopMinCountries: 3 })).toThrow(
      'hopWindowHours must be a whole number from 1 to 336, got 3n',
    )
  })

  it('refuses a declared country that was left out, unlike one that is null', () => {
    const call = (declaredCountry: unknown) =>
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: declaredCountry as never,
        logins: [login('l1', EARLIER, 'IN')],
        detectedAt: EARLIER,
        policy: POLICY_LOC,
      })
    expect(message(call(undefined))).toBe('The declared country could not be read.')
    expect(ok(call(null))).toBeNull()
  })

  it('caps the evidence at the limit', () => {
    const many = Array.from({ length: 150 }, (_, i) =>
      login(`l${String(i).padStart(3, '0')}`, EARLIER, 'IN'),
    )
    expect(ok(run(many))?.evidence).toHaveLength(100)
  })
})

describe('detectContactBeforeContract', () => {
  const base = {
    senderUserId: SUBJECT,
    messageId: 'msg_1',
    detectedAt: EARLIER,
    recipientUserIds: [],
  }

  it('flags contact details before a contract, with the message id and kinds only', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: 'email me at jane@example.com',
        hasContract: false,
      }),
    )
    expect(s).toMatchObject({
      type: 'contact_before_contract',
      severity: 'low',
      item: null,
      evidence: [{ kind: 'message', ref: 'msg_1', detail: 'found: email' }],
    })
    expect(JSON.stringify(s)).not.toContain('jane')
  })

  it('lets contact details through once there is a contract', () => {
    expect(
      ok(detectContactBeforeContract({ ...base, text: 'jane@example.com', hasContract: true })),
    ).toBeNull()
  })

  it('flags when the contract state is not exactly true', () => {
    for (const hasContract of [undefined, null, 'true', 1] as never[]) {
      expect(
        ok(detectContactBeforeContract({ ...base, text: 'call 415 555 0134', hasContract })),
      ).not.toBeNull()
    }
  })

  it('finds nothing in a clean message', () => {
    expect(
      ok(
        detectContactBeforeContract({ ...base, text: 'Happy to talk scope.', hasContract: false }),
      ),
    ).toBeNull()
  })

  it('lists every kind found, in order', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: 'jane@example.com or +1 415 555 0134',
        hasContract: false,
      }),
    )
    expect(s?.evidence[0].detail).toBe('found: email, phone')
  })

  it('refuses without a sender, a message id or text', () => {
    expect(
      problems(
        detectContactBeforeContract({
          ...base,
          senderUserId: 'x' as UserId,
          text: 'a',
          hasContract: false,
        }),
      ),
    ).toHaveLength(1)
    expect(
      problems(
        detectContactBeforeContract({ ...base, messageId: '', text: 'a', hasContract: false }),
      ),
    ).toHaveLength(1)
    expect(
      problems(detectContactBeforeContract({ ...base, text: null as never, hasContract: false })),
    ).toHaveLength(1)
  })
})

describe('detectLinkedAccounts', () => {
  const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
    userId: uid(n),
    kind,
    value,
  })

  it('finds nothing when nobody shares anything', () => {
    const r = ok(detectLinkedAccounts([link(1, 'device', 'd1'), link(2, 'device', 'd2')], EARLIER))
    expect(r).toEqual({ groups: [], signals: [], tooCommon: [] })
    expect(ok(detectLinkedAccounts([], EARLIER))).toEqual({
      groups: [],
      signals: [],
      tooCommon: [],
    })
  })

  it('groups accounts that share something, with a signal for each', () => {
    const r = ok(
      detectLinkedAccounts(
        [link(5, 'payout_account', 'p1'), link(6, 'payout_account', 'p1'), link(7, 'device', 'd9')],
        EARLIER,
      ),
    )
    expect(r.groups).toEqual([{ userIds: [uid(5), uid(6)], via: ['payout_account'] }])
    expect(r.signals.map((s) => s.subjectUserId)).toEqual([uid(5), uid(6)])
    expect(r.signals[0]).toMatchObject({
      type: 'duplicate_account',
      severity: 'high',
      evidence: [{ kind: 'account', ref: uid(6), detail: 'shares a payout account' }],
    })
  })

  it('follows links all the way: A with B and B with C is one group', () => {
    const r = ok(
      detectLinkedAccounts(
        [
          link(1, 'device', 'd1'),
          link(2, 'device', 'd1'),
          link(2, 'payment_method', 'c1'),
          link(3, 'payment_method', 'c1'),
        ],
        EARLIER,
      ),
    )
    expect(r.groups).toHaveLength(1)
    expect(r.groups[0].userIds).toEqual([uid(1), uid(2), uid(3)])
    expect(r.groups[0].via).toEqual(['device', 'payment_method'])
    // 1 and 3 do not share anything with each other, so each names only who it shares with.
    expect(r.signals[0].evidence.map((e) => e.ref)).toEqual([uid(2)])
    // Newest partner first (ids are ULIDs).
    expect(r.signals[1].evidence.map((e) => e.ref)).toEqual([uid(3), uid(1)])
  })

  it('makes a shared device alone medium, and a shared identity document high', () => {
    const device = ok(
      detectLinkedAccounts([link(1, 'device', 'd'), link(2, 'device', 'd')], EARLIER),
    )
    expect(device.signals.every((s) => s.severity === 'medium')).toBe(true)
    const doc = ok(
      detectLinkedAccounts(
        [link(1, 'identity_document', 'i'), link(2, 'identity_document', 'i')],
        EARLIER,
      ),
    )
    expect(doc.signals.every((s) => s.severity === 'high')).toBe(true)
  })

  it('counts the same account twice as one', () => {
    const r = ok(detectLinkedAccounts([link(1, 'device', 'd'), link(1, 'device', 'd')], EARLIER))
    expect(r.groups).toEqual([])
  })

  it('does not link different kinds that have the same value', () => {
    const r = ok(
      detectLinkedAccounts([link(1, 'device', 'x'), link(2, 'payout_account', 'x')], EARLIER),
    )
    expect(r.groups).toEqual([])
  })

  it('refuses the whole call if a row cannot be read', () => {
    expect(problems(detectLinkedAccounts(null, EARLIER))[0].field).toBe('links')
    const bad: unknown[] = [
      null,
      { userId: 'x', kind: 'device', value: 'a' },
      { userId: uid(1), kind: 'shoe', value: 'a' },
      { userId: uid(1), kind: 'device', value: '' },
    ]
    for (const row of bad) {
      expect(
        problems(detectLinkedAccounts([link(1, 'device', 'a'), row as never], EARLIER))[0].field,
      ).toBe('links')
    }
  })

  it('gives signals that open cases', () => {
    const r = ok(detectLinkedAccounts([link(1, 'device', 'd'), link(2, 'device', 'd')], EARLIER))
    expect(ok(openCase(r.signals[0], { existingCases: [], now: NOW })).outcome).toBe('created')
  })
})

describe('detectReviewCollusion', () => {
  const review = (id: string, engagementId: string, from: number, to: number) => ({
    reviewId: id,
    engagementId,
    authorUserId: uid(from),
    subjectUserId: uid(to),
  })
  const run = (reviews: unknown, groups: unknown = [], minEngagements = 2) =>
    detectReviewCollusion({
      reviews: reviews as never,
      groups: groups as never,
      detectedAt: EARLIER,
      policy: { minEngagements },
    })

  it('leaves an ordinary review round alone', () => {
    expect(ok(run([review('r1', 'e1', 1, 2), review('r2', 'e1', 2, 1)]))).toEqual([])
  })

  it('flags a pair that review each other across enough engagements', () => {
    const list = ok(
      run([
        review('r1', 'e1', 1, 2),
        review('r2', 'e1', 2, 1),
        review('r3', 'e2', 1, 2),
        review('r4', 'e2', 2, 1),
      ]),
    )
    expect(list.map((s) => s.subjectUserId)).toEqual([uid(1), uid(2)])
    expect(list[0]).toMatchObject({ type: 'review_collusion', severity: 'medium' })
    // The other account first, so staff linked to it are kept out, then the reviews.
    expect(list[0].evidence[0]).toEqual({
      kind: 'account',
      ref: uid(2),
      detail: 'the pair review each other repeatedly',
    })
    expect(list[1].evidence[0]).toMatchObject({ kind: 'account', ref: uid(1) })
    expect(
      list[0].evidence
        .filter((e) => e.kind === 'review')
        .map((e) => e.ref)
        .sort(),
    ).toEqual(['r1', 'r2', 'r3', 'r4'])
  })

  it('does not flag one-way reviews, however many', () => {
    const many = ['e1', 'e2', 'e3'].map((e, i) => review(`r${i}`, e, 1, 2))
    expect(ok(run(many))).toEqual([])
  })

  it('counts each direction on its own, so alternating engagements count too', () => {
    const list = ok(
      run([
        review('r1', 'e1', 1, 2),
        review('r2', 'e2', 2, 1),
        review('r3', 'e3', 1, 2),
        review('r4', 'e4', 2, 1),
      ]),
    )
    expect(list.map((x) => [x.subjectUserId, x.severity])).toEqual([
      [uid(1), 'medium'],
      [uid(2), 'medium'],
    ])
    // One side alone, however often, is not a pair reviewing each other.
    expect(
      ok(run([review('r1', 'e1', 1, 2), review('r3', 'e3', 1, 2), review('r5', 'e5', 2, 1)])),
    ).toEqual([])
  })

  it('flags reviews between linked accounts as high, even once', () => {
    const groups = [{ userIds: [uid(1), uid(2)], via: ['device'] }]
    const list = ok(run([review('r1', 'e1', 1, 2)], groups))
    expect(list).toHaveLength(2)
    expect(list.every((s) => s.severity === 'high')).toBe(true)
  })

  it('raises a pair to high when both reasons apply, and keeps the evidence once', () => {
    const groups = [{ userIds: [uid(1), uid(2)], via: ['device'] }]
    const list = ok(
      run(
        [
          review('r1', 'e1', 1, 2),
          review('r2', 'e1', 2, 1),
          review('r3', 'e2', 1, 2),
          review('r4', 'e2', 2, 1),
        ],
        groups,
      ),
    )
    expect(list.every((s) => s.severity === 'high')).toBe(true)
    // The partner and four reviews, each once.
    expect(list[0].evidence).toHaveLength(5)
  })

  it('keeps accounts in different groups apart', () => {
    const groups = [
      { userIds: [uid(1), uid(3)], via: ['device'] },
      { userIds: [uid(2), uid(4)], via: ['device'] },
    ]
    expect(ok(run([review('r1', 'e1', 1, 2)], groups))).toEqual([])
  })

  it('refuses a review of oneself as broken data, rather than skip it', () => {
    expect(message(run([review('r1', 'e1', 1, 1)], [{ userIds: [uid(1)], via: [] }]))).toBe(
      'A review record could not be read.',
    )
  })

  it('combines a user flagged with two different partners', () => {
    const list = ok(
      run([
        review('r1', 'e1', 1, 2),
        review('r2', 'e1', 2, 1),
        review('r3', 'e2', 1, 2),
        review('r4', 'e2', 2, 1),
        review('r5', 'e3', 1, 3),
        review('r6', 'e3', 3, 1),
        review('r7', 'e4', 1, 3),
        review('r8', 'e4', 3, 1),
      ]),
    )
    expect(list.map((s) => s.subjectUserId)).toEqual([uid(1), uid(2), uid(3)])
    // Two partners and eight reviews; one partner and four reviews.
    expect(list[0].evidence).toHaveLength(10)
    expect(list[1].evidence).toHaveLength(5)
  })

  it('refuses a group of linked accounts it cannot read', () => {
    for (const groups of [[null], [{ userIds: null }], [{ userIds: ['x'] }], [{}]]) {
      expect(problems(run([review('r1', 'e1', 1, 2)], groups))[0].field).toBe('links')
    }
  })

  it('refuses what it cannot read, and throws on a bad policy', () => {
    expect(problems(run(null))[0].field).toBe('reviews')
    expect(problems(run([null]))[0].field).toBe('reviews')
    expect(problems(run([{ ...review('r', 'e', 1, 2), reviewId: '' }]))[0].field).toBe('reviews')
    expect(problems(run([{ ...review('r', 'e', 1, 2), authorUserId: 'x' }]))[0].field).toBe(
      'reviews',
    )
    expect(problems(run([], null))[0].field).toBe('links')
    for (const n of [1, 0, 51, 2.5, NaN]) expect(() => run([], [], n)).toThrow(RangeError)
    expect(() =>
      detectReviewCollusion({
        reviews: [],
        groups: [],
        detectedAt: EARLIER,
        policy: undefined as never,
      }),
    ).toThrow(RangeError)
  })
})

describe('fileReport', () => {
  const item = { kind: 'profile' as const, id: 'pro_1', ownerUserId: SUBJECT }
  const send = (over: Record<string, unknown> = {}, existing: TrustCase[] | null = []) =>
    report({
      reporterUserId: REPORTER,
      item,
      reason: 'suspected_fraud',
      existingCases: existing,
      reporterReportTimes: [],
      now: NOW,
      policy: POLICY_REPORT,
      ...over,
    } as never)

  it('puts a reported item in the queue and acknowledges the reporter', () => {
    const v = ok(send())
    expect(v.outcome).toBe('created')
    expect(v.case).toMatchObject({
      type: 'user_report',
      status: 'open',
      severity: 'medium',
      subjectUserId: SUBJECT,
      item: { kind: 'profile', id: 'pro_1' },
      evidence: [{ kind: 'profile', ref: 'pro_1' }],
      reports: [{ reporterUserId: REPORTER, reason: 'suspected_fraud', details: null }],
    })
    expect(v.acknowledgement).toEqual({
      message: REPORT_ACKNOWLEDGEMENT,
      receivedAt: '2027-03-10T12:00:00.000Z',
      item: { kind: 'profile', id: 'pro_1' },
    })
    expect(v.events.map((e) => e.type)).toEqual(['trust.report_received', 'trust.case_opened'])
  })

  it('says nothing about the outcome or the subject in the acknowledgement', () => {
    const text = JSON.stringify(ok(send()).acknowledgement)
    expect(text).not.toContain(SUBJECT)
    expect(text).not.toMatch(/suspend|banned|decid(ed|es) to/i)
  })

  it('works for reviews and messages too', () => {
    for (const kind of ['review', 'message'] as const) {
      const v = ok(send({ item: { ...item, kind } }))
      expect(v.case).toMatchObject({ item: { kind }, evidence: [{ kind }] })
    }
  })

  it('keeps the reporter note, and trims it', () => {
    const v = ok(send({ details: '  looks fake  ' }))
    expect(v.case).toMatchObject({ reports: [{ details: 'looks fake' }] })
  })

  it('treats an empty or blank note as none, and refuses a long one or a non-text one', () => {
    for (const details of ['', '   ', '\u200b']) {
      expect(ok(send({ details })).case).toMatchObject({ reports: [{ details: null }] })
    }
    for (const details of ['x'.repeat(1001), 5]) {
      expect(problems(send({ details }))[0].field).toBe('details')
    }
    ok(send({ details: null }))
    ok(send({ details: undefined }))
  })

  it('refuses a report on an open case whose reports cannot be read', () => {
    const first = ok(send())
    const broken = { id: 'c1', ...(first.case as object), reports: 'x' } as unknown as TrustCase
    expect(problems(send({ reporterUserId: uid(5) }, [broken]))[0].field).toBe('case')
  })

  it('refuses a report from someone not signed in, or of your own item', () => {
    expect(problems(send({ reporterUserId: 'x' }))[0].field).toBe('reporter')
    expect(problems(send({ item: { ...item, ownerUserId: REPORTER } }))[0].field).toBe('item')
  })

  it('refuses an item or a reason it does not know', () => {
    for (const bad of [
      { ...item, kind: 'listing' },
      { ...item, id: '' },
      { ...item, ownerUserId: 'x' },
      null,
    ]) {
      expect(problems(send({ item: bad }))[0].field).toBe('item')
    }
    expect(problems(send({ reason: 'dislike' }))[0].field).toBe('reason')
  })

  it('refuses when the open cases could not be read', () => {
    expect(problems(send({}, null))[0].field).toBe('cases')
  })

  it('adds a second reporter to the same case', () => {
    const first = ok(send())
    const existing = [{ id: 'c1', ...(first.case as object) } as TrustCase]
    const v = ok(send({ reporterUserId: uid(5) }, existing))
    expect(v.outcome).toBe('merged')
    expect((v.case as TrustCase).reports).toHaveLength(2)
    expect((v.case as TrustCase).id).toBe('c1')
    expect(v.events.map((e) => e.type)).toEqual(['trust.report_received', 'trust.case_updated'])
  })

  it('acknowledges the same person again without adding anything', () => {
    const first = ok(send())
    const existing = [{ id: 'c1', ...(first.case as object) } as TrustCase]
    const v = ok(send({}, existing))
    expect(v.outcome).toBe('duplicate')
    expect(v.events).toEqual([])
    expect(v.acknowledgement.message).toBe(REPORT_ACKNOWLEDGEMENT)
    expect((v.case as TrustCase).reports).toHaveLength(1)
  })

  it('raises the case to high when enough different people report', () => {
    let existing: TrustCase[] = []
    let last = ok(send({}, existing))
    for (const n of [5, 6]) {
      existing = [{ id: 'c1', ...(last.case as object) } as TrustCase]
      last = ok(send({ reporterUserId: uid(n) }, existing))
    }
    expect((last.case as TrustCase).severity).toBe('high')
    expect((last.case as TrustCase).reports).toHaveLength(3)
  })

  it('makes a new case for a different item or after the old one closed', () => {
    const first = ok(send())
    const open = { id: 'c1', ...(first.case as object) } as TrustCase
    expect(ok(send({ item: { ...item, id: 'pro_2' } }, [open])).outcome).toBe('created')
    expect(ok(send({}, [{ ...open, status: 'closed' }])).outcome).toBe('created')
  })

  it('limits how many reports one person sends in a day, across every subject', () => {
    const times = ['2027-03-09T12:00:01Z', '2027-03-10T00:00:00Z', '2027-03-10T11:00:00Z']
    const other = { ...item, id: 'new' }
    expect(problems(send({ item: other, reporterReportTimes: times }))[0].field).toBe('reporter')
    // Only the last 24 hours count: one at exactly 24 hours ago is out.
    ok(send({ item: other, reporterReportTimes: ['2027-03-09T12:00:00Z', ...times.slice(1)] }))
    ok(send({ item: other, reporterReportTimes: times.slice(1) }))
  })

  it('refuses when the reporter earlier reports could not be read', () => {
    for (const reporterReportTimes of [null, 'x', ['yesterday'], [5]]) {
      expect(problems(send({ reporterReportTimes }))[0].field).toBe('reporter')
    }
  })

  it('still acknowledges a repeat from someone who is at the daily limit', () => {
    const first = ok(send())
    const existing = [{ id: 'c1', ...(first.case as object) } as TrustCase]
    const times = ['2027-03-10T10:00:00Z', '2027-03-10T10:30:00Z', '2027-03-10T11:00:00Z']
    expect(ok(send({ reporterReportTimes: times }, existing)).outcome).toBe('duplicate')
  })

  it('throws on a bad now or policy', () => {
    expect(() => send({ now: 'x' })).toThrow(RangeError)
    for (const policy of [
      { maxReportsPerDay: 0, escalateAtReporters: 3 },
      { maxReportsPerDay: 101, escalateAtReporters: 3 },
      { maxReportsPerDay: 3, escalateAtReporters: 0 },
      { maxReportsPerDay: 3 },
      undefined,
    ]) {
      expect(() => send({ policy })).toThrow(RangeError)
    }
  })
})

describe('takeAction', () => {
  const standing = (over: Partial<AccountStanding> = {}): AccountStanding => ({
    userId: SUBJECT,
    suspended: null,
    ...over,
  })
  const act = (
    c: TrustCase,
    request: WithFacts,
    over: { actor?: TrustActor; reason?: unknown; now?: string } = {},
  ) => perform(c, request, { actor: staff(), reason: 'because', now: NOW, ...over })

  it('records who, what, when and why for every action', () => {
    const c = opened({ evidence: [{ kind: 'review', ref: 'rev_1' }] })
    const requests = [
      { action: 'request_reverification' },
      { action: 'pause_listing', listingId: 'lst_1', ownedListingIds: ['lst_1'] },
      { action: 'suspend_account', account: standing() },
      { action: 'void_reviews', reviewIds: ['rev_1'] },
      { action: 'close' },
    ] as const
    expect(requests.map((r) => r.action)).toEqual([...ACTIONS])
    for (const request of requests) {
      const v = ok(act(c, request, { reason: '  checked the evidence  ' }))
      expect(v.entry).toMatchObject({
        action: request.action,
        byUserId: STAFF,
        reason: 'checked the evidence',
        at: '2027-03-10T12:00:00.000Z',
      })
      expect(v.case.actions).toEqual([v.entry])
      expect(v.case.updatedAt).toBe('2027-03-10T12:00:00.000Z')
    }
  })

  it('refuses every action without a reason, or with one that shows nothing', () => {
    const c = opened({ evidence: [{ kind: 'review', ref: 'rev_1' }] })
    for (const reason of [
      undefined,
      null,
      '',
      '   ',
      '\u200b\u200b',
      '\u2800',
      5,
      'x'.repeat(1001),
    ]) {
      expect(problems(act(c, { action: 'request_reverification' }, { reason }))[0].field).toBe(
        'reason',
      )
      expect(problems(act(c, { action: 'close' }, { reason }))[0].field).toBe('reason')
    }
    ok(act(c, { action: 'close' }, { reason: 'x'.repeat(1000) }))
  })

  it('never lets Scout, a system job, a client or a developer act', () => {
    const c = opened()
    for (const actor of [
      scout,
      { role: 'developer', userId: STAFF },
      { role: 'client', userId: STAFF },
      null,
      undefined,
    ] as never[]) {
      for (const request of [{ action: 'request_reverification' }, { action: 'close' }] as const) {
        expect(problems(act(c, request, { actor }))[0].field).toBe('actor')
      }
    }
  })

  it('refuses staff without a valid user id, and staff acting on themself or their own report', () => {
    const c = opened()
    expect(
      problems(act(c, { action: 'close' }, { actor: staff('usr_x' as UserId) }))[0].field,
    ).toBe('actor')
    expect(problems(act(c, { action: 'close' }, { actor: staff(SUBJECT) }))[0].field).toBe('actor')
    const reported = {
      ...c,
      reports: [{ reporterUserId: STAFF, reason: 'other', details: null, at: EARLIER }],
    } as TrustCase
    expect(problems(act(reported, { action: 'close' }))[0].field).toBe('actor')
    ok(act(reported, { action: 'close' }, { actor: staff(OTHER_STAFF) }))
  })

  it('leaves a closed case closed, and lets only close repair an unknown status', () => {
    const c = opened()
    const closed = ok(act(c, { action: 'close' }, { reason: 'false alarm' })).case
    expect(closed).toMatchObject({
      status: 'closed',
      closed: { byUserId: STAFF, notes: 'false alarm', at: '2027-03-10T12:00:00.000Z' },
    })
    expect(problems(act(closed, { action: 'request_reverification' }))[0].field).toBe('case')
    for (const status of [undefined, 'weird']) {
      const odd = { ...c, status: status as never }
      expect(message(act(odd, { action: 'request_reverification' }))).toBe(
        "This case's status could not be read. Close it with notes to fix it.",
      )
      expect(ok(act(odd, { action: 'close' })).case.status).toBe('closed')
    }
  })

  it('keeps the case open after an action other than close, and appends to the log', () => {
    const first = ok(act(opened(), { action: 'request_reverification' }))
    expect(first.case.status).toBe('open')
    expect(first.case.closed).toBeNull()
    const second = ok(
      act(first.case, { action: 'close' }, { actor: staff(OTHER_STAFF), reason: 'done' }),
    )
    expect(second.case.actions.map((a: CaseAction) => [a.action, a.byUserId])).toEqual([
      ['request_reverification', STAFF],
      ['close', OTHER_STAFF],
    ])
  })

  it('refuses a case whose reports cannot be read, as nothing shows who reported it', () => {
    const c = { ...opened(), reports: null } as unknown as TrustCase
    expect(problems(act(c, { action: 'close' }))[0].field).toBe('case')
  })

  it('refuses an unknown action, and a case it cannot read', () => {
    expect(problems(act(opened(), { action: 'ban' } as never))[0].field).toBe('action')
    expect(problems(act(opened(), undefined as never))[0].field).toBe('action')
    for (const c of [null, { ...opened(), id: '' }, { ...opened(), subjectUserId: 'x' }]) {
      expect(problems(act(c as never, { action: 'close' }))[0].field).toBe('case')
    }
    const noLog = { ...opened(), actions: null } as never
    expect(problems(act(noLog, { action: 'request_reverification' }))[0].field).toBe('case')
  })

  it('throws on a bad now', () => {
    expect(() => act(opened(), { action: 'close' }, { now: 'x' })).toThrow(RangeError)
  })

  describe('suspend_account', () => {
    it('suspends the account with who, when and why, and returns it to save', () => {
      const v = ok(
        act(opened(), { action: 'suspend_account', account: standing() }, { reason: 'confirmed' }),
      )
      expect(v.account).toEqual({
        userId: SUBJECT,
        suspended: { byUserId: STAFF, reason: 'confirmed', at: '2027-03-10T12:00:00.000Z' },
      })
      expect(v.event).toEqual({
        type: 'trust.account_suspended',
        caseId: 'case_1',
        subjectUserId: SUBJECT,
        signalType: 'identity_mismatch',
      })
      expect(isPublic(v.account)).toBe(false)
    })

    it('refuses another account, an account already suspended, or one it cannot read', () => {
      const c = opened()
      const susp = { byUserId: OTHER_STAFF, reason: 'r', at: EARLIER }
      for (const account of [
        standing({ userId: uid(9) }),
        standing({ suspended: susp }),
        standing({ suspended: undefined as never }),
        null,
      ]) {
        expect(
          problems(act(c, { action: 'suspend_account', account: account as never }))[0].field,
        ).toBe('account')
      }
    })
  })

  describe('pause_listing', () => {
    it('pauses a listing the subject owns', () => {
      const v = ok(
        act(opened(), {
          action: 'pause_listing',
          listingId: 'lst_1',
          ownedListingIds: ['lst_0', 'lst_1'],
        }),
      )
      expect(v.entry.listingId).toBe('lst_1')
      expect(v.event).toMatchObject({ type: 'trust.listing_paused', listingId: 'lst_1' })
    })

    it('refuses a listing the subject does not own, or a list it cannot read', () => {
      for (const [listingId, owned] of [
        ['lst_2', ['lst_1']],
        ['lst_1', []],
        ['lst_1', null],
        ['', ['']],
      ] as const) {
        expect(
          problems(
            act(opened(), { action: 'pause_listing', listingId, ownedListingIds: owned as never }),
          )[0].field,
        ).toBe('listing')
      }
    })
  })

  describe('void_reviews', () => {
    const c = opened({
      evidence: [
        { kind: 'review', ref: 'rev_1' },
        { kind: 'review', ref: 'rev_2' },
        { kind: 'message', ref: 'msg_1' },
      ],
    })

    it('voids reviews that are in the case', () => {
      const v = ok(act(c, { action: 'void_reviews', reviewIds: ['rev_1', 'rev_2'] }))
      expect(v.entry.reviewIds).toEqual(['rev_1', 'rev_2'])
      expect(v.event).toMatchObject({ type: 'trust.reviews_voided', reviewIds: ['rev_1', 'rev_2'] })
    })

    it('refuses reviews outside the case, other kinds of evidence, repeats, none, or too many', () => {
      const cases: unknown[] = [
        ['rev_9'],
        ['msg_1'],
        ['rev_1', 'rev_1'],
        [],
        null,
        [''],
        [5],
        Array.from({ length: 51 }, (_, i) => `rev_${i}`),
      ]
      for (const reviewIds of cases) {
        expect(
          problems(act(c, { action: 'void_reviews', reviewIds: reviewIds as never }))[0].field,
        ).toBe('reviews')
      }
    })
  })

  it('keeps reasons and notes out of events', () => {
    const v = ok(act(opened(), { action: 'close' }, { reason: 'secret-reason-text' }))
    expect(JSON.stringify(v.event)).not.toContain('secret-reason-text')
  })

  it('does not change the case it was given', () => {
    const c = opened()
    const before = JSON.stringify(c)
    ok(act(c, { action: 'close' }))
    expect(JSON.stringify(c)).toBe(before)
  })

  it('carries extra fields of the case through', () => {
    const c = { ...opened(), databaseVersion: 7 }
    const result = perform(c, { action: 'close' }, { actor: staff(), reason: 'r', now: NOW })
    expect(ok(result).case.databaseVersion).toBe(7)
  })
})

describe('public surfaces', () => {
  const live: AccountStanding = { userId: SUBJECT, suspended: null }
  const gone: AccountStanding = {
    userId: SUBJECT,
    suspended: { byUserId: STAFF, reason: 'r', at: EARLIER },
  }

  it('shows an unsuspended profile on every surface', () => {
    expect(visibleSurfaces(live)).toEqual([...PUBLIC_SURFACES])
    for (const s of PUBLIC_SURFACES) expect(canShowOn(live, s)).toBe(true)
  })

  it('removes a suspended profile from every surface at once', () => {
    expect(visibleSurfaces(gone)).toEqual([])
    for (const s of PUBLIC_SURFACES) expect(canShowOn(gone, s)).toBe(false)
    expect(isPublic(gone)).toBe(false)
  })

  it('hides an account it cannot read', () => {
    for (const account of [
      null,
      undefined,
      { userId: SUBJECT } as never,
      { userId: SUBJECT, suspended: undefined } as never,
      { userId: 'x', suspended: null } as never,
    ]) {
      expect(isPublic(account)).toBe(false)
      expect(visibleSurfaces(account)).toEqual([])
    }
  })

  it('shows nothing on a surface that does not exist', () => {
    expect(canShowOn(live, 'secret_page')).toBe(false)
  })

  it('filters a public list by account', () => {
    const items = [
      { id: 1, account: live },
      { id: 2, account: gone },
      { id: 3, account: null },
    ]
    expect(publicOnly(items, (i) => i.account).map((i) => i.id)).toEqual([1])
  })

  it('goes through the whole path: suspending removes the profile everywhere', () => {
    const v = ok(
      perform(
        opened(),
        { action: 'suspend_account', account: live },
        { actor: staff(), reason: 'confirmed', now: NOW },
      ),
    )
    expect(visibleSurfaces(live)).toHaveLength(PUBLIC_SURFACES.length)
    expect(visibleSurfaces(v.account)).toEqual([])
  })
})

describe('playbook and Scout', () => {
  it('lists every signal once, in order, with a response and steps', () => {
    const list = playbook()
    expect(list.map((e) => e.type)).toEqual([...SIGNAL_TYPES])
    for (const entry of list) {
      expect(playbookFor(entry.type)).toBe(entry)
      expect(entry.title).not.toBe('')
      expect(entry.looksLike).not.toBe('')
      expect(entry.steps.length).toBeGreaterThan(0)
      expect(entry.expectedActions.length).toBeGreaterThan(0)
      for (const a of entry.expectedActions) expect(ACTIONS).toContain(a)
      expect(PLAYBOOK[entry.type]).toBe(entry)
    }
  })

  it('has a close step for every signal, as a person decides how it ends', () => {
    for (const entry of playbook()) expect(entry.expectedActions).toContain('close')
  })

  it('drafts a summary that says it is not a decision and names the playbook step', () => {
    const c = {
      ...opened({
        evidence: [
          { kind: 'login', ref: 'a' },
          { kind: 'login', ref: 'b' },
          { kind: 'account', ref: uid(7) },
        ],
      }),
      reports: [{ reporterUserId: REPORTER, reason: 'other', details: null, at: EARLIER }],
    } as TrustCase
    const d = draftScoutSummary(c)
    expect(d.label).toBe(SCOUT_LABEL)
    expect(d.notADecision).toBe(true)
    expect(d.text).toContain('Identity mismatch, high severity')
    expect(d.text).toContain('2 login, 1 account')
    expect(d.text).toContain('reported by 1 person')
    expect(d.text).toContain('A staff member decides')
    expect(d.playbookStep).toBe(`Step 1 of 4: ${PLAYBOOK.identity_mismatch.steps[0]}`)
  })

  it('names the step after the furthest one done, by which actions were taken', () => {
    const c = opened()
    const after = (...actions: CaseAction['action'][]) =>
      draftScoutSummary({
        ...c,
        actions: actions.map((action) => ({ action, byUserId: STAFF, reason: 'r', at: NOW })),
      }).playbookStep
    expect(draftScoutSummary(c).playbookStep).toMatch(/^Step 1 of 4/)
    // Re-verification asked: next is step 3, suspend if it is not completed.
    expect(after('request_reverification')).toMatch(/^Step 3 of 4/)
    expect(after('request_reverification', 'request_reverification')).toMatch(/^Step 3 of 4/)
    // Suspended first: re-verification is behind it, so next is closing.
    expect(after('suspend_account')).toBe('Step 4 of 4: Close the case with notes.')
    // An action the playbook doesn't list for this signal: start on step 2.
    expect(after('pause_listing')).toMatch(/^Step 2 of 4/)
    // A step done by talking, not by an action, is the next one until a later step is done.
    const contact = (action: CaseAction['action']) =>
      draftScoutSummary({
        ...opened({ type: 'contact_before_contract' }),
        actions: [{ action, byUserId: STAFF, reason: 'r', at: NOW }],
      }).playbookStep
    expect(contact('request_reverification')).toMatch(/^Step 2 of 4/)
    // Paused for a second time: next is closing.
    expect(contact('pause_listing')).toBe('Step 4 of 4: Close the case with notes.')
  })

  it('says "people" for several reporters and mentions no names or ids', () => {
    const c = {
      ...opened(),
      reports: [REPORTER, uid(5)].map((u) => ({
        reporterUserId: u,
        reason: 'other',
        details: 'text',
        at: EARLIER,
      })),
    } as TrustCase
    const d = draftScoutSummary(c)
    expect(d.text).toContain('reported by 2 people')
    expect(JSON.stringify(d)).not.toContain(REPORTER)
    expect(JSON.stringify(d)).not.toContain(SUBJECT)
  })

  it('counts evidence it cannot read instead of crashing on it', () => {
    const c = { ...opened(), evidence: [null, { kind: 'login', ref: 'a' }] } as unknown as TrustCase
    expect(draftScoutSummary(c).text).toContain('1 unreadable, 1 login')
    const merged = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_5' }] }), {
        existingCases: [c],
        now: NOW,
      }),
    )
    expect(merged.outcome).toBe('merged')
  })

  it('drafts a plain note for a case of an unknown type, rather than stop the page', () => {
    expect(draftScoutSummary({ ...opened(), type: 'bogus' as never })).toStrictEqual({
      label: SCOUT_LABEL,
      notADecision: true,
      text: 'What kind of case this is could not be read. A staff member decides what to do.',
      playbookStep: 'Have the case repaired before acting on it.',
      sources: [],
    })
  })

  it('lets Scout or staff attach a draft, and changes nothing else', () => {
    const c = opened()
    const note = draftScoutSummary(c)
    for (const actor of [scout, staff()]) {
      const v = ok(recordScoutNote(c, { facts: NOTE_FACTS, actor, note, now: NOW })).case
      const by = actor.role === 'system' ? actor.id : actor.userId
      expect(v.scoutNotes).toEqual([{ ...note, by, at: '2027-03-10T12:00:00.000Z' }])
      expect({ ...v, scoutNotes: [] }).toEqual(c)
    }
  })

  it('refuses a note from a client or developer, on a closed case, or one that is not a draft', () => {
    const c = opened()
    const note = draftScoutSummary(c)
    expect(
      problems(
        recordScoutNote(c, {
          facts: NOTE_FACTS,
          actor: { role: 'client', userId: STAFF },
          note,
          now: NOW,
        }),
      )[0].field,
    ).toBe('actor')
    expect(
      problems(
        recordScoutNote(c, {
          facts: NOTE_FACTS,
          actor: { role: 'system', id: '' },
          note,
          now: NOW,
        }),
      )[0].field,
    ).toBe('actor')
    expect(
      problems(
        recordScoutNote(
          { ...c, status: 'closed' },
          { facts: NOTE_FACTS, actor: scout, note, now: NOW },
        ),
      )[0].field,
    ).toBe('case')
    for (const bad of [
      { ...note, label: 'Decision' },
      { ...note, text: 'Suspended the account, confirmed fraud.' },
      { ...note, playbookStep: 'Step 9 of 9: anything' },
      { ...note, notADecision: false },
      { ...note, text: '' },
      { ...note, text: 'x'.repeat(2001) },
      { ...note, playbookStep: '   ' },
      null,
    ]) {
      expect(
        problems(
          recordScoutNote(c, { facts: NOTE_FACTS, actor: scout, note: bad as never, now: NOW }),
        )[0].field,
      ).toBe('note')
    }
  })

  it('cannot record an action by being Scout, whatever Scout sends', () => {
    const c = opened()
    for (const request of [
      { action: 'request_reverification' },
      { action: 'suspend_account', account: { userId: SUBJECT, suspended: null } },
      { action: 'close' },
    ] as const) {
      expect(
        problems(perform(c, request, { actor: scout, reason: 'auto', now: NOW }))[0].field,
      ).toBe('actor')
    }
  })
})

// --- Boundaries, order and wording -----------------------------------------------------

const message = (r: { ok: boolean; problems?: { field: string; message: string }[] }) =>
  problems(r)[0].message
const LATER = '2027-03-10T13:00:00Z'

describe('the lists the rest of the app relies on', () => {
  it('names every kind, reason and surface', () => {
    expect([...rules.EVIDENCE_KINDS]).toEqual([
      'interview',
      'login',
      'account',
      'review',
      'message',
      'profile',
      'listing',
    ])
    expect([...rules.ITEM_KINDS]).toEqual(['profile', 'listing', 'review', 'message'])
    expect([...rules.REPORTABLE_KINDS]).toEqual(['profile', 'review', 'message'])
    expect([...rules.REPORT_REASONS]).toEqual([
      'fake_or_misleading',
      'harassment',
      'off_platform_contact',
      'suspected_fraud',
      'impersonation',
      'other',
    ])
    expect([...PUBLIC_SURFACES]).toEqual([
      'directory',
      'search',
      'matching',
      'profile_page',
      'shortlists',
      'listings',
      'sitemap',
    ])
    expect(SCOUT_LABEL).toBe('Scout draft, not a decision')
    expect(REPORT_ACKNOWLEDGEMENT).toBe(
      'Thanks. We have received your report and our trust and safety team will look at it. ' +
        'We cannot share what is decided about another person.',
    )
  })

  it('accepts every reason and an item about a listing', () => {
    for (const reason of rules.REPORT_REASONS) {
      ok(
        report({
          reporterUserId: REPORTER,
          item: { kind: 'message', id: `m_${reason}`, ownerUserId: SUBJECT },
          reason,
          existingCases: [],
          reporterReportTimes: [],
          now: NOW,
          policy: POLICY_REPORT,
        }),
      )
    }
    ok(
      openCase(signal({ item: { kind: 'listing', id: 'lst_1' } }), { existingCases: [], now: NOW }),
    )
    ok(
      openCase(signal({ evidence: [{ kind: 'listing', ref: 'lst_1' }] }), {
        existingCases: [],
        now: NOW,
      }),
    )
  })

  it('has the playbook staff read, word for word', () => {
    expect(PLAYBOOK).toMatchInlineSnapshot(`
      {
        "contact_before_contract": {
          "expectedActions": [
            "pause_listing",
            "close",
          ],
          "looksLike": "A message before a contract that shares contact details or a payment link.",
          "steps": [
            "Read the message and decide whether it was meant to avoid the platform.",
            "Warn the sender under the non-circumvention terms, outside this tool.",
            "If it is the second time (the case follows an earlier one), pause the listing.",
            "Close the case with notes.",
          ],
          "title": "Contact details before a contract",
          "type": "contact_before_contract",
        },
        "duplicate_account": {
          "expectedActions": [
            "request_reverification",
            "suspend_account",
            "close",
          ],
          "looksLike": "Accounts that share a device, payout account, identity document or payment method.",
          "steps": [
            "Compare the linked accounts and what they share.",
            "A shared device alone can be innocent: ask the holder to explain.",
            "If they are one person, suspend the newer account, with a reason.",
            "Close the case with notes.",
          ],
          "title": "Duplicate or linked accounts",
          "type": "duplicate_account",
        },
        "identity_mismatch": {
          "expectedActions": [
            "request_reverification",
            "suspend_account",
            "close",
          ],
          "looksLike": "The face in a live interview does not match the verified ID, or could not be checked.",
          "steps": [
            "Open the interview record and compare it with the verified ID.",
            "Request re-verification before any new work.",
            "If they do not complete it, or the mismatch is confirmed, suspend the account with a reason.",
            "Close the case with notes.",
          ],
          "title": "Identity mismatch",
          "type": "identity_mismatch",
        },
        "location_anomaly": {
          "expectedActions": [
            "pause_listing",
            "request_reverification",
            "close",
          ],
          "looksLike": "Remote-access tools, VPN hopping, or an address country that differs from the declared one.",
          "steps": [
            "Read the logins attached and check which kind of anomaly each shows.",
            "Pause the listing, so no client is affected while the case is open.",
            "Ask for a live re-check: request re-verification.",
            "Close the case with notes.",
          ],
          "title": "Location anomaly",
          "type": "location_anomaly",
        },
        "review_collusion": {
          "expectedActions": [
            "void_reviews",
            "suspend_account",
            "close",
          ],
          "looksLike": "Reviews between linked accounts, or the same pair reviewing each other again and again.",
          "steps": [
            "Read the reviews attached and the engagements they belong to.",
            "Void the reviews that are not genuine.",
            "Warn both accounts, outside this tool. Suspend only an account confirmed to be part of it.",
            "Close the case with notes.",
          ],
          "title": "Review collusion",
          "type": "review_collusion",
        },
        "user_report": {
          "expectedActions": [
            "void_reviews",
            "request_reverification",
            "close",
          ],
          "looksLike": "Someone used the report button on a profile, a review or a message.",
          "steps": [
            "Read what was reported and what the reporter said.",
            "Act on the item if it breaks the rules, or on the account if it is a pattern.",
            "Close the case with notes. The reporter is not told the outcome.",
          ],
          "title": "Report from a user",
          "type": "user_report",
        },
      }
    `)
  })
})

describe('times and text', () => {
  const at = (detectedAt: string) =>
    openCase(signal({ detectedAt }), { existingCases: [], now: NOW })

  it('allows five minutes of clock drift, and not a second more', () => {
    ok(at('2027-03-10T12:05:00Z'))
    expect(message(at('2027-03-10T12:05:00.001Z'))).toBe(
      'When the signal was found could not be read, or is in the future.',
    )
  })

  it('reads fractions and offsets with or without a colon, and refuses the rest', () => {
    for (const good of [
      '2027-03-09T12:00:00.5Z',
      '2027-03-09T17:30:00+0530',
      '2027-03-09T17:30:00+05:30',
    ]) {
      expect(ok(at(good)).case.openedAt).toMatch(/^2027-03-09T12:00:00/)
    }
    for (const bad of [
      'x2027-03-09T12:00:00Z',
      '2027-03-09T12:00:00Zx',
      '2027-03-09T12:00:00',
      '2027-03-09T12:00:00+5',
      '2027-03-09T25:00:00Z',
      '2027-02-29T12:00:00Z',
    ]) {
      expect(problems(at(bad))[0].field).toBe('signal')
    }
  })

  it('refuses a month or day that does not exist, rather than throw', () => {
    for (const bad of ['2027-13-01T00:00:00Z', '2027-00-10T00:00:00Z', '2027-03-32T00:00:00Z']) {
      expect(problems(at(bad))[0].field).toBe('signal')
    }
  })

  it('says what was wrong with now', () => {
    expect(() => listQueue([], 'x')).toThrow(
      'now must be an ISO timestamp string with a time zone, got "x"',
    )
    expect(() => listQueue([], 5 as never)).toThrow('got number, not a string')
  })

  it('reads a reason that only looks blank as no reason, and drops NUL', () => {
    const c = opened()
    const act = (reason: string) =>
      perform(c, { action: 'request_reverification' }, { actor: staff(), reason, now: NOW })
    for (const blank of [
      '\u034f',
      '\ufe0f',
      '\u{e0100}',
      '\ue000',
      '\u0378',
      '\u0001\u0002',
      '\u3164',
    ]) {
      expect(message(act(blank))).toBe('Say why.')
    }
    expect(ok(act('a\0b')).entry.reason).toBe('ab')
    expect(ok(act('ok \ud800')).entry.reason).toBe('ok')
    expect(message(act('x'.repeat(1001)))).toBe('Keep it to 1000 characters. It has 1001.')
  })

  it('takes ids up to 200 characters and notes up to 300', () => {
    const ref = 'r'.repeat(200)
    const detail = 'd'.repeat(300)
    const v = ok(
      openCase(signal({ evidence: [{ kind: 'login', ref, detail }] }), {
        existingCases: [],
        now: NOW,
      }),
    )
    expect(v.case.evidence).toStrictEqual([{ kind: 'login', ref, detail }])
    for (const e of [
      { kind: 'login', ref: 'a ' },
      { kind: 'login', ref: 'a\u0000' },
      { kind: 'login', ref: '\u200b' },
    ]) {
      expect(
        message(openCase(signal({ evidence: [e as Evidence] }), { existingCases: [], now: NOW })),
      ).toBe('A piece of evidence needs a known kind and the id it points at.')
    }
    expect(
      message(
        openCase(signal({ evidence: [{ kind: 'login', ref: 'a', detail: 'd'.repeat(301) }] }), {
          existingCases: [],
          now: NOW,
        }),
      ),
    ).toBe('Evidence notes run to 300 characters.')
  })

  it('leaves out a detail that is not given, rather than store it as undefined', () => {
    const v = ok(
      openCase(signal({ evidence: [{ kind: 'login', ref: 'a' }] }), {
        existingCases: [],
        now: NOW,
      }),
    )
    expect(Object.keys(v.case.evidence[0])).toEqual(['kind', 'ref'])
  })
})

describe('signal details and merging', () => {
  it('refuses a signal that is not a record', () => {
    for (const s of [null, undefined, 'x', 5]) {
      expect(message(openCase(s as never, { existingCases: [], now: NOW }))).toBe(
        'This is not a known signal.',
      )
    }
  })

  it('says which part of the signal is wrong', () => {
    const msg = (over: Partial<Signal>) =>
      message(openCase(signal(over), { existingCases: [], now: NOW }))
    expect(msg({ severity: 'x' as never })).toBe('The signal has no severity.')
    expect(msg({ subjectUserId: 'x' as UserId })).toBe('Whose account this is about is unknown.')
    expect(msg({ item: 'x' as never })).toBe('The item needs a known kind and its id.')
    expect(msg({ evidence: [] })).toBe('A case needs evidence: say what the signal was found in.')
    expect(
      msg({
        evidence: Array.from(
          { length: 101 },
          (_, i) => ({ kind: 'login', ref: `l${i}` }) as Evidence,
        ),
      }),
    ).toBe('Attach at most 100 pieces of evidence.')
    expect(message(openCase(signal(), { existingCases: null, now: NOW }))).toBe(
      'The open cases could not be read, so no case was opened.',
    )
  })

  it('accepts an item given as undefined, as no item', () => {
    const v = ok(openCase(signal({ item: undefined }), { existingCases: [], now: NOW }))
    expect(v.case.item).toBeNull()
  })

  it('keeps a case about an item apart from one about the account alone', () => {
    const withItem = opened({ item: { kind: 'message', id: 'm1' } })
    expect(ok(openCase(signal(), { existingCases: [withItem], now: NOW })).outcome).toBe('created')
    expect(
      ok(
        openCase(signal({ item: { kind: 'message', id: 'm1' } }), {
          existingCases: [opened()],
          now: NOW,
        }),
      ).outcome,
    ).toBe('created')
  })

  it('skips rows that are not records when it looks for the open case', () => {
    const v = ok(openCase(signal(), { existingCases: [null as never, opened()], now: NOW }))
    expect(v.outcome).toBe('unchanged')
  })

  it('raises low to medium, and stamps the merge with the time it happened', () => {
    const low = opened({ severity: 'low' })
    const v = ok(openCase(signal({ severity: 'medium' }), { existingCases: [low], now: LATER }))
    expect(v.case).toMatchObject({ severity: 'medium', updatedAt: '2027-03-10T13:00:00.000Z' })
    const same = ok(
      openCase(signal({ severity: 'critical' }), {
        existingCases: [{ ...low, severity: 'critical' }],
        now: LATER,
      }),
    )
    expect(same.outcome).toBe('unchanged')
  })
})

describe('queue order', () => {
  const make = (id: string, severity: TrustCase['severity'], openedAt: string): TrustCase => ({
    ...opened(),
    id,
    severity,
    openedAt,
  })

  it('breaks a tie by id, whatever order the cases come in', () => {
    const t = '2027-03-08T00:00:00Z'
    expect(
      listQueue([make('e', 'high', t), make('a', 'high', t), make('c', 'high', t)], NOW).map(
        (x) => x.case.id,
      ),
    ).toEqual(['a', 'c', 'e'])
    expect(listQueue([make('a', 'high', t), make('a', 'high', t)], NOW)).toHaveLength(2)
  })

  it('skips text in place of a record', () => {
    expect(listQueue(['x' as never, make('a', 'low', EARLIER)], NOW).map((x) => x.case.id)).toEqual(
      ['a'],
    )
  })

  it('puts an unknown severity before critical', () => {
    const list = listQueue([make('a', 'critical', EARLIER), make('b', 'x' as never, NOW)], NOW)
    expect(list.map((x) => x.case.id)).toEqual(['b', 'a'])
  })
})

describe('detector details', () => {
  const login = (id: string, at: string, country: string | null, over = {}) => ({
    id,
    at,
    country,
    vpn: false,
    remoteAccessTool: false,
    ...over,
  })
  const loc = (logins: unknown, policy = POLICY_LOC, declaredCountry: string | null = 'US') =>
    detectLocationAnomaly({
      userId: SUBJECT,
      declaredCountry,
      logins: logins as never,
      detectedAt: EARLIER,
      policy,
    })

  it('writes the face-check signal in full', () => {
    expect(
      ok(
        detectIdentityMismatch({
          userId: SUBJECT,
          interviewId: 'int_1',
          result: 'mismatch',
          detectedAt: EARLIER,
        }),
      ),
    ).toStrictEqual({
      type: 'identity_mismatch',
      subjectUserId: SUBJECT,
      item: null,
      evidence: [
        { kind: 'interview', ref: 'int_1', detail: 'face does not match the verified ID' },
      ],
      severity: 'high',
      detectedAt: EARLIER,
    })
    expect(
      ok(
        detectIdentityMismatch({
          userId: SUBJECT,
          interviewId: 'int_1',
          result: 'unclear',
          detectedAt: EARLIER,
        }),
      )?.evidence[0].detail,
    ).toBe('face check unclear')
    expect(
      message(
        detectIdentityMismatch({
          userId: 'x' as UserId,
          interviewId: 'i',
          result: 'mismatch',
          detectedAt: EARLIER,
        }),
      ),
    ).toBe('Whose interview this was is unknown.')
    expect(
      message(
        detectIdentityMismatch({
          userId: SUBJECT,
          interviewId: '',
          result: 'mismatch',
          detectedAt: EARLIER,
        }),
      ),
    ).toBe('Which interview this was is unknown.')
  })

  it('takes the policy edges, and names the bad setting', () => {
    for (const policy of [
      { hopWindowHours: 1, hopMinCountries: 2 },
      { hopWindowHours: 336, hopMinCountries: 20 },
    ]) {
      ok(loc([], policy))
    }
    expect(() => loc([], { hopWindowHours: 0, hopMinCountries: 3 })).toThrow(
      'hopWindowHours must be a whole number from 1 to 336, got 0',
    )
    expect(() => loc([], { hopWindowHours: 24, hopMinCountries: 21 })).toThrow(
      'hopMinCountries must be a whole number from 2 to 20, got 21',
    )
  })

  it('writes what each login showed', () => {
    const v = ok(
      loc([login('a', EARLIER, 'US', { remoteAccessTool: true }), login('b', EARLIER, 'IN')]),
    )
    expect(v?.evidence).toStrictEqual([
      { kind: 'login', ref: 'a', detail: 'remote-access tool in use' },
      { kind: 'login', ref: 'b', detail: 'address country differs from the declared country' },
    ])
    const hop = ok(
      loc(
        [1, 2, 3].map((i) =>
          login(`h${i}`, `2027-03-09T0${i}:00:00Z`, ['DE', 'JP', 'BR'][i - 1], { vpn: true }),
        ),
      ),
    )
    expect(hop?.evidence[0].detail).toBe('VPN logins from several countries in a short time')
    expect(hop?.item).toBeNull()
    expect(Object.keys(hop ?? {})).toContain('item')
  })

  it('counts only VPN logins with a known country toward hopping', () => {
    const plain = [1, 2, 3].map((i) =>
      login(`p${i}`, `2027-03-09T0${i}:00:00Z`, ['DE', 'JP', 'BR'][i - 1]),
    )
    expect(ok(loc(plain, POLICY_LOC, null))).toBeNull()
    const unknown = [1, 2, 3].map((i) =>
      login(`u${i}`, `2027-03-09T0${i}:00:00Z`, null, { vpn: true }),
    )
    expect(
      ok(loc([...unknown, login('k', '2027-03-09T04:00:00Z', 'DE', { vpn: true })])),
    ).toBeNull()
  })

  it('does not count an unknown country as a country', () => {
    const logins = [
      login('u', '2027-03-09T01:00:00Z', null, { vpn: true }),
      login('k', '2027-03-09T02:00:00Z', 'DE', { vpn: true }),
    ]
    expect(ok(loc(logins, { hopWindowHours: 24, hopMinCountries: 2 }))).toBeNull()
  })

  it('does not reach past the window from the first login', () => {
    const far = [
      login('a', '2027-03-01T00:00:00Z', 'DE', { vpn: true }),
      login('b', '2027-03-05T00:00:00Z', 'JP', { vpn: true }),
    ]
    expect(ok(loc(far, { hopWindowHours: 24, hopMinCountries: 2 }))).toBeNull()
    const late = [
      login('a', '2027-03-01T00:00:00Z', 'DE', { vpn: true }),
      login('b', '2027-03-05T00:00:00Z', 'JP', { vpn: true }),
      login('c', '2027-03-05T01:00:00Z', 'BR', { vpn: true }),
    ]
    expect(
      ok(loc(late, { hopWindowHours: 24, hopMinCountries: 2 }))?.evidence.map((e) => e.ref),
    ).toEqual(['c', 'b'])
  })

  it('puts the newest logins of each kind first, then by id', () => {
    const v = ok(loc([login('z', EARLIER, 'IN'), login('a', EARLIER, 'IN')]))
    expect(v?.evidence.map((e) => e.ref)).toEqual(['z', 'a'])
  })

  it('makes hopping and a country mismatch together high, without a tool', () => {
    const v = ok(
      loc([
        ...[1, 2, 3].map((i) =>
          login(`h${i}`, `2027-03-09T0${i}:00:00Z`, ['DE', 'JP', 'BR'][i - 1], { vpn: true }),
        ),
        login('m', EARLIER, 'IN'),
      ]),
    )
    expect(v?.severity).toBe('high')
  })

  it('names what is wrong with location input', () => {
    expect(
      message(
        detectLocationAnomaly({
          userId: 'x' as UserId,
          declaredCountry: null,
          logins: [],
          detectedAt: EARLIER,
          policy: POLICY_LOC,
        }),
      ),
    ).toBe('Whose logins these are is unknown.')
    expect(message(loc(null))).toBe('The logins could not be read.')
    expect(message(loc([], POLICY_LOC, 'USA'))).toBe('The declared country could not be read.')
    expect(message(loc(['x']))).toBe('A login record could not be read.')
  })

  it('names what is wrong with a message, and leaves no item off', () => {
    const base = {
      senderUserId: SUBJECT,
      messageId: 'm1',
      detectedAt: EARLIER,
      hasContract: false,
      recipientUserIds: [],
    }
    expect(
      message(detectContactBeforeContract({ ...base, senderUserId: 'x' as UserId, text: 'a' })),
    ).toBe('Who sent the message is unknown.')
    expect(message(detectContactBeforeContract({ ...base, messageId: '', text: 'a' }))).toBe(
      'Which message this was is unknown.',
    )
    expect(message(detectContactBeforeContract({ ...base, text: 5 as never }))).toBe(
      'The message could not be read.',
    )
  })

  describe('linked accounts', () => {
    const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
      userId: uid(n),
      kind,
      value,
    })

    it('sorts groups, signals and shared kinds whatever order the links come in', () => {
      const r = ok(
        detectLinkedAccounts(
          [
            link(9, 'device', 'd9'),
            link(8, 'device', 'd9'),
            link(2, 'payout_account', 'p'),
            link(1, 'payout_account', 'p'),
            link(1, 'device', 'd1'),
            link(2, 'device', 'd1'),
          ],
          EARLIER,
        ),
      )
      expect(r.groups.map((g) => g.userIds)).toEqual([
        [uid(1), uid(2)],
        [uid(8), uid(9)],
      ])
      expect(r.signals.map((s) => s.subjectUserId)).toEqual([uid(1), uid(2), uid(8), uid(9)])
      expect(r.signals[0].evidence[0].detail).toBe('shares a device, a payout account')
      expect(r.signals[0]).toStrictEqual({
        type: 'duplicate_account',
        subjectUserId: uid(1),
        item: null,
        evidence: [{ kind: 'account', ref: uid(2), detail: 'shares a device, a payout account' }],
        severity: 'high',
        detectedAt: EARLIER,
      })
    })

    it('sorts a group joined through different kinds of link', () => {
      const r = ok(
        detectLinkedAccounts(
          [
            link(9, 'device', 'x'),
            link(5, 'device', 'x'),
            link(5, 'payout_account', 'p'),
            link(1, 'payout_account', 'p'),
          ],
          EARLIER,
        ),
      )
      expect(r.groups).toEqual([
        { userIds: [uid(1), uid(5), uid(9)], via: ['device', 'payout_account'] },
      ])
    })

    it('stops the evidence at 100 for a large group', () => {
      // Account 1 shares a different device with each of 101 others.
      const many = Array.from({ length: 101 }, (_, i) => [
        link(1, 'device', `d${i}`),
        link(i + 2, 'device', `d${i}`),
      ]).flat()
      expect(ok(detectLinkedAccounts(many, EARLIER)).signals[0].evidence).toHaveLength(100)
    })

    it('names what is wrong with the links', () => {
      expect(message(detectLinkedAccounts(null, EARLIER))).toBe(
        'The account links could not be read.',
      )
      expect(message(detectLinkedAccounts([null as never], EARLIER))).toBe(
        'An account link could not be read.',
      )
    })
  })

  describe('review collusion', () => {
    const review = (id: string, engagementId: string, from: number, to: number) => ({
      reviewId: id,
      engagementId,
      authorUserId: uid(from),
      subjectUserId: uid(to),
    })
    const run = (reviews: unknown, groups: unknown = [], minEngagements = 2) =>
      detectReviewCollusion({
        reviews: reviews as never,
        groups: groups as never,
        detectedAt: EARLIER,
        policy: { minEngagements },
      })
    const mutual = (a: number, b: number, from: number) =>
      [0, 1].flatMap((k) => [
        review(`r${from + 2 * k}`, `e${from + k}`, a, b),
        review(`r${from + 2 * k + 1}`, `e${from + k}`, b, a),
      ])

    it('keeps the worst severity for a user in a medium pair and a high pair', () => {
      const groups = [{ userIds: [uid(1), uid(3)], via: ['device'] }]
      const list = ok(run([...mutual(1, 2, 0), review('rx', 'ex', 1, 3)], groups))
      expect(list.find((s) => s.subjectUserId === uid(1))?.severity).toBe('high')
      expect(list.find((s) => s.subjectUserId === uid(2))?.severity).toBe('medium')
    })

    it('sorts signals by user whatever order the reviews come in', () => {
      const list = ok(run([...mutual(5, 4, 0), ...mutual(2, 3, 10)]))
      expect(list.map((s) => s.subjectUserId)).toEqual([uid(2), uid(3), uid(4), uid(5)])
      expect(list[0]).toMatchObject({ item: null })
      expect(Object.keys(list[0])).toContain('item')
    })

    it('stops the evidence at 100', () => {
      const groups = [{ userIds: [uid(1), uid(2)], via: ['device'] }]
      const many = Array.from({ length: 101 }, (_, i) => review(`r${i}`, `e${i}`, 1, 2))
      expect(ok(run(many, groups))[0].evidence).toHaveLength(100)
    })

    it('takes 50 engagements as the most, and names the setting', () => {
      ok(run([], [], 50))
      expect(() => run([], [], 51)).toThrow(
        'minEngagements must be a whole number from 2 to 50, got 51',
      )
    })

    it('refuses a group with one bad id, a review without an engagement, and says so', () => {
      expect(message(run([], [{ userIds: [uid(1), 'x'] }]))).toBe(
        'A group of linked accounts could not be read.',
      )
      expect(message(run([{ ...review('r', 'e', 1, 2), engagementId: '' }]))).toBe(
        'A review record could not be read.',
      )
      expect(message(run(null))).toBe('The reviews could not be read.')
      expect(message(run([], null))).toBe('The linked accounts could not be read.')
    })
  })
})

describe('report details', () => {
  const item = { kind: 'profile' as const, id: 'pro_1', ownerUserId: SUBJECT }
  const send = (over: Record<string, unknown> = {}, existing: TrustCase[] | null = []) =>
    report({
      reporterUserId: REPORTER,
      item,
      reason: 'suspected_fraud',
      existingCases: existing,
      reporterReportTimes: [],
      now: NOW,
      policy: POLICY_REPORT,
      ...over,
    } as never)

  it('stores no note as null and sends both events in full', () => {
    const v = ok(send())
    expect((v.case as TrustCase).reports[0]).toStrictEqual({
      reporterUserId: REPORTER,
      reason: 'suspected_fraud',
      details: null,
      at: '2027-03-10T12:00:00.000Z',
    })
    // Never who reported it: an outbox consumer could tell the subject.
    expect(v.events[0]).toStrictEqual({
      type: 'trust.report_received',
      subjectUserId: SUBJECT,
      signalType: 'user_report',
    })
  })

  it('takes the policy edges', () => {
    ok(send({ policy: { maxReportsPerDay: 1, escalateAtReporters: 1 } }))
    ok(send({ policy: { maxReportsPerDay: 100, escalateAtReporters: 100 } }))
    expect(() => send({ policy: { maxReportsPerDay: 3, escalateAtReporters: 101 } })).toThrow(
      'escalateAtReporters must be a whole number from 1 to 100, got 101',
    )
    expect(() => send({ policy: { maxReportsPerDay: 1.5, escalateAtReporters: 3 } })).toThrow(
      'maxReportsPerDay',
    )
  })

  it('makes it high at once when one report is enough', () => {
    expect(
      (ok(send({ policy: { maxReportsPerDay: 3, escalateAtReporters: 1 } })).case as TrustCase)
        .severity,
    ).toBe('high')
  })

  it('reads past a report it cannot read on the open case', () => {
    const first = ok(send())
    const odd = { id: 'c1', ...(first.case as object), reports: [null] } as unknown as TrustCase
    expect(ok(send({}, [odd])).outcome).toBe('merged')
  })

  it('does not count a report it cannot read as a person', () => {
    const first = ok(send())
    const odd = { id: 'c1', ...(first.case as object), reports: [null] } as unknown as TrustCase
    const v = ok(send({ policy: { maxReportsPerDay: 3, escalateAtReporters: 2 } }, [odd]))
    expect((v.case as TrustCase).severity).toBe('medium')
  })

  it('says what is wrong, in words the reporter can act on', () => {
    expect(message(send({ reporterUserId: 'x' }))).toBe('Sign in to send a report.')
    expect(message(send({ item: 'x' }))).toBe('What is being reported could not be read.')
    expect(message(send({ item: { ...item, ownerUserId: REPORTER } }))).toBe(
      'You cannot report your own item.',
    )
    expect(message(send({ reason: 'x' }))).toBe('Choose what is wrong.')
    expect(message(send({ details: 5 }))).toBe('Add a few words, or leave this out.')
    // What the server could not read is not the reporter's to fix, and says nothing of cases.
    for (const failed of [
      send({}, null),
      send({ reporterReportTimes: null }),
      send({ reporterReportTimes: ['x'] }),
    ]) {
      expect(message(failed)).toBe('Your report could not be saved. Please try again.')
    }
    // The window rolls, so "tomorrow" would be wrong.
    expect(message(send({ reporterReportTimes: [NOW, NOW, NOW] }))).toBe(
      'You have sent a lot of reports today. Please try again later.',
    )
  })
})

describe('action details', () => {
  const act = (
    c: TrustCase,
    request: WithFacts,
    over: { actor?: TrustActor; reason?: unknown; now?: string } = {},
  ) => perform(c, request, { actor: staff(), reason: 'because', now: LATER, ...over })

  it('refuses a case missing any part it needs', () => {
    for (const over of [{ id: 5 }, { type: 'x' }, { evidence: null }, { reports: 'x' }]) {
      expect(message(act({ ...opened(), ...over } as never, { action: 'close' }))).toBe(
        'This case could not be read.',
      )
    }
    // Without its log or notes a case can't take other actions, but it can still be closed.
    for (const over of [{ scoutNotes: null }, { actions: 'x' }]) {
      const c = { ...opened(), ...over } as never
      expect(message(act(c, { action: 'request_reverification' }))).toBe(
        'This case could not be read.',
      )
      const done = ok(act(c, { action: 'close' }, { reason: 'old row' }))
      expect(done.case.status).toBe('closed')
      expect(done.entry).toMatchObject({ action: 'close', byUserId: STAFF, reason: 'old row' })
      // A log that can't be read is left as it was; the entry comes back to add on repair.
      const log = (c as TrustCase).actions
      expect(done.case.actions).toEqual(Array.isArray(log) ? [...log, done.entry] : log)
    }
  })

  it('tells Scout, others, the subject and the reporter why they cannot act', () => {
    const c = {
      ...opened(),
      reports: [{ reporterUserId: REPORTER, reason: 'other', details: null, at: EARLIER }],
    } as TrustCase
    expect(message(act(c, { action: 'close' }, { actor: scout }))).toBe(
      "Scout and other automated jobs can't decide this. A named staff member does.",
    )
    expect(message(act(c, { action: 'close' }, { actor: { role: 'client', userId: STAFF } }))).toBe(
      'Only trust and safety staff can act on a case.',
    )
    expect(message(act(c, { action: 'close' }, { actor: staff(SUBJECT) }))).toBe(
      'This case is about you. Another staff member decides.',
    )
    expect(message(act(c, { action: 'close' }, { actor: staff(REPORTER) }))).toBe(
      'You reported this. Another staff member decides.',
    )
    // A report that can't be read might be theirs, so nobody acts until it is repaired.
    expect(message(act({ ...c, reports: [null] } as never, { action: 'close' }))).toBe(
      'Part of this case could not be read, so who it names is unknown. Have it repaired first.',
    )
  })

  it('asks for notes to close and a reason for the rest', () => {
    const c = opened()
    expect(message(act(c, { action: 'close' }, { reason: '' }))).toBe(
      'Add notes on what was found and why it is closed.',
    )
    expect(
      message(
        act(c, { action: 'pause_listing', listingId: 'l', ownedListingIds: ['l'] }, { reason: '' }),
      ),
    ).toBe('Say why.')
    expect(message(act({ ...c, status: 'closed' }, { action: 'close' }))).toBe(
      'This case is closed.',
    )
    expect(message(act(c, { action: 'x' } as never))).toBe('This is not a known action.')
  })

  it('stamps the case with the time of the action, and sets closed only on close', () => {
    const c = { ...opened(), closed: undefined } as unknown as TrustCase
    const v = ok(act(c, { action: 'request_reverification' }))
    expect(v.case.updatedAt).toBe('2027-03-10T13:00:00.000Z')
    expect(v.case.closed).toBeNull()
    expect('account' in v).toBe(false)
    expect(v.event).toStrictEqual({
      type: 'trust.reverification_requested',
      caseId: 'case_1',
      subjectUserId: SUBJECT,
      signalType: 'identity_mismatch',
    })
  })

  it('says why a suspension was refused', () => {
    const c = opened()
    expect(
      message(act(c, { action: 'suspend_account', account: { userId: uid(9), suspended: null } })),
    ).toBe("The account to suspend isn't the one this case is about.")
    expect(
      message(act(c, { action: 'suspend_account', account: { userId: SUBJECT } as never })),
    ).toBe('Whether this account is suspended could not be read.')
    expect(
      message(
        act(c, {
          action: 'suspend_account',
          account: { userId: SUBJECT, suspended: { byUserId: STAFF, reason: 'r', at: EARLIER } },
        }),
      ),
    ).toBe('This account is already suspended.')
    expect(message(act(c, { action: 'pause_listing', listingId: 'l', ownedListingIds: [] }))).toBe(
      "That listing isn't one this account owns.",
    )
  })

  it('refuses 51 reviews even when all are in the case', () => {
    const many = Array.from(
      { length: 51 },
      (_, i) => ({ kind: 'review', ref: `rev_${i}` }) as Evidence,
    )
    const c = { ...opened(), evidence: many } as TrustCase
    expect(message(act(c, { action: 'void_reviews', reviewIds: many.map((e) => e.ref) }))).toBe(
      'Choose from 1 to 50 reviews to void.',
    )
  })

  it('voids up to 50 reviews, refuses any not in the case, and stops on broken evidence', () => {
    const fifty = Array.from(
      { length: 50 },
      (_, i) => ({ kind: 'review', ref: `rev_${i}` }) as Evidence,
    )
    const broken = { ...opened(), evidence: [null, ...fifty] } as unknown as TrustCase
    expect(problems(act(broken, { action: 'void_reviews', reviewIds: ['rev_1'] }))[0].field).toBe(
      'case',
    )
    const c = { ...opened(), evidence: fifty } as TrustCase
    ok(act(c, { action: 'void_reviews', reviewIds: fifty.map((e) => e.ref) }))
    expect(message(act(c, { action: 'void_reviews', reviewIds: ['rev_1', 'rev_x'] }))).toBe(
      'Only reviews in this case that are not voided yet, each once, can be voided.',
    )
    expect(message(act(c, { action: 'void_reviews', reviewIds: [] }))).toBe(
      'Choose from 1 to 50 reviews to void.',
    )
  })
})

describe('Scout details', () => {
  it('drafts a plain note for a case that is not a record', () => {
    expect(draftScoutSummary(null as never).playbookStep).toBe(
      'Have the case repaired before acting on it.',
    )
  })

  it('says "none" without evidence, and nothing about reports without any', () => {
    const c = { ...opened(), evidence: [], reports: [null] } as unknown as TrustCase
    const d = draftScoutSummary({ ...c, reports: [] })
    expect(d.text).toBe(
      'Identity mismatch, high severity. Evidence: none. A staff member decides what to do.',
    )
    // A report row that can't be read names nobody, so it isn't counted as a person.
    expect(draftScoutSummary(c).text).not.toContain('reported')
  })

  it('keeps earlier notes and refuses an unknown or broken actor', () => {
    const c = opened()
    const note = draftScoutSummary(c)
    const once = ok(recordScoutNote(c, { facts: NOTE_FACTS, actor: scout, note, now: NOW })).case
    // The same draft again is not added again.
    expect(
      message(recordScoutNote(once, { facts: NOTE_FACTS, actor: scout, note, now: LATER })),
    ).toBe('This draft is the same as the last note, so it is not added again.')
    // After the case moves on, the new draft is.
    const acted = ok(
      perform(
        once,
        { action: 'request_reverification' },
        { actor: staff(), reason: 'r', now: LATER },
      ),
    ).case
    const twice = ok(
      recordScoutNote(acted, {
        facts: NOTE_FACTS,
        actor: scout,
        note: draftScoutSummary(acted),
        now: LATER,
      }),
    ).case
    expect(twice.scoutNotes.map((n) => n.at)).toEqual([
      '2027-03-10T12:00:00.000Z',
      '2027-03-10T13:00:00.000Z',
    ])
    for (const actor of [null, { role: 'staff', userId: 'x' }]) {
      expect(
        message(recordScoutNote(c, { facts: NOTE_FACTS, actor: actor as never, note, now: NOW })),
      ).toBe('Only Scout or trust and safety staff can add a note.')
    }
    expect(
      message(
        recordScoutNote(
          { ...c, status: 'closed' },
          { facts: NOTE_FACTS, actor: scout, note, now: NOW },
        ),
      ),
    ).toBe('This case is closed.')
    // A draft whose case moved on since is out of date.
    expect(
      message(
        recordScoutNote(c, {
          facts: NOTE_FACTS,
          actor: scout,
          note: { ...note, text: 'x' },
          now: NOW,
        }),
      ),
    ).toBe('The case changed since this draft. Draft it again.')
    expect(
      message(
        recordScoutNote(c, {
          facts: NOTE_FACTS,
          actor: scout,
          note: { ...note, notADecision: false } as never,
          now: NOW,
        }),
      ),
    ).toBe('A note has to be a Scout draft that says it is not a decision.')
  })
})

describe('large inputs and rows that need repair', () => {
  const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
    userId: uid(n),
    kind,
    value,
  })
  const login = (id: string, at: string, country: string | null, over = {}) => ({
    id,
    at,
    country,
    vpn: false,
    remoteAccessTool: false,
    ...over,
  })

  it('sets aside a link value shared by more than 50 accounts, and uses one shared by 50', () => {
    const fifty = Array.from({ length: 50 }, (_, i) => link(i + 1, 'device', 'office'))
    expect(ok(detectLinkedAccounts(fifty, EARLIER)).groups[0].userIds).toHaveLength(50)
    const many = Array.from({ length: 51 }, (_, i) => link(i + 1, 'device', 'office'))
    const r = ok(detectLinkedAccounts(many, EARLIER))
    expect(r.groups).toEqual([])
    expect(r.tooCommon).toEqual([{ kind: 'device', value: 'office', accounts: 51 }])
    // It still reaches the queue: each holder gets a low signal naming ten others, oldest.
    expect(r.signals).toHaveLength(51)
    expect(r.signals.every((x) => x.severity === 'low')).toBe(true)
    expect(r.signals[0]).toStrictEqual({
      type: 'duplicate_account',
      subjectUserId: uid(1),
      item: null,
      evidence: Array.from({ length: 10 }, (_, i) => ({
        kind: 'account',
        ref: uid(i + 2),
        detail: 'one of more than 50 accounts sharing a device',
      })),
      severity: 'low',
      detectedAt: EARLIER,
    })
  })

  it('does not reopen closed cases when one more account joins a too-common device', () => {
    const on = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        userId: uid(i + 1),
        kind: 'device' as const,
        value: 'office',
      }))
    const closed = ok(detectLinkedAccounts(on(60), EARLIER)).signals.map((sig, i) => {
      const opened = { id: `c${i}`, ...ok(openCase(sig, { existingCases: [], now: EARLIER })).case }
      return ok(
        perform(
          opened as TrustCase,
          { action: 'close' },
          {
            actor: staff(uid(900)),
            reason: 'shared office machine',
            now: EARLIER,
          },
        ),
      ).case as TrustCase
    })
    const later = ok(detectLinkedAccounts(on(61), NOW)).signals
    const outcomes = later.map(
      (sig) => ok(openCase(sig, { existingCases: closed, now: NOW })).outcome,
    )
    // The sixty settled accounts stay settled; only the new account opens a case.
    expect(outcomes.filter((o) => o === 'created')).toHaveLength(1)
    expect(later[outcomes.indexOf('created')].subjectUserId).toBe(uid(61))
  })

  it('names the ten holders made just before each one, so a farm names itself', () => {
    const on = Array.from({ length: 70 }, (_, i) => ({
      userId: uid(i + 1),
      kind: 'device' as const,
      value: 'office',
    }))
    const signals = ok(detectLinkedAccounts(on, EARLIER)).signals
    const named = (n: number) =>
      signals.find((x) => x.subjectUserId === uid(n))?.evidence.map((e) => e.ref)
    expect(named(1)).toEqual(Array.from({ length: 10 }, (_, i) => uid(i + 2)))
    expect(named(11)).toEqual(Array.from({ length: 10 }, (_, i) => uid(i + 1)))
    expect(named(12)).toEqual(Array.from({ length: 10 }, (_, i) => uid(i + 2)))
    expect(named(70)).toEqual(Array.from({ length: 10 }, (_, i) => uid(i + 60)))
  })

  it('reopens only the cases near an account that leaves a too-common device', () => {
    const on = (ids: number[]) =>
      ids.map((n) => ({ userId: uid(n), kind: 'device' as const, value: 'office' }))
    const all = Array.from({ length: 60 }, (_, i) => i + 1)
    const closed = ok(detectLinkedAccounts(on(all), EARLIER)).signals.map((sig, i) => {
      const c = { id: `c${i}`, ...ok(openCase(sig, { existingCases: [], now: EARLIER })).case }
      return ok(
        perform(
          c as TrustCase,
          { action: 'close' },
          {
            actor: staff(uid(900)),
            reason: 'shared office machine',
            now: EARLIER,
          },
        ),
      ).case as TrustCase
    })
    const reopened = (gone: number) =>
      ok(detectLinkedAccounts(on(all.filter((n) => n !== gone)), NOW))
        .signals.filter(
          (sig) => ok(openCase(sig, { existingCases: closed, now: NOW })).outcome === 'created',
        )
        .map((sig) => sig.subjectUserId)
    // From the middle: exactly the ten made after it.
    expect(reopened(30)).toEqual(Array.from({ length: 10 }, (_, i) => uid(31 + i)))
    // From the first eleven, who name each other: still far from the whole device.
    expect(reopened(5)).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((n) => uid(n)))
  })

  it('does not rewrite every open case on the device when one more account joins', () => {
    const on = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        userId: uid(i + 1),
        kind: 'device' as const,
        value: 'office',
      }))
    const open = ok(detectLinkedAccounts(on(60), EARLIER)).signals.map((sig, i) => ({
      id: `c${i}`,
      ...ok(openCase(sig, { existingCases: [], now: EARLIER })).case,
    })) as TrustCase[]
    const later = ok(detectLinkedAccounts(on(61), NOW)).signals
    const outcomes = later.map(
      (sig) => ok(openCase(sig, { existingCases: open, now: NOW })).outcome,
    )
    expect(outcomes.filter((o) => o === 'unchanged')).toHaveLength(60)
    expect(outcomes.filter((o) => o === 'created')).toHaveLength(1)
  })

  it('names a payment method as one, and reads the same whatever order the rows come in', () => {
    const rows = (kind: 'device' | 'payment_method', value: string) =>
      Array.from({ length: 60 }, (_, i) => ({ userId: uid(i + 1), kind, value }))
    const device = rows('device', 'o')
    const card = rows('payment_method', 'c')
    const cardOnly = ok(detectLinkedAccounts(card, EARLIER)).signals[0]
    expect(cardOnly.evidence[0].detail).toBe(
      'one of more than 50 accounts sharing a payment method',
    )
    const one = ok(detectLinkedAccounts([...card, ...device], EARLIER)).signals
    const other = ok(detectLinkedAccounts([...device, ...card], EARLIER)).signals
    expect(other).toStrictEqual(one)
    const open = one.map((sig, i) => ({
      id: `c${i}`,
      ...ok(openCase(sig, { existingCases: [], now: EARLIER })).case,
    })) as TrustCase[]
    expect(
      other.every(
        (sig) => ok(openCase(sig, { existingCases: open, now: NOW })).outcome === 'unchanged',
      ),
    ).toBe(true)
  })

  it('never sets aside a payout account or identity document, however many share it', () => {
    for (const kind of ['identity_document', 'payout_account'] as const) {
      const many = Array.from({ length: 51 }, (_, i) => link(i + 1, kind, 'one'))
      const r = ok(detectLinkedAccounts(many, EARLIER))
      expect(r.tooCommon).toEqual([])
      expect(r.groups[0].userIds).toHaveLength(51)
      expect(r.signals).toHaveLength(51)
      expect(r.signals.every((x) => x.severity === 'high')).toBe(true)
    }
  })

  it('names the newest 100 accounts as evidence, with what each shares', () => {
    const links = [
      ...Array.from({ length: 150 }, (_, i) => link(150 - i, 'device', 'office')),
      link(1, 'payout_account', 'p'),
      link(2, 'payout_account', 'p'),
    ]
    const r = ok(detectLinkedAccounts(links, EARLIER))
    expect(r.tooCommon).toEqual([{ kind: 'device', value: 'office', accounts: 150 }])
    const many = Array.from({ length: 120 }, (_, i) => link(120 - i, 'identity_document', 'i'))
    const one = ok(
      detectLinkedAccounts([...many, link(110, 'device', 'x'), link(1, 'device', 'x')], EARLIER),
    ).signals[0]
    expect(one.evidence.map((e) => e.ref)).toEqual(
      Array.from({ length: 100 }, (_, i) => uid(120 - i)),
    )
    expect(one.evidence.find((e) => e.ref === uid(110))?.detail).toBe(
      'shares a device, an identity document',
    )
    expect(one.evidence[0].detail).toBe('shares an identity document')
  })

  it('sorts the evidence newest first even when a later link holds the newest one', () => {
    const office = Array.from({ length: 101 }, (_, i) => link(150 + i, 'identity_document', 'x'))
    const links = [
      ...office,
      link(1, 'identity_document', 'x'),
      link(1, 'payout_account', 'p'),
      link(300, 'payout_account', 'p'),
    ]
    const one = ok(detectLinkedAccounts(links, EARLIER)).signals[0]
    expect(one.evidence[0].ref).toBe(uid(300))
    expect(one.evidence).toHaveLength(100)
    expect(one.evidence.at(-1)?.ref).toBe(uid(152))
  })

  it('sorts what it sets aside by kind, then value', () => {
    const many = (kind: AccountLink['kind'], value: string) =>
      Array.from({ length: 51 }, (_, i) => link(i + 1, kind, value))
    const r = ok(
      detectLinkedAccounts(
        [...many('payment_method', 'b'), ...many('device', 'z'), ...many('device', 'a')],
        EARLIER,
      ),
    )
    expect(r.tooCommon.map((t) => `${t.kind}:${t.value}`)).toEqual([
      'device:a',
      'device:z',
      'payment_method:b',
    ])
  })

  it('refuses an offset that is not a real one', () => {
    for (const bad of ['2027-03-09T12:00:00+99:00', '2027-03-09T12:00:00-25:00']) {
      expect(
        problems(openCase(signal({ detectedAt: bad }), { existingCases: [], now: NOW }))[0].field,
      ).toBe('signal')
    }
  })

  it('treats a stored severity it cannot read as the worst, never lowering it', () => {
    const odd = { ...opened(), severity: 'x' as never }
    const v = ok(openCase(signal({ severity: 'low' }), { existingCases: [odd], now: NOW }))
    expect(v.outcome).toBe('merged')
    expect(v.case.severity).toBe('critical')
  })

  it('refuses a queue it could not read, rather than show it empty', () => {
    expect(message(queue(null, NOW))).toBe('The cases could not be read.')
  })

  it('puts two messages from one sender in one case', () => {
    const base = {
      senderUserId: SUBJECT,
      hasContract: false,
      detectedAt: EARLIER,
      recipientUserIds: [],
    }
    const first = ok(
      detectContactBeforeContract({ ...base, messageId: 'm1', text: 'jane@example.com' }),
    ) as Signal
    const second = ok(
      detectContactBeforeContract({ ...base, messageId: 'm2', text: 'call +1 415 555 0134' }),
    ) as Signal
    const created = ok(openCase(first, { existingCases: [], now: NOW }))
    const existing = { id: 'c1', ...created.case } as TrustCase
    const merged = ok(openCase(second, { existingCases: [existing], now: NOW }))
    expect(merged.outcome).toBe('merged')
    expect(merged.case.evidence.map((e) => e.ref)).toEqual(['m1', 'm2'])
  })

  it('says "unknown" for a severity it cannot read', () => {
    expect(draftScoutSummary({ ...opened(), severity: 'x' as never }).text).toMatch(
      /^Identity mismatch, unknown severity\./,
    )
  })

  it('refuses to void a review twice', () => {
    const c = opened({
      evidence: [
        { kind: 'review', ref: 'rv1' },
        { kind: 'review', ref: 'rv2' },
      ],
    })
    const act = (on: TrustCase, reviewIds: string[]) =>
      perform(on, { action: 'void_reviews', reviewIds }, { actor: staff(), reason: 'r', now: NOW })
    const once = ok(act(c, ['rv1'])).case
    expect(message(act(once, ['rv1']))).toBe(
      'Only reviews in this case that are not voided yet, each once, can be voided.',
    )
    ok(act(once, ['rv2']))
  })

  it('reads a null evidence note as none, and an odd suspension as unreadable', () => {
    const v = ok(
      openCase(signal({ evidence: [{ kind: 'login', ref: 'a', detail: null as never }] }), {
        existingCases: [],
        now: NOW,
      }),
    )
    expect(v.case.evidence).toStrictEqual([{ kind: 'login', ref: 'a' }])
    for (const suspended of [false, 'yes', {}, { byUserId: 'x' }]) {
      expect(
        message(
          perform(
            opened(),
            {
              action: 'suspend_account',
              account: { userId: SUBJECT, suspended: suspended as never },
            },
            { actor: staff(), reason: 'r', now: NOW },
          ),
        ),
      ).toBe('Whether this account is suspended could not be read.')
    }
  })

  it('opens a case from what each detector finds', () => {
    const location = ok(
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: 'US',
        logins: [login('l1', EARLIER, 'IN')],
        detectedAt: EARLIER,
        policy: POLICY_LOC,
      }),
    ) as Signal
    const contact = ok(
      detectContactBeforeContract({
        senderUserId: SUBJECT,
        messageId: 'm1',
        text: 'jane@example.com',
        hasContract: false,
        recipientUserIds: [],
        detectedAt: EARLIER,
      }),
    ) as Signal
    const collusion = ok(
      detectReviewCollusion({
        reviews: [
          { reviewId: 'r1', engagementId: 'e1', authorUserId: SUBJECT, subjectUserId: uid(7) },
        ],
        groups: [{ userIds: [SUBJECT, uid(7)], via: ['device'] }],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    )[0]
    for (const s of [location, contact, collusion]) {
      const v = ok(openCase(s, { existingCases: [], now: NOW }))
      expect(v.outcome).toBe('created')
      expect(v.case).toMatchObject({ type: s.type, evidence: s.evidence, subjectUserId: SUBJECT })
    }
  })

  it('notes every kind a login shows, and keeps every kind under the cap', () => {
    const both = ok(
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: 'US',
        logins: [login('l1', EARLIER, 'IN', { remoteAccessTool: true })],
        detectedAt: EARLIER,
        policy: POLICY_LOC,
      }),
    )
    expect(both?.evidence).toStrictEqual([
      {
        kind: 'login',
        ref: 'l1',
        detail: 'remote-access tool in use; address country differs from the declared country',
      },
    ])
    const tools = Array.from({ length: 120 }, (_, i) =>
      login(`t${String(i).padStart(3, '0')}`, EARLIER, 'US', { remoteAccessTool: true }),
    )
    const v = ok(
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: 'US',
        logins: [...tools, login('zz', EARLIER, 'IN')],
        detectedAt: EARLIER,
        policy: POLICY_LOC,
      }),
    )
    expect(v?.evidence).toHaveLength(100)
    expect(v?.evidence.map((e) => e.ref)).toContain('zz')
    // Kinds with fewer logins run out first; that leaves no gaps in the evidence.
    expect(v?.evidence.every((e) => typeof e.ref === 'string' && e.ref !== '')).toBe(true)
    expect(new Set(v?.evidence.map((e) => e.ref)).size).toBe(100)
  })

  it('refuses an hour, minute or second out of range', () => {
    for (const bad of ['2027-03-09T24:00:00Z', '2027-03-09T12:60:00Z', '2027-03-09T12:00:60Z']) {
      expect(
        problems(openCase(signal({ detectedAt: bad }), { existingCases: [], now: NOW }))[0].field,
      ).toBe('signal')
    }
    ok(openCase(signal({ detectedAt: '2027-03-09T23:59:59Z' }), { existingCases: [], now: NOW }))
  })
})

describe('windows and evidence caps', () => {
  it('flags only the logins inside a window that reaches the count', () => {
    const at = (h: number) => new Date(Date.UTC(2027, 2, 9, h)).toISOString()
    const vpn = (id: string, h: number, country: string) => ({
      id,
      at: at(h),
      country,
      vpn: true,
      remoteAccessTool: false,
    })
    const r = ok(
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: null,
        logins: [
          vpn('a', 0, 'DE'),
          vpn('b', 1, 'DE'),
          vpn('c', 10, 'JP'),
          vpn('d', 11, 'BR'),
          vpn('e', 40, 'FR'),
        ],
        detectedAt: NOW,
        policy: { hopWindowHours: 10, hopMinCountries: 3 },
      }),
    )
    expect(r?.evidence.map((e) => e.ref)).toEqual(['d', 'c', 'b'])
  })

  it('forgets a country once all its logins have left the window', () => {
    const at = (h: number) => new Date(Date.UTC(2027, 2, 9, h)).toISOString()
    const vpn = (id: string, h: number, country: string) => ({
      id,
      at: at(h),
      country,
      vpn: true,
      remoteAccessTool: false,
    })
    const r = ok(
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: null,
        logins: [vpn('a', 0, 'DE'), vpn('b', 1, 'DE'), vpn('c', 30, 'JP'), vpn('d', 31, 'BR')],
        detectedAt: NOW,
        policy: { hopWindowHours: 10, hopMinCountries: 3 },
      }),
    )
    expect(r).toBeNull()
  })

  it('keeps the evidence of a linked pair when a repeated pair has more than the cap', () => {
    const review = (id: string, engagementId: string, from: number, to: number) => ({
      reviewId: id,
      engagementId,
      authorUserId: uid(from),
      subjectUserId: uid(to),
    })
    const repeated = Array.from({ length: 60 }, (_, k) => [
      review(`m${k}a`, `e${k}`, 1, 2),
      review(`m${k}b`, `e${k}`, 2, 1),
    ]).flat()
    const list = ok(
      detectReviewCollusion({
        reviews: [...repeated, review('self', 'x', 1, 3)],
        groups: [{ userIds: [uid(1), uid(3)], via: ['device'] }],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    )
    const one = list.find((s) => s.subjectUserId === uid(1))
    expect(one?.severity).toBe('high')
    expect(one?.evidence).toHaveLength(100)
    // Both partners, then the review between linked accounts before the repeated ones.
    expect(one?.evidence.slice(0, 3).map((e) => e.ref)).toEqual([uid(3), uid(2), 'self'])
  })
})

describe('merging, voiding and who may act', () => {
  const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
    userId: uid(n),
    kind,
    value,
  })

  it('takes the newer note from a signal at least as severe, and keeps it otherwise', () => {
    const unclear = ok(
      detectIdentityMismatch({
        userId: SUBJECT,
        interviewId: 'int1',
        result: 'unclear',
        detectedAt: EARLIER,
      }),
    ) as Signal
    const mismatch = ok(
      detectIdentityMismatch({
        userId: SUBJECT,
        interviewId: 'int1',
        result: 'mismatch',
        detectedAt: EARLIER,
      }),
    ) as Signal
    const first = {
      id: 'c1',
      ...ok(openCase(unclear, { existingCases: [], now: NOW })).case,
    } as TrustCase
    const raised = ok(openCase(mismatch, { existingCases: [first], now: NOW }))
    expect(raised.outcome).toBe('merged')
    expect(raised.case).toMatchObject({
      severity: 'high',
      evidence: [{ kind: 'interview', ref: 'int1', detail: 'face does not match the verified ID' }],
    })
    const back = ok(openCase(unclear, { existingCases: [raised.case as TrustCase], now: NOW }))
    expect(back.outcome).toBe('unchanged')
  })

  it('lets a signal that raises the severity add its evidence to a full case', () => {
    const full = {
      ...opened({ severity: 'medium' }),
      evidence: Array.from(
        { length: 500 },
        (_, i) => ({ kind: 'login', ref: `l${i}` }) as Evidence,
      ),
    }
    const v = ok(
      openCase(
        signal({
          severity: 'high',
          evidence: [{ kind: 'login', ref: 'tool', detail: 'remote-access tool in use' }],
        }),
        {
          existingCases: [full],
          now: NOW,
        },
      ),
    )
    expect(v.case.evidence).toHaveLength(501)
    expect(v.case.evidence.at(-1)?.ref).toBe('tool')
    // A piece it already holds, at the same severity, changes nothing.
    const same = ok(
      openCase(signal({ severity: 'medium', evidence: [{ kind: 'login', ref: 'l0' }] }), {
        existingCases: [full],
        now: NOW,
      }),
    )
    expect(same.outcome).toBe('unchanged')
  })

  it('voids reviews the server read for the case beyond its evidence, once each', () => {
    const c = opened({ evidence: [{ kind: 'review', ref: 'r1' }] })
    const act = (on: TrustCase, reviewIds: string[], caseReviewIds?: string[]) =>
      perform(
        on,
        { action: 'void_reviews', reviewIds, caseReviewIds },
        { actor: staff(), reason: 'ring', now: NOW },
      )
    expect(problems(act(c, ['r149']))[0].field).toBe('reviews')
    const once = ok(act(c, ['r149', 'r1'], ['r149', 'r150']))
    expect(once.entry.reviewIds).toEqual(['r149', 'r1'])
    expect(problems(act(once.case, ['r149'], ['r149', 'r150']))[0].field).toBe('reviews')
    ok(act(once.case, ['r150'], ['r149', 'r150']))
    expect(problems(act(c, [' bad'], [' bad']))[0].field).toBe('reviews')
  })

  it('names partners through a document or payout account first', () => {
    const links = [
      ...[0, 1, 2].flatMap((d) =>
        Array.from({ length: 49 }, (_, i) => link(2 + d * 49 + i, 'device', `dev${d}`)),
      ),
      ...[0, 1, 2].map((d) => link(1, 'device', `dev${d}`)),
      link(1, 'identity_document', 'doc'),
      link(999, 'identity_document', 'doc'),
    ]
    const one = ok(detectLinkedAccounts(links, EARLIER)).signals[0]
    expect(one.severity).toBe('high')
    expect(one.evidence).toHaveLength(100)
    expect(one.evidence[0]).toEqual({
      kind: 'account',
      ref: uid(999),
      detail: 'shares an identity document',
    })
    expect(one.evidence[1].ref).toBe(uid(148))
  })

  it('keeps staff linked to the subject out of the decision', () => {
    const c = opened({
      type: 'duplicate_account',
      evidence: [{ kind: 'account', ref: STAFF, detail: 'shares a payout account' }],
    })
    expect(
      message(perform(c, { action: 'close' }, { actor: staff(), reason: 'fine', now: NOW })),
    ).toBe('Your account is linked to this case. Another staff member decides.')
    ok(perform(c, { action: 'close' }, { actor: staff(OTHER_STAFF), reason: 'fine', now: NOW }))
  })

  it('says in its summary what the evidence notes say, a few of them', () => {
    const c = opened({
      evidence: [
        { kind: 'login', ref: 'a', detail: 'one' },
        { kind: 'login', ref: 'b', detail: 'one' },
        { kind: 'login', ref: 'c', detail: 'two' },
        { kind: 'login', ref: 'd', detail: 'three' },
        { kind: 'login', ref: 'e', detail: 'four' },
      ],
    })
    expect(draftScoutSummary(c).text).toBe(
      'Identity mismatch, high severity. Evidence: 5 login. Notes: one; two; three. ' +
        'A staff member decides what to do.',
    )
  })

  it('says why each review is evidence of collusion', () => {
    const review = (id: string, engagementId: string, from: number, to: number) => ({
      reviewId: id,
      engagementId,
      authorUserId: uid(from),
      subjectUserId: uid(to),
    })
    const list = ok(
      detectReviewCollusion({
        reviews: [
          review('s', 'x', 1, 3),
          review('a', 'e1', 1, 2),
          review('b', 'e1', 2, 1),
          review('c', 'e2', 1, 2),
          review('d', 'e2', 2, 1),
        ],
        groups: [{ userIds: [uid(1), uid(3)], via: ['device'] }],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    )
    const one = list.find((x) => x.subjectUserId === uid(1))
    expect(one?.evidence.slice(0, 2).map((e) => e.ref)).toEqual([uid(3), uid(2)])
    expect(one?.evidence[2]).toEqual({
      kind: 'review',
      ref: 's',
      detail: 'between linked accounts',
    })
    // Newest first within the pair.
    expect(one?.evidence[3]).toEqual({
      kind: 'review',
      ref: 'd',
      detail: 'the pair review each other repeatedly',
    })
  })

  it('records who added a Scout note', () => {
    const c = opened()
    const note = draftScoutSummary(c)
    expect(
      ok(recordScoutNote(c, { facts: NOTE_FACTS, actor: scout, note, now: NOW })).case.scoutNotes[0]
        .by,
    ).toBe('scout')
    expect(
      ok(recordScoutNote(c, { facts: NOTE_FACTS, actor: staff(), note, now: NOW })).case
        .scoutNotes[0].by,
    ).toBe(STAFF)
  })
})

describe('fields, events and steps', () => {
  it('refuses with ok false and the field the problem is in', () => {
    const r = openCase(signal({ evidence: [] }), { existingCases: [], now: NOW })
    expect(r).toStrictEqual({
      ok: false,
      problems: [
        { field: 'evidence', message: 'A case needs evidence: say what the signal was found in.' },
      ],
    })
    const field = (result: { ok: boolean; problems?: { field: string; message: string }[] }) =>
      problems(result)[0].field
    const at = (over: Partial<Signal>) => openCase(signal(over), { existingCases: [], now: NOW })
    expect(field(at({ type: 'x' as never }))).toBe('signal')
    expect(field(at({ severity: 'x' as never }))).toBe('signal')
    expect(field(at({ subjectUserId: 'x' as UserId }))).toBe('signal')
    expect(field(at({ item: { kind: 'x', id: 'a' } as never }))).toBe('item')
    expect(field(at({ type: 'user_report' }))).toBe('signal')
    expect(field(openCase(signal(), { existingCases: null, now: NOW }))).toBe('cases')
    expect(field(queue(null, NOW))).toBe('cases')
    const base = { userId: SUBJECT, detectedAt: EARLIER }
    expect(
      field(
        detectIdentityMismatch({
          ...base,
          userId: 'x' as UserId,
          interviewId: 'i',
          result: 'mismatch',
        }),
      ),
    ).toBe('signal')
    expect(field(detectIdentityMismatch({ ...base, interviewId: '', result: 'mismatch' }))).toBe(
      'signal',
    )
    const loc = { userId: SUBJECT, logins: [], detectedAt: EARLIER, policy: POLICY_LOC }
    expect(
      field(detectLocationAnomaly({ ...loc, userId: 'x' as UserId, declaredCountry: null })),
    ).toBe('signal')
    expect(field(detectLocationAnomaly({ ...loc, declaredCountry: 'USA' }))).toBe('signal')
    const msg = {
      senderUserId: SUBJECT,
      messageId: 'm',
      text: 'a',
      hasContract: false,
      recipientUserIds: [],
      detectedAt: EARLIER,
    }
    expect(field(detectContactBeforeContract({ ...msg, senderUserId: 'x' as UserId }))).toBe(
      'signal',
    )
    expect(field(detectContactBeforeContract({ ...msg, messageId: '' }))).toBe('signal')
    expect(field(detectContactBeforeContract({ ...msg, text: 5 as never }))).toBe('signal')
    const c = opened()
    expect(
      field(perform(c, { action: 'close' }, { actor: staff(SUBJECT), reason: 'r', now: NOW })),
    ).toBe('actor')
    expect(
      field(
        perform(
          { ...c, status: 'closed' },
          { action: 'close' },
          { actor: staff(), reason: 'r', now: NOW },
        ),
      ),
    ).toBe('case')
    expect(
      field(
        recordScoutNote(
          { ...c, status: 'closed' },
          { facts: NOTE_FACTS, actor: scout, note: draftScoutSummary(c), now: NOW },
        ),
      ),
    ).toBe('case')
  })

  it('names the event of every action', () => {
    const c = opened({ evidence: [{ kind: 'review', ref: 'rv' }] })
    const requests = [
      [{ action: 'request_reverification' }, 'trust.reverification_requested'],
      [{ action: 'pause_listing', listingId: 'l', ownedListingIds: ['l'] }, 'trust.listing_paused'],
      [
        { action: 'suspend_account', account: { userId: SUBJECT, suspended: null } },
        'trust.account_suspended',
      ],
      [{ action: 'void_reviews', reviewIds: ['rv'] }, 'trust.reviews_voided'],
      [{ action: 'close' }, 'trust.case_closed'],
    ] as const
    for (const [request, type] of requests) {
      expect(ok(perform(c, request, { actor: staff(), reason: 'r', now: NOW })).event.type).toBe(
        type,
      )
    }
  })

  it('takes a new note from a signal of the same severity, and keeps a note a signal leaves out', () => {
    const c = opened({ evidence: [{ kind: 'login', ref: 'a', detail: 'old' }] })
    const renoted = ok(
      openCase(signal({ evidence: [{ kind: 'login', ref: 'a', detail: 'new' }] }), {
        existingCases: [c],
        now: NOW,
      }),
    )
    expect(renoted.outcome).toBe('merged')
    expect(renoted.case.evidence).toEqual([{ kind: 'login', ref: 'a', detail: 'new' }])
    const bare = ok(
      openCase(signal({ evidence: [{ kind: 'login', ref: 'a' }] }), {
        existingCases: [c],
        now: NOW,
      }),
    )
    expect(bare.outcome).toBe('unchanged')
    expect(bare.case).toBe(c)
  })

  it('adds up to three pieces to a full case from a raising signal, one per note first', () => {
    const full = {
      ...opened({ severity: 'low' }),
      evidence: Array.from(
        { length: 500 },
        (_, i) => ({ kind: 'login', ref: `l${i}` }) as Evidence,
      ),
    }
    const v = ok(
      openCase(
        signal({
          severity: 'high',
          evidence: [
            {
              kind: 'login',
              ref: 'a',
              detail: 'address country differs from the declared country',
            },
            {
              kind: 'login',
              ref: 'b',
              detail: 'address country differs from the declared country',
            },
            {
              kind: 'login',
              ref: 'c',
              detail: 'address country differs from the declared country',
            },
            { kind: 'login', ref: 'tool', detail: 'remote-access tool in use' },
          ],
        }),
        { existingCases: [full], now: NOW },
      ),
    )
    expect(v.case.evidence).toHaveLength(502 + 1)
    expect(v.case.evidence.slice(500).map((e) => e.ref)).toEqual(['a', 'tool', 'b'])
  })

  it('keeps the id of the item a case is about', () => {
    const v = ok(
      openCase(signal({ item: { kind: 'message', id: 'm9' } }), { existingCases: [], now: NOW }),
    )
    expect(v.case.item).toStrictEqual({ kind: 'message', id: 'm9' })
  })

  it('refuses a review whose subject cannot be read', () => {
    const r = detectReviewCollusion({
      reviews: [
        { reviewId: 'r', engagementId: 'e', authorUserId: uid(1), subjectUserId: 'x' as UserId },
      ],
      groups: [],
      detectedAt: EARLIER,
      policy: { minEngagements: 2 },
    })
    expect(problems(r)[0].field).toBe('reviews')
  })

  it('keeps out staff named anywhere in the account evidence', () => {
    const c = opened({
      evidence: [
        { kind: 'account', ref: uid(9) },
        { kind: 'account', ref: STAFF },
      ],
    })
    expect(
      problems(perform(c, { action: 'close' }, { actor: staff(), reason: 'r', now: NOW }))[0].field,
    ).toBe('actor')
  })

  it('counts as voided only the reviews of earlier void actions', () => {
    const c = {
      ...opened({ evidence: [{ kind: 'review', ref: 'r1' }] }),
      actions: [
        { action: 'pause_listing', byUserId: STAFF, reason: 'x', at: NOW, reviewIds: ['r1'] },
      ],
    } as TrustCase
    ok(
      perform(
        c,
        { action: 'void_reviews', reviewIds: ['r1'] },
        { actor: staff(), reason: 'r', now: NOW },
      ),
    )
  })

  it('names the next step for every signal and action', () => {
    const table = Object.fromEntries(
      SIGNAL_TYPES.map((type) => [
        type,
        Object.fromEntries(
          ACTIONS.map((action) => [
            action,
            draftScoutSummary({
              ...opened(),
              type,
              actions: [{ action, byUserId: STAFF, reason: 'r', at: NOW }],
            }).playbookStep.slice(0, 12),
          ]),
        ),
      ]),
    )
    expect(table).toMatchInlineSnapshot(`
      {
        "contact_before_contract": {
          "close": "Step 4 of 4:",
          "pause_listing": "Step 4 of 4:",
          "request_reverification": "Step 2 of 4:",
          "suspend_account": "Step 2 of 4:",
          "void_reviews": "Step 2 of 4:",
        },
        "duplicate_account": {
          "close": "Step 4 of 4:",
          "pause_listing": "Step 2 of 4:",
          "request_reverification": "Step 3 of 4:",
          "suspend_account": "Step 4 of 4:",
          "void_reviews": "Step 2 of 4:",
        },
        "identity_mismatch": {
          "close": "Step 4 of 4:",
          "pause_listing": "Step 2 of 4:",
          "request_reverification": "Step 3 of 4:",
          "suspend_account": "Step 4 of 4:",
          "void_reviews": "Step 2 of 4:",
        },
        "location_anomaly": {
          "close": "Step 4 of 4:",
          "pause_listing": "Step 3 of 4:",
          "request_reverification": "Step 4 of 4:",
          "suspend_account": "Step 2 of 4:",
          "void_reviews": "Step 2 of 4:",
        },
        "review_collusion": {
          "close": "Step 4 of 4:",
          "pause_listing": "Step 2 of 4:",
          "request_reverification": "Step 2 of 4:",
          "suspend_account": "Step 4 of 4:",
          "void_reviews": "Step 3 of 4:",
        },
        "user_report": {
          "close": "Step 3 of 3:",
          "pause_listing": "Step 3 of 3:",
          "request_reverification": "Step 3 of 3:",
          "suspend_account": "Step 3 of 3:",
          "void_reviews": "Step 3 of 3:",
        },
      }
    `)
  })

  it('leaves notes that are not text out of the summary', () => {
    const c = {
      ...opened(),
      evidence: [
        { kind: 'login', ref: 'a', detail: 5 },
        { kind: 'login', ref: 'b', detail: '' },
        { kind: 'login', ref: 'c', detail: 'real' },
      ],
    } as unknown as TrustCase
    expect(draftScoutSummary(c).text).toContain('Notes: real.')
  })

  it('refuses a Scout note on a case it cannot read, or whose status it cannot read', () => {
    const c = opened()
    const note = draftScoutSummary(c)
    expect(
      message(
        recordScoutNote({ ...c, actions: null } as never, {
          facts: NOTE_FACTS,
          actor: scout,
          note,
          now: NOW,
        }),
      ),
    ).toBe('This case could not be read.')
    expect(
      message(
        recordScoutNote(
          { ...c, status: 'weird' as never },
          { facts: NOTE_FACTS, actor: scout, note, now: NOW },
        ),
      ),
    ).toBe("This case's status could not be read. Close it with notes to fix it.")
  })
})

/**
 * How many times more work `run` does at 4n than at n: about 4 when the work grows with n,
 * about 16 when it grows with its square. Work is counted as calls to the Map and Set methods
 * the rules use, and as the length of each array walked by filter, map, some, every, find,
 * includes or indexOf: the same on every machine and under any load, unlike time. Sorting and
 * plain loops are not counted.
 */
function growth(run: (n: number) => void, n: number): number {
  // Each call to these is one step.
  const steps = [
    [Map.prototype, 'get'],
    [Map.prototype, 'set'],
    [Map.prototype, 'has'],
    [Set.prototype, 'add'],
    [Set.prototype, 'has'],
  ] as const
  // These walk the array they are called on, so each call counts as its length.
  const walks = [
    [Array.prototype, 'filter'],
    [Array.prototype, 'map'],
    [Array.prototype, 'some'],
    [Array.prototype, 'every'],
    [Array.prototype, 'find'],
    [Array.prototype, 'includes'],
    [Array.prototype, 'indexOf'],
  ] as const
  const count = (m: number) => {
    let calls = 0
    const table = (proto: object) => proto as Record<string, unknown>
    const all = [...steps, ...walks]
    const originals = all.map(([proto, name]) => table(proto)[name])
    all.forEach(([proto, name], i) => {
      const original = originals[i] as (...args: unknown[]) => unknown
      const walksAll = i >= steps.length
      table(proto)[name] = function (this: unknown, ...args: unknown[]) {
        calls += walksAll && Array.isArray(this) ? Math.max(1, this.length) : 1
        return original.apply(this, args)
      }
    })
    try {
      run(m)
    } finally {
      all.forEach(([proto, name], i) => {
        table(proto)[name] = originals[i]
      })
    }
    return calls
  }
  const base = count(n)
  // A test that counts almost nothing can't tell the two apart, so it fails instead.
  if (base < 100) throw new Error(`Too little counted work to judge growth: ${base}`)
  return count(4 * n) / base
}

describe('work grows with the input, not its square', () => {
  const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
    userId: uid(n),
    kind,
    value,
  })
  const vpn = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `l${i}`,
      at: new Date(Date.UTC(2027, 2, 9) + i * 1000).toISOString(),
      country: i % 2 ? 'DE' : 'JP',
      vpn: true,
      remoteAccessTool: false,
    }))

  it('for accounts on one identity document', () => {
    const ratio = growth((n) => {
      detectLinkedAccounts(
        Array.from({ length: n }, (_, i) => link(i + 1, 'identity_document', 'one')),
        EARLIER,
      )
    }, 500)
    expect(ratio).toBeLessThan(6)
  }, 60_000)

  it('for a chain whose links arrive in reverse order', () => {
    const ratio = growth((n) => {
      const chain = Array.from({ length: n }, (_, i) => [
        link(n + 1 - i, 'device', `d${i}`),
        link(n - i, 'device', `d${i}`),
      ]).flat()
      detectLinkedAccounts(chain, EARLIER)
    }, 3000)
    expect(ratio).toBeLessThan(6)
  }, 60_000)

  it('for the documents each account holds', () => {
    const ratio = growth((n) => {
      detectLinkedAccounts(
        Array.from({ length: 150 }, (_, i) =>
          Array.from({ length: n }, (_, d) => link(i + 1, 'identity_document', `doc${d}`)),
        ).flat(),
        EARLIER,
      )
    }, 15)
    expect(ratio).toBeLessThan(6)
  }, 60_000)

  it('for many documents with different holders, once past the evidence cap', () => {
    // Each of 10 accounts holds n documents, each shared with a different account. Naming
    // what each partner shares checks the account's documents once per partner, and there
    // are at most 100 partners, so past the cap the work grows with n.
    const ratio = growth((n) => {
      detectLinkedAccounts(
        Array.from({ length: 10 }, (_, i) =>
          Array.from({ length: n }, (_, d) => [
            link(i + 1, 'identity_document', `doc${i}-${d}`),
            link(1000 + i * n + d, 'identity_document', `doc${i}-${d}`),
          ]).flat(),
        ).flat(),
        EARLIER,
      )
    }, 150)
    expect(ratio).toBeLessThan(6)
  }, 60_000)

  it('for VPN logins inside one window', () => {
    const ratio = growth((n) => {
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: null,
        logins: vpn(n),
        detectedAt: NOW,
        policy: { hopWindowHours: 336, hopMinCountries: 3 },
      })
    }, 5000)
    expect(ratio).toBeLessThan(6)
  }, 60_000)

  it('for the low signals of a device very many accounts share', () => {
    const ratio = growth((n) => {
      detectLinkedAccounts(
        Array.from({ length: n }, (_, i) => link(i + 1, 'device', 'office')),
        EARLIER,
      )
    }, 1000)
    expect(ratio).toBeLessThan(6)
  }, 60_000)

  it('sets aside a device thousands of accounts share, at once', () => {
    const r = ok(
      detectLinkedAccounts(
        Array.from({ length: 3000 }, (_, i) => link(i + 1, 'device', 'office')),
        EARLIER,
      ),
    )
    expect(r.groups).toEqual([])
    expect(r.tooCommon).toEqual([{ kind: 'device', value: 'office', accounts: 3000 }])
  })
})

describe('collusion evidence and facts from the server', () => {
  it('keeps the mutual reviews that set the signal ahead of one-way ones', () => {
    const review = (id: string, engagementId: string, from: number, to: number) => ({
      reviewId: id,
      engagementId,
      authorUserId: uid(from),
      subjectUserId: uid(to),
    })
    const oneWay = Array.from({ length: 150 }, (_, i) => review(`o${i}`, `x${i}`, 1, 2))
    const mutual = [
      review('m1', 'e1', 1, 2),
      review('m2', 'e1', 2, 1),
      review('m3', 'e2', 1, 2),
      review('m4', 'e2', 2, 1),
    ]
    const list = ok(
      detectReviewCollusion({
        reviews: [...oneWay, ...mutual],
        groups: [],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    )
    expect(list[0].evidence).toHaveLength(100)
    // The partner, then the reviews both gave each other, newest first.
    expect(list[0].evidence.slice(0, 5).map((e) => e.ref)).toEqual([uid(2), 'm4', 'm3', 'm2', 'm1'])
  })

  it('keeps out staff the server says are linked to the subject, even unnamed in the case', () => {
    const c = opened()
    expect(
      message(
        perform(
          c,
          { action: 'close' },
          { actor: staff(), reason: 'r', now: NOW, linked: [SUBJECT] },
        ),
      ),
    ).toBe('Your account is linked to this case. Another staff member decides.')
    ok(perform(c, { action: 'close' }, { actor: staff(), reason: 'r', now: NOW, linked: [uid(9)] }))
  })

  it('lets nobody act when it is not known who the actor is linked to', () => {
    const c = opened()
    for (const facts of [undefined, {}, { actorLinkedUserIds: null }]) {
      expect(
        message(
          takeAction(
            c,
            { action: 'close' },
            { actor: staff(), reason: 'r', now: NOW, facts: facts as never },
          ),
        ),
      ).toBe('Who you are linked to could not be read, so you cannot act yet.')
    }
  })

  it('reads the account, listings and case reviews from the facts, never from the request', () => {
    const c = opened({ evidence: [{ kind: 'review', ref: 'r1' }] })
    const options = {
      actor: staff(),
      reason: 'r',
      now: NOW,
      facts: {
        actorLinkedUserIds: [],
        subjectTiedUserIds: [],
        actorOrgIds: [],
        caseOrgIds: [],
        reviewClientOrgIds: [],
        pausedListingIds: [],
      },
    }
    const injected = {
      account: { userId: SUBJECT, suspended: null },
      ownedListingIds: ['l'],
      caseReviewIds: ['r9'],
    }
    expect(
      problems(takeAction(c, { action: 'suspend_account', ...injected } as never, options))[0]
        .field,
    ).toBe('account')
    expect(
      problems(
        takeAction(c, { action: 'pause_listing', listingId: 'l', ...injected } as never, options),
      )[0].field,
    ).toBe('listing')
    expect(
      problems(
        takeAction(c, { action: 'void_reviews', reviewIds: ['r9'], ...injected } as never, options),
      )[0].field,
    ).toBe('reviews')
    const facts = {
      actorLinkedUserIds: [],
      subjectTiedUserIds: [],
      pausedListingIds: [],
      actorOrgIds: [],
      caseOrgIds: [],
      reviewClientOrgIds: [],
      account: { userId: SUBJECT, suspended: null },
      ownedListingIds: ['l'],
      caseReviewIds: ['r9'],
    }
    ok(takeAction(c, { action: 'suspend_account' }, { ...options, facts }))
    ok(takeAction(c, { action: 'pause_listing', listingId: 'l' }, { ...options, facts }))
    ok(takeAction(c, { action: 'void_reviews', reviewIds: ['r9'] }, { ...options, facts }))
  })

  it('names the kinds of values shared by the same accounts', () => {
    const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
      userId: uid(n),
      kind,
      value,
    })
    const r = ok(
      detectLinkedAccounts(
        [
          link(1, 'device', 'd'),
          link(2, 'device', 'd'),
          link(1, 'payout_account', 'p'),
          link(2, 'payout_account', 'p'),
        ],
        EARLIER,
      ),
    )
    expect(r.signals[0]).toMatchObject({
      severity: 'high',
      evidence: [{ kind: 'account', ref: uid(2), detail: 'shares a device, a payout account' }],
    })
    expect(r.groups[0].via).toEqual(['device', 'payout_account'])
  })
})

describe('conflicts of interest and what explains a severity', () => {
  const review = (id: string, engagementId: string, from: number, to: number) => ({
    reviewId: id,
    engagementId,
    authorUserId: uid(from),
    subjectUserId: uid(to),
  })

  it('keeps out staff linked to the colluding partner', () => {
    const list = ok(
      detectReviewCollusion({
        reviews: [
          review('a', 'e1', 1, 5),
          review('b', 'e1', 5, 1),
          review('c', 'e2', 1, 5),
          review('d', 'e2', 5, 1),
        ],
        groups: [],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    )
    const c = {
      id: 'c1',
      ...ok(openCase(list[0], { existingCases: [], now: NOW })).case,
    } as TrustCase
    const tried = (linked: UserId[]) =>
      perform(
        c,
        { action: 'void_reviews', reviewIds: ['a'] },
        { actor: staff(uid(9)), reason: 'r', now: NOW, linked },
      )
    expect(message(tried([uid(5)]))).toBe(
      'Your account is linked to this case. Another staff member decides.',
    )
    ok(tried([uid(8)]))
  })

  it('keeps out staff linked to someone who reported the case', () => {
    const c = {
      ...opened(),
      reports: [{ reporterUserId: REPORTER, reason: 'other', details: null, at: EARLIER }],
    } as TrustCase
    expect(
      message(
        perform(
          c,
          { action: 'close' },
          { actor: staff(), reason: 'r', now: NOW, linked: [REPORTER] },
        ),
      ),
    ).toBe('Your account is linked to this case. Another staff member decides.')
  })

  it('refuses a list of linked accounts it cannot read', () => {
    for (const linked of [['x'], [null], [SUBJECT, 5]]) {
      expect(
        message(
          perform(
            opened(),
            { action: 'close' },
            { actor: staff(), reason: 'r', now: NOW, linked: linked as never },
          ),
        ),
      ).toBe('Who you are linked to could not be read, so you cannot act yet.')
    }
  })

  it('stops on an evidence row that cannot be read, for every action', () => {
    const c = { ...opened(), evidence: [{ kind: 'account' }] } as unknown as TrustCase
    expect(
      problems(perform(c, { action: 'close' }, { actor: staff(), reason: 'r', now: NOW }))[0].field,
    ).toBe('case')
  })

  it('keeps the remote-access tool on a full case that a location signal raises', () => {
    const login = (id: string, country: string, tool = false) => ({
      id,
      at: EARLIER,
      country,
      vpn: false,
      remoteAccessTool: tool,
    })
    const mismatch = (ids: string[]) =>
      ok(
        detectLocationAnomaly({
          userId: SUBJECT,
          declaredCountry: 'US',
          logins: ids.map((id) => login(id, 'IN')),
          detectedAt: EARLIER,
          policy: POLICY_LOC,
        }),
      ) as Signal
    const full = {
      ...opened({
        type: 'location_anomaly',
        severity: 'medium',
        evidence: mismatch(['m0']).evidence,
      }),
      evidence: Array.from(
        { length: 500 },
        (_, i) =>
          ({
            kind: 'login',
            ref: `m${i}`,
            detail: 'address country differs from the declared country',
          }) as Evidence,
      ),
    } as TrustCase
    const raising = ok(
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: 'US',
        logins: [login('0new', 'IN'), login('zzTool', 'US', true)],
        detectedAt: EARLIER,
        policy: POLICY_LOC,
      }),
    ) as Signal
    const v = ok(openCase(raising, { existingCases: [full], now: NOW }))
    expect(v.case.severity).toBe('high')
    expect(v.case.evidence.slice(500).map((e) => e.ref)).toContain('zzTool')
  })

  it('keeps room for reviews when a subject has more than 100 partners', () => {
    const reviews = Array.from({ length: 120 }, (_, k) => [
      review(`p${k}a`, `e${k}x`, 1, k + 10),
      review(`p${k}b`, `e${k}x`, k + 10, 1),
      review(`p${k}c`, `e${k}y`, 1, k + 10),
      review(`p${k}d`, `e${k}y`, k + 10, 1),
    ]).flat()
    const list = ok(
      detectReviewCollusion({
        reviews,
        groups: [],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    )
    const one = list.find((x) => x.subjectUserId === uid(1))
    expect(one?.evidence).toHaveLength(100)
    expect(one?.evidence.filter((e) => e.kind === 'account')).toHaveLength(50)
    expect(one?.evidence.filter((e) => e.kind === 'review')).toHaveLength(50)
  })

  it('grows with the reviews read for collusion, not their square', () => {
    const ratio = growth((n) => {
      detectReviewCollusion({
        reviews: Array.from({ length: n }, (_, k) => [
          review(`r${k}a`, `e${k}`, (k % 50) + 1, (k % 50) + 100),
          review(`r${k}b`, `e${k}`, (k % 50) + 100, (k % 50) + 1),
        ]).flat(),
        groups: [],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      })
    }, 1000)
    expect(ratio).toBeLessThan(6)
  }, 60_000)
})

describe('settled cases, the other party of a report, and facts for a report', () => {
  const link = (n: number, kind: AccountLink['kind'], value: string): AccountLink => ({
    userId: uid(n),
    kind,
    value,
  })
  const closeIt = (c: TrustCase, reason = 'shared office machine, benign') =>
    ok(perform(c, { action: 'close' }, { actor: staff(), reason, now: NOW })).case as TrustCase

  it('does not reopen what staff closed when a detector finds the same thing again', () => {
    const run = (links: AccountLink[]) => ok(detectLinkedAccounts(links, EARLIER)).signals[0]
    const first = run([link(1, 'device', 'd'), link(5, 'device', 'd')])
    const opened1 = { id: 'c1', ...ok(openCase(first, { existingCases: [], now: NOW })).case }
    const closed = closeIt(opened1 as TrustCase)
    const again = ok(openCase(first, { existingCases: [closed], now: LATER }))
    expect(again.outcome).toBe('unchanged')
    expect(again.event).toBeNull()
    // A new partner is something new: a case with only that piece.
    const wider = run([link(1, 'device', 'd'), link(5, 'device', 'd'), link(6, 'device', 'd')])
    const fresh = ok(openCase(wider, { existingCases: [closed], now: LATER }))
    expect(fresh.outcome).toBe('created')
    // It carries the whole signal, the new partner first, so earlier partners stay named.
    expect(fresh.case.evidence.map((e) => e.ref)).toEqual([uid(6), uid(5)])
    expect(fresh.case.previousCaseIds).toEqual(['c1'])
  })

  it('opens a case again when the same evidence comes back worse', () => {
    const closed = closeIt({ ...opened({ severity: 'medium' }), id: 'c1' } as TrustCase)
    const worse = ok(
      openCase(signal({ severity: 'high' }), { existingCases: [closed], now: LATER }),
    )
    expect(worse.outcome).toBe('created')
    expect(worse.case).toMatchObject({ severity: 'high', evidence: closed.evidence })
  })

  it('weighs every closed case for the subject, and returns the last one closed', () => {
    const a = {
      ...opened(),
      id: 'a',
      status: 'closed',
      closed: { byUserId: STAFF, notes: 'n', at: EARLIER },
    } as TrustCase
    const b = {
      ...opened({ evidence: [{ kind: 'interview', ref: 'int_9' }] }),
      id: 'b',
      status: 'closed',
      closed: { byUserId: STAFF, notes: 'n', at: NOW },
    } as TrustCase
    const both = signal({
      evidence: [
        { kind: 'interview', ref: 'int_1' },
        { kind: 'interview', ref: 'int_9' },
      ],
    })
    const v = ok(openCase(both, { existingCases: [b, a], now: LATER }))
    expect(v.outcome).toBe('unchanged')
    expect((v.case as TrustCase).id).toBe('b')
  })

  it('names the person a reported review is about, and keeps them out of the decision', () => {
    const v = ok(
      report({
        reporterUserId: REPORTER,
        item: { kind: 'review', id: 'rev_1', ownerUserId: uid(20), aboutUserId: STAFF },
        reason: 'fake_or_misleading',
        existingCases: [],
        reporterReportTimes: [],
        now: NOW,
        policy: POLICY_REPORT,
      }),
    )
    expect(v.case.evidence).toEqual([
      { kind: 'review', ref: 'rev_1' },
      { kind: 'account', ref: STAFF, detail: 'the review is about them' },
    ])
    const c = { id: 'c1', ...(v.case as object) } as TrustCase
    expect(
      message(
        perform(
          c,
          { action: 'void_reviews', reviewIds: ['rev_1'] },
          { actor: staff(), reason: 'r', now: NOW },
        ),
      ),
    ).toBe('Your account is linked to this case. Another staff member decides.')
    ok(
      perform(
        c,
        { action: 'void_reviews', reviewIds: ['rev_1'] },
        { actor: staff(OTHER_STAFF), reason: 'r', now: NOW },
      ),
    )
  })

  it('names who a reported message went to, and refuses an about for a profile or one it cannot read', () => {
    const base = {
      reporterUserId: REPORTER,
      reason: 'harassment',
      existingCases: [],
      reporterReportTimes: [],
      now: NOW,
      policy: POLICY_REPORT,
    }
    const v = ok(
      report({
        ...base,
        item: { kind: 'message', id: 'm1', ownerUserId: SUBJECT, aboutUserId: uid(7) },
      }),
    )
    expect(v.case.evidence[1]).toEqual({
      kind: 'account',
      ref: uid(7),
      detail: 'the message went to them',
    })
    for (const item of [
      { kind: 'profile', id: 'p1', ownerUserId: SUBJECT, aboutUserId: uid(7) },
      { kind: 'message', id: 'm1', ownerUserId: SUBJECT, aboutUserId: 'x' },
    ]) {
      expect(message(report({ ...base, item }))).toBe(
        'Who the reported item is about could not be read.',
      )
    }
  })

  it('reads the owner and the cases from the facts, never from the request', () => {
    const r = fileReport(
      {
        reporterUserId: REPORTER,
        item: { kind: 'profile', id: 'p1', ownerUserId: SUBJECT } as never,
        reason: 'other',
        now: NOW,
        policy: POLICY_REPORT,
      },
      { ownerUserId: undefined as never, existingCases: [], reporterReportTimes: [] },
    )
    expect(message(r)).toBe('What is being reported could not be read.')
  })

  it('stops on an evidence row whose kind cannot be read', () => {
    const c = { ...opened(), evidence: [{ kind: null, ref: STAFF }] } as unknown as TrustCase
    expect(
      problems(
        perform(
          c,
          { action: 'suspend_account', account: { userId: SUBJECT, suspended: null } },
          { actor: staff(), reason: 'r', now: NOW },
        ),
      )[0].field,
    ).toBe('case')
  })
})

describe('a case that follows a closed one', () => {
  const review = (id: string, engagementId: string, from: number, to: number) => ({
    reviewId: id,
    engagementId,
    authorUserId: uid(from),
    subjectUserId: uid(to),
  })
  const collusion = (reviews: ReturnType<typeof review>[]) =>
    ok(
      detectReviewCollusion({
        reviews,
        groups: [],
        detectedAt: EARLIER,
        policy: { minEngagements: 2 },
      }),
    ).find((x) => x.subjectUserId === uid(1)) as Signal
  const closeIt = (c: TrustCase) =>
    ok(
      perform(
        c,
        { action: 'close' },
        { actor: staff(OTHER_STAFF), reason: 'looked fine', now: NOW },
      ),
    ).case as TrustCase

  it('still names the partner, so staff tied to them stay out', () => {
    const pairs = [
      review('r1', 'e1', 1, 5),
      review('r2', 'e1', 5, 1),
      review('r3', 'e2', 1, 5),
      review('r4', 'e2', 5, 1),
    ]
    const first = {
      id: 'c1',
      ...ok(openCase(collusion(pairs), { existingCases: [], now: NOW })).case,
    } as TrustCase
    const closed = closeIt(first)
    const more = collusion([...pairs, review('r5', 'e3', 1, 5), review('r6', 'e3', 5, 1)])
    const reopened = ok(openCase(more, { existingCases: [closed], now: LATER }))
    expect(reopened.outcome).toBe('created')
    expect(reopened.case.evidence.slice(0, 2).map((e) => e.ref)).toEqual(['r6', 'r5'])
    expect(reopened.case.evidence.map((e) => e.ref)).toContain(uid(5))
    const c = { id: 'c2', ...reopened.case } as TrustCase
    for (const [actor, linked] of [
      [staff(uid(5)), []],
      [staff(uid(9)), [uid(5)]],
    ] as const) {
      expect(
        message(
          perform(
            c,
            { action: 'void_reviews', reviewIds: ['r5'] },
            { actor, reason: 'r', now: LATER, linked },
          ),
        ),
      ).toBe('Your account is linked to this case. Another staff member decides.')
    }
  })

  it('keeps the evidence that set the severity', () => {
    const login = (id: string, country: string, tool = false) => ({
      id,
      at: EARLIER,
      country,
      vpn: false,
      remoteAccessTool: tool,
    })
    const run = (logins: ReturnType<typeof login>[]) =>
      ok(
        detectLocationAnomaly({
          userId: SUBJECT,
          declaredCountry: 'US',
          logins,
          detectedAt: EARLIER,
          policy: POLICY_LOC,
        }),
      ) as Signal
    const first = {
      id: 'c1',
      ...ok(openCase(run([login('t', 'US', true)]), { existingCases: [], now: NOW })).case,
    } as TrustCase
    const closed = closeIt(first)
    const later = ok(
      openCase(run([login('t', 'US', true), login('m', 'IN')]), {
        existingCases: [closed],
        now: LATER,
      }),
    )
    expect(later.case.severity).toBe('high')
    expect(later.case.evidence.map((e) => e.ref)).toEqual(['m', 't'])
  })

  it('points back to the closed case, and Scout says it is a repeat', () => {
    const first = { ...opened({ type: 'contact_before_contract' }), id: 'c1' } as TrustCase
    const closed = closeIt(first)
    const repeat = ok(
      openCase(
        signal({ type: 'contact_before_contract', evidence: [{ kind: 'message', ref: 'm2' }] }),
        {
          existingCases: [closed],
          now: LATER,
        },
      ),
    )
    expect(repeat.case.previousCaseIds).toEqual(['c1'])
    expect(draftScoutSummary({ id: 'c2', ...repeat.case } as TrustCase).text).toContain(
      'it follows 1 closed case',
    )
    // A first case points back to nothing.
    expect('previousCaseIds' in ok(openCase(signal(), { existingCases: [], now: NOW })).case).toBe(
      false,
    )
  })

  it('needs to be told who a reported review or message is about, and not for a profile', () => {
    const input = {
      reporterUserId: REPORTER,
      reason: 'other' as const,
      now: NOW,
      policy: POLICY_REPORT,
    }
    const facts = { ownerUserId: SUBJECT, existingCases: [], reporterReportTimes: [] }
    for (const kind of ['review', 'message'] as const) {
      expect(message(fileReport({ ...input, item: { kind, id: 'x1' } }, facts))).toBe(
        'Who the reported item is about could not be read.',
      )
      ok(fileReport({ ...input, item: { kind, id: 'x1' } }, { ...facts, aboutUserId: null }))
    }
    ok(fileReport({ ...input, item: { kind: 'profile', id: 'p1' } }, facts))
  })
})

describe('closed cases: which count, how bad, which ids', () => {
  const closedOne = (
    over: Partial<Signal> = {},
    id = 'c1',
    at = NOW,
    severity?: TrustCase['severity'],
  ) =>
    ({
      ...opened(over),
      ...(severity ? { severity } : {}),
      id,
      status: 'closed',
      closed: { byUserId: STAFF, notes: 'n', at },
    }) as TrustCase

  it('lets a closed case of another subject, type or item stop nothing', () => {
    for (const over of [
      { subjectUserId: uid(9) },
      { type: 'location_anomaly' as const },
      { item: { kind: 'message' as const, id: 'm1' } },
    ]) {
      expect(ok(openCase(signal(), { existingCases: [closedOne(over)], now: LATER })).outcome).toBe(
        'created',
      )
    }
  })

  it('weighs the worst severity of the closed cases', () => {
    const low = closedOne({}, 'a', EARLIER, 'low')
    const high = closedOne({}, 'b', NOW, 'high')
    const v = ok(
      openCase(signal({ severity: 'medium' }), { existingCases: [high, low], now: LATER }),
    )
    expect(v.outcome).toBe('unchanged')
  })

  it('adds to an open case even when a closed one holds the same evidence', () => {
    const closed = closedOne({ evidence: [{ kind: 'interview', ref: 'int_9' }] }, 'old')
    const open = { ...opened(), id: 'now' }
    const v = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_9' }] }), {
        existingCases: [closed, open],
        now: LATER,
      }),
    )
    expect(v.outcome).toBe('merged')
    expect((v.case as TrustCase).id).toBe('now')
  })

  it('leaves a closed case without an id out of previousCaseIds', () => {
    const v = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_2' }] }), {
        existingCases: [closedOne({}, ''), closedOne({}, 'c2')],
        now: LATER,
      }),
    )
    expect(v.case.previousCaseIds).toEqual(['c2'])
  })

  it('says "cases" for more than one, and "case" for one', () => {
    const two = { ...opened(), id: 'x', previousCaseIds: ['a', 'b'] } as TrustCase
    expect(draftScoutSummary(two).text).toContain('it follows 2 closed cases')
    const one = { ...opened(), id: 'x', previousCaseIds: ['a'] } as TrustCase
    expect(draftScoutSummary(one).text).toContain('it follows 1 closed case.')
  })

  it('adds every new piece a raising signal brings when there is room', () => {
    const roomy = { ...opened({ severity: 'low' }), id: 'r' } as TrustCase
    const pieces = Array.from(
      { length: 5 },
      (_, i) => ({ kind: 'login', ref: `n${i}`, detail: 'same' }) as Evidence,
    )
    const v = ok(
      openCase(signal({ severity: 'high', evidence: pieces }), {
        existingCases: [roomy],
        now: LATER,
      }),
    )
    expect(v.case.evidence).toHaveLength(1 + 5)
  })

  it('refuses a report without its facts, rather than throw', () => {
    const r = fileReport(
      {
        reporterUserId: REPORTER,
        item: { kind: 'profile', id: 'p1' },
        reason: 'other',
        now: NOW,
        policy: POLICY_REPORT,
      },
      undefined as never,
    )
    expect(message(r)).toBe('What is being reported could not be read.')
  })
})

// --- Newest evidence, ties to the subject, the other side, and what the server must pass ---

const org = (n: number) => `org_${String(n).padStart(26, '0')}` as OrganizationId

describe('newest evidence first, so a closed case does not hide what comes later', () => {
  const vpn = (id: string, at: string, country: string) => ({
    id,
    at,
    country,
    vpn: true,
    remoteAccessTool: false,
  })
  // Staff tied to nobody in these cases.
  const close = (c: TrustCase) =>
    ok(perform(c, { action: 'close' }, { actor: staff(uid(60)), reason: 'travel', now: NOW }))
      .case as TrustCase

  it('opens a case for new VPN hopping after one over older hopping was closed', () => {
    const old = Array.from({ length: 120 }, (_, i) =>
      vpn(
        `old${String(i).padStart(3, '0')}`,
        new Date(Date.UTC(2027, 1, 1) + i * 60000).toISOString(),
        ['DE', 'JP', 'BR'][i % 3],
      ),
    )
    const run = (logins: ReturnType<typeof vpn>[]) =>
      ok(
        detectLocationAnomaly({
          userId: SUBJECT,
          declaredCountry: null,
          logins,
          detectedAt: EARLIER,
          policy: POLICY_LOC,
        }),
      ) as Signal
    const first = {
      id: 'c1',
      ...ok(openCase(run(old), { existingCases: [], now: NOW })).case,
    } as TrustCase
    const closed = close(first)
    const later = [
      vpn('new1', '2027-03-08T00:00:00Z', 'US'),
      vpn('new2', '2027-03-08T01:00:00Z', 'BR'),
      vpn('new3', '2027-03-08T02:00:00Z', 'JP'),
    ]
    const signal = run([...old, ...later])
    expect(signal.evidence.slice(0, 3).map((e) => e.ref)).toEqual(['new3', 'new2', 'new1'])
    expect(ok(openCase(signal, { existingCases: [closed], now: LATER })).outcome).toBe('created')
  })

  it('opens a case for new mutual reviews after a pair was closed', () => {
    const review = (id: string, engagementId: string, from: number, to: number) => ({
      reviewId: id,
      engagementId,
      authorUserId: uid(from),
      subjectUserId: uid(to),
    })
    const pairs = (from: number, count: number) =>
      Array.from({ length: count }, (_, k) => [
        review(`r${String(from + k).padStart(4, '0')}a`, `e${from + k}`, 1, 2),
        review(`r${String(from + k).padStart(4, '0')}b`, `e${from + k}`, 2, 1),
      ]).flat()
    const run = (reviews: ReturnType<typeof review>[]) =>
      ok(
        detectReviewCollusion({
          reviews,
          groups: [],
          detectedAt: EARLIER,
          policy: { minEngagements: 2 },
        }),
      )[0]
    const first = {
      id: 'c1',
      ...ok(openCase(run(pairs(0, 60)), { existingCases: [], now: NOW })).case,
    } as TrustCase
    const closed = close(first)
    const more = run([...pairs(0, 60), ...pairs(60, 20)])
    expect(more.evidence[1].ref).toBe('r0079b')
    expect(ok(openCase(more, { existingCases: [closed], now: LATER })).outcome).toBe('created')
  })

  it('keeps the order of the reviews whatever order they come in', () => {
    const review = (id: string, from: number, to: number) => ({
      reviewId: id,
      engagementId: `e${id}`,
      authorUserId: uid(from),
      subjectUserId: uid(to),
    })
    const rows = [review('a', 1, 2), review('b', 2, 1), review('c', 1, 2), review('d', 2, 1)]
    const run = (reviews: typeof rows) =>
      ok(
        detectReviewCollusion({
          reviews,
          groups: [],
          detectedAt: EARLIER,
          policy: { minEngagements: 2 },
        }),
      )
    expect(run([...rows].reverse())).toEqual(run(rows))
  })
})

describe('everyone tied to the subject is kept out of the decision', () => {
  it('refuses staff tied to the subject beyond what the evidence names', () => {
    const c = opened()
    expect(
      message(
        perform(c, { action: 'close' }, { actor: staff(), reason: 'r', now: NOW, tied: [STAFF] }),
      ),
    ).toBe('Your account is linked to this case. Another staff member decides.')
    expect(
      message(
        perform(
          c,
          { action: 'close' },
          { actor: staff(), reason: 'r', now: NOW, linked: [uid(77)], tied: [uid(77)] },
        ),
      ),
    ).toBe('Your account is linked to this case. Another staff member decides.')
    ok(perform(c, { action: 'close' }, { actor: staff(), reason: 'r', now: NOW, tied: [uid(77)] }))
  })

  it("lets nobody act when the subject's ties could not be read", () => {
    for (const tied of [null, ['x'], undefined]) {
      expect(
        message(
          takeAction(
            opened(),
            { action: 'close' },
            {
              actor: staff(),
              reason: 'r',
              now: NOW,
              facts: {
                actorLinkedUserIds: [],
                subjectTiedUserIds: tied as never,
                actorOrgIds: [],
                caseOrgIds: [],
              },
            },
          ),
        ),
      ).toBe('Who this account is tied to could not be read, so nobody can act yet.')
    }
  })

  it('refuses staff in the client organization of a review to void', () => {
    const c = opened({ evidence: [{ kind: 'review', ref: 'rv1' }] })
    const voidIt = (actorOrgIds: unknown, reviewClientOrgIds: unknown) =>
      perform(
        c,
        { action: 'void_reviews', reviewIds: ['rv1'], actorOrgIds, reviewClientOrgIds } as never,
        { actor: staff(), reason: 'r', now: NOW },
      )
    expect(message(voidIt([org(1)], [org(1)]))).toBe(
      'You belong to the client of one of these reviews. Another staff member decides.',
    )
    expect(message(voidIt([org(2)], ['x']))).toBe(
      'The organizations of these reviews could not be read.',
    )
    // Left out entirely (not just empty), they can't be read either.
    const bare = takeAction(
      c,
      { action: 'void_reviews', reviewIds: ['rv1'] },
      {
        actor: staff(),
        reason: 'r',
        now: NOW,
        facts: { actorLinkedUserIds: [], subjectTiedUserIds: [], actorOrgIds: [], caseOrgIds: [] },
      },
    )
    expect(message(bare)).toBe('The organizations of these reviews could not be read.')
    ok(voidIt([org(2)], [org(1)]))
  })
})

describe('contact before a contract, with the people it went to and split messages', () => {
  const base = { senderUserId: SUBJECT, messageId: 'm3', hasContract: false, detectedAt: EARLIER }

  it('names who the message went to, so staff who got it stay out', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: 'jane@example.com',
        recipientUserIds: [uid(30), SUBJECT, uid(30)],
      }),
    ) as Signal
    expect(s.evidence).toStrictEqual([
      { kind: 'message', ref: 'm3', detail: 'found: email' },
      { kind: 'account', ref: uid(30), detail: 'the message went to them' },
    ])
    const c = { id: 'c1', ...ok(openCase(s, { existingCases: [], now: NOW })).case } as TrustCase
    expect(
      message(perform(c, { action: 'close' }, { actor: staff(uid(30)), reason: 'r', now: NOW })),
    ).toBe('Your account is linked to this case. Another staff member decides.')
  })

  it("finds a number split over the sender's messages, and cites only those it took", () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: '555 0134',
        recipientUserIds: [],
        earlierMessages: [
          { id: 'm1', text: 'Happy to talk scope.' },
          { id: 'm2', text: 'my number +1 415' },
        ],
      }),
    ) as Signal
    expect(s.evidence.map((e) => [e.ref, e.detail])).toEqual([
      ['m3', 'found across messages: phone'],
      ['m2', 'found across messages: phone'],
    ])
    // On its own, the last message is clean.
    expect(
      ok(detectContactBeforeContract({ ...base, text: '555 0134', recipientUserIds: [] })),
    ).toBeNull()
  })

  it('does not cite or flag innocent replies after a message that was flagged already', () => {
    const innocent = ok(
      detectContactBeforeContract({
        ...base,
        messageId: 'm5',
        text: 'Sounds good, thanks!',
        recipientUserIds: [],
        earlierMessages: [
          { id: 'm1', text: 'mail me jane@example.com' },
          { id: 'm2', text: 'ok' },
        ],
      }),
    )
    expect(innocent).toBeNull()
  })

  it('names only the kinds the cited messages hold, not an earlier handle', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        messageId: 'm4',
        text: '555 0134',
        recipientUserIds: [],
        earlierMessages: [
          { id: 'm1', text: 'find me on telegram @jane_doe' },
          { id: 'm2', text: 'Sounds good.' },
          { id: 'm3', text: 'my number +1 415' },
        ],
      }),
    ) as Signal
    expect(s.evidence.map((e) => [e.ref, e.detail])).toEqual([
      ['m4', 'found across messages: phone'],
      ['m3', 'found across messages: phone'],
    ])
  })

  it('leaves the new message and repeated ids out of the earlier ones', () => {
    const detect = (earlierMessages: { id: string; text: string }[]) =>
      ok(
        detectContactBeforeContract({
          ...base,
          messageId: 'm9',
          text: '555 0134',
          recipientUserIds: [],
          earlierMessages,
        }),
      ) as Signal | null
    const plain = detect([{ id: 'm1', text: 'my number +1 415' }])
    expect(plain?.evidence.map((e) => e.ref)).toEqual(['m9', 'm1'])
    // The server read the thread after saving the new message.
    const withItself = detect([
      { id: 'm1', text: 'my number +1 415' },
      { id: 'm9', text: '555 0134' },
    ])
    expect(withItself?.evidence).toStrictEqual(plain?.evidence)
    // The same message twice does not read as a number on its own.
    const twice = detect([
      { id: 'm1', text: '415 555' },
      { id: 'm1', text: '415 555' },
    ])
    expect(twice?.evidence.map((e) => e.ref)).toEqual(['m9', 'm1'])
  })

  it('cites every message that holds a piece, and only the empty ones are left out', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        messageId: 'm9',
        text: '0134',
        recipientUserIds: [],
        earlierMessages: [
          { id: 'm1', text: 'ok' },
          { id: 'm2', text: '+1 415' },
          { id: 'm3', text: '555' },
          { id: 'm4', text: '-' },
        ],
      }),
    ) as Signal
    expect(s.evidence.map((e) => [e.ref, e.detail])).toEqual([
      ['m9', 'found across messages: phone'],
      ['m3', 'found across messages: phone'],
      ['m2', 'found across messages: phone'],
    ])
  })

  it('misses a number with words between its pieces, as in one message', () => {
    expect(
      ok(
        detectContactBeforeContract({
          ...base,
          text: '555 0134',
          recipientUserIds: [],
          earlierMessages: [
            { id: 'm1', text: '+1 415' },
            { id: 'm2', text: 'thanks' },
          ],
        }),
      ),
    ).toBeNull()
  })

  it('still finds a split number when the new message has details of its own', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: '555 0134 see example.com/x',
        recipientUserIds: [],
        earlierMessages: [{ id: 'm2', text: 'my number +1 415' }],
      }),
    ) as Signal
    expect(s.evidence.map((e) => [e.ref, e.detail])).toEqual([
      ['m3', 'found across messages: link, phone'],
      ['m2', 'found across messages: link, phone'],
    ])
  })

  it('reads only the ends of long messages, so a long thread costs little', () => {
    const long = 'word '.repeat(60_000)
    const earlierMessages = Array.from({ length: MAX_EARLIER_MESSAGES }, (_, i) => ({
      id: `e${i}`,
      text: i === MAX_EARLIER_MESSAGES - 1 ? `${long}my number +1 415` : long,
    }))
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: `555 0134 ${long}`,
        recipientUserIds: [],
        earlierMessages,
      }),
    ) as Signal
    expect(s.evidence.map((e) => e.ref)).toEqual(['m3', `e${MAX_EARLIER_MESSAGES - 1}`])
  })

  it('refuses recipients or earlier messages it cannot read', () => {
    for (const recipientUserIds of [null, ['x']]) {
      expect(
        message(
          detectContactBeforeContract({
            ...base,
            text: 'a',
            recipientUserIds: recipientUserIds as never,
          }),
        ),
      ).toBe('Who the message went to could not be read.')
    }
    for (const earlierMessages of [null, [{ id: '', text: 'a' }], [{ id: 'm1' }]]) {
      expect(
        message(
          detectContactBeforeContract({
            ...base,
            text: 'a',
            recipientUserIds: [],
            earlierMessages: earlierMessages as never,
          }),
        ),
      ).toBe('The earlier messages could not be read.')
    }
  })
})

describe('a value too common to link still reaches the queue', () => {
  it('gives a holder already in a group the note too, without a second signal', () => {
    const links = [
      ...Array.from({ length: 51 }, (_, i) => ({
        userId: uid(i + 1),
        kind: 'device' as const,
        value: 'office',
      })),
      { userId: uid(1), kind: 'payout_account' as const, value: 'p' },
      { userId: uid(99), kind: 'payout_account' as const, value: 'p' },
    ]
    const r = ok(detectLinkedAccounts(links, EARLIER))
    const one = r.signals.filter((x) => x.subjectUserId === uid(1))
    expect(one).toHaveLength(1)
    expect(one[0].severity).toBe('high')
    expect(one[0].evidence[0]).toEqual({
      kind: 'account',
      ref: uid(99),
      detail: 'shares a payout account',
    })
    expect(
      one[0].evidence
        .slice(1)
        .every((e) => e.detail === 'one of more than 50 accounts sharing a device'),
    ).toBe(true)
  })
})

describe('pausing a listing', () => {
  const pause = (request: Record<string, unknown>) =>
    perform(opened(), { action: 'pause_listing', ...request } as never, {
      actor: staff(),
      reason: 'r',
      now: NOW,
    })

  it("pauses the subject's own talent listing when certification lists it", () => {
    const v = ok(pause({ talentListing: 'listed' }))
    expect(v.entry).toStrictEqual({
      action: 'pause_listing',
      byUserId: STAFF,
      reason: 'r',
      at: '2027-03-10T12:00:00.000Z',
    })
    expect(v.event).toStrictEqual({
      type: 'trust.listing_paused',
      caseId: 'case_1',
      subjectUserId: SUBJECT,
      signalType: 'identity_mismatch',
    })
    expect(message(pause({ talentListing: 'paused' }))).toBe('This listing is paused already.')
    expect(message(pause({ talentListing: 'none' }))).toBe('This account has no listing to pause.')
    for (const talentListing of [undefined, null, 'LISTED', 'unknown']) {
      expect(message(pause({ talentListing }))).toBe(
        'Whether this account has a listing could not be read.',
      )
    }
    // A null listing id, as JSON sends it, means the talent listing too.
    expect(ok(pause({ talentListing: 'listed', listingId: null as never })).entry).toMatchObject({
      action: 'pause_listing',
    })
  })

  it('does not pause a software listing twice', () => {
    expect(
      message(pause({ listingId: 'l1', ownedListingIds: ['l1'], pausedListingIds: ['l1'] })),
    ).toBe('This listing is paused already.')
    expect(
      message(
        takeAction(
          opened(),
          { action: 'pause_listing', listingId: 'l1' },
          {
            actor: staff(),
            reason: 'r',
            now: NOW,
            facts: {
              actorLinkedUserIds: [],
              subjectTiedUserIds: [],
              actorOrgIds: [],
              caseOrgIds: [],
              ownedListingIds: ['l1'],
            },
          },
        ),
      ),
    ).toBe('Whether that listing is paused could not be read.')
  })
})

describe('reports: repeats, many reporters, and what the event says', () => {
  const item = { kind: 'profile' as const, id: 'pro_1', ownerUserId: SUBJECT }
  const send = (over: Record<string, unknown> = {}, existing: TrustCase[] = []) =>
    report({
      reporterUserId: REPORTER,
      item,
      reason: 'other',
      existingCases: existing,
      reporterReportTimes: [],
      now: NOW,
      policy: { maxReportsPerDay: 3, escalateAtReporters: 100 },
      ...over,
    })

  it('points a report after a closed case back to it', () => {
    const first = { id: 'c1', ...(ok(send()).case as object) } as TrustCase
    const closed = ok(
      perform(first, { action: 'close' }, { actor: staff(), reason: 'fine', now: NOW }),
    ).case as TrustCase
    const again = ok(send({ now: LATER }, [closed]))
    expect(again.outcome).toBe('created')
    expect((again.case as TrustCase).previousCaseIds).toEqual(['c1'])
  })

  it('counts reports past the cap instead of storing them, and still says it was received', () => {
    const reports = Array.from({ length: MAX_REPORTS_PER_CASE }, (_, i) => ({
      reporterUserId: uid(1000 + i),
      reason: 'other',
      details: null,
      at: EARLIER,
    }))
    const full = {
      ...opened(),
      id: 'c1',
      type: 'user_report',
      item: { kind: 'profile', id: 'pro_1' },
      evidence: [{ kind: 'profile', ref: 'pro_1' }],
      reports,
    } as TrustCase
    const v = ok(send({}, [full]))
    expect(v.outcome).toBe('merged')
    expect((v.case as TrustCase).reports).toHaveLength(MAX_REPORTS_PER_CASE)
    expect((v.case as TrustCase).reportsNotKept).toBe(1)
    expect(v.events.map((e) => e.type)).toEqual(['trust.report_received', 'trust.case_updated'])
    expect(v.events[0]).toStrictEqual({
      type: 'trust.report_received',
      subjectUserId: SUBJECT,
      caseId: 'c1',
      signalType: 'user_report',
    })
    expect(v.acknowledgement.message).toBe(REPORT_ACKNOWLEDGEMENT)
    const more = ok(send({ reporterUserId: uid(5) }, [{ ...(v.case as TrustCase) }]))
    expect((more.case as TrustCase).reportsNotKept).toBe(2)
  })

  describe('reporters past the cap', () => {
    const full = () =>
      ({
        ...opened(),
        id: 'c1',
        type: 'user_report',
        item: { kind: 'profile', id: 'pro_1' },
        evidence: [{ kind: 'profile', ref: 'pro_1' }],
        reports: Array.from({ length: MAX_REPORTS_PER_CASE }, (_, i) => ({
          reporterUserId: uid(1000 + i),
          reason: 'other',
          details: null,
          at: EARLIER,
        })),
      }) as TrustCase

    it('keeps staff who reported after the cap from deciding the case', () => {
      const colleague = uid(77)
      const v = ok(send({ reporterUserId: colleague }, [full()]))
      const c = v.case as TrustCase
      expect(c.otherReporterUserIds).toEqual([colleague])
      expect(
        message(
          perform(c, { action: 'close' }, { actor: staff(colleague), reason: 'r', now: NOW }),
        ),
      ).toBe('You reported this. Another staff member decides.')
      expect(
        ok(perform(c, { action: 'close' }, { actor: staff(uid(60)), reason: 'r', now: NOW })),
      ).toBeTruthy()
    })

    it('does not count the same reporter twice past the cap', () => {
      const colleague = uid(77)
      const once = ok(send({ reporterUserId: colleague }, [full()])).case as TrustCase
      const again = ok(send({ reporterUserId: colleague, now: LATER }, [once]))
      expect(again.outcome).toBe('duplicate')
      expect(again.events).toEqual([])
      expect((again.case as TrustCase).reportsNotKept).toBe(1)
    })

    it('stops everyone from acting when reporters are counted but not listed', () => {
      const c = { ...full(), reportsNotKept: 3, otherReporterUserIds: [uid(11)] } as TrustCase
      const kept = c.reports.map((r) => r.reporterUserId)
      const every = [...kept, uid(11), uid(12), uid(13)]
      const close = (actor: TrustActor, everyReporter?: readonly UserId[]) =>
        perform(c, { action: 'close' }, { actor, reason: 'r', now: NOW, everyReporter })
      const notListed =
        'Some people who reported this are not listed, so nobody can act yet. Have the server list every reporter.'
      expect(message(close(staff(uid(60))))).toBe(notListed)
      // An empty or partial list would let an unlisted reporter through.
      expect(message(close(staff(uid(60)), []))).toBe(notListed)
      expect(message(close(staff(uid(60)), [uid(11), uid(12), uid(13)]))).toBe(notListed)
      expect(message(close(staff(uid(60)), [...kept, uid(11)]))).toBe(notListed)
      // The subject's own id is not one more reporter.
      expect(message(close(staff(uid(60)), [...kept, uid(11), SUBJECT]))).toBe(notListed)
      expect(ok(close(staff(uid(60)), every)).case.status).toBe('closed')
      expect(message(close(staff(uid(13)), every))).toBe(
        'You reported this. Another staff member decides.',
      )
    })

    it('can still be closed when a broken row lists the subject among the reporters', () => {
      const c = {
        ...full(),
        reportsNotKept: 2,
        otherReporterUserIds: [SUBJECT, uid(11)],
      } as TrustCase
      const kept = c.reports.map((r) => r.reporterUserId)
      expect(
        ok(
          perform(
            c,
            { action: 'close' },
            {
              actor: staff(uid(60)),
              reason: 'r',
              now: NOW,
              everyReporter: [...kept, uid(11), uid(12)],
            },
          ),
        ).case.status,
      ).toBe('closed')
    })

    it('reads a count of reports not kept that is broken as a case that cannot be read', () => {
      for (const reportsNotKept of ['5000', Number.NaN, null, -1, 1.5]) {
        const c = { ...full(), reportsNotKept, otherReporterUserIds: [uid(1)] } as never
        expect(
          message(
            perform(c, { action: 'close' }, { actor: staff(uid(60)), reason: 'r', now: NOW }),
          ),
        ).toBe(
          'Part of this case could not be read, so who it names is unknown. Have it repaired first.',
        )
        expect(message(send({ reporterUserId: uid(77) }, [c]))).toBe(
          'Your report could not be saved. Please try again.',
        )
      }
    })

    it('refuses to save over a list of reporters it cannot read', () => {
      for (const otherReporterUserIds of [[null], [uid(1), 5], 'x']) {
        const c = { ...full(), reportsNotKept: 1, otherReporterUserIds } as never
        expect(message(send({ reporterUserId: uid(77) }, [c]))).toBe(
          'Your report could not be saved. Please try again.',
        )
      }
    })

    it('lets staff add a note while reporters are not listed only with the full list', () => {
      const c = { ...full(), reportsNotKept: 3, otherReporterUserIds: [uid(11)] } as TrustCase
      const note = draftScoutSummary(c)
      const kept = c.reports.map((r) => r.reporterUserId)
      expect(
        message(recordScoutNote(c, { facts: NOTE_FACTS, actor: staff(uid(60)), note, now: NOW })),
      ).toBe(
        'Some people who reported this are not listed, so nobody can act yet. Have the server list every reporter.',
      )
      const facts = { ...NOTE_FACTS, everyReporterUserIds: [...kept, uid(11), uid(12), uid(13)] }
      expect(ok(recordScoutNote(c, { facts, actor: staff(uid(60)), note, now: NOW })).note.by).toBe(
        uid(60),
      )
      // A reporter on that list is still kept out.
      expect(message(recordScoutNote(c, { facts, actor: staff(uid(12)), note, now: NOW }))).toBe(
        'You reported this. Another staff member decides.',
      )
      expect(ok(recordScoutNote(c, { actor: scout, note, now: NOW })).event.type).toBe(
        'trust.note_added',
      )
    })

    it('keeps a staff reporter from adding a Scout note too', () => {
      const colleague = uid(77)
      const c = { ...full(), otherReporterUserIds: [colleague] } as TrustCase
      const note = draftScoutSummary(c)
      expect(
        message(recordScoutNote(c, { facts: NOTE_FACTS, actor: staff(colleague), note, now: NOW })),
      ).toBe('This case is about you, or you reported it. Another staff member adds notes.')
    })
  })

  it('lists at most the last closed cases a follow-up case follows', () => {
    const closed = Array.from({ length: MAX_PREVIOUS_CASES + 5 }, (_, i) => ({
      ...opened(),
      id: `c${i}`,
      status: 'closed',
      closed: {
        byUserId: STAFF,
        notes: 'n',
        at: new Date(Date.UTC(2027, 0, 1) + i * 3600000).toISOString(),
      },
    })) as TrustCase[]
    const v = ok(
      openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_new' }] }), {
        existingCases: closed,
        now: NOW,
      }),
    )
    expect(v.case.previousCaseIds).toHaveLength(MAX_PREVIOUS_CASES)
    expect(v.case.previousCaseIds?.at(-1)).toBe(`c${MAX_PREVIOUS_CASES + 4}`)
  })
})

describe('Scout notes are logged writes', () => {
  it('returns an event and marks the case updated', () => {
    const c = opened()
    const v = ok(
      recordScoutNote(c, {
        facts: NOTE_FACTS,
        actor: scout,
        note: draftScoutSummary(c),
        now: LATER,
      }),
    )
    expect(v.event).toStrictEqual({
      type: 'trust.note_added',
      caseId: 'case_1',
      subjectUserId: SUBJECT,
      signalType: 'identity_mismatch',
    })
    expect(v.case.updatedAt).toBe('2027-03-10T13:00:00.000Z')
  })

  it('refuses a note from staff the case is about or who reported it', () => {
    const c = {
      ...opened(),
      reports: [{ reporterUserId: REPORTER, reason: 'other', details: null, at: EARLIER }],
    } as TrustCase
    for (const who of [SUBJECT, REPORTER]) {
      expect(
        message(
          recordScoutNote(c, {
            facts: NOTE_FACTS,
            actor: staff(who),
            note: draftScoutSummary(c),
            now: NOW,
          }),
        ),
      ).toBe('This case is about you, or you reported it. Another staff member adds notes.')
    }
  })
})

describe('what the subject sees, and search and matching', () => {
  const standing = (over: Partial<Standing> = {}): Standing => ({
    developerUserId: SUBJECT,
    tier: 'certified',
    primaryTrack: 'web',
    completedAt: { skills: '2027-01-01T00:00:00Z', liveness: '2027-01-01T00:00:00Z' },
    deliveryStandardsSigned: true,
    paused: null,
    remindedAt: { skills: null, liveness: null },
    lapseFlaggedFor: { skills: null, liveness: null },
    ...over,
  })
  const live: AccountStanding = { userId: SUBJECT, suspended: null }
  const gone: AccountStanding = {
    userId: SUBJECT,
    suspended: { byUserId: STAFF, reason: 'secret reason', at: EARLIER },
  }

  it('tells the subject only that they are suspended', () => {
    expect(subjectView(live)).toEqual({ suspended: false, message: null })
    const seen = subjectView(gone)
    expect(seen).toEqual({ suspended: true, message: SUSPENDED_NOTICE })
    expect(JSON.stringify(seen)).not.toContain(STAFF)
    expect(JSON.stringify(seen)).not.toContain('secret reason')
    expect(subjectView(null).suspended).toBe(true)
  })

  it('keeps a suspended developer out of search and matching though certification lists them', () => {
    expect(showInSearchAndMatching(standing(), live, NOW)).toBe(true)
    expect(showInSearchAndMatching(standing(), gone, NOW)).toBe(false)
    expect(
      showInSearchAndMatching(
        standing({ paused: { byUserId: STAFF, reason: 'r', at: EARLIER } }),
        live,
        NOW,
      ),
    ).toBe(false)
    // A bad time is refused even when the account is suspended.
    expect(() => showInSearchAndMatching(standing(), gone, 'garbage')).toThrow(RangeError)
    // An account that is not this developer's does not let them through.
    expect(showInSearchAndMatching(standing(), { userId: uid(9), suspended: null }, NOW)).toBe(
      false,
    )
  })
})

describe('messages and edges', () => {
  it('tells someone with no actor that only staff act', () => {
    expect(
      message(
        perform(opened(), { action: 'close' }, { actor: null as never, reason: 'r', now: NOW }),
      ),
    ).toBe('Only trust and safety staff can act on a case.')
  })

  it('says a blank evidence note needs words', () => {
    for (const detail of ['', '   ', 5]) {
      expect(
        message(
          openCase(signal({ evidence: [{ kind: 'login', ref: 'a', detail: detail as never }] }), {
            existingCases: [],
            now: NOW,
          }),
        ),
      ).toBe('An evidence note needs words in it, or leave it out.')
    }
  })

  it('says a suspension it cannot read when the account is missing', () => {
    expect(
      message(
        perform(opened(), { action: 'suspend_account' }, { actor: staff(), reason: 'r', now: NOW }),
      ),
    ).toBe('Whether this account is suspended could not be read.')
  })

  it('does not let a closed case with an unreadable severity hide a worse signal', () => {
    const closed = {
      ...opened(),
      id: 'c1',
      status: 'closed',
      severity: 'x',
    } as unknown as TrustCase
    expect(
      ok(openCase(signal({ severity: 'critical' }), { existingCases: [closed], now: LATER }))
        .outcome,
    ).toBe('created')
  })

  it('moves Scout on once staff act on a reported item', () => {
    const c = {
      ...opened({ evidence: [{ kind: 'review', ref: 'rv' }] }),
      type: 'user_report',
    } as TrustCase
    const acted = ok(
      perform(
        c,
        { action: 'void_reviews', reviewIds: ['rv'] },
        { actor: staff(), reason: 'fake', now: NOW },
      ),
    ).case as TrustCase
    expect(draftScoutSummary(acted).playbookStep).toMatch(/^Step 3 of 3/)
  })
})

describe('gaps a mutation run found', () => {
  const base = { senderUserId: SUBJECT, messageId: 'm9', hasContract: false, detectedAt: EARLIER }
  const permutations = <T>(list: T[]): T[][] =>
    list.length <= 1
      ? [list]
      : list.flatMap((x, i) =>
          permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]),
        )

  it('orders a tie in the queue by id from every starting order', () => {
    const t = '2027-03-08T00:00:00Z'
    const make = (id: string) => ({ ...opened(), id, severity: 'high', openedAt: t }) as TrustCase
    for (const order of permutations(['a', 'b', 'c', 'd'])) {
      expect(listQueue(order.map(make), NOW).map((x) => x.case.id)).toEqual(['a', 'b', 'c', 'd'])
    }
  })

  it('names kinds in text order, and the people the message went to in id order', () => {
    const s = ok(
      detectContactBeforeContract({
        ...base,
        text: 'find me on telegram @jane_doe or example.com/x',
        recipientUserIds: [uid(32), uid(30), uid(31), uid(30)],
      }),
    ) as Signal
    expect(s.evidence).toStrictEqual([
      { kind: 'message', ref: 'm9', detail: 'found: handle, link' },
      { kind: 'account', ref: uid(30), detail: 'the message went to them' },
      { kind: 'account', ref: uid(31), detail: 'the message went to them' },
      { kind: 'account', ref: uid(32), detail: 'the message went to them' },
    ])
    for (const order of permutations([uid(30), uid(31), uid(32)])) {
      const again = ok(
        detectContactBeforeContract({ ...base, text: 'jane@example.com', recipientUserIds: order }),
      ) as Signal
      expect(again.evidence.slice(1).map((e) => e.ref)).toEqual([uid(30), uid(31), uid(32)])
    }
  })

  it('stops a signal at the evidence cap, the message first', () => {
    const many = Array.from({ length: MAX_EVIDENCE_PER_SIGNAL + 50 }, (_, i) => uid(100 + i))
    const s = ok(
      detectContactBeforeContract({ ...base, text: 'jane@example.com', recipientUserIds: many }),
    ) as Signal
    expect(s.evidence).toHaveLength(MAX_EVIDENCE_PER_SIGNAL)
    expect(s.evidence[0]).toMatchObject({ kind: 'message', ref: 'm9' })
  })

  it('reads the last MAX_EARLIER_MESSAGES earlier messages, no more and no fewer', () => {
    const detect = (fillers: number) =>
      ok(
        detectContactBeforeContract({
          ...base,
          text: '555 0134',
          recipientUserIds: [],
          earlierMessages: [
            { id: 'first', text: 'my number +1 415' },
            ...Array.from({ length: fillers }, (_, i) => ({ id: `f${i}`, text: '' })),
          ],
        }),
      ) as Signal | null
    expect(detect(MAX_EARLIER_MESSAGES - 1)?.evidence.map((e) => e.ref)).toEqual(['m9', 'first'])
    expect(detect(MAX_EARLIER_MESSAGES)).toBeNull()
  })

  it('does not flag a number the earlier messages made between them', () => {
    expect(
      ok(
        detectContactBeforeContract({
          ...base,
          text: 'ok',
          recipientUserIds: [],
          earlierMessages: [
            { id: 'm1', text: '+1 415' },
            { id: 'm2', text: '555 0134' },
          ],
        }),
      ),
    ).toBeNull()
  })

  describe('reports past the cap', () => {
    const item = { kind: 'profile' as const, id: 'pro_1', ownerUserId: SUBJECT }
    const send = (over: Record<string, unknown>, existing: TrustCase[]) =>
      report({
        reporterUserId: REPORTER,
        item,
        reason: 'other',
        existingCases: existing,
        reporterReportTimes: [],
        now: NOW,
        policy: { maxReportsPerDay: 3, escalateAtReporters: 100 },
        ...over,
      })
    const full = (extra: Record<string, unknown> = {}) =>
      ({
        ...opened(),
        id: 'c1',
        type: 'user_report',
        item: { kind: 'profile', id: 'pro_1' },
        evidence: [{ kind: 'profile', ref: 'pro_1' }],
        reports: Array.from({ length: MAX_REPORTS_PER_CASE }, (_, i) => ({
          reporterUserId: uid(1000 + i),
          reason: 'other',
          details: null,
          at: EARLIER,
        })),
        ...extra,
      }) as TrustCase

    it('lists each reporter past the cap and counts each one', () => {
      const one = ok(send({ reporterUserId: uid(77) }, [full()])).case as TrustCase
      const two = ok(send({ reporterUserId: uid(78), now: LATER }, [one])).case as TrustCase
      expect(two.otherReporterUserIds).toEqual([uid(77), uid(78)])
      expect(two.reportsNotKept).toBe(2)
    })

    it('keeps a case with more reporters than the cap at high', () => {
      expect(ok(send({}, [full()])).case.severity).toBe('high')
    })

    it('stops listing reporter ids at MAX_LISTED_REPORTERS but keeps counting', () => {
      const others = Array.from({ length: MAX_LISTED_REPORTERS }, (_, i) => uid(5000 + i))
      const v = ok(
        send({ reporterUserId: uid(77) }, [
          full({ otherReporterUserIds: others, reportsNotKept: MAX_LISTED_REPORTERS }),
        ]),
      ).case as TrustCase
      expect(v.otherReporterUserIds).toHaveLength(MAX_LISTED_REPORTERS)
      expect(v.otherReporterUserIds).not.toContain(uid(77))
      expect(v.reportsNotKept).toBe(MAX_LISTED_REPORTERS + 1)
    })

    it('points back only to closed cases with a readable id, and only when none is open', () => {
      const closedWith = (id: unknown, at: string) =>
        ({
          ...opened(),
          id,
          type: 'user_report',
          item: { kind: 'profile', id: 'pro_1' },
          evidence: [{ kind: 'profile', ref: 'pro_1' }],
          status: 'closed',
          closed: { byUserId: STAFF, notes: 'n', at },
        }) as TrustCase
      const closed = [
        closedWith('c1', '2027-03-01T00:00:00Z'),
        closedWith('', '2027-03-02T00:00:00Z'),
        closedWith(7, '2027-03-03T00:00:00Z'),
        closedWith('c4', '2027-03-04T00:00:00Z'),
      ]
      const v = ok(send({}, closed)).case as TrustCase
      expect(v.previousCaseIds).toEqual(['c1', 'c4'])
      const open = { ...full({ reports: [] }), id: 'open1' } as TrustCase
      const merged = ok(send({}, [open, ...closed])).case as TrustCase
      expect(merged.previousCaseIds).toBeUndefined()
    })

    it('needs the whole list of reporters, not a list of the same length', () => {
      const c = full({ reportsNotKept: 3, otherReporterUserIds: [uid(1)] })
      const kept = c.reports.map((r) => r.reporterUserId)
      // One kept reporter left out, two strangers put in: bigger than the known set, yet not
      // a superset of it.
      const wrong = [...kept.slice(1), uid(1), uid(2), uid(3)]
      expect(
        message(
          perform(
            c,
            { action: 'close' },
            { actor: staff(uid(60)), reason: 'r', now: NOW, everyReporter: wrong },
          ),
        ),
      ).toBe(
        'Some people who reported this are not listed, so nobody can act yet. Have the server list every reporter.',
      )
    })

    it('does not let copies of one id, or the subject, stand in for listed reporters', () => {
      for (const others of [
        [uid(5), uid(5), uid(5)],
        [uid(5), SUBJECT, SUBJECT],
      ]) {
        const c = full({ reportsNotKept: 3, otherReporterUserIds: others })
        expect(
          message(
            perform(c, { action: 'close' }, { actor: staff(uid(60)), reason: 'r', now: NOW }),
          ),
        ).toBe(
          'Some people who reported this are not listed, so nobody can act yet. Have the server list every reporter.',
        )
      }
    })

    it('keeps staff linked to a reporter past the cap from deciding', () => {
      const colleague = uid(77)
      const c = full({ otherReporterUserIds: [colleague], reportsNotKept: 1 })
      expect(
        message(
          perform(
            c,
            { action: 'close' },
            { actor: staff(uid(60)), reason: 'r', now: NOW, linked: [colleague] },
          ),
        ),
      ).toBe('Your account is linked to this case. Another staff member decides.')
    })
  })
})

describe('the same kinds of problem as in earlier reviews', () => {
  const ORG_X = org(1)
  const ORG_Y = org(2)

  describe('staff in an organization the case is about', () => {
    const c = opened()
    const act = (action: ActionRequest, actorOrgIds: unknown, caseOrgIds: unknown) =>
      takeAction(c, action, {
        actor: staff(),
        reason: 'r',
        now: NOW,
        facts: {
          actorLinkedUserIds: [],
          subjectTiedUserIds: [],
          actorOrgIds: actorOrgIds as never,
          caseOrgIds: caseOrgIds as never,
          account: { userId: SUBJECT, suspended: null },
          talentListing: 'listed',
        },
      })
    const colleague =
      'You belong to an organization this case is about. Another staff member decides.'

    it('keeps them out of every action, not only voiding', () => {
      for (const action of [
        { action: 'close' },
        { action: 'suspend_account' },
        { action: 'request_reverification' },
        { action: 'pause_listing' },
      ] as ActionRequest[]) {
        expect(message(act(action, [ORG_X], [ORG_Y, ORG_X]))).toBe(colleague)
        expect(ok(act(action, [ORG_Y], [ORG_X])).entry.action).toBe(action.action)
      }
      // Voiding too, before the reviews are even looked at.
      expect(message(act({ action: 'void_reviews', reviewIds: ['r1'] }, [ORG_X], [ORG_X]))).toBe(
        colleague,
      )
    })

    it('lets nobody act when either list of organizations cannot be read', () => {
      for (const bad of [undefined, null, ['x'], [uid(3)]]) {
        expect(message(act({ action: 'close' }, bad, []))).toBe(
          'Which organizations you belong to could not be read, so you cannot act yet.',
        )
        expect(message(act({ action: 'close' }, [], bad))).toBe(
          'Which organizations this case is about could not be read, so nobody can act yet.',
        )
      }
    })

    it('keeps them out of adding a Scout note too, and asks for the facts', () => {
      const note = draftScoutSummary(c)
      expect(
        message(
          recordScoutNote(c, {
            actor: staff(),
            note,
            now: NOW,
            facts: { ...NOTE_FACTS, actorOrgIds: [ORG_X], caseOrgIds: [ORG_X] },
          }),
        ),
      ).toBe(colleague)
      expect(message(recordScoutNote(c, { actor: staff(), note, now: NOW }))).toBe(
        'Who you are linked to could not be read, so you cannot act yet.',
      )
      for (const facts of [
        { ...NOTE_FACTS, actorLinkedUserIds: [SUBJECT] },
        { ...NOTE_FACTS, subjectTiedUserIds: [STAFF] },
      ]) {
        expect(message(recordScoutNote(c, { actor: staff(), note, now: NOW, facts }))).toBe(
          'Your account is linked to this case. Another staff member decides.',
        )
      }
      // Scout itself needs none, and the note it saved comes back on its own.
      const v = ok(recordScoutNote(c, { actor: scout, note, now: NOW }))
      expect(v.note).toStrictEqual(v.case.scoutNotes[0])
    })
  })

  it('refuses ids with a space, a line break, a tab or a hidden character', () => {
    for (const ref of ['a b', 'a\nb', 'a\tb', 'a\u200bb', 'a\u202eb', 'rev_1\u200b', 'a\u2028b']) {
      expect(
        message(
          openCase(signal({ evidence: [{ kind: 'interview', ref }] }), {
            existingCases: [],
            now: NOW,
          }),
        ),
      ).toBe('A piece of evidence needs a known kind and the id it points at.')
    }
    expect(
      ok(
        openCase(signal({ evidence: [{ kind: 'interview', ref: 'int_1' }] }), {
          existingCases: [],
          now: NOW,
        }),
      ).outcome,
    ).toBe('created')
  })

  it('drops direction overrides from a reason, and refuses one made only of them', () => {
    const v = ok(
      perform(
        opened(),
        { action: 'close' },
        {
          actor: staff(),
          reason: '\u202edesrever\u202c and more\u2066',
          now: NOW,
        },
      ),
    )
    expect(v.entry.reason).toBe('desrever and more')
    expect(
      message(
        perform(
          opened(),
          { action: 'close' },
          { actor: staff(), reason: '\u202e\u202c', now: NOW },
        ),
      ),
    ).toBe('Add notes on what was found and why it is closed.')
  })

  it('returns the report as filed, past the cap too, and none for a repeat', () => {
    const item = { kind: 'profile' as const, id: 'pro_1', ownerUserId: SUBJECT }
    const send = (over: Record<string, unknown>, existing: TrustCase[]) =>
      report({
        reporterUserId: REPORTER,
        item,
        reason: 'harassment',
        details: 'they threatened me',
        existingCases: existing,
        reporterReportTimes: [],
        now: NOW,
        policy: { maxReportsPerDay: 3, escalateAtReporters: 100 },
        ...over,
      })
    const first = ok(send({}, []))
    expect(first.outcome).toBe('created')
    const filed = {
      reporterUserId: REPORTER,
      reason: 'harassment',
      details: 'they threatened me',
      at: '2027-03-10T12:00:00.000Z',
    }
    expect('report' in first && first.report).toStrictEqual(filed)
    const full = {
      ...(first.case as TrustCase),
      id: 'c1',
      reports: Array.from({ length: MAX_REPORTS_PER_CASE }, (_, i) => ({
        reporterUserId: uid(1000 + i),
        reason: 'other',
        details: null,
        at: EARLIER,
      })),
    } as TrustCase
    const past = ok(send({}, [full]))
    expect(past.outcome).toBe('merged')
    expect((past.case as TrustCase).reports).toHaveLength(MAX_REPORTS_PER_CASE)
    expect('report' in past && past.report).toStrictEqual(filed)
    const repeat = ok(send({ now: LATER }, [{ ...(first.case as TrustCase), id: 'c1' }]))
    expect(repeat.outcome).toBe('duplicate')
    expect('report' in repeat).toBe(false)
  })

  describe('amounts and references in messages before a contract', () => {
    const detect = (text: string, earlierMessages?: { id: string; text: string }[]) =>
      ok(
        detectContactBeforeContract({
          senderUserId: SUBJECT,
          messageId: 'm9',
          text,
          hasContract: false,
          recipientUserIds: [],
          earlierMessages,
          detectedAt: EARLIER,
        }),
      ) as Signal | null

    it('does not read a budget or a reference as a phone number', () => {
      for (const text of [
        'Budget USD 15000-20000',
        'PO #4500012345',
        'order 2027031501',
        'Order 1234567890 shipped',
        'Invoice INV-2027-000123',
        'ticket 1234567890',
        'order no. 9876543210',
        'Budget: 15000-20000 USD',
        'budget: 15000-20000',
        'Budget is 15000-20000',
        'invoice no: 2027000123',
        'Order ID: 1234567890',
        'PO number 4500012345',
        'ticket ID 1234567890',
      ]) {
        expect(detect(text)).toBeNull()
      }
    })

    it('still finds a phone number next to an amount or a reference, or labelled with #', () => {
      for (const text of [
        'call me 98765 43210',
        'order done, call 98765 43210',
        'ref: 9876543210 call me on 98765 43210',
        'price 1500, call 9876543210',
        'phone # 415-555-0134',
        'cell #: 4155550134',
        'Ph #9876543210',
        '# 9876543210',
        '$1 9876543210',
        'Budget is $500, 415 555 0134 is my cell',
        'budget 1500 415 555 0134',
        'my order id is 9876543210 call me',
        '$500 - 98765 43210 is my number',
        '$5 - 98765 43210',
        'price $1500 - 415 555 0134',
        'price 1,500 - 415-555-0134',
      ]) {
        expect(detect(text)?.evidence[0].detail).toContain('phone')
      }
      expect(
        detect('555 0134', [{ id: 'm1', text: 'number #415' }])?.evidence.map((e) => e.ref),
      ).toEqual(['m9', 'm1'])
    })

    it('reads an amount or a reference in time that grows with the text', () => {
      const started = performance.now()
      for (const start of [
        '9876543210 #',
        '9876543210 ref',
        '9876543210 ref no. ',
        '9876543210 $',
      ]) {
        detect(`${start}${' '.repeat(100_000)}x`)
      }
      expect(performance.now() - started).toBeLessThan(2000)
    })

    it('does not join a reference with the next message into a phone number', () => {
      expect(detect('5550134 shipped', [{ id: 'm1', text: 'PO #4500' }])).toBeNull()
    })
  })

  it('refuses a signal from before the product existed', () => {
    for (const detectedAt of [
      '1970-01-01T00:00:00Z',
      '0001-01-01T00:00:00Z',
      '2023-12-31T23:59:59.999Z',
      // A time with anything before or after it is not a time.
      'x2027-03-09T12:00:00Z',
      '2027-03-09T12:00:00Zx',
    ]) {
      expect(message(openCase(signal({ detectedAt }), { existingCases: [], now: NOW }))).toBe(
        'When the signal was found could not be read, or is in the future.',
      )
    }
    const first = ok(
      openCase(signal({ detectedAt: '2024-01-01T00:00:00Z' }), { existingCases: [], now: NOW }),
    )
    expect(first.case.openedAt).toBe('2024-01-01T00:00:00.000Z')
  })

  it('reads the same login twice as one, and one id with two records as broken', () => {
    const login = (country: string) => ({
      id: 'L1',
      at: EARLIER,
      country,
      vpn: false,
      remoteAccessTool: false,
    })
    const run = (logins: unknown[]) =>
      detectLocationAnomaly({
        userId: SUBJECT,
        declaredCountry: 'US',
        logins: logins as never,
        detectedAt: EARLIER,
        policy: POLICY_LOC,
      })
    expect(ok(run([login('US'), login('US')]))).toBeNull()
    expect(message(run([login('US'), login('DE')]))).toBe('A login record could not be read.')
  })

  it('refuses an account in the evidence that is not a user id', () => {
    for (const ref of [org(1), 'x']) {
      expect(
        message(
          openCase(signal({ evidence: [{ kind: 'account', ref }] }), {
            existingCases: [],
            now: NOW,
          }),
        ),
      ).toBe('An account in the evidence needs a user id.')
    }
  })
})

describe('matching design frame 25', () => {
  it('says what a Scout draft was written from, and nothing when it had nothing', () => {
    const c = {
      ...opened({
        evidence: [
          { kind: 'account', ref: uid(7), detail: 'shares a device, a payout account' },
          { kind: 'interview', ref: 'int_1' },
        ],
      }),
      reports: [{ reporterUserId: REPORTER, reason: 'other', details: null, at: EARLIER }],
      previousCaseIds: ['c0'],
    } as TrustCase
    expect(draftScoutSummary(c).sources).toEqual([
      'interview record',
      'linked accounts',
      'user reports',
      'earlier closed cases',
    ])
    expect(draftScoutSummary({ ...opened(), evidence: [] }).sources).toEqual([])
  })

  it('saves the sources with the note, and refuses a draft whose sources were changed', () => {
    const c = opened()
    const note = draftScoutSummary(c)
    expect(ok(recordScoutNote(c, { actor: scout, note, now: NOW })).note.sources).toEqual([
      'interview record',
    ])
    for (const sources of [['made up'], [], undefined]) {
      expect(
        message(
          recordScoutNote(c, { actor: scout, note: { ...note, sources } as never, now: NOW }),
        ),
      ).toBe('The case changed since this draft. Draft it again.')
    }
  })

  it("follows the design's playbook: pause first for a location, the newer account, a second time", () => {
    expect(PLAYBOOK.location_anomaly.expectedActions[0]).toBe('pause_listing')
    expect(PLAYBOOK.duplicate_account.steps.join(' ')).toContain('suspend the newer account')
    expect(PLAYBOOK.review_collusion.steps.join(' ')).toContain('Warn both accounts')
    expect(PLAYBOOK.contact_before_contract.expectedActions).toEqual(['pause_listing', 'close'])
    // Before any action, a location case is told to pause the listing next.
    const located = draftScoutSummary({
      ...opened({ type: 'location_anomaly' }),
      actions: [{ action: 'close', byUserId: STAFF, reason: 'r', at: NOW }],
    })
    expect(located.playbookStep).toBe('Step 4 of 4: Close the case with notes.')
  })
})
