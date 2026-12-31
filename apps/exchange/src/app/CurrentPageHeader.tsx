'use client'

import { AppTopHeader, type AppTopHeaderProps } from '@nxgp/ui/shells/AppTopHeader'
import { usePathname } from 'next/navigation'

type Props = Pick<AppTopHeaderProps, 'brand' | 'navLabel' | 'menuActions' | 'className'> & {
  /** `path` is the page's path without the base path; an item without one is never current. */
  navItems: ReadonlyArray<{ label: string; href: string; path?: string }>
}

// The client part of the public header: it only marks the current page.
export function CurrentPageHeader({ navItems, ...props }: Props) {
  const pathname = usePathname()
  return (
    <AppTopHeader
      {...props}
      navItems={navItems.map(({ label, href, path }) => ({
        label,
        href,
        current: path !== undefined && path === pathname,
      }))}
    />
  )
}
