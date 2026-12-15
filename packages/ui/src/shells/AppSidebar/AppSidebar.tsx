'use client'

import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { SkipLink } from '../SkipLink/SkipLink'
import { MenuIcon, checkSingleCurrent, useMenuDisclosure } from '../menu'
import { LG_QUERY, useMediaQuery } from '../useMediaQuery'

export type AppSidebarTone = 'navy' | 'ops'

export type AppSidebarNavItem = {
  label: string
  href: string
  /** The page the person is on. Only one item may be current. */
  current?: boolean
  /** Short neutral text at the right of the link, for example "Later". */
  meta?: string
}

export type AppSidebarProps = {
  /** `navy` for the developer app, `ops` for the black Nx Ops app. */
  tone: AppSidebarTone
  /** The logo, and the "Nx Ops" label on the Ops shell. */
  brand: ReactNode
  /** Names the navigation landmark. */
  navLabel: string
  navItems: ReadonlyArray<AppSidebarNavItem>
  /** For example `<AskScout variant="dark" />`. In the top bar below `lg`, in the column from `lg`. */
  launcher?: ReactNode
  /** Text and links at the foot of the column, and at the foot of the Menu panel. */
  footer?: ReactNode
  /** Render a skip link as the first focusable element. Defaults to true. */
  skipLink?: boolean
  /** The `id` the skip link jumps to. Defaults to "content". */
  skipTo?: string
  className?: string
}

const toneClasses: Record<AppSidebarTone, { root: string; column: string; gap: string; inset: string; link: string; current: string }> = {
  navy: {
    root: 'bg-navy text-bg lg:w-[250px]',
    column: 'px-3.5 py-6 gap-6',
    gap: 'mx-3.5',
    inset: 'px-3.5',
    link: 'px-3.5 py-2.5 text-[14px]',
    current: 'bg-accent/35 text-surface shadow-[inset_3px_0_0_var(--color-peri)]',
  },
  ops: {
    root: 'bg-ops text-bg lg:w-[215px]',
    column: 'px-3 py-[22px] gap-[22px]',
    gap: 'mx-3',
    inset: 'px-3',
    link: 'px-3 py-[9px] text-app-small',
    current: 'bg-accent/40 text-surface',
  },
}

function NavLinks({ items, tone }: { items: ReadonlyArray<AppSidebarNavItem>; tone: AppSidebarTone }) {
  const t = toneClasses[tone]
  return (
    <>
      {items.map((item) => (
        <a
          key={item.href + item.label}
          href={item.href}
          aria-current={item.current ? 'page' : undefined}
          className={cn(
            'focus-ring flex min-h-touch items-center justify-between gap-3',
            t.link,
            item.current ? t.current : 'text-haze hover:text-surface',
          )}
        >
          {item.label}
          {item.meta ? (
            <>
              {/* The space keeps the name "Earnings Later", not "EarningsLater". */}{' '}
              <span className={cn('text-app-caption', item.current ? 'text-haze' : 'text-mist')}>{item.meta}</span>
            </>
          ) : null}
        </a>
      ))}
    </>
  )
}

/**
 * Footer links take the peri colour, an underline and the focus ring, whatever the caller puts in.
 * The underline is the non-colour cue that sets a link apart from the surrounding text (WCAG 1.4.1).
 */
const footerClasses =
  'border-t border-bg/12 pt-3.5 text-[13px] text-mist [&_a]:focus-ring [&_a]:text-peri [&_a]:underline [&_a]:underline-offset-2 [&_a:hover]:text-surface'

/**
 * The developer (navy) and Nx Ops (black) sidebar (boards 07 and 08). From `lg` it is a
 * sticky column with the brand, navigation, launcher and footer. Below `lg` it is a top bar
 * with the brand, launcher and a Menu button; the Menu panel holds the navigation and footer.
 *
 * The two layouts are rendered separately (the bar and panel are `lg:hidden`, the column is
 * `hidden lg:flex`), so the DOM order matches the visual order at every width and only one
 * navigation landmark is ever displayed. On the server and on the first client render both
 * layouts are in the HTML and CSS decides which one shows. After mount `useMediaQuery` reports
 * whether the viewport is at least `lg`, and only the matching layout stays in the DOM. That
 * matters for the `launcher`: an `AskScout` holds a modal `<dialog>`, and if its parent became
 * `display: none` while the dialog was open, the page would stay inert with a 0 by 0 dialog.
 * Crossing `lg` unmounts the hidden layout, and any open dialog with it. The Menu panel closes
 * on every switch, because it belongs to the bar layout.
 *
 * Until the media query is known, `brand`, `launcher` and `footer` can be in the DOM twice, and
 * the footer is twice while the panel is open, so keep `brand` and `footer` free of state and ids.
 *
 * Every focusable inside takes the peri focus ring through one CSS variable on the root. The
 * Menu button is a disclosure: Esc, with focus on the button or in the panel, closes the panel
 * and returns focus to the button. Following a link in the panel closes it.
 */
export function AppSidebar({
  tone,
  brand,
  navLabel,
  navItems,
  launcher,
  footer,
  skipLink = true,
  skipTo = 'content',
  className,
}: AppSidebarProps) {
  const menu = useMenuDisclosure()
  const isLg = useMediaQuery(LG_QUERY)
  const closeMenu = menu.close

  // The panel belongs to the bar layout: close it when the layout switches.
  useEffect(() => {
    closeMenu()
  }, [isLg, closeMenu])

  if (typeof navLabel !== 'string' || !navLabel.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('AppSidebar: navLabel is required; rendering nothing.')
    }
    return null
  }
  checkSingleCurrent('AppSidebar', navItems)

  const t = toneClasses[tone]
  // null: not known yet (server, first render), so render both and let CSS decide.
  const showBar = isLg !== true
  const showColumn = isLg !== false
  return (
    <header
      className={cn(
        '[--focus-ring-color:var(--color-peri)] lg:sticky lg:top-0 lg:h-dvh lg:shrink-0 lg:overflow-y-auto',
        t.root,
        className,
      )}
    >
      {skipLink ? <SkipLink targetId={skipTo} /> : null}

      {showBar ? (
        <>
          <div className="flex items-center gap-3 px-4 py-2.5 lg:hidden">
            <div className="min-w-0">{brand}</div>
            <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
              {launcher}
              <button
                type="button"
                {...menu.buttonProps}
                className="focus-ring inline-flex min-h-touch min-w-touch cursor-pointer items-center justify-center gap-2 border border-peri/55 bg-transparent px-3 text-[14px] text-surface hover:border-peri"
              >
                Menu
                <MenuIcon open={menu.open} />
              </button>
            </div>
          </div>
          {menu.open ? (
            <div {...menu.panelProps} className="flex flex-col gap-3 border-t border-bg/12 px-4 py-3 lg:hidden">
              <nav aria-label={navLabel} className="flex flex-col gap-0.5">
                <NavLinks items={navItems} tone={tone} />
              </nav>
              {footer ? <div className={cn(footerClasses, 'px-3.5')}>{footer}</div> : null}
            </div>
          ) : null}
        </>
      ) : null}

      {showColumn ? (
        <div className={cn('hidden min-h-full flex-col lg:flex', t.column)}>
          <div className={t.inset}>{brand}</div>
          <nav aria-label={navLabel} className="flex flex-col gap-0.5">
            <NavLinks items={navItems} tone={tone} />
          </nav>
          {launcher ? <div className={t.gap}>{launcher}</div> : null}
          {footer ? <div className={cn('mt-auto', footerClasses, t.inset)}>{footer}</div> : null}
        </div>
      ) : null}
    </header>
  )
}
