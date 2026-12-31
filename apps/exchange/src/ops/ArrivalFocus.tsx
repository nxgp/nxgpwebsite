'use client'

import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useOpsStore } from './OpsStore'

/**
 * Wraps a record's heading. Opened from the list, it takes focus, so a keyboard user starts at
 * the record. A first page load is left alone. Either way it notes the record, so the list can
 * put focus back on it.
 */
export function ArrivalFocus({
  queueId,
  recordId,
  children,
}: {
  queueId: string
  recordId: string
  children: ReactNode
}) {
  const store = useOpsStore()
  const ref = useRef<HTMLDivElement>(null)
  const fromList = store.lastOpened(queueId) === recordId

  useEffect(() => {
    if (fromList) ref.current?.focus()
    store.open(queueId, recordId)
    // Only on arrival: later changes on the record must not move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueId, recordId])

  return (
    <div ref={ref} tabIndex={-1} className="focus-ring">
      {children}
    </div>
  )
}
