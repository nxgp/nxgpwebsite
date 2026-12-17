'use client'

import { useEffect, useState } from 'react'

/** How long the region stays empty after mount, in milliseconds, before it receives its text. */
export const LIVE_MESSAGE_DELAY_MS = 150

/**
 * Internal. A visually hidden `role="status"` that screen readers announce reliably.
 *
 * A live region that arrives with its text already in it is often not read out. This one
 * mounts empty and receives its text a moment later (about 150 ms), so screen readers treat it
 * as a change. Later changes to `text` are announced after the same delay. An unmount before
 * the delay announces nothing. Keep the text short: only what changed, never buttons or whole
 * cards.
 */
export function LiveMessage({ text }: { text: string }) {
  const [shown, setShown] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setShown(text), LIVE_MESSAGE_DELAY_MS)
    return () => clearTimeout(id)
  }, [text])
  return (
    <span role="status" className="sr-only">
      {shown}
    </span>
  )
}
