import { Button } from '@nxgp/ui/basic/Button'
import { Chip } from '@nxgp/ui/basic/Chip'
import type { Dispatch, ReactNode } from 'react'
import { MODE_CHOICES, formatBudget, formatDay } from './format'
import { PreviewReminder } from './PreviewNotice'
import type { BriefAction } from './state'
import type { BriefDraft, FieldName } from './types'

type Answer = {
  field: FieldName
  label: string
  value: ReactNode
  /** The Edit button's accessible name. */
  edit: string
}

const NOT_GIVEN = 'Not given'

function skills(list: string[]): ReactNode {
  if (list.length === 0) return NOT_GIVEN
  return (
    <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
      {list.map((skill) => (
        <li key={skill} className="max-w-full min-w-0">
          <Chip label={skill} className="max-w-full wrap-anywhere" />
        </li>
      ))}
    </ul>
  )
}

function groups(draft: BriefDraft): Array<{ title: string; answers: Answer[] }> {
  return [
    {
      title: 'The role',
      answers: [{ field: 'description', label: 'Description', value: draft.description, edit: 'Edit description' }],
    },
    {
      title: 'Skills and tools',
      answers: [
        { field: 'mustHave', label: 'Must have', value: skills(draft.mustHave), edit: 'Edit must-have skills' },
        { field: 'niceToHave', label: 'Nice to have', value: skills(draft.niceToHave), edit: 'Edit nice-to-have skills' },
      ],
    },
    {
      title: 'Time and budget',
      answers: [
        { field: 'startDate', label: 'Start date', value: formatDay(draft.startBy), edit: 'Edit start date' },
        { field: 'hours', label: 'Hours per week', value: draft.hoursPerWeek, edit: 'Edit hours per week' },
        {
          field: 'budgetMin',
          label: 'Hourly budget (USD)',
          value: draft.budget ? formatBudget(draft.budget) : NOT_GIVEN,
          edit: 'Edit hourly budget',
        },
      ],
    },
    {
      title: 'Other',
      answers: [
        {
          field: 'compliance',
          label: 'Compliance needs',
          value: draft.compliance ?? NOT_GIVEN,
          edit: 'Edit compliance needs',
        },
        {
          field: 'mode',
          label: 'How to go ahead',
          value: MODE_CHOICES.find((choice) => choice.value === draft.mode)?.title,
          edit: 'Edit how to go ahead',
        },
      ],
    },
  ]
}

/** Step 2: the person's own answers, each with a way back to its field. */
export function BriefReview({ draft, dispatch }: { draft: BriefDraft; dispatch: Dispatch<BriefAction> }) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {groups(draft).map((group) => (
        <section key={group.title} className="flex min-w-0 flex-col gap-2">
          <h2 className="m-0 text-app-h3 text-navy">{group.title}</h2>
          <dl className="m-0 flex flex-col border border-line bg-surface">
            {group.answers.map((answer) => (
              <div
                key={answer.field}
                className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 border-b border-line px-4 py-3 last:border-b-0"
              >
                <dt className="text-app-caption text-ink-soft">{answer.label}</dt>
                <dd className="col-start-1 m-0 min-w-0 text-app-body wrap-anywhere whitespace-pre-wrap text-ink">
                  {answer.value}
                </dd>
                <dd className="col-start-2 row-span-2 row-start-1 m-0">
                  <Button
                    variant="text"
                    size="sm"
                    aria-label={answer.edit}
                    onClick={() => dispatch({ type: 'edit', field: answer.field })}
                  >
                    Edit
                  </Button>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => dispatch({ type: 'finish' })}>Finish preview</Button>
        <Button variant="secondary" onClick={() => dispatch({ type: 'back' })}>
          Back to the form
        </Button>
        <PreviewReminder />
      </div>
    </div>
  )
}
