// Helpers for the Nx Ops page tests, which check the server-rendered HTML (no DOM in this app's
// tests).
import type { ComponentProps, ReactNode } from 'react'
import { prerender } from 'react-dom/static'
import { OpsStoreProvider } from './OpsStore'

export type Initial = ComponentProps<typeof OpsStoreProvider>['initial']

/** A whole page as the server renders it, async parts included, inside the store its layout adds. */
export async function renderPage(page: ReactNode, initial?: Initial): Promise<string> {
  const { prelude } = await prerender(<OpsStoreProvider initial={initial}>{page}</OpsStoreProvider>, {
    progressiveChunkSize: Number.POSITIVE_INFINITY,
  })
  const html = await new Response(prelude).text()
  // React separates adjacent text nodes with empty comments.
  return html.replace(/<!--.*?-->/g, '')
}

/** The opening tags of every radio button. */
export function radios(html: string): string[] {
  return html.match(/<input[^>]*type="radio"[^>]*>/g) ?? []
}
