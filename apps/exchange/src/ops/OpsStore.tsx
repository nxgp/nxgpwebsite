'use client'

import { createContext, useContext, useState } from 'react'
import type { ReactNode } from 'react'
import { NO_FILTER } from './queue'
import type { QueueFilter, QueueRecord } from './types'

// What changed on Nx Ops pages, held in memory only: it lasts while the person moves between a
// list and its records, and is gone on a reload or any full page load. Nothing is stored or sent.

type Changes = {
  /** Changed records, keyed `${queueId}/${recordId}`. */
  records?: Readonly<Record<string, QueueRecord>>
  /** The filter per queue id. */
  filters?: Readonly<Record<string, QueueFilter>>
}

export type OpsStore = {
  /** The changed version of `base`, or `base` itself. */
  record(queueId: string, base: QueueRecord): QueueRecord
  save(queueId: string, record: QueueRecord): void
  filter(queueId: string): QueueFilter
  setFilter(queueId: string, filter: QueueFilter): void
  /** The record the person was last on, until the list has put focus back on it. */
  lastOpened(queueId: string): string | undefined
  open(queueId: string, recordId: string | undefined): void
}

const Context = createContext<OpsStore | null>(null)

export function OpsStoreProvider({ initial, children }: { initial?: Changes; children: ReactNode }) {
  const [records, setRecords] = useState(initial?.records ?? {})
  const [filters, setFilters] = useState(initial?.filters ?? {})
  const [opened, setOpened] = useState<Readonly<Record<string, string | undefined>>>({})

  const store: OpsStore = {
    record: (queueId, base) => records[`${queueId}/${base.id}`] ?? base,
    save: (queueId, record) => setRecords((all) => ({ ...all, [`${queueId}/${record.id}`]: record })),
    filter: (queueId) => filters[queueId] ?? NO_FILTER,
    setFilter: (queueId, filter) => setFilters((all) => ({ ...all, [queueId]: filter })),
    lastOpened: (queueId) => opened[queueId],
    open: (queueId, recordId) => setOpened((all) => ({ ...all, [queueId]: recordId })),
  }

  return <Context value={store}>{children}</Context>
}

export function useOpsStore(): OpsStore {
  const store = useContext(Context)
  if (!store) throw new Error('useOpsStore needs an OpsStoreProvider above it')
  return store
}
