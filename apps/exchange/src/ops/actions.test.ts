// `describe` is also the name of an action helper, so vitest's is renamed.
import { describe as group, expect, it } from 'vitest'
import { addNote, assign, decide, decisionOf, describe, notesOf } from './actions'
import type { QueueConfig, QueueRecord } from './types'

const queue: QueueConfig = {
  id: 'parcels',
  label: 'Parcels',
  noun: { one: 'parcel', many: 'parcels' },
  paths: { list: '/p', records: '/p/items' },
  statuses: [
    { id: 'new', label: 'New', tone: 'neutral', canDecide: false },
    { id: 'ready', label: 'Ready', tone: 'warn', canDecide: true },
    { id: 'done', label: 'Done', tone: 'info', canDecide: false },
    // Still decidable, to show that one decision is the limit whatever the status allows.
    { id: 'again', label: 'Again', tone: 'info', canDecide: true },
  ],
  columns: [{ show: 'record', header: 'Parcel' }],
  filters: [],
  summary: [],
  decisions: [
    { id: 'keep', label: 'Keep', adverse: false, toStatus: 'done' },
    { id: 'hold', label: 'Hold', adverse: false, reasonRequired: true, toStatus: 'again' },
    // No reasonRequired: an adverse decision needs one anyway.
    { id: 'return', label: 'Return', adverse: true, toStatus: 'done' },
    { id: 'discard', label: 'Discard', adverse: true, reasonRequired: false, toStatus: 'done' },
  ],
}

const me = { id: 's1', name: 'Ana Wickerby' }
const oto = { id: 's2', name: 'Oto Fennimore' }
const at = '2026-12-20T14:05:00Z'

// Frozen all the way down, so any mutation throws.
const base: QueueRecord = Object.freeze({
  id: 'p-1',
  title: 'Parcel 1',
  subtitle: '',
  status: 'ready',
  assignee: null,
  receivedAt: '2026-12-01T00:00:00Z',
  fields: Object.freeze({}),
  evidence: Object.freeze([]),
  history: Object.freeze([]),
})

const run = (record: QueueRecord, decisionId: string | undefined, reason: string, confirmed: boolean) =>
  decide(queue, record, { decisionId, reason, confirmed }, me, at)

function ok<T>(result: { ok: true; record: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`refused: ${result.error}`)
  return result.record
}

group('assign', () => {
  it('records who assigned whom, and when', () => {
    const next = assign(base, oto, me, at)
    expect(next.assignee).toEqual(oto)
    expect(next.history).toEqual([{ id: 'p-1-h1', at, by: me, action: { type: 'assigned', to: oto, from: null } }])
    expect(describe(next.history[0])).toBe('Assigned to Oto Fennimore')
  })

  it('records a reassignment with the previous assignee', () => {
    const later = '2026-12-21T09:00:00Z'
    const next = assign(assign(base, oto, me, at), me, oto, later)
    expect(next.history[1]).toEqual({
      id: 'p-1-h2',
      at: later,
      by: oto,
      action: { type: 'assigned', to: me, from: oto },
    })
    expect(describe(next.history[1])).toBe('Reassigned from Oto Fennimore to Ana Wickerby')
  })

  it('records an unassignment', () => {
    const next = assign(assign(base, oto, me, at), null, me, at)
    expect(next.assignee).toBeNull()
    expect(next.history[1]).toEqual({ id: 'p-1-h2', at, by: me, action: { type: 'unassigned', from: oto } })
    expect(describe(next.history[1])).toBe('Unassigned from Oto Fennimore')
  })

  it('does nothing when the assignee stays the same', () => {
    expect(assign(base, null, me, at)).toBe(base)
    const assigned = assign(base, oto, me, at)
    expect(assign(assigned, { ...oto }, me, at)).toBe(assigned)
  })

  it('leaves the record it was given unchanged', () => {
    assign(base, oto, me, at)
    expect(base.assignee).toBeNull()
    expect(base.history).toEqual([])
  })
})

group('addNote', () => {
  it('records the trimmed note, who wrote it and when', () => {
    const next = ok(addNote(base, '  Box is dented.  ', me, at))
    expect(next.history).toEqual([{ id: 'p-1-h1', at, by: me, action: { type: 'note', text: 'Box is dented.' } }])
    expect(describe(next.history[0])).toBe('Added a note')
    expect(notesOf(next)).toEqual(next.history)
    expect(base.history).toEqual([])
  })

  it('refuses an empty or blank note', () => {
    expect(addNote(base, '', me, at)).toEqual({ ok: false, error: 'empty' })
    expect(addNote(base, ' \n\t ', me, at)).toEqual({ ok: false, error: 'empty' })
  })

  it('keeps notes apart from other history', () => {
    const next = ok(addNote(assign(base, oto, me, at), 'One', me, at))
    expect(notesOf(next).map((n) => n.action.text)).toEqual(['One'])
  })
})

group('decide', () => {
  it('records the decision, who made it and when, and moves the status', () => {
    const next = ok(run(base, 'return', '  Wrong address.  ', true))
    expect(next.status).toBe('done')
    expect(next.history).toEqual([
      {
        id: 'p-1-h1',
        at,
        by: me,
        action: { type: 'decision', decisionId: 'return', label: 'Return', adverse: true, reason: 'Wrong address.' },
      },
    ])
    expect(describe(next.history[0])).toBe('Recorded a decision: Return')
    expect(decisionOf(next)).toBe(next.history[0])
    expect(base.status).toBe('ready')
    expect(base.history).toEqual([])
  })

  it('records a non-adverse decision without a reason or a confirm when the config asks for neither', () => {
    const next = ok(run(base, 'keep', '', false))
    expect(next.status).toBe('done')
    expect(decisionOf(next)?.action).toEqual({
      type: 'decision',
      decisionId: 'keep',
      label: 'Keep',
      adverse: false,
      reason: '',
    })
  })

  it('has no decision before one is recorded', () => {
    expect(decisionOf(base)).toBeUndefined()
  })

  it.each(['return', 'discard'])('refuses the adverse decision "%s" without a reason, even confirmed', (id) => {
    expect(run(base, id, '', true)).toEqual({ ok: false, error: 'reason' })
    expect(run(base, id, '  \n ', true)).toEqual({ ok: false, error: 'reason' })
  })

  it('refuses a blank reason where the config asks for one', () => {
    expect(run(base, 'hold', '   ', true)).toEqual({ ok: false, error: 'reason' })
    expect(ok(run(base, 'hold', 'Waiting on a label.', false)).status).toBe('again')
  })

  it.each(['return', 'discard'])('needs a confirm for the adverse decision "%s"', (id) => {
    expect(run(base, id, 'Wrong address.', false)).toEqual({ ok: false, error: 'confirm' })
  })

  it('asks for a choice when none or an unknown one is given', () => {
    expect(run(base, undefined, 'x', true)).toEqual({ ok: false, error: 'choose' })
    expect(run(base, '', 'x', true)).toEqual({ ok: false, error: 'choose' })
    expect(run(base, 'burn', 'x', true)).toEqual({ ok: false, error: 'choose' })
  })

  it.each(['new', 'done', 'missing'])('is closed while the status is "%s"', (status) => {
    expect(run({ ...base, status }, 'keep', '', false)).toEqual({ ok: false, error: 'closed' })
  })

  it('allows one decision only, even if the status can still be decided from', () => {
    const held = ok(run(base, 'hold', 'Waiting on a label.', false))
    expect(run(held, 'keep', '', false)).toEqual({ ok: false, error: 'closed' })
  })
})
