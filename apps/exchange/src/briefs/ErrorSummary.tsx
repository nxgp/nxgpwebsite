import { FIELD_ORDER, fieldId } from './types'
import type { BriefErrors, FieldName } from './types'

export const SUMMARY_ID = 'brief-errors'

/** Every problem on the form, in field order. Each link moves focus to its field. */
export function ErrorSummary({ errors, onGo }: { errors: BriefErrors; onGo: (field: FieldName) => void }) {
  const fields = FIELD_ORDER.filter((field) => errors[field])
  if (fields.length === 0) return null
  return (
    <div
      id={SUMMARY_ID}
      role="group"
      aria-labelledby={`${SUMMARY_ID}-heading`}
      tabIndex={-1}
      className="focus-ring flex flex-col gap-2 border border-status-danger bg-status-danger-fill px-4 py-3"
    >
      <h2 id={`${SUMMARY_ID}-heading`} className="m-0 text-app-h3 text-status-danger">
        {fields.length === 1 ? 'There is 1 problem' : `There are ${fields.length} problems`}
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {fields.map((field) => (
          <li key={field} className="min-w-0">
            <a
              href={`#${fieldId(field)}`}
              onClick={(event) => {
                // Keeps the hash out of the URL.
                event.preventDefault()
                onGo(field)
              }}
              className="focus-ring inline-flex min-h-touch max-w-full items-center text-app-small wrap-anywhere text-status-danger underline underline-offset-4"
            >
              {errors[field]}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
