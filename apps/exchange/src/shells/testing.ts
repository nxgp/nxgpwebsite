// Helpers for the shell tests, which check the server-rendered HTML (no DOM in this app's tests).

/** The opening tag of the first element a keyboard user reaches with Tab. */
export function firstFocusable(html: string): string | undefined {
  return html.match(/<(a|button|input|select|textarea)\b(?![^>]*tabindex="-1")[^>]*>|<[a-z]+\b[^>]*tabindex="0"[^>]*>/)?.[0]
}

/** How many times `needle` occurs in `html`. */
export function count(html: string, needle: string): number {
  return html.split(needle).length - 1
}
