// A queue of a different shape, defined only here: it goes through the same pages and actions
// with config and a source, and nothing else.
import { describe, expect, it } from 'vitest'
import { count } from '../shells/testing'
import { addNote, assign, decide } from './actions'
import { QueuePage } from './QueuePage'
import { defineQueue, filterRecords } from './queue'
import { RecordPage } from './RecordPage'
import { radios, renderPage } from './testing'
import type { OpsSource, QueueRecord, StaffMember } from './types'

const queue = defineQueue({
  id: 'damage',
  label: 'Damaged equipment',
  noun: { one: 'report', many: 'reports' },
  paths: { list: '/test/damage', records: '/test/damage/report' },
  statuses: [
    { id: 'new', label: 'New report', tone: 'info', canDecide: true },
    { id: 'closed', label: 'Dealt with', tone: 'ok', canDecide: false },
  ],
  columns: [
    { show: 'status', header: 'State' },
    { show: 'record', header: 'Item' },
    { show: 'field', field: 'room', header: 'Room' },
    { show: 'field', field: 'kind', header: 'Kind of damage' },
  ],
  filters: [{ by: 'status', label: 'Report state' }],
  summary: [{ field: 'room', label: 'Room' }],
  decisions: [
    { id: 'repair', label: 'Send for repair', adverse: false, toStatus: 'closed' },
    { id: 'charge', label: 'Charge the borrower', adverse: true, toStatus: 'closed' },
  ],
})

const worker: StaffMember = { id: 'w-1', name: 'Wendeline Sprocketby' }
const other: StaffMember = { id: 'w-2', name: 'Fitzgerald Mumblecrook' }

const reports: ReadonlyArray<QueueRecord> = [
  {
    id: 'r-1',
    title: 'Projector lamp',
    subtitle: 'Reported from the loan desk',
    status: 'new',
    assignee: null,
    receivedAt: '2026-12-02T08:00:00Z',
    fields: { room: 'Attic', kind: 'Cracked' },
    evidence: [],
    history: [],
  },
  {
    id: 'r-2',
    title: 'Tripod leg',
    subtitle: 'Reported at return',
    status: 'closed',
    assignee: other,
    receivedAt: '2026-12-03T08:00:00Z',
    fields: { room: 'Cellar', kind: 'Bent' },
    evidence: [{ id: 'r-2-photo', title: 'Photo', result: 'Attached', detail: 'The lower section is bent.', source: 'Loan desk' }],
    history: [],
  },
]

const source: OpsSource = {
  me: async () => worker,
  staff: async () => [worker, other],
  records: async (queueId) => (queueId === queue.id ? reports : []),
  record: async (queueId, recordId) => (queueId === queue.id ? reports.find((r) => r.id === recordId) : undefined),
}

const at = '2026-12-30T11:00:00Z'
const list = (initial?: Parameters<typeof renderPage>[1]) => renderPage(<QueuePage queue={queue} source={source} />, initial)
const detail = (recordId: string, initial?: Parameters<typeof renderPage>[1]) =>
  renderPage(<RecordPage queue={queue} source={source} recordId={recordId} />, initial)

describe('a second queue, added by configuration only', () => {
  it('is plain data', () => {
    expect(JSON.parse(JSON.stringify(queue))).toEqual(queue)
  })

  it('lists its records with its own columns and its one filter', async () => {
    const html = await list()
    expect(html).toMatch(/<h1[^>]*>Damaged equipment<\/h1>/)
    const headers = [...html.matchAll(/<th scope="col"[^>]*>([^<]*)<\/th>/g)].map((match) => match[1])
    expect(headers).toEqual(['State', 'Item', 'Room', 'Kind of damage'])
    expect(count(html, '<select')).toBe(1)
    expect(html).toContain('>Report state</label>')
    expect(html).toContain('href="/test/damage/report/r-1"')
    expect(html).toContain('Cracked')
    expect(html).toContain('>2 reports<')
  })

  it('filters', async () => {
    const filter = { status: 'new', assignee: 'all' }
    expect(filterRecords(reports, filter).map((r) => r.id)).toEqual(['r-1'])
    const html = await list({ filters: { damage: filter } })
    expect(html).toContain('>1 of 2 reports<')
    expect(html).not.toContain('Tripod leg')
  })

  it('shows a record with no evidence, no AI summary and no decision note', async () => {
    const html = await detail('r-1')
    expect(html).toContain('No evidence yet.')
    expect(html).not.toContain('Scout text')
    expect(html).not.toContain('second reviewer')
    expect(radios(html)).toHaveLength(2)
    // Only one of its decisions needs a reason, so the field isn't marked until one is chosen.
    expect(html).not.toContain('(required)')
    for (const radio of radios(html)) expect(radio).not.toContain('checked')
  })

  it('assigns, notes and decides, and the pages show it', async () => {
    const assigned = assign(reports[0], other, worker, at)
    const noted = addNote(assigned, 'Lamp is in the drawer.', worker, at)
    if (!noted.ok) throw new Error(noted.error)

    const adverse = { decisionId: 'charge', reason: ' ', confirmed: true }
    expect(decide(queue, noted.record, adverse, worker, at)).toEqual({ ok: false, error: 'reason' })
    const decided = decide(queue, noted.record, { ...adverse, reason: 'Dropped while on loan.' }, worker, at)
    if (!decided.ok) throw new Error(decided.error)

    const initial = { records: { 'damage/r-1': decided.record } }
    const html = await detail('r-1', initial)
    expect(html).toContain(`Assigned to ${other.name}`)
    expect(html).toContain('Added a note')
    expect(html).toContain('Recorded a decision: Charge the borrower')
    expect(html).toContain('Reason: Dropped while on loan.')
    expect(await list(initial)).not.toContain('New report</span>')
  })

  it('records a non-adverse decision without a reason when the config asks for none', () => {
    const result = decide(queue, reports[0], { decisionId: 'repair', reason: '', confirmed: false }, worker, at)
    expect(result).toMatchObject({ ok: true, record: { status: 'closed' } })
  })

  it('answers not found for an unknown report', async () => {
    await expect(RecordPage({ queue, source, recordId: 'r-9' })).rejects.toThrow()
  })
})
