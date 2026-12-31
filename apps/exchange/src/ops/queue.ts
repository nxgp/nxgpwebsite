// Pure queue logic: checking a config, filtering and counting.
import type { QueueConfig, QueueFilter, QueueRecord, QueueStatus } from './types'

export const ALL = 'all'
export const UNASSIGNED = 'unassigned'
export const NO_FILTER: QueueFilter = { status: ALL, assignee: ALL }

function firstRepeat(ids: ReadonlyArray<string>): string | undefined {
  return ids.find((id, i) => ids.indexOf(id) !== i)
}

/** Returns the config, or throws on a mistake that would otherwise only show up on screen. */
export function defineQueue(config: QueueConfig): QueueConfig {
  const fail = (problem: string): never => {
    throw new Error(`Queue "${config.id}": ${problem}`)
  }
  if (config.statuses.length === 0) fail('no statuses')

  const status = firstRepeat(config.statuses.map((s) => s.id))
  if (status !== undefined) fail(`duplicate status id "${status}"`)
  const decision = firstRepeat(config.decisions.map((d) => d.id))
  if (decision !== undefined) fail(`duplicate decision id "${decision}"`)

  for (const d of config.decisions) {
    if (!config.statuses.some((s) => s.id === d.toStatus)) {
      fail(`decision "${d.id}" moves to unknown status "${d.toStatus}"`)
    }
  }

  const filter = firstRepeat(config.filters.map((f) => f.by))
  if (filter !== undefined) fail(`duplicate filter "${filter}"`)

  const links = config.columns.filter((c) => c.show === 'record').length
  if (links !== 1) fail(`needs exactly one record column, found ${links}`)
  const column = firstRepeat(config.columns.map((c) => (c.show === 'field' ? `field ${c.field}` : c.show)))
  if (column !== undefined) fail(`duplicate column "${column}"`)

  return config
}

/** Records matching both filters, in the order given. */
export function filterRecords(records: ReadonlyArray<QueueRecord>, filter: QueueFilter): ReadonlyArray<QueueRecord> {
  return records.filter((record) => {
    if (filter.status !== ALL && record.status !== filter.status) return false
    if (filter.assignee === ALL) return true
    if (filter.assignee === UNASSIGNED) return record.assignee === null
    return record.assignee?.id === filter.assignee
  })
}

/** "3 of 8 applications" when filtered down, else "8 applications". The noun follows the total. */
export function countText(queue: QueueConfig, shown: number, total: number): string {
  const noun = total === 1 ? queue.noun.one : queue.noun.many
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`
}

/** The record's status. An unknown id can't be decided from. */
export function statusOf(queue: QueueConfig, record: QueueRecord): QueueStatus {
  return (
    queue.statuses.find((s) => s.id === record.status) ?? {
      id: record.status,
      label: 'Unknown status',
      tone: 'neutral',
      canDecide: false,
    }
  )
}
