import type { ReactNode } from 'react'
import { ExchangeFooter } from '../ExchangeFooter'
import { ExchangeHeader } from '../ExchangeHeader'

// The public Exchange pages: header, main region and footer. The app shells under /shells have
// their own header or sidebar, so this stays out of the root layout.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ExchangeHeader />
      <main id="content" tabIndex={-1}>
        {children}
      </main>
      <ExchangeFooter />
    </>
  )
}
