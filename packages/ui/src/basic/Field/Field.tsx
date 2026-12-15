import { useId } from 'react'
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type FieldHelpTone = 'neutral' | 'ok'

type FieldOwnProps = {
  /** Shown above the control. */
  label: ReactNode
  /** Shown below the control. It is replaced by `error` while an error is set. */
  help?: ReactNode
  /** `ok` is for good news such as "That name is available." */
  helpTone?: FieldHelpTone
  /**
   * Shown below the control in place of the help, with a danger border on the control.
   * Write it so it says how to fix the problem ("Use 2 to 40 characters."),
   * not just that something is wrong. A component cannot enforce that, so reviewers should.
   */
  error?: ReactNode
  /**
   * Wrap the error in `role="alert"` so it is announced the moment it appears. Off by default,
   * because an error that is already on screen when the page loads should not interrupt.
   */
  announceError?: boolean
  /** Overrides the generated id. */
  id?: string
  /** Applied to the wrapper that holds the label, control and message. */
  className?: string
}

type FieldInputProps = FieldOwnProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, keyof FieldOwnProps | 'children'> & {
    multiline?: false
  }

type FieldTextareaProps = FieldOwnProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, keyof FieldOwnProps | 'children'> & {
    /** Renders a `<textarea>` instead of an `<input>`. */
    multiline: true
  }

/**
 * A labelled text control. Renders an `<input>`, or a `<textarea>` with `multiline`. Other native
 * props (`value`, `onChange`, `type`, `name`, `required`, `placeholder`, ...) go to the control.
 */
export type FieldProps = FieldInputProps | FieldTextareaProps

const control =
  'focus-ring min-h-touch w-full min-w-0 border bg-surface px-3 py-2.5 text-app-small text-ink ' +
  'placeholder:text-ink-faint disabled:cursor-not-allowed disabled:bg-cloud disabled:text-ink-soft'

const helpTones: Record<FieldHelpTone, string> = {
  neutral: 'text-ink-soft',
  ok: 'text-status-ok',
}

const isSet = (node: ReactNode) => node !== undefined && node !== null && node !== false && node !== ''

export function Field(props: FieldProps) {
  const {
    label,
    help,
    helpTone = 'neutral',
    error,
    announceError = false,
    id: idProp,
    className,
    multiline,
    ...rest
  } = props
  const generatedId = useId()
  const id = idProp ?? generatedId
  const helpId = `${id}-help`
  const errorId = `${id}-error`

  const hasError = isSet(error)
  // The error replaces the help on screen, so only the one that is rendered is described.
  const hasHelp = !hasError && isSet(help)
  const describedBy =
    [rest['aria-describedby'], hasError ? errorId : hasHelp ? helpId : undefined]
      .filter(Boolean)
      .join(' ') || undefined

  const shared = {
    id,
    'aria-describedby': describedBy,
    'aria-invalid': hasError ? (true as const) : undefined,
  }
  const classes = cn(control, hasError ? 'border-status-danger' : 'border-border-input')

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-app-caption text-ink-soft">
        {label}
        {rest.required && <span aria-hidden="true"> (required)</span>}
      </label>
      {multiline ? (
        <textarea
          rows={3}
          {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)}
          {...shared}
          className={cn(classes, 'resize-y')}
        />
      ) : (
        <input
          {...(rest as InputHTMLAttributes<HTMLInputElement>)}
          {...shared}
          className={classes}
        />
      )}
      {hasError && (
        <span
          id={errorId}
          role={announceError ? 'alert' : undefined}
          className="text-app-caption text-status-danger"
        >
          {error}
        </span>
      )}
      {hasHelp && (
        <span id={helpId} className={cn('text-app-caption', helpTones[helpTone])}>
          {help}
        </span>
      )}
    </div>
  )
}
