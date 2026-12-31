import { describe, expect, it } from 'vitest'
import { briefReducer, initialState, shouldWarn } from './state'
import type { BriefAction, BriefState } from './state'
import type { BriefValues, FieldName } from './types'

const today = '2030-03-10'

const answers: Partial<BriefValues> = {
  description: 'A developer for our booking app.',
  mustHave: 'React Native',
  startDate: '2030-04-01',
  hours: '25',
  mode: 'shortlist',
}

const run = (state: BriefState, ...actions: BriefAction[]) => actions.reduce(briefReducer, state)
const change = (field: FieldName, value: string): BriefAction => ({ type: 'change', field, value, today })
const submit: BriefAction = { type: 'submit', today }
const filled = () =>
  run(initialState, ...Object.entries(answers).map(([field, value]) => change(field as FieldName, value)))

describe('briefReducer', () => {
  it('starts blank and moves no focus', () => {
    expect(initialState.step).toBe('form')
    expect(initialState.focus).toBeNull()
    expect(Object.values(initialState.values).every((value) => value === '')).toBe(true)
  })

  it('does not check while the person first types', () => {
    expect(run(initialState, change('hours', 'x')).errors).toEqual({})
  })

  it('keeps every value on a failed submit and asks for the summary each time', () => {
    const typed = run(filled(), change('hours', 'lots'))
    const once = run(typed, submit)
    expect(once.step).toBe('form')
    expect(once.values).toEqual(typed.values)
    expect(once.errors.hours).toBeDefined()
    expect(once.focus).toEqual({ to: 'summary' })
    const twice = run(once, submit)
    expect(twice.focus).toEqual({ to: 'summary' })
    expect(twice.focus).not.toBe(once.focus)
  })

  it('clears errors as they are fixed, without moving focus', () => {
    const failed = run(initialState, submit)
    const fixed = run(failed, change('description', 'Someone'))
    expect(fixed.errors.description).toBeUndefined()
    expect(fixed.errors.mustHave).toBeDefined()
    expect(fixed.focus).toBe(failed.focus)
  })

  it('keeps answers through review, edit, back and done', () => {
    const review = run(filled(), submit)
    expect(review.step).toBe('review')
    expect(review.draft?.hoursPerWeek).toBe(25)
    expect(review.focus).toEqual({ to: 'heading' })

    const edit = run(review, { type: 'edit', field: 'startDate' })
    expect(edit.step).toBe('form')
    expect(edit.focus).toEqual({ to: 'field', field: 'startDate' })
    expect(edit.values).toEqual(review.values)

    const changed = run(edit, change('hours', '30'), submit)
    expect(changed.draft?.hoursPerWeek).toBe(30)

    const back = run(changed, { type: 'back' })
    expect(back.step).toBe('form')
    expect(back.values).toEqual(changed.values)

    const done = run(changed, { type: 'finish' })
    expect(done.step).toBe('done')
    const reopened = run(done, { type: 'reopen' })
    expect(reopened.step).toBe('review')
    expect(reopened.draft).toEqual(changed.draft)
    expect(reopened.values).toEqual(changed.values)
  })

  it('clears everything for a new brief', () => {
    const next = run(filled(), submit, { type: 'finish' }, { type: 'reset' })
    expect(next).toEqual({ ...initialState, focus: { to: 'heading' } })
    expect(shouldWarn(next)).toBe(false)
  })

  it('cannot finish without a checked brief', () => {
    expect(run(initialState, { type: 'finish' }).step).toBe('form')
  })

  it('asks for a field from the error summary', () => {
    expect(run(initialState, { type: 'goto', field: 'mode' }).focus).toEqual({ to: 'field', field: 'mode' })
  })
})

describe('shouldWarn', () => {
  it('warns only while there are answers and the person is not done', () => {
    expect(shouldWarn(initialState)).toBe(false)
    expect(shouldWarn(run(initialState, change('compliance', 'a')))).toBe(true)
    expect(shouldWarn(run(initialState, change('compliance', 'a'), change('compliance', '')))).toBe(false)
    const review = run(filled(), submit)
    expect(shouldWarn(review)).toBe(true)
    expect(shouldWarn(run(review, { type: 'finish' }))).toBe(false)
    expect(shouldWarn(run(review, { type: 'finish' }, { type: 'reopen' }))).toBe(true)
  })
})
