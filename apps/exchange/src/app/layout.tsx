import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { isExchangeEnabled } from '../lib/flags'
import './globals.css'

export const metadata: Metadata = {
  title: 'Nx Exchange',
  // Not launched: keep every Exchange page out of search indexes.
  robots: { index: false, follow: false },
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Second guard behind src/proxy.ts, which already 404s every path with the
  // flag off. connection() makes every route dynamic so the flag is read per
  // request, not baked in at build time. When the flag is retired at launch,
  // remove these lines (and the imports) so routes can render statically again.
  await connection()
  if (!isExchangeEnabled()) notFound()

  // No header here: the public pages add the entry points in (public)/layout.tsx, and the app
  // shells under shells/ bring their own header or sidebar.
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
