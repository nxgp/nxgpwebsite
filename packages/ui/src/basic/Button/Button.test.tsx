import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { Button } from './Button'

describe('Button', () => {
  it('renders a button of type button with the label as its direct text', async () => {
    const { container } = render(<Button>Save</Button>)
    const el = screen.getByRole('button', { name: 'Save' })
    expect(el.tagName).toBe('BUTTON')
    expect(el).toHaveAttribute('type', 'button')
    expect(container.innerHTML).toContain('>Save</button>')
    await expectNoAxeViolations(container)
  })

  it('lets the type be overridden', () => {
    render(<Button type="submit">Send</Button>)
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('type', 'submit')
  })

  it('styles primary by default, with a navy hover', async () => {
    const { container } = render(<Button>Primary</Button>)
    const el = screen.getByRole('button')
    expect(el).toHaveClass('bg-accent', 'text-surface', 'border-accent', 'hover:bg-navy', 'hover:border-navy')
    expect(el).toHaveClass('min-h-touch', 'focus-ring', 'font-medium', 'text-app-small', 'px-5', 'py-3')
    await expectNoAxeViolations(container)
  })

  it('styles secondary', async () => {
    const { container } = render(<Button variant="secondary">Secondary</Button>)
    expect(screen.getByRole('button')).toHaveClass(
      'bg-surface',
      'border-hairline',
      'text-navy',
      'hover:border-navy',
    )
    await expectNoAxeViolations(container)
  })

  it('styles text with no border', async () => {
    const { container } = render(<Button variant="text">Text</Button>)
    const el = screen.getByRole('button')
    expect(el).toHaveClass('border-0', 'text-accent', 'hover:text-navy')
    await expectNoAxeViolations(container)
  })

  it('shares the text size with md for size sm, differs by padding, and keeps the touch height', async () => {
    const { container } = render(<Button size="sm">Book it</Button>)
    const el = screen.getByRole('button')
    expect(el).toHaveClass('text-app-small', 'px-3.5', 'py-2', 'min-h-touch')
    expect(el).not.toHaveClass('px-5')
    expect(el).not.toHaveClass('py-3')
    await expectNoAxeViolations(container)
  })

  it.each(['primary', 'secondary', 'text'] as const)(
    'disabled %s has the disabled fill and no hover change',
    async (variant) => {
      const { container } = render(
        <Button variant={variant} disabled>
          Nope
        </Button>,
      )
      const el = screen.getByRole('button', { name: 'Nope' })
      expect(el).toBeDisabled()
      expect(el).toHaveClass('bg-line', 'text-ink-soft', 'cursor-not-allowed')
      // cursor-pointer would win over cursor-not-allowed in the compiled CSS.
      expect(el).not.toHaveClass('cursor-pointer')
      expect(el.className).not.toMatch(/hover:/)
      await expectNoAxeViolations(container)
    },
  )

  it('merges className', () => {
    render(<Button className="w-full">Wide</Button>)
    expect(screen.getByRole('button')).toHaveClass('w-full', 'bg-accent')
  })

  it('renders an anchor when given href', async () => {
    const { container } = render(<Button href="/next">Continue</Button>)
    const el = screen.getByRole('link', { name: 'Continue' })
    expect(el.tagName).toBe('A')
    expect(el).toHaveAttribute('href', '/next')
    expect(el).not.toHaveAttribute('type')
    expect(container.innerHTML).toContain('>Continue</a>')
    await expectNoAxeViolations(container)
  })

  it('renders a disabled link without href, aria-disabled and out of the tab order', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    const { container } = render(
      <Button href="/next" disabled onClick={onClick}>
        Continue
      </Button>,
    )
    const el = screen.getByText('Continue')
    expect(el.tagName).toBe('A')
    expect(el).not.toHaveAttribute('href')
    expect(el).toHaveAttribute('aria-disabled', 'true')
    expect(el).toHaveClass('bg-line', 'text-ink-soft', 'cursor-not-allowed')
    expect(el).not.toHaveClass('cursor-pointer')
    await user.tab()
    expect(el).not.toHaveFocus()
    await user.click(el)
    expect(onClick).not.toHaveBeenCalled()
    await expectNoAxeViolations(container)
  })

  it('fires onClick on Enter and Space from the keyboard', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    render(<Button onClick={onClick}>Go</Button>)
    await user.tab()
    expect(screen.getByRole('button', { name: 'Go' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledTimes(1)
    await user.keyboard(' ')
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('does not fire onClick when disabled', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    render(
      <Button disabled onClick={onClick}>
        Go
      </Button>,
    )
    await user.tab()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    await user.click(screen.getByRole('button', { name: 'Go' }))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('activates a link with Enter', async () => {
    const onClick = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    const user = userEvent.setup()
    render(
      <Button href="/next" onClick={onClick}>
        Continue
      </Button>,
    )
    await user.tab()
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
