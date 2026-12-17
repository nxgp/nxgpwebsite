'use client'

import { useEffect, useState } from 'react'

/** Must match Tailwind's `lg` breakpoint (64rem), in rem so it follows the browser's font size like the CSS does. */
export const LG_QUERY = '(min-width: 64rem)'

/**
 * Whether a media query matches, for the shells. It returns `null` on the server and on the
 * first client render, so the server HTML and the first paint are the same and CSS decides
 * what shows. After mount it returns the `matchMedia` result and follows `change` events. It
 * returns `null` for good where `window.matchMedia` does not exist.
 */
export function useMediaQuery(query: string): boolean | null {
  const [matches, setMatches] = useState<boolean | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const list = window.matchMedia(query)
    setMatches(list.matches)
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])

  return matches
}
