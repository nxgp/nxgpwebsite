import { describe, expect, it } from 'vitest'
import { ALL, NO_FILTER, UNASSIGNED, countText, defineQueue, filterRecords, statusOf } from './queue'
import type { QueueConfig, QueueRecord } from './types'

const queue: QueueConfig = {
  id: 'parcels',
  label: 'Parcels',
  noun: { one: 'parcel', many: 'parcels' },
  paths: { list: '/p', records: '/p/items' },
  statuses: [
    { id: 'new', label: 'New', tone: 'neutral', canDecide: false },
    { id: 'ready', label: 'Ready', tone: 'warn', canDecide: true },
  ],
  columns: [{ show: 'record', header: 'Parcel' }],
  filters: [],
  summary: [],
  decisions: [{ id: 'return', label: 'Return', adverse: true, toStatus: 'new' }],
}

const ana = { id: 's1', name: 'Ana Wickerby' }
const oto = { id: 's2', name: 'Oto Fennimore' }

function record(id: string, status: string, assignee: QueueRecord['assignee']): QueueRecord {
  return {
    id,
    title: id,
    subtitle: '',
    status,
    assignee,
    receivedAt: '2026-12-01T00:00:00Z',
    fields: {},
    evidence: [],
    history: [],
  }
}

const records = [
  record('a', 'new', ana),
  record('b', 'ready', null),
  record('c', 'ready', ana),
  record('d', 'new', null),
  record('e', 'ready', oto),
]
const ids = (status: string, assignee: string) => filterRecords(records, { status, assignee }).map((r) => r.id)

describe('filterRecords', () => {
  it('keeps everything, in order, with no filter', () => {
    expect(filterRecords(records, NO_FILTER).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('filters by status', () => {
    expect(ids('ready', ALL)).toEqual(['b', 'c', 'e'])
  })

  it('filters by assignee', () => {
    expect(ids(ALL, 's1')).toEqual(['a', 'c'])
    expect(ids(ALL, 's2')).toEqual(['e'])
  })

  it('filters to unassigned records', () => {
    expect(ids(ALL, UNASSIGNED)).toEqual(['b', 'd'])
  })

  it('needs both filters to match', () => {
    expect(ids('ready', 's1')).toEqual(['c'])
    expect(ids('new', UNASSIGNED)).toEqual(['d'])
    expect(ids('new', 's2')).toEqual([])
  })
})

describe('countText', () => {
  it('gives the total alone when nothing is filtered out', () => {
    expect(countText(queue, 8, 8)).toBe('8 parcels')
    expect(countText(queue, 0, 0)).toBe('0 parcels')
  })

  it('gives shown of total when filtered down', () => {
    expect(countText(queue, 3, 8)).toBe('3 of 8 parcels')
    expect(countText(queue, 1, 8)).toBe('1 of 8 parcels')
    expect(countText(queue, 0, 8)).toBe('0 of 8 parcels')
  })

  it('is singular when the total is 1', () => {
    expect(countText(queue, 1, 1)).toBe('1 parcel')
    expect(countText(queue, 0, 1)).toBe('0 of 1 parcel')
  })
})

describe('statusOf', () => {
  it('finds the configured status', () => {
    expect(statusOf(queue, records[1])).toBe(queue.statuses[1])
  })

  it('treats an unknown id as a status nothing can be decided from', () => {
    expect(statusOf(queue, record('z', 'lost', null))).toEqual({
      id: 'lost',
      label: 'Unknown status',
      tone: 'neutral',
      canDecide: false,
    })
  })
})

describe('defineQueue', () => {
  it('returns a sound config as it is', () => {
    expect(defineQueue(queue)).toBe(queue)
  })

  it('refuses a queue with no statuses', () => {
    expect(() => defineQueue({ ...queue, statuses: [], decisions: [] })).toThrow('Queue "parcels": no statuses')
  })

  it('refuses duplicate status ids', () => {
    expect(() => defineQueue({ ...queue, statuses: [...queue.statuses, queue.statuses[0]] })).toThrow(
      'Queue "parcels": duplicate status id "new"',
    )
  })

  it('refuses duplicate decision ids', () => {
    expect(() => defineQueue({ ...queue, decisions: [...queue.decisions, ...queue.decisions] })).toThrow(
      'Queue "parcels": duplicate decision id "return"',
    )
  })

  it('refuses a decision that moves to an unknown status', () => {
    const decisions = [{ ...queue.decisions[0], toStatus: 'gone' }]
    expect(() => defineQueue({ ...queue, decisions })).toThrow(
      'Queue "parcels": decision "return" moves to unknown status "gone"',
    )
  })

  it('refuses the same filter or column twice', () => {
    const filters = [
      { by: 'status', label: 'Status' },
      { by: 'status', label: 'State' },
    ] as const
    expect(() => defineQueue({ ...queue, filters })).toThrow('Queue "parcels": duplicate filter "status"')
    const columns = [
      { show: 'record', header: 'Parcel' },
      { show: 'field', field: 'size', header: 'Size' },
      { show: 'field', field: 'size', header: 'Size again' },
    ] as const
    expect(() => defineQueue({ ...queue, columns })).toThrow('Queue "parcels": duplicate column "field size"')
  })

  it('needs exactly one record column', () => {
    expect(() => defineQueue({ ...queue, columns: [{ show: 'status', header: 'Status' }] })).toThrow(
      'Queue "parcels": needs exactly one record column, found 0',
    )
    expect(() => defineQueue({ ...queue, columns: [...queue.columns, ...queue.columns] })).toThrow(
      'Queue "parcels": needs exactly one record column, found 2',
    )
  })
})
