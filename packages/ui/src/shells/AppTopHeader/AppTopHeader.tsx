'use client'

import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { SkipLink } from '../SkipLink/SkipLink'
import { MenuIcon, checkSingleCurrent, useMenuDisclosure } from '../menu'
import { LG_QUERY, useMediaQuery } from '../useMediaQuery'

export type AppTopHeaderNavItem = {
  label: string
  href: string
  /** The page the person is on. Only one item may be current. */
  current?: boolean
}

export type AppTopHeaderProps = {
  /** The logo and product label, usually a link home. */
  brand: ReactNode
  /** Names the navigation landmark, for example "Exchange". */
  navLabel: string
  navItems: ReadonlyArray<AppTopHeaderNavItem>
  /** Always visible in the bar, at every width. For example a compact `AskScout`. */
  actions?: ReactNode
  /**
   * In the bar from `lg`; inside the Menu panel below `lg`. For example "New brief" and the
   * account avatar. Rendered twice (see the component note), so keep it free of state and ids.
   */
  menuActions?: ReactNode
  /** Render a skip link as the first focusable element. Defaults to true. */
  skipLink?: boolean
  /** The `id` the skip link jumps to. Defaults to "content". */
  skipTo?: string
  className?: string
}

const linkBase = 'focus-ring inline-flex min-h-touch items-center'
const linkCurrent = 'font-medium text-navy shadow-[inset_0_-2px_0_var(--color-accent)]'
const linkOther = 'text-ink hover:text-accent'

function NavLinks({
  items,
  className,
  linkClassName,
}: {
  items: ReadonlyArray<AppTopHeaderNavItem>
  className: string
  linkClassName?: string
}) {
  return (
    <>
      {items.map((item) => (
        <a
          key={item.href + item.label}
          href={item.href}
          aria-current={item.current ? 'page' : undefined}
          className={cn(linkBase, item.current ? linkCurrent : linkOther, className, linkClassName)}
        >
          {item.label}
        </a>
      ))}
    </>
  )
}

/**
 * The client top header (board 13). From `lg` it is one row: brand, navigation, then the
 * actions at the right. Below `lg` the navigation and `menuActions` move into a panel opened
 * by the Menu button; `actions` stay in the bar.
 *
 * The navigation and `menuActions` are rendered twice: once in the bar (`hidden lg:flex`) and
 * once in the panel (`lg:hidden`, only while open). CSS shows exactly one of them at any width,
 * so there are never two visible navigation landmarks, and the DOM order matches the visual
 * order at every width. Both navigation landmarks share the `navLabel`. Because of the second
 * copy, put nothing with its own state or ids (a dialog, for instance) in `menuActions`; put
 * that in `actions`.
 *
 * The Menu button is a disclosure: Enter or Space toggles it and focus stays on it. Esc, with
 * focus on the button or in the panel, closes the panel and returns focus to the button.
 * Following a link in the panel closes it, and so does the viewport crossing `lg`.
 */
export function AppTopHeader({
  brand,
  navLabel,
  navItems,
  actions,
  menuActions,
  skipLink = true,
  skipTo = 'content',
  className,
}: AppTopHeaderProps) {
  const menu = useMenuDisclosure()
  const isLg = useMediaQuery(LG_QUERY)
  const closeMenu = menu.close

  // The panel belongs to the Menu button, which only shows below lg: close it when the viewport crosses lg.
  useEffect(() => {
    closeMenu()
  }, [isLg, closeMenu])

  if (typeof navLabel !== 'string' || !navLabel.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('AppTopHeader: navLabel is required; rendering nothing.')
    }
    return null
  }
  checkSingleCurrent('AppTopHeader', navItems)

  return (
    <header className={cn('border-b border-line bg-bg', className)}>
      {skipLink ? <SkipLink targetId={skipTo} /> : null}
      <div className="flex min-h-16 items-center gap-3 px-4 sm:px-6 lg:gap-6 lg:px-8">
        <div className="min-w-0">{brand}</div>
        <nav aria-label={navLabel} className="hidden gap-6 self-stretch text-app-small lg:flex">
          <NavLinks items={navItems} className="" />
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
          {actions}
          {menuActions ? <div className="hidden items-center gap-3 lg:flex">{menuActions}</div> : null}
          <button
            type="button"
            {...menu.buttonProps}
            className="focus-ring inline-flex min-h-touch min-w-touch cursor-pointer items-center justify-center gap-2 border border-line bg-transparent px-3 text-app-small text-navy hover:border-hairline lg:hidden"
          >
            Menu
            <MenuIcon open={menu.open} />
          </button>
        </div>
      </div>
      {menu.open ? (
        <div {...menu.panelProps} className="border-t border-line px-4 py-3 sm:px-6 lg:hidden">
          <nav aria-label={navLabel} className="flex flex-col text-app-small">
            <NavLinks items={navItems} className="self-start" />
          </nav>
          {menuActions ? <div className="mt-3 flex flex-wrap items-center gap-3">{menuActions}</div> : null}
        </div>
      ) : null}
    </header>
  )
}
