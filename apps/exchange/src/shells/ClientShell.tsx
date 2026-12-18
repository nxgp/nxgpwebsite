'use client'

import { AskScout } from '@nxgp/ui/assistant/AskScout'
import { Button } from '@nxgp/ui/basic/Button'
import { AppTopHeader } from '@nxgp/ui/shells/AppTopHeader'
import { useSelectedLayoutSegment } from 'next/navigation'
import type { ReactNode } from 'react'
import { SHELLS, findPage, navItemsFor, pageHref } from './nav'
import { ShellBrand } from './ShellBrand'

/**
 * The client shell (board 13): the top header, then the page. Below lg the nav and "New brief"
 * move behind the Menu button; Ask Scout stays in the bar. Use it in a layout: it reads the
 * active page from the segment below that layout. No account avatar until sign-in (NXGP-21).
 */
export function ClientShell({ children }: { children: ReactNode }) {
  const page = findPage('client', useSelectedLayoutSegment())
  return (
    <div className="min-h-dvh bg-bg">
      <AppTopHeader
        brand={<ShellBrand kind="client" />}
        navLabel={SHELLS.client.navLabel}
        navItems={navItemsFor('client', page?.slug)}
        actions={<AskScout variant="light" compact context={page?.label} />}
        menuActions={<Button href={pageHref('client', 'new-brief')}>New brief</Button>}
      />
      <main id="content" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}
