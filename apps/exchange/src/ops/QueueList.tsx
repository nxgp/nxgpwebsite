'use client'

import { Button } from '@nxgp/ui/basic/Button'
import { StatusPill } from '@nxgp/ui/basic/StatusPill'
import { Table } from '@nxgp/ui/layout/Table'
import type { TableColumn } from '@nxgp/ui/layout/Table'
import { EmptyState } from '@nxgp/ui/states/EmptyState'
import Link from 'next/link'
import { useEffect, useId, useRef } from 'react'
import { formatDate } from './format'
import { useOpsStore } from './OpsStore'
import { ALL, NO_FILTER, UNASSIGNED, countText, filterRecords, statusOf } from './queue'
import { select } from './styles'
import type { QueueColumn, QueueConfig, QueueRecord, StaffMember } from './types'

type Props = {
  queue: QueueConfig
  records: ReadonlyArray<QueueRecord>
  staff: ReadonlyArray<StaffMember>
}

function tableColumn(queue: QueueConfig, column: QueueColumn, onOpen: (id: string) => void): TableColumn<QueueRecord> {
  const { header } = column
  switch (column.show) {
    case 'record':
      return {
        key: 'record',
        header,
        rowHeader: true,
        render: (row) => (
          <Link
            href={`${queue.paths.records}/${row.id}`}
            data-record={row.id}
            onClick={() => onOpen(row.id)}
            className="focus-ring inline-flex min-h-touch items-center font-medium text-accent underline underline-offset-4 hover:text-navy"
          >
            {row.title}
          </Link>
        ),
      }
    case 'status':
      return {
        key: 'status',
        header,
        render: (row) => {
          const status = statusOf(queue, row)
          return <StatusPill status={status.tone}>{status.label}</StatusPill>
        },
      }
    case 'assignee':
      return { key: 'assignee', header, render: (row) => row.assignee?.name ?? 'Unassigned' }
    case 'received':
      return { key: 'received', header, render: (row) => formatDate(row.receivedAt) }
    case 'field':
      return { key: `field:${column.field}`, header, render: (row) => row.fields[column.field] ?? '' }
  }
}

export function QueueList({ queue, records: base, staff }: Props) {
  const store = useOpsStore()
  const id = useId()
  const filtersRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  const records = base.map((record) => store.record(queue.id, record))
  const filter = store.filter(queue.id)
  const shown = filterRecords(records, filter)

  // Back from a record: put focus on its link. `returnTo` is unset on a first load, so
  // nothing takes focus then.
  const returnTo = store.lastOpened(queue.id)
  useEffect(() => {
    const results = resultsRef.current
    if (!returnTo || !results) return
    const link = Array.from(results.querySelectorAll<HTMLElement>('[data-record]')).find(
      (element) => element.dataset.record === returnTo,
    )
    ;(link ?? results).focus()
    store.open(queue.id, undefined)
    // Only on arrival: later changes to the list must not move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (records.length === 0) {
    return (
      <EmptyState title={`No ${queue.noun.many} waiting`} headingLevel={2}>
        New {queue.noun.many} appear here.
      </EmptyState>
    )
  }

  const options = {
    status: queue.statuses.map((status) => ({ value: status.id, label: status.label })),
    assignee: [{ value: UNASSIGNED, label: 'Unassigned' }, ...staff.map((s) => ({ value: s.id, label: s.name }))],
  }

  const clear = () => {
    store.setFilter(queue.id, NO_FILTER)
    // The button leaves the page with the empty state, so focus moves to the first filter.
    filtersRef.current?.querySelector('select')?.focus()
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {queue.filters.length > 0 ? (
        <div ref={filtersRef} className="flex flex-wrap gap-4">
          {queue.filters.map(({ by, label }) => (
            <div key={by} className="flex w-full flex-col gap-1.5 sm:w-60">
              <label htmlFor={`${id}-${by}`} className="text-app-caption text-ink-soft">
                {label}
              </label>
              <select
                id={`${id}-${by}`}
                className={select}
                value={filter[by]}
                onChange={(event) => store.setFilter(queue.id, { ...filter, [by]: event.target.value })}
              >
                <option value={ALL}>All</option>
                {options[by].map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      ) : null}
      <p role="status" className="m-0 text-app-small text-ink-soft">
        {/* Keyed by the filter, so a new result with the same count is still announced. */}
        <span key={`${filter.status}/${filter.assignee}`}>{countText(queue, shown.length, records.length)}</span>
      </p>
      <div ref={resultsRef} tabIndex={-1} className="focus-ring min-w-0">
        {shown.length === 0 ? (
          <EmptyState
            title={`No ${queue.noun.many} match these filters`}
            headingLevel={2}
            primaryAction={
              <Button variant="secondary" onClick={clear}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <Table
            caption={`${queue.label} queue`}
            captionHidden
            columns={queue.columns.map((column) =>
              tableColumn(queue, column, (recordId) => store.open(queue.id, recordId)),
            )}
            rows={shown}
            getRowKey={(row) => row.id}
          />
        )}
      </div>
    </div>
  )
}
