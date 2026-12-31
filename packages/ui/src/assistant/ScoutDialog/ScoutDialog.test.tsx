import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { ScoutDialog } from './ScoutDialog'

function Harness({ initial = false }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open Scout
      </button>
      <ScoutDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}

describe('ScoutDialog', () => {
  it('opens when open is true: named dialog, focus on Close Scout', () => {
    const { container } = render(<ScoutDialog open onClose={() => {}} />)
    const dialog = screen.getByRole('dialog', { name: 'Scout' })
    expect(dialog).toHaveAttribute('open')
    expect(screen.getByRole('heading', { level: 2, name: 'Scout' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close Scout' })).toHaveFocus()
    expect(container.querySelector('dialog')).toBe(dialog)
  })

  it('opens modally: showModal is called once when open becomes true, and show is not', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    const show = 'show' in HTMLDialogElement.prototype ? vi.spyOn(HTMLDialogElement.prototype, 'show') : null
    try {
      const { rerender } = render(<ScoutDialog open={false} onClose={() => {}} />)
      expect(showModal).not.toHaveBeenCalled()
      rerender(<ScoutDialog open onClose={() => {}} />)
      expect(showModal).toHaveBeenCalledTimes(1)
      expect(showModal.mock.instances[0]).toBe(document.querySelector('dialog'))
      if (show) expect(show).not.toHaveBeenCalled()
      rerender(<ScoutDialog open onClose={() => {}} context="Brief for a mobile app" />)
      expect(showModal).toHaveBeenCalledTimes(1)
    } finally {
      showModal.mockRestore()
      show?.mockRestore()
    }
  })

  it('stays closed and hidden when open is false', () => {
    render(<ScoutDialog open={false} onClose={() => {}} />)
    expect(document.querySelector('dialog')).not.toHaveAttribute('open')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('calls onClose from the Close button by keyboard (Enter)', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<ScoutDialog open onClose={onClose} />)
    expect(screen.getByRole('button', { name: 'Close Scout' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('makes the Close button at least 44px, hides its icon and gives it a focus ring', () => {
    render(<ScoutDialog open onClose={() => {}} />)
    const button = screen.getByRole('button', { name: 'Close Scout' })
    expect(button).toHaveClass('min-h-touch', 'min-w-touch', 'focus-ring')
    const svg = button.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('stroke', 'currentColor')
  })

  it('calls onClose on Esc (cancel event) and prevents the native close', () => {
    const onClose = vi.fn()
    render(<ScoutDialog open onClose={onClose} />)
    const dialog = screen.getByRole('dialog')
    const notPrevented = fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(notPrevented).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(dialog).toHaveAttribute('open')
  })

  it('calls onClose when the browser closes the dialog while open is still true', () => {
    const onClose = vi.fn()
    render(<ScoutDialog open onClose={onClose} />)
    fireEvent(screen.getByRole('dialog'), new Event('close'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on a click on the dialog itself (the backdrop), not on a click inside the panel', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <ScoutDialog open onClose={onClose} context="Brief for a mobile app">
        <p>Body text</p>
      </ScoutDialog>,
    )
    await user.click(screen.getByRole('heading', { name: 'Scout' }))
    await user.click(screen.getByText('Body text'))
    await user.click(screen.getByText('Brief for a mobile app'))
    expect(onClose).not.toHaveBeenCalled()
    await user.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not close when a press starts inside the panel and the click ends on the dialog', () => {
    const onClose = vi.fn()
    render(
      <ScoutDialog open onClose={onClose}>
        <p>Body text</p>
      </ScoutDialog>,
    )
    fireEvent.mouseDown(screen.getByText('Body text'))
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('has no padding on the dialog, so only the backdrop can be its click target', () => {
    render(<ScoutDialog open onClose={() => {}} />)
    expect(screen.getByRole('dialog')).toHaveClass('p-0', 'border-0')
  })

  it('shows the context row when given, and not otherwise', () => {
    const { rerender } = render(<ScoutDialog open onClose={() => {}} />)
    expect(screen.queryByText(/Looking at/)).toBeNull()
    rerender(<ScoutDialog open onClose={() => {}} context="Brief for a mobile app" />)
    const row = screen.getByText(/Looking at:/)
    expect(row).toHaveTextContent('Looking at: Brief for a mobile app')
    expect(row).toHaveClass('bg-cloud', 'border-b', 'border-line', 'text-app-caption', 'text-ink-soft')
    expect(screen.getByText('Brief for a mobile app').tagName).toBe('STRONG')
  })

  it('shows the unavailable stub by default, without the "Drafts you accepted" sentence', () => {
    render(<ScoutDialog open onClose={() => {}} />)
    expect(screen.getByRole('heading', { level: 3, name: 'Scout is unavailable right now' })).toBeInTheDocument()
    expect(screen.getByText('Everything else on this page still works.')).toBeInTheDocument()
    expect(screen.queryByText(/Drafts you accepted are saved/)).toBeNull()
  })

  it('lets children replace the default body', () => {
    render(
      <ScoutDialog open onClose={() => {}}>
        <p>Custom body</p>
      </ScoutDialog>,
    )
    expect(screen.getByText('Custom body')).toBeInTheDocument()
    expect(screen.queryByText('Scout is unavailable right now')).toBeNull()
  })

  it('uses the layout classes: full screen on phones, a drawer from md', () => {
    render(<ScoutDialog open onClose={() => {}} />)
    expect(screen.getByRole('dialog')).toHaveClass(
      'fixed',
      'inset-0',
      'w-full',
      'h-dvh',
      'max-w-none',
      'max-h-none',
      'm-0',
      'bg-surface',
      'open:flex',
      'md:left-auto',
      'md:right-0',
      'md:max-w-[460px]',
      'md:border-l',
      'md:border-navy',
      'backdrop:bg-navy/30',
    )
    expect(screen.getByRole('dialog').className).not.toMatch(/round(ed)/)
  })

  it('returns focus to the element that had it when it closes', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open Scout' })
    await user.click(opener)
    expect(screen.getByRole('dialog', { name: 'Scout' })).toHaveAttribute('open')
    expect(screen.getByRole('button', { name: 'Close Scout' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Close Scout' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('focuses returnFocusRef on close, even when nothing had focus at open (Safari clicks)', () => {
    function RefHarness() {
      const [open, setOpen] = useState(false)
      const launcher = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button ref={launcher} type="button" onClick={() => setOpen(true)}>
            Open Scout
          </button>
          <ScoutDialog open={open} onClose={() => setOpen(false)} returnFocusRef={launcher} />
        </>
      )
    }
    render(<RefHarness />)
    const opener = screen.getByRole('button', { name: 'Open Scout' })
    // fireEvent.click does not move focus, as in Safari: the body has focus when it opens.
    fireEvent.click(opener)
    expect(opener).not.toHaveFocus()
    expect(screen.getByRole('button', { name: 'Close Scout' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Close Scout' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('does not move focus on mount or while it stays closed, even with returnFocusRef', () => {
    function MountHarness({ label }: { label: string }) {
      const launcher = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button ref={launcher} type="button">
            Ask Scout
          </button>
          <input aria-label={label} />
          <ScoutDialog open={false} onClose={() => {}} returnFocusRef={launcher} />
        </>
      )
    }
    const { rerender } = render(<MountHarness label="Search" />)
    expect(document.body).toHaveFocus()
    screen.getByRole('textbox', { name: 'Search' }).focus()
    rerender(<MountHarness label="Search briefs" />)
    expect(screen.getByRole('textbox', { name: 'Search briefs' })).toHaveFocus()
  })

  it('falls back to the element that had focus when returnFocusRef is empty', async () => {
    const user = userEvent.setup()
    function EmptyRefHarness() {
      const [open, setOpen] = useState(false)
      const empty = useRef<HTMLElement>(null)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open Scout
          </button>
          <ScoutDialog open={open} onClose={() => setOpen(false)} returnFocusRef={empty} />
        </>
      )
    }
    render(<EmptyRefHarness />)
    const opener = screen.getByRole('button', { name: 'Open Scout' })
    await user.click(opener)
    await user.click(screen.getByRole('button', { name: 'Close Scout' }))
    expect(opener).toHaveFocus()
  })

  it('has no axe violations when open', async () => {
    const { container } = render(<ScoutDialog open onClose={() => {}} context="Brief for a mobile app" />)
    await expectNoAxeViolations(container)
  })
})
