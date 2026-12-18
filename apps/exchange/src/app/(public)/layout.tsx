import type { ReactNode } from 'react'
import { ExchangeHeader } from '../ExchangeHeader'

// The public Exchange pages: the entry points above the page. The app shells under /shells have
// their own header or sidebar, so this stays out of the root layout.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ExchangeHeader />
      {children}
    </>
  )
}
