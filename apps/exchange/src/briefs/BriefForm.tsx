import { Button } from '@nxgp/ui/basic/Button'
import { Field } from '@nxgp/ui/basic/Field'
import type { Dispatch } from 'react'
import { ChoiceCards } from './ChoiceCards'
import { ErrorSummary } from './ErrorSummary'
import { localDay } from './format'
import { PreviewReminder } from './PreviewNotice'
import type { BriefAction, BriefState } from './state'
import { fieldId } from './types'
import type { FieldName } from './types'
import { MAX_COMPLIANCE_LENGTH, MAX_DESCRIPTION_LENGTH, MAX_HOURS_PER_WEEK, MAX_SKILLS } from './validate'

/**
 * Step 1. Every control stays disabled until the page is interactive: anything entered before
 * then would be wiped, and the browser must never send the form itself and put answers in the
 * URL. The text fields have no `name`.
 */
export function BriefForm({
  state,
  hydrated,
  dispatch,
}: {
  state: BriefState
  hydrated: boolean
  dispatch: Dispatch<BriefAction>
}) {
  const { values, errors } = state
  const change = (field: FieldName, value: string) =>
    dispatch({ type: 'change', field, value, today: localDay(new Date()) })
  const text = (field: FieldName) => ({
    id: fieldId(field),
    value: values[field],
    error: errors[field],
    autoComplete: 'off',
    disabled: !hydrated,
    onChange: (event: { target: { value: string } }) => change(field, event.target.value),
    className: 'min-w-0 wrap-anywhere',
  })

  return (
    <form
      noValidate
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        dispatch({ type: 'submit', today: localDay(new Date()) })
      }}
      className="flex min-w-0 flex-col gap-6"
    >
      <ErrorSummary errors={errors} onGo={(field) => dispatch({ type: 'goto', field })} />
      <Field
        {...text('description')}
        multiline
        rows={5}
        required
        label="Describe the role"
        help={`Up to ${MAX_DESCRIPTION_LENGTH} characters.`}
      />
      <Field
        {...text('mustHave')}
        required
        label="Must-have skills and tools"
        help={`Separate with commas, for example: React Native, C++. Up to ${MAX_SKILLS} in all.`}
      />
      <Field {...text('niceToHave')} label="Nice-to-have skills and tools (optional)" help="Separate with commas." />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        {/* Without a max, Chrome's year takes six digits and typing never moves on. The real limit is in validate.ts. */}
        <Field {...text('startDate')} type="date" max="9999-12-31" required label="Start date" />
        <Field
          {...text('hours')}
          inputMode="numeric"
          required
          label="Hours per week"
          help={`A whole number from 1 to ${MAX_HOURS_PER_WEEK}.`}
        />
      </div>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="mb-2 p-0 text-app-h3 text-navy">Hourly budget in USD (optional)</legend>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field {...text('budgetMin')} inputMode="numeric" label="Lowest" help="Whole dollars." />
          <Field {...text('budgetMax')} inputMode="numeric" label="Highest" help="Whole dollars." />
        </div>
      </fieldset>
      <Field
        {...text('compliance')}
        multiline
        label="Compliance needs (optional)"
        help={`Rules or checks the work has to meet. Up to ${MAX_COMPLIANCE_LENGTH} characters.`}
      />
      <ChoiceCards
        value={values.mode}
        error={errors.mode}
        disabled={!hydrated}
        onChange={(value) => change('mode', value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!hydrated}>
          Check your brief
        </Button>
        <PreviewReminder />
      </div>
    </form>
  )
}
