'use client'

import { Button } from '@nxgp/ui/basic/Button'
import { Field } from '@nxgp/ui/basic/Field'
import { StatusPill } from '@nxgp/ui/basic/StatusPill'
import { useEffect, useId, useRef, useState } from 'react'
import { decisionOf, needsReason } from './actions'
import { DecisionConfirm } from './DecisionConfirm'
import { formatDateTime } from './format'
import { statusOf } from './queue'
import { sectionHeading } from './styles'
import type { QueueConfig, QueueRecord, StaffMember } from './types'

/** Records a decision, or says what is still missing. */
export type OnDecide = (input: {
  decisionId: string | undefined
  reason: string
  confirmed: boolean
}) => 'closed' | 'choose' | 'reason' | 'confirm' | undefined

type Props = { queue: QueueConfig; record: QueueRecord; me: StaffMember; onDecide: OnDecide }

/** A person's decision. Nothing is preselected and nothing is suggested. */
export function DecisionPanel({ queue, record, me, onDecide }: Props) {
  const id = useId()
  const errorId = `${id}-choose`
  const ref = useRef<HTMLElement>(null)
  // Set only by what the person does, when the thing to focus isn't on the page yet.
  const focusNext = useRef<'[data-confirm]' | '[data-recorded]' | 'input:checked' | null>(null)
  const [choice, setChoice] = useState<string>()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<'choose' | 'reason'>()
  const [confirming, setConfirming] = useState(false)

  const recorded = decisionOf(record)
  const status = statusOf(queue, record)
  const decision = queue.decisions.find((d) => d.id === choice)
  // Before a choice, only when every decision needs one.
  const reasonRequired = decision ? needsReason(decision) : queue.decisions.every(needsReason)

  useEffect(() => {
    if (!focusNext.current) return
    const target = ref.current?.querySelector<HTMLElement>(focusNext.current)
    if (!target) return
    focusNext.current = null
    target.focus()
  })

  const submit = (confirmed: boolean) => {
    const result = onDecide({ decisionId: choice, reason, confirmed })
    if (result === 'choose') {
      setError('choose')
      ref.current?.querySelector('input')?.focus()
    } else if (result === 'reason') {
      setError('reason')
      ref.current?.querySelector('textarea')?.focus()
    } else if (result === 'confirm') {
      focusNext.current = '[data-confirm]'
      setConfirming(true)
    } else if (result === undefined) {
      focusNext.current = '[data-recorded]'
      setConfirming(false)
    }
  }

  const note = queue.decisionNote ? <p className="m-0 text-app-small text-ink-soft">{queue.decisionNote}</p> : null
  const recordedAs = <p className="m-0 text-app-caption text-ink-soft">Will be recorded as {me.name}</p>

  let body
  if (recorded) {
    body = (
      <div
        data-recorded
        role="group"
        aria-label="Recorded decision"
        tabIndex={-1}
        className="focus-ring flex flex-col items-start gap-2 border border-line bg-surface p-4"
      >
        <StatusPill status={status.tone}>{status.label}</StatusPill>
        <p className="m-0 text-app-small font-medium text-navy">Decision: {recorded.action.label}</p>
        <p className="m-0 text-app-caption text-ink-soft">
          {recorded.by.name}, <time dateTime={recorded.at}>{formatDateTime(recorded.at)}</time>
        </p>
        {recorded.action.reason ? (
          <p className="m-0 text-app-small break-words whitespace-pre-wrap text-ink">Reason: {recorded.action.reason}</p>
        ) : null}
        {note}
      </div>
    )
  } else if (!status.canDecide) {
    body = (
      <p className="m-0 text-app-small text-ink-soft">
        A decision can&apos;t be recorded while the status is {status.label}.
      </p>
    )
  } else if (confirming && decision) {
    body = (
      <div
        data-confirm
        role="group"
        aria-label="Confirm this decision"
        tabIndex={-1}
        className="focus-ring flex flex-col gap-2"
      >
        <DecisionConfirm
          record={record}
          decision={decision}
          reason={reason}
          onConfirm={() => submit(true)}
          onBack={() => {
            focusNext.current = 'input:checked'
            setConfirming(false)
          }}
        />
        {note}
        {recordedAs}
      </div>
    )
  } else {
    body = (
      <form
        noValidate
        className="flex flex-col items-start gap-3 border border-line bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit(false)
        }}
      >
        <fieldset
          className="m-0 flex flex-col border-0 p-0"
          aria-describedby={error === 'choose' ? errorId : undefined}
        >
          <legend className="p-0 text-app-caption text-ink-soft">Your decision</legend>
          {queue.decisions.map((option) => (
            <label key={option.id} className="flex min-h-touch items-center gap-2 text-app-small text-ink">
              <input
                type="radio"
                name={id}
                value={option.id}
                checked={choice === option.id}
                aria-describedby={error === 'choose' ? errorId : undefined}
                className="focus-ring size-4 accent-accent"
                onChange={() => {
                  setChoice(option.id)
                  setError(undefined)
                }}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
        {error === 'choose' ? (
          <p id={errorId} role="alert" className="m-0 text-app-caption text-status-danger">
            Choose a decision.
          </p>
        ) : null}
        <Field
          multiline
          label="Reason"
          required={reasonRequired}
          help="Write it yourself, from the evidence on this record."
          className="self-stretch"
          maxLength={2000}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value)
            setError((current) => (current === 'reason' ? undefined : current))
          }}
          error={error === 'reason' ? 'Write a reason for this decision.' : undefined}
          announceError
        />
        {note}
        {recordedAs}
        <Button type="submit">Record decision</Button>
      </form>
    )
  }

  return (
    <section ref={ref} className="flex flex-col gap-3">
      <h2 className={sectionHeading}>Decision</h2>
      {body}
    </section>
  )
}
