import { Button } from '@nxgp/ui/basic/Button'
import type { Dispatch } from 'react'
import type { BriefAction } from './state'

export function BriefDone({ dispatch }: { dispatch: Dispatch<BriefAction> }) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="m-0 max-w-[65ch] text-app-body text-ink">
        Your answers were not saved or sent, and no one at NXGP will see them.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => dispatch({ type: 'reopen' })}>Go back to your brief</Button>
        <Button variant="secondary" onClick={() => dispatch({ type: 'reset' })}>
          Start a new brief
        </Button>
      </div>
    </div>
  )
}
