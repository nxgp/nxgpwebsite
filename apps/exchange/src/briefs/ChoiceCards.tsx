import { MODE_CHOICES } from './format'
import { fieldId } from './types'

/** The "how to go ahead" radio group, one card per choice. Nothing is picked for the person. */
export function ChoiceCards({
  value,
  error,
  disabled,
  onChange,
}: {
  value: string
  error?: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const id = fieldId('mode')
  const legendId = `${id}-legend`
  const errorId = `${id}-error`
  return (
    // A fieldset may take the radiogroup role, which is what allows aria-invalid on it.
    <fieldset
      role="radiogroup"
      disabled={disabled}
      aria-labelledby={legendId}
      aria-required="true"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
    >
      <legend id={legendId} className="mb-2 p-0 text-app-h3 text-navy">
        How do you want to go ahead?<span aria-hidden="true"> (required)</span>
      </legend>
      <div className="grid gap-2 md:grid-cols-3">
        {MODE_CHOICES.map((choice, index) => {
          const checked = value === choice.value
          // The group's id goes on the radio a keyboard user would land on.
          const isTarget = value === '' ? index === 0 : checked
          const descriptionId = `${id}-${choice.value}-description`
          return (
            <label
              key={choice.value}
              className={`flex min-h-touch min-w-0 cursor-pointer items-start gap-3 border p-4 ${
                checked ? 'border-accent bg-wash' : error ? 'border-status-danger bg-surface' : 'border-hairline bg-surface'
              }`}
            >
              <input
                type="radio"
                id={isTarget ? id : undefined}
                name={id}
                value={choice.value}
                checked={checked}
                required
                autoComplete="off"
                aria-labelledby={`${id}-${choice.value}-title`}
                aria-describedby={descriptionId}
                onChange={() => onChange(choice.value)}
                className="focus-ring mt-1 size-4 shrink-0 accent-accent"
              />
              <span className="flex min-w-0 flex-col gap-1">
                <span id={`${id}-${choice.value}-title`} className="text-app-body font-medium text-navy">
                  {choice.title}
                </span>
                <span id={descriptionId} className="text-app-caption text-ink-soft">
                  {choice.description}
                </span>
              </span>
            </label>
          )
        })}
      </div>
      {error && (
        <span id={errorId} className="text-app-caption text-status-danger">
          {error}
        </span>
      )}
    </fieldset>
  )
}
