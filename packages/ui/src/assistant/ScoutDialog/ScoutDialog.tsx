'use client'

import { useEffect, useId, useRef } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { cn } from '../../lib/cn'
import { ScoutUnavailable } from '../../states/ScoutUnavailable/ScoutUnavailable'

export type ScoutDialogProps = {
  /** Whether the dialog is open. The parent owns this; the dialog only asks to change it. */
  open: boolean
  /** Called on the Close button, Esc and a click outside. The parent then sets `open` to false. */
  onClose: () => void
  /** Id of the `<dialog>`, so a launcher can point `aria-controls` at it. */
  id?: string
  /** What the person is looking at, shown as "Looking at: …" under the header. */
  context?: string
  /** The body. Defaults to the "Scout is unavailable" state, until Scout itself is built. */
  children?: ReactNode
  /**
   * The element to focus when the dialog closes, usually the launcher. Without it, focus goes
   * back to whatever had focus when the dialog opened. Safari does not focus a button when it is
   * clicked, so after a click that is the page body; pass the launcher to cover Safari.
   */
  returnFocusRef?: RefObject<HTMLElement | null>
  className?: string
}

function CloseIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

// The dialog has no padding, so a click whose target is the dialog element itself can only land
// on the backdrop. The visible panel is the inner div. `open:flex` keeps a closed dialog hidden.
// Phones: full screen. From md: a drawer on the right, up to 460px wide.
const dialogClasses =
  'fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col border-0 bg-surface p-0 text-ink open:flex ' +
  'backdrop:bg-navy/30 md:left-auto md:right-0 md:max-w-[460px] md:border-l md:border-navy md:shadow-xl md:shadow-navy/10'

/**
 * Scout's panel (screen 21): a modal dialog that is full screen on phones and a drawer on the
 * right from `md`. Uses the native `<dialog>`, so focus is trapped and the page behind is inert.
 * UI only: the default body says Scout is unavailable; Scout itself comes later.
 *
 * `open` and `onClose` are the single source of truth. Esc and the browser closing the dialog
 * both call `onClose` and leave the closing to the parent. Focus goes to the Close button on
 * open and, on close, to `returnFocusRef` if given, otherwise back to the element that had focus.
 */
export function ScoutDialog({
  open,
  onClose,
  id,
  context,
  children,
  returnFocusRef,
  className,
}: ScoutDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  // Whether this dialog has been opened and not yet closed, so focus is only moved on a real
  // close, never on mount (when `open` starts false).
  const wasOpened = useRef(false)
  const pressedOnBackdrop = useRef(false)
  const latest = useRef({ open, onClose, returnFocusRef })
  const titleId = useId()

  // Declared before the sync effect, so handlers fired while it runs see the new props.
  useEffect(() => {
    latest.current = { open, onClose, returnFocusRef }
  })

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        dialog.showModal()
      }
      wasOpened.current = true
      closeRef.current?.focus()
    } else {
      if (dialog.open) dialog.close()
      if (!wasOpened.current) return
      wasOpened.current = false
      const preferred = latest.current.returnFocusRef?.current
      const back = preferred && preferred.isConnected ? preferred : opener.current
      opener.current = null
      if (back && back.isConnected) back.focus()
    }
  }, [open])

  const handleMouseDown = (event: MouseEvent<HTMLDialogElement>) => {
    pressedOnBackdrop.current = event.target === event.currentTarget
  }

  // Needs the press and the click to both land on the dialog itself, so a drag that starts in
  // the panel and ends outside does not close it.
  const handleClick = (event: MouseEvent<HTMLDialogElement>) => {
    const startedOutside = pressedOnBackdrop.current
    pressedOnBackdrop.current = false
    if (event.target === event.currentTarget && startedOutside) onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={titleId}
      className={cn(dialogClasses, className)}
      onMouseDown={handleMouseDown}
      onClick={handleClick}
      onCancel={(event) => {
        // Esc: keep the dialog open until the parent says otherwise.
        event.preventDefault()
        onClose()
      }}
      onClose={() => {
        // The browser closed it (not through `open`): tell the parent.
        if (latest.current.open) latest.current.onClose()
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2.5 border-b border-line px-5 py-4">
          <span
            aria-hidden="true"
            className="grid size-[30px] shrink-0 place-items-center bg-accent text-app-caption font-semibold text-surface"
          >
            S
          </span>
          <h2 id={titleId} className="m-0 text-app-body font-medium text-navy">
            Scout
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close Scout"
            onClick={onClose}
            className="focus-ring -my-2 ml-auto grid min-h-touch min-w-touch cursor-pointer place-items-center border-0 bg-transparent p-1.5 text-ink-soft hover:text-navy"
          >
            <CloseIcon />
          </button>
        </div>
        {context ? (
          <div className="border-b border-line bg-cloud px-5 py-2.5 text-app-caption text-ink-soft">
            Looking at: <strong className="font-medium text-navy">{context}</strong>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children ?? (
            <ScoutUnavailable headingLevel={3}>Everything else on this page still works.</ScoutUnavailable>
          )}
        </div>
      </div>
    </dialog>
  )
}
