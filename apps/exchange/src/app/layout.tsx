import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { isExchangeEnabled } from '../lib/flags'

export const metadata: Metadata = {
  title: 'Nx Exchange',
  // Not launched: keep every Exchange page out of search indexes.
  robots: { index: false, follow: false },
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Opt out of static rendering so the flag is read per request, not baked in
  // at build time.
  await connection()
  // Flag off: every route, including direct URLs, answers 404.
  if (!isExchangeEnabled()) notFound()

  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
