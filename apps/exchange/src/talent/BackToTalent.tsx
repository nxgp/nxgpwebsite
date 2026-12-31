'use client'

// "Back to talent" returns to the search the client had, in the same tab. The list's URL is kept
// in sessionStorage, never in a profile URL, which can be passed around.
import { useEffect, useSyncExternalStore } from 'react'
import { backPath, listUrl } from './query'

const KEY = 'nx-exchange:talent-list'

type Store = () => Pick<Storage, 'getItem' | 'setItem'>
const tabStorage: Store = () => window.sessionStorage

/**
 * Keeps the list's URL, from its router path. Storage can be blocked or full; then there is
 * nothing to go back to but the plain list.
 */
export function storeList(path: string, storage: Store = tabStorage): void {
  try {
    storage().setItem(KEY, listUrl(path))
  } catch {}
}

export function storedList(storage: Store = tabStorage): string | null {
  try {
    return backPath(storage().getItem(KEY))
  } catch {
    return null
  }
}

/** On the list: remember its URL, again whenever the query changes. */
export function RememberList({ path }: { path: string }) {
  useEffect(() => {
    storeList(path)
    // A page brought back from the back/forward cache doesn't run its effects again.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) storeList(path)
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [path])
  return null
}

const subscribe = () => () => {}
const read = () => storedList()
const onServer = () => null

export function BackToTalent() {
  const stored = useSyncExternalStore(subscribe, read, onServer)
  return (
    // A plain link: a full page load keeps Back right after a same-page jump, which Next's router
    // ignores.
    <a
      href={stored ?? '/exchange/talent'}
      className="focus-ring inline-flex min-h-touch items-center self-start text-app-small font-medium text-accent hover:text-navy"
    >
      <span aria-hidden="true">←&nbsp;</span>
      Back to talent
    </a>
  )
}
