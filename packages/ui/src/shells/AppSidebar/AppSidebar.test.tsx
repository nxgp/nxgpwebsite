import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AskScout } from '../../assistant/AskScout/AskScout'
import { expectNoAxeViolations } from '../../test/axe'
import { AppSidebar } from './AppSidebar'
import type { AppSidebarProps } from './AppSidebar'

const developerItems = [
  { label: 'Onboarding', href: '#onboarding', current: true },
  { label: 'Opportunities', href: '#opportunities' },
  { label: 'Profile', href: '#profile' },
  { label: 'Credentials', href: '#credentials' },
  { label: 'Engagements', href: '#engagements' },
  { label: 'Earnings', href: '#earnings', meta: 'Later' },
]

const opsItems = [
  { label: 'Vetting', href: '#vetting', current: true },
  { label: 'Profile review', href: '#profile-review' },
  { label: 'Briefs and shortlists', href: '#briefs' },
  { label: 'Placements', href: '#placements' },
  { label: 'Trust and safety', href: '#trust' },
]

function Sidebar(props: Partial<AppSidebarProps>) {
  return (
    <>
      <AppSidebar
        tone="navy"
        brand={<a href="#home">Nx Growth Partners</a>}
        navLabel="Developer app"
        navItems={developerItems}
        launcher={<AskScout variant="dark" />}
        footer={
          <>
            Questions about vetting? <a href="#contact">Contact vetting</a>
          </>
        }
        {...props}
      />
      <main id="content" tabIndex={-1}>
        <h1>Page</h1>
      </main>
    </>
  )
}

/** jsdom has no CSS, so `hidden` (display: none below lg) is simulated for the phone layout. */
function simulateBelowLg() {
  const style = document.createElement('style')
  style.textContent = '.hidden { display: none; }'
  document.head.append(style)
  return () => style.remove()
}

/**
 * A controllable `window.matchMedia`: every query reports the current `matches`, and `set`
 * fires the `change` listeners. `restore` puts back whatever was there before (jsdom has none).
 */
function stubMatchMedia(initial: boolean) {
  const original = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  let matches = initial
  const listeners = new Set<(event: { matches: boolean }) => void>()
  const queries: string[] = []
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      queries.push(query)
      return {
        media: query,
        get matches() {
          return matches
        },
        addEventListener: (type: string, listener: (event: { matches: boolean }) => void) => {
          if (type === 'change') listeners.add(listener)
        },
        removeEventListener: (type: string, listener: (event: { matches: boolean }) => void) => {
          if (type === 'change') listeners.delete(listener)
        },
      }
    },
  })
  return {
    queries,
    listenerCount: () => listeners.size,
    set(next: boolean) {
      matches = next
      act(() => listeners.forEach((listener) => listener({ matches: next })))
    },
    restore() {
      if (original) Object.defineProperty(window, 'matchMedia', original)
      else delete (window as { matchMedia?: unknown }).matchMedia
    },
  }
}

let media: ReturnType<typeof stubMatchMedia> | undefined

afterEach(() => {
  vi.restoreAllMocks()
  media?.restore()
  media = undefined
})

