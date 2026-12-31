'use client'

import { Button } from '@nxgp/ui/basic/Button'
import { Field } from '@nxgp/ui/basic/Field'
import { useRef, useState } from 'react'
import { notesOf } from './actions'
import { formatDateTime } from './format'
import { sectionHeading } from './styles'
import type { QueueRecord } from './types'

export function NotesPanel({ record, onNote }: { record: QueueRecord; onNote: (text: string) => boolean }) {
  const formRef = useRef<HTMLFormElement>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState(false)
  const notes = notesOf(record)

  return (
    <section className="flex flex-col gap-3">
      <h2 className={sectionHeading}>Notes</h2>
      {notes.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {notes.map((note) => (
            <li key={note.id} className="border-b border-line pb-3">
              <p className="m-0 text-app-small break-words whitespace-pre-wrap text-ink">{note.action.text}</p>
              <p className="m-0 text-app-caption text-ink-soft">
                {note.by.name}, <time dateTime={note.at}>{formatDateTime(note.at)}</time>
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        ref={formRef}
        noValidate
        className="flex flex-col items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (onNote(text)) {
            setText('')
            setError(false)
          } else {
            setError(true)
            formRef.current?.querySelector('textarea')?.focus()
          }
        }}
      >
        <Field
          multiline
          label="Add a note"
          className="self-stretch"
          maxLength={2000}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setError(false)
          }}
          error={error ? 'Write a note first.' : undefined}
          announceError
        />
        <Button type="submit" variant="secondary">
          Add note
        </Button>
      </form>
    </section>
  )
}
