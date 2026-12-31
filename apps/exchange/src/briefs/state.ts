import { FIELD_ORDER } from './types'
import type { BriefDraft, BriefErrors, BriefValues, FieldName } from './types'
import { validateBrief } from './validate'

// The brief flow as a pure reducer. It lives in React memory only: nothing here is stored,
// sent or put in the URL.

export type BriefStep = 'form' | 'review' | 'done'

/** Where focus should move next. A new object each time, so a repeat request still moves it. */
export type FocusRequest = { to: 'heading' } | { to: 'summary' } | { to: 'field'; field: FieldName }

export type BriefState = {
  step: BriefStep
  values: BriefValues
  errors: BriefErrors
  /** A submit failed, so later changes are checked as they are made. */
  attempted: boolean
  draft: BriefDraft | null
  /** `null` until the person does something, so nothing moves focus on page load. */
  focus: FocusRequest | null
}

export type BriefAction =
  | { type: 'change'; field: FieldName; value: string; today: string }
  | { type: 'submit'; today: string }
  | { type: 'goto'; field: FieldName }
  | { type: 'edit'; field: FieldName }
  | { type: 'back' }
  | { type: 'finish' }
  | { type: 'reopen' }
  | { type: 'reset' }

export const initialState: BriefState = {
  step: 'form',
  values: Object.fromEntries(FIELD_ORDER.map((field) => [field, ''])) as BriefValues,
  errors: {},
  attempted: false,
  draft: null,
  focus: null,
}

export function briefReducer(state: BriefState, action: BriefAction): BriefState {
  switch (action.type) {
    case 'change': {
      const values = { ...state.values, [action.field]: action.value }
      if (!state.attempted) return { ...state, values }
      const result = validateBrief(values, action.today)
      return { ...state, values, errors: result.ok ? {} : result.errors }
    }
    case 'submit': {
      const result = validateBrief(state.values, action.today)
      if (!result.ok) return { ...state, errors: result.errors, attempted: true, focus: { to: 'summary' } }
      return { ...state, step: 'review', draft: result.draft, errors: {}, attempted: false, focus: { to: 'heading' } }
    }
    case 'goto':
      return { ...state, focus: { to: 'field', field: action.field } }
    case 'edit':
      return { ...state, step: 'form', focus: { to: 'field', field: action.field } }
    case 'back':
      return { ...state, step: 'form', focus: { to: 'heading' } }
    case 'finish':
      return state.draft ? { ...state, step: 'done', focus: { to: 'heading' } } : state
    case 'reopen':
      return state.draft ? { ...state, step: 'review', focus: { to: 'heading' } } : state
    case 'reset':
      return { ...initialState, focus: { to: 'heading' } }
  }
}

/** Whether leaving the page would lose answers the person has not finished with. */
export function shouldWarn(state: BriefState): boolean {
  return state.step !== 'done' && Object.values(state.values).some((value) => value !== '')
}
