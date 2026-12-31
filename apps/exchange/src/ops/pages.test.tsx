import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import NotFound from '../app/shells/ops/vetting/[record]/not-found'
import { count } from '../shells/testing'
import { addNote, assign, decide } from './actions'
import { DecisionConfirm } from './DecisionConfirm'
import { QueuePage, parseQueueState } from './QueuePage'
import { RecordPage } from './RecordPage'
import { sampleMe, sampleStaff, vettingRecords } from './sample/data'
import { sampleSource } from './sample/source'
import { vettingQueue } from './sample/vetting'
import { radios, renderPage } from './testing'
import type { QueueRecord } from './types'

const notice = 'Sample data. These people and records are invented.'
const resets = 'They reset when you reload the page or use any link in the Nx Ops menu, including Vetting and Nx Exchange.'
const notFinal = 'isn&#x27;t final: a second reviewer has to agree, and that step isn&#x27;t built yet.'

const list = (state?: 'empty' | 'loading' | 'error', initial?: Parameters<typeof renderPage>[1]) =>
  renderPage(<QueuePage queue={vettingQueue} source={sampleSource} state={state} />, initial)
const detail = (recordId: string, initial?: Parameters<typeof renderPage>[1]) =>
  renderPage(<RecordPage queue={vettingQueue} source={sampleSource} recordId={recordId} />, initial)

const awaiting = vettingRecords[0]
const at = '2026-12-30T10:00:00Z'

/** A record after being reassigned, noted and decided, as the store would hold it. */
function worked(): QueueRecord {
  const assigned = assign(awaiting, sampleStaff[2], sampleMe, at)
  const noted = addNote(assigned, 'Read the README.', sampleMe, at)
  if (!noted.ok) throw new Error(noted.error)
  const input = { decisionId: 'decline', reason: 'The evidence has a gap.', confirmed: true }
  const decided = decide(vettingQueue, noted.record, input, sampleMe, at)
  if (!decided.ok) throw new Error(decided.error)
  return decided.record
}

describe('the list page', () => {
  it('lists every record, linked under the basePath-free records path, with the count', async () => {
    const html = await list()
    expect(html).toMatch(/<h1[^>]*>Vetting<\/h1>/)
    for (const record of vettingRecords) {
      expect(html).toContain(`href="/shells/ops/vetting/${record.id}"`)
      expect(html).toContain(record.title)
    }
    expect(html).toMatch(/role="status"[^>]*><span>8 applications</)
    expect(count(html, '<select')).toBe(2)
    expect(html).not.toContain('autofocus')
  })

  it('shows only matching records for the stored filter', async () => {
    const html = await list(undefined, { filters: { vetting: { status: 'in-progress', assignee: 'unassigned' } } })
    const matching = vettingRecords.filter((r) => r.status === 'in-progress' && r.assignee === null)
    expect(matching.length).toBeGreaterThan(0)
    expect(count(html, 'data-record="')).toBe(matching.length)
    expect(html).toContain(`>${matching.length} of 8 applications<`)
  })

  it('shows a record as the person changed it', async () => {
    const html = await list(undefined, {
      records: { [`vetting/${awaiting.id}`]: worked() },
      filters: { vetting: { status: 'first-decision', assignee: 'all' } },
    })
    expect(html).toContain('First decision recorded</span>')
    expect(html).toContain(sampleStaff[2].name)
    expect(html).toContain('>1 of 8 applications<')
  })

  it('says when no record matches, and offers to clear the filters', async () => {
    const html = await list(undefined, { filters: { vetting: { status: 'first-decision', assignee: 'all' } } })
    expect(html).toContain('No applications match these filters')
    expect(html).toContain('Clear filters')
    expect(html).not.toContain('<table')
  })

  it('has an empty state without filters', async () => {
    const html = await list('empty')
    expect(html).toContain('No applications waiting')
    expect(html).toContain('New applications appear here.')
    expect(html).not.toContain('<select')
  })

  it('has loading and error states', async () => {
    // The skeleton's "Loading applications" is announced after mount, so the server HTML has the bars only.
    const loading = await list('loading')
    expect(loading).toContain('animate-pulse')
    expect(loading).not.toContain('data-record')
    const error = await list('error')
    expect(error).toContain('This page didn&#x27;t load')
    expect(error).toMatch(/href="\/shells\/ops"[^>]*>Try again</)
  })

  it.each([undefined, 'empty', 'loading', 'error'] as const)('keeps the sample notice in the %s state', async (state) => {
    const html = await list(state)
    expect(html).toContain(notice)
    expect(html).toContain(resets)
  })

  it('links the preview states and marks the current one', async () => {
    const html = await list('empty')
    expect(html).toContain('aria-label="Preview states"')
    expect(html).toMatch(/aria-current="true"[^>]*href="\/shells\/ops\?state=empty"/)
    expect(count(html, 'aria-current="true"')).toBe(1)
  })

  it('reads ?state= and ignores anything else', () => {
    expect(parseQueueState('error')).toBe('error')
    expect(parseQueueState(['loading', 'error'])).toBe('loading')
    expect(parseQueueState('nope')).toBeUndefined()
    expect(parseQueueState(undefined)).toBeUndefined()
  })
})

