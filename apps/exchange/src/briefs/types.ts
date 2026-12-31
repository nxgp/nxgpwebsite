import type { Money, Requirements } from '../lib/matching/rules'

/** How the client wants to go ahead. */
export type BriefMode = 'self' | 'shortlist' | 'managed'

/** The form's fields, in the order they are on the page. */
export const FIELD_ORDER = [
  'description',
  'mustHave',
  'niceToHave',
  'startDate',
  'hours',
  'budgetMin',
  'budgetMax',
  'compliance',
  'mode',
] as const

export type FieldName = (typeof FIELD_ORDER)[number]

/** What the person typed or picked, untouched. `''` is blank. */
export type BriefValues = Record<FieldName, string>

export type BriefErrors = Partial<Record<FieldName, string>>

/** A brief that passed validation. */
export type BriefDraft = {
  description: string
  mustHave: string[]
  niceToHave: string[]
  startBy: NonNullable<Requirements['startBy']>
  hoursPerWeek: NonNullable<Requirements['hoursPerWeek']>
  budget: { min: Money; max: Money } | null
  compliance: string | null
  mode: BriefMode
}

/** The id of a field's control, which the error summary and the Edit buttons move focus to. */
export const fieldId = (field: FieldName) => `brief-${field}`
