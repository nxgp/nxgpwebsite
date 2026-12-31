import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Avatar } from '../../basic/Avatar/Avatar'
import { Button } from '../../basic/Button/Button'
import { expectNoAxeViolations } from '../../test/axe'
import { AppTopHeader } from './AppTopHeader'
import type { AppTopHeaderProps } from './AppTopHeader'

const navItems = [
  { label: 'Home', href: '#home', current: true },
  { label: 'Talent', href: '#talent' },
  { label: 'Software', href: '#software' },
  { label: 'How vetting works', href: '#vetting' },
]

function Header(props: Partial<AppTopHeaderProps>) {
  return (
    <>
      <AppTopHeader
        brand={<a href="#home-page">Nx Exchange</a>}
        navLabel="Exchange"
        navItems={navItems}
        actions={<button type="button">Ask Scout</button>}
        menuActions={
          <>
            <Button href="#brief">New brief</Button>
            <Avatar name="Preview account" size={32} tone="navy" />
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
 * A controllable `window.matchMedia`: `set` fires the `change` listeners, `queries` records every
 * query asked for. `restore` puts back what was there (jsdom has none).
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

describe('AppTopHeader', () => {
  it('is a banner with a navigation named by navLabel and one current page', () => {
    render(<Header />)
    expect(screen.getByRole('banner')).toHaveClass('bg-bg', 'border-b', 'border-line')
    const nav = screen.getByRole('navigation', { name: 'Exchange' })
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Home',
      'Talent',
      'Software',
      'How vetting works',
    ])
    const current = within(nav).getAllByRole('link', { current: 'page' })
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveTextContent('Home')
    expect(current[0]).toHaveClass('font-medium', 'text-navy', 'shadow-[inset_0_-2px_0_var(--color-accent)]')
    const other = within(nav).getByRole('link', { name: 'Talent' })
    expect(other).not.toHaveAttribute('aria-current')
    expect(other).toHaveClass('text-ink', 'hover:text-accent')
    for (const link of within(nav).getAllByRole('link')) {
      expect(link).toHaveClass('focus-ring', 'min-h-touch', 'inline-flex', 'items-center')
    }
  })

  it('lays out the bar: nav and menuActions from lg, Menu button below lg', () => {
    render(<Header />)
    expect(screen.getByRole('navigation', { name: 'Exchange' })).toHaveClass('hidden', 'lg:flex')
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(menu).toHaveClass('lg:hidden', 'min-h-touch', 'min-w-touch', 'focus-ring', 'border', 'border-line', 'px-3')
    expect(menu.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Ask Scout' })).toBeInTheDocument()
    // Closed: menuActions are in the bar only, in a wrapper that is hidden below lg.
    const newBrief = screen.getByRole('link', { name: 'New brief' })
    expect(newBrief.parentElement).toHaveClass('hidden', 'lg:flex')
    expect(screen.getAllByRole('navigation', { name: 'Exchange' })).toHaveLength(1)
  })

  it('puts the DOM in visual order: brand, nav, actions, menuActions, Menu', () => {
    render(<Header />)
    const names = ['Nx Exchange', 'Home', 'Ask Scout', 'New brief', 'Menu']
    const elements = names.map((name) => screen.getByText(name))
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('opens the menu with Enter and closes it with Esc, returning focus to Menu', async () => {
    const user = userEvent.setup()
    render(<Header />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    menu.focus()
    await user.keyboard('{Enter}')
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    const nav = screen.getAllByRole('navigation', { name: 'Exchange' })
    expect(nav).toHaveLength(2)
    const panel = nav[1].parentElement as HTMLElement
    expect(panel).toHaveAttribute('id', menu.getAttribute('aria-controls'))
    expect(panel).toHaveClass('lg:hidden', 'border-t', 'border-line', 'px-4', 'py-3')
    // Opening does not move focus.
    expect(menu).toHaveFocus()
    // The panel follows the bar directly.
    expect(panel.previousElementSibling).toHaveClass('flex', 'min-h-16')
    await user.keyboard('{Escape}')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(panel.id)).toBeNull()
    expect(menu).toHaveFocus()
  })

  it('toggles with Space', async () => {
    const user = userEvent.setup()
    render(<Header />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    menu.focus()
    await user.keyboard(' ')
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard(' ')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes on Esc from inside the panel and moves focus to Menu', async () => {
    const user = userEvent.setup()
    render(<Header />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    await user.click(menu)
    const panelNav = screen.getAllByRole('navigation', { name: 'Exchange' })[1]
    within(panelNav).getByRole('link', { name: 'Talent' }).focus()
    await user.keyboard('{Escape}')
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(menu).toHaveFocus()
  })

  it('does nothing on Esc when focus is elsewhere', async () => {
    const user = userEvent.setup()
    render(<Header />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    await user.click(menu)
    screen.getByRole('button', { name: 'Ask Scout' }).focus()
    await user.keyboard('{Escape}')
    expect(menu).toHaveAttribute('aria-expanded', 'true')
  })

  it('closes when a link in the panel is activated', async () => {
    const user = userEvent.setup()
    render(<Header />)
    const menu = screen.getByRole('button', { name: 'Menu' })
    await user.click(menu)
    const panelNav = screen.getAllByRole('navigation', { name: 'Exchange' })[1]
    await user.click(within(panelNav).getByRole('link', { name: 'Software' }))
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('navigation', { name: 'Exchange' })).toHaveLength(1)
  })

  it('shows menuActions in the panel when open, in addition to the bar copy', async () => {
    const user = userEvent.setup()
    render(<Header />)
    expect(screen.getAllByRole('link', { name: 'New brief' })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    const links = screen.getAllByRole('link', { name: 'New brief' })
    expect(links).toHaveLength(2)
    const panel = screen.getAllByRole('navigation', { name: 'Exchange' })[1].parentElement as HTMLElement
    expect(within(panel).getByRole('link', { name: 'New brief' })).toBeInTheDocument()
    expect(within(panel).getByRole('img', { name: 'Preview account' })).toBeInTheDocument()
  })

  it('keeps the actions in the bar at every width and renders no menuActions wrapper without them', () => {
    render(<Header menuActions={undefined} />)
    const ask = screen.getByRole('button', { name: 'Ask Scout' })
    expect(ask.parentElement).not.toHaveClass('hidden')
    expect(screen.queryByRole('link', { name: 'New brief' })).toBeNull()
  })

  it('makes the skip link the first Tab stop, and can leave it out', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Header />)
    await user.tab()
    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(skip).toHaveFocus()
    expect(skip).toHaveAttribute('href', '#content')
    unmount()
    render(<Header skipLink={false} skipTo="main" />)
    expect(screen.queryByRole('link', { name: 'Skip to content' })).toBeNull()
  })

  it('points the skip link at skipTo', () => {
    render(<Header skipTo="main-region" />)
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main-region')
  })

  it('logs in development when more than one item is current', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <Header
        navItems={[
          { label: 'Home', href: '#home', current: true },
          { label: 'Talent', href: '#talent', current: true },
        ]}
      />,
    )
    expect(error).toHaveBeenCalledWith(expect.stringContaining('more than one nav item is current'))
  })

  it('logs and renders nothing without a navLabel', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<AppTopHeader brand="x" navLabel=" " navItems={navItems} />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('navLabel is required'))
  })

  it("asks for exactly Tailwind's lg breakpoint, in rem", () => {
    media = stubMatchMedia(false)
    render(<Header />)
    expect(media.queries).toEqual(['(min-width: 64rem)'])
  })

  it('closes the Menu panel when the viewport crosses lg and back', async () => {
    const user = userEvent.setup()
    media = stubMatchMedia(false)
    render(<Header />)
    const menu = screen.getByRole('button', { name: 'Menu' })

    await user.click(menu)
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    media.set(true)
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(menu.getAttribute('aria-controls') as string)).toBeNull()

    await user.click(menu)
    expect(menu).toHaveAttribute('aria-expanded', 'true')
    media.set(false)
    expect(menu).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(menu.getAttribute('aria-controls') as string)).toBeNull()
  })

  it('has square corners', () => {
    const { container } = render(<Header />)
    expect(container.innerHTML).not.toMatch(/roun[d]ed/)
  })

  it('has no axe violations closed', async () => {
    const { container } = render(<Header />)
    await expectNoAxeViolations(container)
  })

  it('has no axe violations open, at a phone width', async () => {
    const user = userEvent.setup()
    const restore = simulateBelowLg()
    try {
      const { container } = render(<Header />)
      await user.click(screen.getByRole('button', { name: 'Menu' }))
      expect(screen.getAllByRole('navigation', { name: 'Exchange' })).toHaveLength(1)
      await expectNoAxeViolations(container)
    } finally {
      restore()
    }
  })
})
