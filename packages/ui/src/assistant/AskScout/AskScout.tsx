'use client'

import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ScoutDialog } from '../ScoutDialog/ScoutDialog'
import { ScoutLauncher } from '../ScoutLauncher/ScoutLauncher'
import type { ScoutLauncherVariant } from '../ScoutLauncher/ScoutLauncher'

export type AskScoutProps = {
  /** `light` for client headers. `dark` for the navy and black sidebars. */
  variant: ScoutLauncherVariant
  /** What the person is looking at, shown in the dialog. */
  context?: string
  /** The dialog body. Defaults to the "unavailable" stub. */
  children?: ReactNode
  /** Classes for the launcher. */
  className?: string
  /** Label of the launcher. Defaults to "Ask Scout". */
  launcherLabel?: ReactNode
  /** Below 640px the launcher shows only the S mark, as a 44 by 44 target. The name stays. */
  compact?: boolean
}

/**
 * The Ask Scout launcher and its dialog, with the open state between them. Focus returns to
 * the launcher when the dialog closes, in Safari too (it does not focus a clicked button, so the
 * dialog is given the launcher rather than relying on what had focus). UI only: Scout itself
 * comes later.
 */
export function AskScout({ variant, context, children, className, launcherLabel, compact }: AskScoutProps) {
  const [open, setOpen] = useState(false)
  const dialogId = useId()
  const launcherRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <ScoutLauncher
        ref={launcherRef}
        variant={variant}
        compact={compact}
        className={className}
        aria-expanded={open}
        aria-controls={dialogId}
        onClick={() => setOpen(true)}
      >
        {launcherLabel}
      </ScoutLauncher>
      <ScoutDialog
        id={dialogId}
        open={open}
        onClose={() => setOpen(false)}
        context={context}
        returnFocusRef={launcherRef}
      >
        {children}
      </ScoutDialog>
    </>
  )
}
