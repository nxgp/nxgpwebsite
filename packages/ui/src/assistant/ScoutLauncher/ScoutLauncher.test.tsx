import { render, screen } from '@testing-library/react'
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
    expect(mark).toHaveClass('bg-accent', 'text-surface', 'text-[10.5px]', 'font-semibold', 'size-5')
    await expectNoAxeViolations(container)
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
      'text-[13.5px]',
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
        'text-[13.5px]',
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
    const override = '[--focus-ring-color:var(--color-peri)]'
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

  it('has no disabled state at the type level', () => {
    // @ts-expect-error disabled is not a ScoutLauncher prop
    render(<ScoutLauncher variant="light" disabled />)
  })

  it('has square corners', () => {
    render(<ScoutLauncher variant="light" />)
    expect(screen.getByRole('button').className).not.toMatch(/rounded/)
  })
})
