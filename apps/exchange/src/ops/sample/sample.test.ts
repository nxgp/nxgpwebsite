import { describe, expect, it } from 'vitest'
import { decisionOf } from '../actions'
import { statusOf } from '../queue'
import { sampleMe, sampleStaff, vettingRecords } from './data'
import { sampleSource } from './source'
import { vettingQueue } from './vetting'

const staffIds = sampleStaff.map((s) => s.id)
const statusIds = vettingQueue.statuses.map((s) => s.id)
const awaiting = vettingRecords.filter((r) => r.status === 'awaiting-decision')
const unique = (values: ReadonlyArray<string>) => new Set(values).size === values.length
const stages = ['Identity check', 'Skills screen', 'Build challenge', 'Live interview']

describe('vetting queue config', () => {
  it('is plain data', () => {
    expect(JSON.parse(JSON.stringify(vettingQueue))).toEqual(vettingQueue)
  })

  it('asks for a reason on every decision, and only Decline is adverse', () => {
    expect(vettingQueue.decisions.map((d) => [d.id, d.adverse, d.reasonRequired])).toEqual([
      ['certify', false, true],
      ['more-evidence', false, true],
      ['decline', true, true],
    ])
  })

  it("says a recorded decision isn't final and nothing is sent", () => {
    expect(vettingQueue.decisionNote).toContain("It isn't final")
    expect(vettingQueue.decisionNote).toContain('Nothing is sent to the applicant.')
  })
})

describe('sample data', () => {
  it('has four staff, one of them me, and eight applications', () => {
    expect(sampleStaff).toHaveLength(4)
    expect(sampleStaff).toContain(sampleMe)
    expect(vettingRecords).toHaveLength(8)
  })

  it('uses unique ids', () => {
    expect(unique(staffIds)).toBe(true)
    expect(unique(vettingRecords.map((r) => r.id))).toBe(true)
    expect(unique(vettingRecords.flatMap((r) => r.evidence.map((e) => e.id)))).toBe(true)
    expect(unique(vettingRecords.flatMap((r) => r.history.map((h) => h.id)))).toBe(true)
  })

  it('has a mix of statuses and assignees, with nothing decided yet', () => {
    expect(awaiting.length).toBeGreaterThanOrEqual(3)
    expect(vettingRecords.some((r) => r.status === 'in-progress')).toBe(true)
    expect(vettingRecords.some((r) => r.assignee === null)).toBe(true)
    expect(new Set(vettingRecords.flatMap((r) => r.assignee?.id ?? [])).size).toBeGreaterThan(1)
    for (const r of vettingRecords) {
      expect(decisionOf(r)).toBeUndefined()
      expect(r.status).not.toBe('first-decision')
    }
  })

  it.each(vettingRecords)('$id is consistent with the queue', (r) => {
    expect(statusIds).toContain(statusOf(vettingQueue, r).id)
    if (r.assignee) expect(staffIds).toContain(r.assignee.id)
    for (const { field } of vettingQueue.summary) expect(r.fields[field]).toBeTruthy()
    for (const column of vettingQueue.columns) {
      if (column.show === 'field') expect(r.fields[column.field]).toBeTruthy()
    }
    expect(r.receivedAt).toMatch(/^2026-12-\d\dT\d\d:\d\d:\d\dZ$/)
    expect(r.evidence.length).toBeGreaterThanOrEqual(2)
    expect(r.evidence.length).toBeLessThanOrEqual(4)
    for (const e of r.evidence) {
      expect(stages).toContain(e.title)
      expect(e.result && e.detail && e.source).toBeTruthy()
    }
  })

  it.each(vettingRecords)('$id has a history that matches it', (r) => {
    let previous = r.receivedAt
    let assignee: string | null | undefined
    r.history.forEach((entry, i) => {
      expect(entry.id).toBe(`${r.id}-h${i + 1}`)
      expect(sampleStaff).toContain(entry.by)
      expect(entry.at >= previous).toBe(true)
      previous = entry.at
      if (entry.action.type === 'assigned') {
        expect(sampleStaff).toContain(entry.action.to)
        assignee = entry.action.to.id
      }
    })
    if (assignee !== undefined) expect(r.assignee?.id).toBe(assignee)
  })

  it('gives every application awaiting a decision all four pieces of evidence and a summary', () => {
    for (const r of awaiting) {
      expect(r.evidence.map((e) => e.title)).toEqual(stages)
      expect(r.aiSummary).toBeTruthy()
    }
  })

  it('never has a summary that recommends or scores', () => {
    for (const r of vettingRecords) {
      expect(r.aiSummary ?? '').not.toMatch(/recommend|should|certif|declin|approv|reject|score|strong|weak|\d/i)
    }
  })
})

describe('sampleSource', () => {
  it('serves the signed-in person, the staff and the vetting records', async () => {
    expect(await sampleSource.me()).toBe(sampleMe)
    expect(await sampleSource.staff()).toBe(sampleStaff)
    expect(await sampleSource.records('vetting')).toBe(vettingRecords)
    expect(await sampleSource.record('vetting', 'app-101')).toBe(vettingRecords[0])
  })

  it('has nothing for an unknown queue or record', async () => {
    expect(await sampleSource.records('nope')).toEqual([])
    expect(await sampleSource.record('nope', 'app-101')).toBeUndefined()
    expect(await sampleSource.record('vetting', 'nope')).toBeUndefined()
  })
})