describe('a record page', () => {
  it('shows the summary, evidence, labelled AI text, notes and history', async () => {
    const html = await detail(awaiting.id)
    expect(html).toMatch(new RegExp(`<h1[^>]*>${awaiting.title}</h1>`))
    expect(html).toMatch(/href="\/shells\/ops"[^>]*>Back to Vetting</)
    expect(html).toContain(notice)
    for (const value of Object.values(awaiting.fields)) expect(html).toContain(value)
    for (const item of awaiting.evidence) expect(html).toContain(item.title)
    expect(html).toContain('Evidence summary · sample Scout text · not a decision')
    expect(html).toContain('No AI was used.')
    expect(html).toContain('Interview notes are attached to the evidence.')
    expect(html).toContain(`Assigned to ${sampleMe.name}`)
  })

  it('preselects no decision and says the decision is not final', async () => {
    const html = await detail(awaiting.id)
    expect(radios(html)).toHaveLength(vettingQueue.decisions.length)
    for (const radio of radios(html)) expect(radio).not.toContain('checked')
    for (const decision of vettingQueue.decisions) expect(html).toContain(`${decision.label}</label>`)
    expect(html).toContain(notFinal)
    expect(html).toContain(`Will be recorded as ${sampleMe.name}`)
    expect(html).toContain('>Record decision</button>')
    expect(html).toMatch(/>Reason<span aria-hidden="true"> \(required\)<\/span>/)
  })

  it('keeps an assignee who is no longer on the staff list selected', async () => {
    const former = { id: 'staff-0', name: 'Orsolya Wickerstaff' }
    const html = await detail(awaiting.id, { records: { [`vetting/${awaiting.id}`]: { ...awaiting, assignee: former } } })
    expect(html).toContain(`<option value="staff-0" selected="">${former.name}</option>`)
  })

  it('offers no decision form while the status does not allow one', async () => {
    const record = vettingRecords.find((r) => r.status === 'in-progress')!
    const html = await detail(record.id)
    expect(html).toContain('A decision can&#x27;t be recorded while the status is In progress.')
    expect(radios(html)).toHaveLength(0)
    expect(html).not.toContain('Record decision')
    expect(html).not.toContain('Evidence summary')
  })

  it('shows the assignment, the note and the decision in the history, newest first', async () => {
    const record = worked()
    const html = await detail(awaiting.id, { records: { [`vetting/${awaiting.id}`]: record } })
    const history = html.slice(html.indexOf('>History</h2>'))
    const reassigned = history.indexOf(`Reassigned from ${sampleMe.name} to ${sampleStaff[2].name}`)
    const noted = history.indexOf('Added a note')
    const decided = history.indexOf('Recorded a decision: Decline')
    expect(decided).toBeGreaterThan(-1)
    expect(noted).toBeGreaterThan(decided)
    expect(reassigned).toBeGreaterThan(noted)
    expect(history).toContain('Reason: The evidence has a gap.')
    expect(history).toContain(`<time dateTime="${at}">Dec 30, 2026, 10:00 AM UTC</time>`)
    expect(html).toContain('Read the README.')
    expect(html).toContain('Decision: Decline')
    expect(html).toContain(notFinal)
    expect(radios(html)).toHaveLength(0)
  })

  it('answers not found for an unknown record', async () => {
    await expect(RecordPage({ queue: vettingQueue, source: sampleSource, recordId: 'nope' })).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
  })
})

describe('the not-found page', () => {
  it('has a heading, says the record is not available and links back to the list', () => {
    const html = renderToStaticMarkup(<NotFound />)
    expect(html).toMatch(/<h1[^>]*>Vetting<\/h1>/)
    expect(html).toContain('This record isn&#x27;t available')
    expect(html).toMatch(/href="\/shells\/ops"[^>]*>Back to Vetting</)
  })
})

describe('the confirm step', () => {
  it('names the record, the decision and the reason, with a way back', () => {
    const decline = vettingQueue.decisions.find((d) => d.adverse)!
    const html = renderToStaticMarkup(
      <DecisionConfirm
        record={awaiting}
        decision={decline}
        reason="  The evidence has a gap.  "
        onConfirm={() => {}}
        onBack={() => {}}
      />,
    )
    expect(html).toContain('Confirm this decision')
    expect(html).toContain(`${awaiting.title}: Decline`)
    expect(html).toContain('Reason: The evidence has a gap.</p>')
    expect(html).toContain('>Confirm: Decline</button>')
    expect(html).toContain('>Go back and edit</button>')
  })
})
