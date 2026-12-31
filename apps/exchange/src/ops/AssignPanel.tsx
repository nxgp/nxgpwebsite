'use client'

import { Button } from '@nxgp/ui/basic/Button'
import { useId, useState } from 'react'
import { sectionHeading, select } from './styles'
import type { QueueRecord, StaffMember } from './types'

type Props = {
  record: QueueRecord
  staff: ReadonlyArray<StaffMember>
  onAssign: (to: StaffMember | null) => void
}

/** A select and a button, so arrowing through the options writes no history. */
export function AssignPanel({ record, staff, onAssign }: Props) {
  const id = useId()
  const { assignee } = record
  const [choice, setChoice] = useState(assignee?.id ?? '')
  // Someone who has left the staff list still shows, so Update can't unassign them by accident.
  const people = !assignee || staff.some((member) => member.id === assignee.id) ? staff : [assignee, ...staff]
  return (
    <section className="flex flex-col gap-3">
      <h2 className={sectionHeading}>Assignment</h2>
      <form
        className="flex flex-col items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          onAssign(people.find((member) => member.id === choice) ?? null)
        }}
      >
        <label htmlFor={id} className="text-app-caption text-ink-soft">
          Assigned to
        </label>
        <select id={id} className={select} value={choice} onChange={(event) => setChoice(event.target.value)}>
          <option value="">Unassigned</option>
          {people.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
        <Button type="submit" variant="secondary">
          Update
        </Button>
      </form>
    </section>
  )
}
