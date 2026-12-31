// Dates on Nx Ops pages. Locale and zone are fixed so the server and the browser print the same text.
const date = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
const time = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })

/** "Dec 28, 2026" */
export function formatDate(iso: string): string {
  return date.format(new Date(iso))
}

/** "Dec 28, 2026, 2:05 PM UTC" */
export function formatDateTime(iso: string): string {
  const value = new Date(iso)
  // Joined by hand: ICU versions differ on the word between date and time, and some
  // put a narrow no-break space before AM/PM.
  return `${date.format(value)}, ${time.format(value)} UTC`.replaceAll('\u202f', ' ')
}
