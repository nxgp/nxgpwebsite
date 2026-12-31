'use client'

import { AskScout } from '@nxgp/ui/assistant/AskScout'
import { AppSidebar } from '@nxgp/ui/shells/AppSidebar'
import { useSelectedLayoutSegment } from 'next/navigation'
import type { ReactNode } from 'react'
import { SHELLS, findPage, navItemsFor } from './nav'
import { ShellBrand } from './ShellBrand'

/**
 * The developer (navy) and Nx Ops (black) shells (boards 07 and 08): the sidebar beside the
 * page from lg, a top bar with a Menu button below it. Every focusable in the sidebar takes the
 * peri focus ring from AppSidebar. Use it in a layout: it reads the active page from the segment
 * below that layout.
 */
function SidebarShell({ kind, children }: { kind: 'developer' | 'ops'; children: ReactNode }) {
  const segment = useSelectedLayoutSegment()
  // A page below the first item, such as vetting/[record], keeps that item current.
  const first = SHELLS[kind].items[0]
  const page = segment === first.slug ? first : findPage(kind, segment)
  return (
    <div className="min-h-dvh bg-bg lg:flex">
      <AppSidebar
        tone={kind === 'ops' ? 'ops' : 'navy'}
        brand={<ShellBrand kind={kind} />}
        navLabel={SHELLS[kind].navLabel}
        navItems={navItemsFor(kind, page?.slug)}
        launcher={<AskScout variant="dark" compact context={page?.label} />}
      />
      <main id="content" tabIndex={-1} className="min-w-0 flex-1">
        {children}
      </main>
    </div>
  )
}

export function DeveloperShell({ children }: { children: ReactNode }) {
  return <SidebarShell kind="developer">{children}</SidebarShell>
}

export function OpsShell({ children }: { children: ReactNode }) {
  return <SidebarShell kind="ops">{children}</SidebarShell>
}
