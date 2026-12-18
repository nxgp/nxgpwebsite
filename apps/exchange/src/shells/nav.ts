// The three app shells and their navigation (NXGP-20). Nav items are placeholders until each
// page's own story builds it: every item links to a placeholder page inside the same shell, under
// the temporary /exchange/shells/* preview routes. Remove those routes before launch, once
// NXGP-21 and NXGP-22 mount the shells on real routes.

export type ShellKind = 'client' | 'developer' | 'ops'

export type ShellPageInfo = {
  /** The URL segment under the shell's base. The first nav item lives at the base itself. */
  slug: string
  label: string
  /** Short neutral text beside a sidebar item, for example "Later". */
  meta?: string
}

type ShellConfig = {
  /** Full path, basePath included: the shells use plain links, which Next does not prefix. */
  base: string
  /** Names the navigation landmark. */
  navLabel: string
  /** The nav, in order. The first item is the shell's index page. */
  items: ReadonlyArray<ShellPageInfo>
  /** Placeholder pages reached from outside the nav, for example the client's "New brief". */
  extraPages?: ReadonlyArray<ShellPageInfo>
}

export const SHELLS: Readonly<Record<ShellKind, ShellConfig>> = {
  client: {
    base: '/exchange/shells/client',
    navLabel: 'Exchange',
    items: [
      { slug: 'home', label: 'Home' },
      { slug: 'talent', label: 'Talent' },
      { slug: 'software', label: 'Software' },
      { slug: 'how-vetting-works', label: 'How vetting works' },
    ],
    extraPages: [{ slug: 'new-brief', label: 'New brief' }],
  },
  developer: {
    base: '/exchange/shells/developer',
    navLabel: 'Developer app',
    items: [
      { slug: 'onboarding', label: 'Onboarding' },
      { slug: 'opportunities', label: 'Opportunities' },
      { slug: 'profile', label: 'Profile' },
      { slug: 'credentials', label: 'Credentials' },
      { slug: 'engagements', label: 'Engagements' },
      { slug: 'earnings', label: 'Earnings', meta: 'Later' },
    ],
  },
  ops: {
    base: '/exchange/shells/ops',
    navLabel: 'Nx Ops',
    items: [
      { slug: 'vetting', label: 'Vetting' },
      { slug: 'profile-review', label: 'Profile review' },
      { slug: 'briefs-and-shortlists', label: 'Briefs and shortlists' },
      { slug: 'placements', label: 'Placements' },
      { slug: 'trust-and-safety', label: 'Trust and safety' },
    ],
  },
}

/** The URL of a page in a shell. The first nav item is the shell's base URL. */
export function pageHref(kind: ShellKind, slug: string): string {
  const shell = SHELLS[kind]
  return slug === shell.items[0].slug ? shell.base : `${shell.base}/${slug}`
}

/**
 * The page for the active segment under a shell's layout: `null` (the index) is the first nav
 * item. Any other slug must be a later nav item or an extra page; the first item's slug is not a
 * second URL for the index. Returns undefined for anything else.
 */
export function findPage(kind: ShellKind, segment: string | null): ShellPageInfo | undefined {
  const shell = SHELLS[kind]
  if (segment === null) return shell.items[0]
  return [...shell.items.slice(1), ...(shell.extraPages ?? [])].find((page) => page.slug === segment)
}

/** The page after this one in the nav (wrapping round), for the placeholder's one next step. */
export function nextPage(kind: ShellKind, slug: string): ShellPageInfo {
  const items = SHELLS[kind].items
  const index = items.findIndex((item) => item.slug === slug)
  return items[(index + 1) % items.length]
}

/** The nav items for AppTopHeader or AppSidebar, with `current` on the page being shown. */
export function navItemsFor(kind: ShellKind, currentSlug: string | undefined) {
  return SHELLS[kind].items.map((item) => ({
    label: item.label,
    href: pageHref(kind, item.slug),
    current: item.slug === currentSlug,
    meta: item.meta,
  }))
}
