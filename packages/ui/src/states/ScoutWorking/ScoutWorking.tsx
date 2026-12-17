import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'
import { Button } from '../../basic/Button/Button'
import { LiveMessage } from '../StateBox/LiveMessage'
import { StateActions, StateBox, StateHeading } from '../StateBox/StateBox'
import type { StateHeadingLevel } from '../StateBox/StateBox'

export type ScoutWorkingStepState = 'done' | 'current' | 'pending'

export type ScoutWorkingStep = {
  /** What Scout does in this step, without a trailing "…" (the current step gets one). */
  label: string
  state: ScoutWorkingStepState
}

export type ScoutWorkingProps = {
  /** Required. What Scout is doing, for example "Scout is building your shortlist". */
  title: string
  /** The steps in order. At most one step is `current`; more than one logs an error in development. */
  steps: ReadonlyArray<ScoutWorkingStep>
  /**
   * Required: Scout's work can always be stopped. The caller does the stopping; the component
   * only calls this when the person presses the button.
   */
  onStop: () => void
  /** Label of the stop button. Defaults to "Stop". */
  stopLabel?: string
  /** Heading level for the title, so it fits the page's outline. Defaults to 3. */
  headingLevel?: StateHeadingLevel
} & Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'>

const stepClasses: Record<ScoutWorkingStepState, string> = {
  done: 'text-status-ok',
  current: 'font-medium text-navy',
  pending: 'text-ink-faint',
}

const stepWords: Record<ScoutWorkingStepState, string> = {
  done: 'Done: ',
  current: 'In progress: ',
  pending: 'Next: ',
}

/**
 * Shows what Scout is doing while it works (board 23, Loading): steps that are done, the one in
 * progress and the ones still to come, with a Stop button. Never a bare spinner.
 *
 * Screen readers hear only what changed: a hidden status says the step in progress (for example
 * "In progress: Checking availability, step 3 of 4"), or "All steps done" at the end. The box
 * itself is not a live region, so the heading, the list and the Stop button are not read out
 * again on every change. In the list, each step says its state in words and the current step
 * carries `aria-current="step"`; the check mark and the trailing ellipsis are decoration.
 * The caller updates `steps` as the work moves on: nothing here advances by itself.
 */
export function ScoutWorking({
  title,
  steps,
  onStop,
  stopLabel = 'Stop',
  headingLevel = 3,
  ...rest
}: ScoutWorkingProps) {
  if (typeof title !== 'string' || !title.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('ScoutWorking: title is required; rendering nothing.')
    }
    return null
  }
  const currentIndex = steps.findIndex((step) => step.state === 'current')
  if (
    process.env.NODE_ENV !== 'production' &&
    steps.filter((step) => step.state === 'current').length > 1
  ) {
    console.error('ScoutWorking: at most one step can be current; announcing the first.')
  }
  const allDone = steps.length > 0 && steps.every((step) => step.state === 'done')
  const announcement =
    currentIndex >= 0
      ? `In progress: ${steps[currentIndex].label}, step ${currentIndex + 1} of ${steps.length}`
      : allDone
        ? 'All steps done'
        : ''
  return (
    <StateBox {...rest}>
      <LiveMessage text={announcement} />
      <StateHeading level={headingLevel}>{title}</StateHeading>
      <ol role="list" className="m-0 flex list-none flex-col gap-2 p-0 text-app-small">
        {steps.map((step, i) => (
          <li
            key={`${i}-${step.label}`}
            aria-current={step.state === 'current' ? 'step' : undefined}
            className={cn(stepClasses[step.state])}
          >
            {step.state === 'done' ? <span aria-hidden="true">✓ </span> : null}
            <span className="sr-only">{stepWords[step.state]}</span>
            {step.label}
            {step.state === 'current' ? <span aria-hidden="true">…</span> : null}
          </li>
        ))}
      </ol>
      <StateActions>
        <Button variant="secondary" onClick={onStop}>
          {stopLabel}
        </Button>
      </StateActions>
    </StateBox>
  )
}
