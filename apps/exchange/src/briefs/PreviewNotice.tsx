import { Notice } from '@nxgp/ui/states/Notice'

export function PreviewNotice() {
  return (
    <Notice tone="info">
      Preview. Nothing you enter here is saved or sent. Your answers are lost if you reload or leave this page.
    </Notice>
  )
}

/** The short reminder beside a step's main button. */
export function PreviewReminder() {
  return <p className="m-0 text-app-caption text-ink-soft">Preview only: nothing is saved or sent.</p>
}
