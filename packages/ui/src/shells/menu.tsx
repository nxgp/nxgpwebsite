'use client'

import { useCallback, useId, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'

/**
 * The open and closed state of the Menu button and its panel, shared by the shells. It is a
 * disclosure, not a dialog: opening does not move focus.
 *
 * - Esc, with focus on the Menu button or inside the panel, closes the panel and moves
 *   focus to the Menu button. Esc inside a `<dialog>` in the panel is left to the dialog.
 * - Activating a link in the panel closes it.
 */
export function useMenuDisclosure() {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)

  const toggle = useCallback(() => setOpen((value) => !value), [])
  const close = useCallback(() => setOpen(false), [])

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!open || event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('dialog')) return
      event.preventDefault()
      setOpen(false)
      buttonRef.current?.focus()
    },
    [open],
  )

  const onPanelClick = useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) setOpen(false)
  }, [])

  return {
    open,
    close,
    buttonProps: {
      ref: buttonRef,
      'aria-expanded': open,
      'aria-controls': panelId,
      onClick: toggle,
      onKeyDown,
    },
    panelProps: { id: panelId, onKeyDown, onClick: onPanelClick },
  }
}

/** Three lines, or a cross when open. Decorative: the word "Menu" names the button. */
export function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="shrink-0"
    >
      <path d={open ? 'M4 4l10 10M14 4L4 14' : 'M3 5h12M3 9h12M3 13h12'} />
    </svg>
  )
}

/** Logs when more than one nav item is marked current. Development only. */
export function checkSingleCurrent(component: string, items: ReadonlyArray<{ current?: boolean }>) {
  if (process.env.NODE_ENV !== 'production' && items.filter((item) => item.current).length > 1) {
    console.error(`${component}: more than one nav item is current; only one may carry aria-current="page".`)
  }
}
