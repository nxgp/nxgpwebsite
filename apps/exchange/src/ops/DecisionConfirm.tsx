import { ConfirmCard } from '@nxgp/ui/assistant/ConfirmCard'
import type { QueueDecision, QueueRecord } from './types'

type Props = {
  record: QueueRecord
  decision: QueueDecision
  reason: string
  onConfirm: () => void
  onBack: () => void
}

/** The step before an adverse decision is recorded: what, about whom, and why. */
export function DecisionConfirm({ record, decision, reason, onConfirm, onBack }: Props) {
  return (
    <ConfirmCard
      heading="Confirm this decision"
      detail={
        <>
          <p className="m-0">
            {record.title}: {decision.label}
          </p>
          <p className="m-0 break-words whitespace-pre-wrap">Reason: {reason.trim()}</p>
        </>
      }
      confirmLabel={`Confirm: ${decision.label}`}
      alternativeLabel="Go back and edit"
      onConfirm={onConfirm}
      onAlternative={onBack}
    />
  )
}