describe('AppSidebar', () => {
  it('is a banner with a navigation named by navLabel and one current page', () => {
    render(<Sidebar />)
    expect(screen.getByRole('banner')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Developer app' })
    expect(within(nav).getAllByRole('link')).toHaveLength(6)
    const current = within(nav).getAllByRole('link', { current: 'page' })
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveTextContent('Onboarding')
    for (const link of within(nav).getAllByRole('link')) {
      expect(link).toHaveClass('focus-ring', 'min-h-touch', 'flex', 'justify-between', 'items-center')
    }
  })

  it('renders meta text, muted on other items and lighter on the current one', () => {
    render(
      <Sidebar
        navItems={[
          { label: 'Onboarding', href: '#onboarding', current: true, meta: 'Now' },
          { label: 'Earnings', href: '#earnings', meta: 'Later' },
        ]}
      />,
    )
    const later = screen.getByText('Later')
    expect(later).toHaveClass('text-app-caption', 'text-mist')
    expect(screen.getByRole('link', { name: 'Earnings Later' })).toBeInTheDocument()
    expect(screen.getByText('Now')).toHaveClass('text-haze')
    expect(screen.getByText('Now')).not.toHaveClass('text-mist')
  })

  it('styles the navy tone', () => {
    render(<Sidebar />)
    const root = screen.getByRole('banner')
    expect(root).toHaveClass(
      'bg-navy',
      'text-bg',
      'lg:w-[250px]',
      'lg:shrink-0',
      'lg:sticky',
      'lg:top-0',
      'lg:h-dvh',
      'lg:overflow-y-auto',
    )
    expect(root).not.toHaveClass('bg-ops')
    const nav = screen.getByRole('navigation', { name: 'Developer app' })
    expect(nav).toHaveClass('flex', 'flex-col', 'gap-0.5')
    expect(nav.parentElement).toHaveClass('hidden', 'lg:flex', 'flex-col', 'gap-6', 'py-6', 'px-3.5')
    const current = screen.getByRole('link', { name: 'Onboarding' })
    expect(current).toHaveClass('bg-accent/35', 'text-surface', 'shadow-[inset_3px_0_0_var(--color-peri)]', 'px-3.5', 'py-2.5', 'text-app-small')
    const other = screen.getByRole('link', { name: 'Profile' })
    expect(other).toHaveClass('text-haze', 'hover:text-surface')
    expect(other).not.toHaveClass('bg-accent/35')
  })

  it('styles the ops tone', () => {
    render(<Sidebar tone="ops" navLabel="Ops" navItems={opsItems} />)
    const root = screen.getByRole('banner')
    expect(root).toHaveClass('bg-ops', 'text-bg', 'lg:w-[215px]', 'lg:shrink-0')
    expect(root).not.toHaveClass('bg-navy')
    const nav = screen.getByRole('navigation', { name: 'Ops' })
    expect(nav.parentElement).toHaveClass('gap-[22px]', 'py-[22px]', 'px-3')
    const current = screen.getByRole('link', { name: 'Vetting' })
    expect(current).toHaveClass('bg-accent/40', 'text-surface', 'px-3', 'py-[9px]', 'text-app-small')
    expect(current.className).not.toMatch(/shadow-/)
  })

  it('sets the peri focus ring once on the root so everything inside inherits it', () => {
    render(<Sidebar />)
    const banner = screen.getByRole('banner')
    expect(banner).toHaveClass('focus-ring-on-dark')
    expect(banner).not.toHaveClass('[--focus-ring-color:var(--color-peri)]')
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveClass('focus-ring', 'border-peri/55', 'text-surface')
    expect(screen.getByRole('link', { name: 'Contact vetting' }).closest('div')).toHaveClass(
      '[&_a]:focus-ring',
      '[&_a]:text-peri',
    )
  })

  it('underlines footer links, so they do not rely on colour alone, in the column and in the panel', async () => {
    render(<Sidebar />)
    const underline = ['[&_a]:underline', '[&_a]:underline-offset-2']
    expect(screen.getByRole('link', { name: 'Contact vetting' }).closest('div')).toHaveClass(...underline)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Menu' }))
    const links = screen.getAllByRole('link', { name: 'Contact vetting' })
    expect(links).toHaveLength(2)
    for (const link of links) expect(link.closest('div')).toHaveClass(...underline)
  })

  it('has the launcher in the top bar and in the column, brand and footer too', () => {
    render(<Sidebar />)
    expect(screen.getAllByRole('button', { name: 'Ask Scout' })).toHaveLength(2)
    const column = screen.getByRole('navigation', { name: 'Developer app' }).parentElement as HTMLElement
    expect(within(column).getByRole('button', { name: 'Ask Scout' })).toBeInTheDocument()
    expect(within(column).getByRole('link', { name: 'Contact vetting' }).closest('div')).toHaveClass(
      'mt-auto',
      'border-t',
      'border-bg/12',
      'pt-3.5',
      'text-app-small',
      'text-mist',
    )
    const bar = screen.getByRole('button', { name: 'Menu' }).parentElement?.parentElement as HTMLElement
    expect(bar).toHaveClass('lg:hidden', 'flex', 'items-center', 'gap-3', 'px-4', 'py-2.5')
    expect(within(bar).getByRole('button', { name: 'Ask Scout' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Menu' }).parentElement).toHaveClass('ml-auto')
  })

  it('opens with Enter and closes with Esc, focus back on Menu; the panel has the nav and footer', async () => {
    const user = userEvent.setup()
    render(<Sidebar />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    menu.focus()
    await user.keyboard('{Enter}')
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    expect(menu).toHaveFocus()
    const navs = screen.getAllByRole('navigation', { name: 'Developer app' })
    expect(navs).toHaveLength(2)
    const panel = navs[0].parentElement as HTMLElement
    expect(panel).toHaveAttribute('id', menu.getAttribute('aria-controls'))
    expect(panel).toHaveClass('lg:hidden')
    expect(within(panel).getByRole('link', { name: 'Contact vetting' })).toBeInTheDocument()
    expect(panel.previousElementSibling).toHaveClass('lg:hidden')
    await user.keyboard('{Escape}')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(panel.id)).toBeNull()
    expect(menu).toHaveFocus()
  })

  it('toggles with Space', async () => {
    const user = userEvent.setup()
    render(<Sidebar />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    menu.focus()
    await user.keyboard(' ')
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard(' ')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes on Esc from inside the panel', async () => {
    const user = userEvent.setup()
    render(<Sidebar />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    await user.click(menu)
    const panel = document.getElementById(menu.getAttribute('aria-controls') as string) as HTMLElement
    within(panel).getByRole('link', { name: 'Credentials' }).focus()
    await user.keyboard('{Escape}')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(menu).toHaveFocus()
  })

  it('closes when a link in the panel is activated', async () => {
    const user = userEvent.setup()
    render(<Sidebar />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    await user.click(menu)
    const panel = document.getElementById(menu.getAttribute('aria-controls') as string) as HTMLElement
    await user.click(within(panel).getByRole('link', { name: 'Profile' }))
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('navigation', { name: 'Developer app' })).toHaveLength(1)
  })

  it('makes the skip link the first Tab stop, and can leave it out', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Sidebar />)
    await user.tab()
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveFocus()
    unmount()
    render(<Sidebar skipLink={false} />)
    expect(screen.queryByRole('link', { name: 'Skip to content' })).toBeNull()
  })

  it('logs in development when more than one item is current', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <Sidebar
        navItems={[
          { label: 'Onboarding', href: '#a', current: true },
          { label: 'Profile', href: '#b', current: true },
        ]}
      />,
    )
    expect(error).toHaveBeenCalledWith(expect.stringContaining('more than one nav item is current'))
  })

  it('logs and renders nothing without a navLabel', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<AppSidebar tone="navy" brand="x" navLabel="" navItems={developerItems} />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('navLabel is required'))
  })

  it('has square corners', () => {
    const { container } = render(<Sidebar />)
    expect(container.innerHTML).not.toMatch(/roun[d]ed/)
  })

  it.each([
    ['navy', 'Developer app', developerItems],
    ['ops', 'Ops', opsItems],
  ] as const)('has no axe violations (%s), closed', async (tone, navLabel, navItems) => {
    const { container } = render(<Sidebar tone={tone} navLabel={navLabel} navItems={navItems} />)
    await expectNoAxeViolations(container)
  })

  it.each([
    ['navy', 'Developer app', developerItems],
    ['ops', 'Ops', opsItems],
  ] as const)('has no axe violations (%s), open at a phone width', async (tone, navLabel, navItems) => {
    const user = userEvent.setup()
    const restore = simulateBelowLg()
    try {
      const { container } = render(<Sidebar tone={tone} navLabel={navLabel} navItems={navItems} />)
      await user.click(screen.getByRole('button', { name: 'Menu' }))
      expect(screen.getAllByRole('navigation', { name: navLabel })).toHaveLength(1)
      await expectNoAxeViolations(container)
    } finally {
      restore()
    }
  })

  describe('after mount, with the viewport known', () => {
    const barOf = () => screen.getByRole('button', { name: 'Menu' }).parentElement?.parentElement as HTMLElement
    const columnOf = () => screen.getByRole('navigation', { name: 'Developer app' }).parentElement as HTMLElement

    it('renders both layouts when window.matchMedia does not exist (the first-render behaviour)', () => {
      expect(window.matchMedia).toBeUndefined()
      render(<Sidebar />)
      expect(screen.getAllByRole('button', { name: 'Ask Scout' })).toHaveLength(2)
      expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument()
      expect(columnOf()).toHaveClass('hidden', 'lg:flex')
      expect(barOf()).toHaveClass('lg:hidden')
    })

    it('below lg renders only the top bar, with one launcher in it', () => {
      media = stubMatchMedia(false)
      render(<Sidebar />)
      const launchers = screen.getAllByRole('button', { name: 'Ask Scout' })
      expect(launchers).toHaveLength(1)
      expect(within(barOf()).getByRole('button', { name: 'Ask Scout' })).toBe(launchers[0])
      expect(screen.queryAllByRole('navigation', { name: 'Developer app' })).toHaveLength(0)
      expect(screen.queryByRole('link', { name: 'Contact vetting' })).toBeNull()
    })

    it('from lg renders only the column, with one launcher in it and no Menu button', () => {
      media = stubMatchMedia(true)
      render(<Sidebar />)
      const launchers = screen.getAllByRole('button', { name: 'Ask Scout' })
      expect(launchers).toHaveLength(1)
      expect(within(columnOf()).getByRole('button', { name: 'Ask Scout' })).toBe(launchers[0])
      expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull()
      expect(screen.getAllByRole('navigation', { name: 'Developer app' })).toHaveLength(1)
      expect(within(columnOf()).getByRole('link', { name: 'Contact vetting' })).toBeInTheDocument()
    })

    it('leaves no open modal dialog behind when Scout is open in the bar and the viewport crosses lg', async () => {
      const user = userEvent.setup()
      media = stubMatchMedia(false)
      render(<Sidebar />)
      await user.click(within(barOf()).getByRole('button', { name: 'Ask Scout' }))
      expect(document.querySelectorAll('dialog[open]')).toHaveLength(1)

      media.set(true)

      expect(document.querySelector('dialog[open]')).toBeNull()
      // Only the column's own (closed) dialog is left; the bar copy and its open dialog are gone.
      expect(document.querySelectorAll('dialog')).toHaveLength(1)
      expect(columnOf().querySelector('dialog')).not.toHaveAttribute('open')
      expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull()
      const launchers = screen.getAllByRole('button', { name: 'Ask Scout' })
      expect(launchers).toHaveLength(1)
      expect(within(columnOf()).getByRole('button', { name: 'Ask Scout' })).toBe(launchers[0])
      expect(launchers[0]).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes the Menu panel when the layout switches', async () => {
      const user = userEvent.setup()
      media = stubMatchMedia(false)
      render(<Sidebar />)
      await user.click(screen.getByRole('button', { name: 'Menu' }))
      expect(screen.getAllByRole('navigation', { name: 'Developer app' })).toHaveLength(1)

      media.set(true)
      media.set(false)

      const menu = screen.getByRole('button', { name: 'Menu' })
      expect(menu).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryAllByRole('navigation', { name: 'Developer app' })).toHaveLength(0)
    })

    it('asks for exactly Tailwind\'s lg breakpoint, in rem', () => {
      media = stubMatchMedia(false)
      render(<Sidebar />)
      expect(media.queries).toEqual(['(min-width: 64rem)'])
    })

    it('stops listening for changes when it unmounts', () => {
      media = stubMatchMedia(false)
      const { unmount } = render(<Sidebar />)
      expect(media.listenerCount()).toBe(1)
      unmount()
      expect(media.listenerCount()).toBe(0)
    })
  })
})
