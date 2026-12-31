'use client'

import { useState } from 'react'
import { addNote, assign, decide, describe } from './actions'
import { useOpsStore } from './OpsStore'
import { RecordDetail } from './RecordDetail'
import type { Message } from './RecordDetail'
import type { QueueConfig, QueueRecord, StaffMember } from './types'

type Props = {
  queue: QueueConfig
  record: QueueRecord
  me: StaffMember
  staff: ReadonlyArray<StaffMember>
}

/** Applies what the person does to the record in the store, and says what happened. */
export function RecordView({ queue, record: base, me, staff }: Props) {
  const store = useOpsStore()
  const [message, setMessage] = useState<Message>()
  const record = store.record(queue.id, base)
  const now = () => new Date().toISOString()

  const say = (text: string) => setMessage((last) => ({ text, count: (last?.count ?? 0) + 1 }))
  const save = (next: QueueRecord, done: string) => {
    store.save(queue.id, next)
    say(done)
  }

  return (
    <RecordDetail
      queue={queue}
      record={record}
      me={me}
      staff={staff}
      message={message}
      onAssign={(to) => {
        const next = assign(record, to, me, now())
        if (next === record) say('No change.')
        else save(next, `${describe(next.history[next.history.length - 1])}.`)
      }}
      onNote={(text) => {
        const result = addNote(record, text, me, now())
        if (result.ok) save(result.record, 'Note added.')
        else setMessage(undefined)
        return result.ok
      }}
      onDecide={(input) => {
        const result = decide(queue, record, input, me, now())
        if (!result.ok) {
          setMessage(undefined)
          return result.error
        }
        save(result.record, 'Decision recorded.')
        return undefined
      }}
    />
  )
}
