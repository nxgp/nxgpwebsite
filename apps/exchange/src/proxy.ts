import { NextResponse } from 'next/server'
import { isExchangeEnabled } from './lib/flags'

// Flag off: answer 404 before any page renders, so no page content can reach
// the response body (notFound() in the layout alone still streams the page
// tree). The layout keeps its own notFound() as a second guard.
export function proxy() {
  if (isExchangeEnabled()) return NextResponse.next()
  return new NextResponse('Not found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' },
  })
}
