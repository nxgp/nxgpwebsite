import { render, screen } from '@testing-library/react'
import { createRef } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { ScoutLauncher } from './ScoutLauncher'

describe('ScoutLauncher', () => {
  it('renders a button of type button named exactly "Ask Scout" (the mark is hidden)', async () => {
    const { container } = render(<ScoutLauncher variant="light" />)
    const button = screen.getByRole('button', { name: 'Ask Scout' })
    expect(button.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('type', 'button')
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    const mark = container.querySelector('[aria-hidden="true"]')
    expect(mark).toHaveTextContent('S')
    expect(mark).toHaveClass('bg-accent', 'text-surface', 'text-app-label', 'tracking-normal', 'font-semibold', 'size-5')
    await expectNoAxeViolations(container)
  })

  it('passes ref to the button, so a dialog can return focus to it', () => {
    const ref = createRef<HTMLButtonElement>()
    render(<ScoutLauncher variant="dark" ref={ref} />)
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Ask Scout' }))
  })

  it('fires onClick on Enter and Space', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(<ScoutLauncher variant="light" onClick={onClick} />)
    await user.tab()
    expect(screen.getByRole('button')).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('passes aria-expanded and aria-controls', async () => {
    const { container } = render(
      <ScoutLauncher variant="light" aria-expanded={true} aria-controls="scout-dialog" />,
    )
    const button = screen.getByRole('button', { name: 'Ask Scout' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', 'scout-dialog')
    // aria-controls points at a dialog that isn't rendered here. axe-core skips that check when
    // aria-haspopup is set and files it under "needs review", not as a violation.
    await expectNoAxeViolations(container)
  })

  it('renders a link with href, without aria-haspopup', async () => {
    const { container } = render(<ScoutLauncher variant="dark" href="#scout" />)
    const link = screen.getByRole('link', { name: 'Ask Scout' })
    expect(link).toHaveAttribute('href', '#scout')
    expect(link).not.toHaveAttribute('aria-haspopup')
    expect(screen.queryByRole('button')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('lets children replace the label', () => {
    render(<ScoutLauncher variant="light">Ask Scout about this brief</ScoutLauncher>)
    expect(screen.getByRole('button', { name: 'Ask Scout about this brief' })).toBeInTheDocument()
  })

  it('styles the light variant', async () => {
    const { container } = render(<ScoutLauncher variant="light" />)
    expect(screen.getByRole('button')).toHaveClass(
      'inline-flex',
      'gap-2',
      'border',
      'border-accent',
      'bg-transparent',
      'px-3.5',
      'py-2',
      'text-app-small',
      'font-medium',
      'text-accent',
      'hover:bg-wash',
      'min-h-touch',
      'focus-ring',
      'cursor-pointer',
    )
    await expectNoAxeViolations(container)
  })

  it('styles the dark variant, on navy and on the Ops black', async () => {
    const { container } = render(
      <>
        <div className="bg-navy">
          <ScoutLauncher variant="dark" />
        </div>
        <div className="bg-ops">
          <ScoutLauncher variant="dark" href="#scout" />
        </div>
      </>,
    )
    for (const el of [screen.getByRole('button'), screen.getByRole('link')]) {
      expect(el).toHaveClass(
        'flex',
        'gap-2.5',
        'border',
        'border-peri/55',
        'px-3',
        'py-2.5',
        'text-app-small',
        'text-surface',
        'hover:border-peri',
        'hover:bg-surface/5',
        'min-h-touch',
        'focus-ring',
        'cursor-pointer',
      )
      expect(el).not.toHaveClass('text-accent')
    }
    await expectNoAxeViolations(container)
  })

  it('swaps the focus ring to peri on the dark variant only (accent fails on navy and black)', () => {
    const override = 'focus-ring-on-dark'
    render(
      <>
        <ScoutLauncher variant="dark">Dark</ScoutLauncher>
        <ScoutLauncher variant="light">Light</ScoutLauncher>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveClass('focus-ring', override)
    expect(screen.getByRole('button', { name: 'Light' })).toHaveClass('focus-ring')
    expect(screen.getByRole('button', { name: 'Light' })).not.toHaveClass(override)
  })

  describe('compact', () => {
    it('keeps the accessible name "Ask Scout" and hides the label below sm', async () => {
      const { container } = render(<ScoutLauncher variant="light" compact />)
      const button = screen.getByRole('button', { name: 'Ask Scout' })
      const label = screen.getByText('Ask Scout')
      expect(label.tagName).toBe('SPAN')
      expect(label).toHaveClass('max-sm:sr-only')
      expect(button).toContainElement(label)
      await expectNoAxeViolations(container)
    })

    it('keeps a 44 by 44 target, centred, with no side padding below sm', () => {
      render(<ScoutLauncher variant="light" compact />)
      expect(screen.getByRole('button')).toHaveClass(
        'min-h-touch',
        'min-w-touch',
        'max-sm:justify-center',
        'max-sm:px-0',
      )
    })

    it('works for the dark variant and the link form, and keeps custom children as the name', async () => {
      const { container } = render(
        <>
          <ScoutLauncher variant="dark" compact href="#scout" />
          <ScoutLauncher variant="dark" compact>
            Ask Scout about this brief
          </ScoutLauncher>
        </>,
      )
      const link = screen.getByRole('link', { name: 'Ask Scout' })
      expect(link).toHaveClass('min-h-touch', 'min-w-touch', 'max-sm:px-0')
      expect(link).not.toHaveAttribute('aria-haspopup')
      const button = screen.getByRole('button', { name: 'Ask Scout about this brief' })
      expect(button).toHaveClass('focus-ring-on-dark')
      expect(screen.getByText('Ask Scout about this brief')).toHaveClass('max-sm:sr-only')
      await expectNoAxeViolations(container)
    })

    it('leaves the default form unchanged', () => {
      render(<ScoutLauncher variant="light" />)
      const button = screen.getByRole('button', { name: 'Ask Scout' })
      expect(button).not.toHaveClass('min-w-touch', 'max-sm:px-0', 'max-sm:justify-center')
      expect(button.querySelector('.max-sm\\:sr-only')).toBeNull()
      expect(button.querySelectorAll('span')).toHaveLength(1)
    })
  })

  it('has no disabled state at the type level', () => {
    // @ts-expect-error disabled is not a ScoutLauncher prop
    render(<ScoutLauncher variant="light" disabled />)
  })

  it('has square corners', () => {
    render(<ScoutLauncher variant="light" />)
    expect(screen.getByRole('button').className).not.toMatch(/rounded/)
  })
})
