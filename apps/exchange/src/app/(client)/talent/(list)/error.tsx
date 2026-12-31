'use client'

import { ShellPage } from '../../../../shells/ShellPage'
import { ShellError } from '../../../../shells/ShellStates'

// Inside the shell layout, so the header or sidebar stays. The error's message is not shown.
export default function ShellErrorBoundary({ retry }: { error: unknown; retry: () => void }) {
  return (
    <ShellPage kind="client">
      <ShellError onRetry={retry} live />
    </ShellPage>
  )
}
