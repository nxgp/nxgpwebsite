import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '../../basic/Button/Button'
import { expectNoAxeViolations } from '../../test/axe'
import { ErrorState } from './ErrorState'

afterEach(() => vi.restoreAllMocks())

describe('ErrorState', () => {
  it('renders an h3 title and the sentence, with a line border by default', async () => {
    const { container } = render(<ErrorState title="This profile isn't available">The developer may be paused.</ErrorState>)
    expect(screen.getByRole('heading', { level: 3, name: "This profile isn't available" })).toHaveClass(
      'text-[16px]',
      'font-medium',
      'text-navy',
    )
    expect(screen.getByText('The developer may be paused.')).toHaveClass('text-app-small', 'text-ink-soft')
    const box = container.firstElementChild
    expect(box).toHaveClass('border-line', 'bg-surface')
    expect(box).not.toHaveClass('border-navy')
    expect(box).not.toHaveClass('bg-status-warn-fill')
    await expectNoAxeViolations(container)
  })

  it('emphasis tone has a navy border', async () => {
    const { container } = render(<ErrorState tone="emphasis" title="This shortlist link expired on Dec 14" />)
    expect(container.firstElementChild).toHaveClass('border-navy', 'bg-surface')
    expect(container.firstElementChild).not.toHaveClass('border-line')
    await expectNoAxeViolations(container)
  })

  it('warn tone has the warn fill and border', async () => {
    const { container } = render(<ErrorState tone="warn" title="We couldn't save your profile" />)
    expect(container.firstElementChild).toHaveClass('border-status-warn/40', 'bg-status-warn-fill')
    expect(container.firstElementChild).not.toHaveClass('bg-surface')
    await expectNoAxeViolations(container)
  })

  it('live makes the box an alert; otherwise there is no alert', async () => {
    const { container, rerender } = render(<ErrorState live title="We couldn't save your profile" />)
    expect(screen.getByRole('alert')).toBe(container.firstElementChild)
    await expectNoAxeViolations(container)
    rerender(<ErrorState title="We couldn't save your profile" />)
    expect(screen.queryByRole('alert')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('renders primary and secondary actions that work from the keyboard', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const onContact = vi.fn()
    const { container } = render(
      <ErrorState
        title="We couldn't verify your ID"
        primaryAction={<Button onClick={onRetry}>Try again</Button>}
        secondaryAction={
          <Button variant="secondary" onClick={onContact}>
            Contact vetting
          </Button>
        }
      >
        The photo was too blurry to read.
      </ErrorState>,
    )
    await user.tab()
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onRetry).toHaveBeenCalledOnce()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Contact vetting' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onContact).toHaveBeenCalledOnce()
    await expectNoAxeViolations(container)
  })

  it('has no actions row without actions', () => {
    const { container } = render(<ErrorState title="This profile isn't available" />)
    expect(container.querySelector('.flex-wrap')).toBeNull()
  })

  it.each([2, 4] as const)('renders an h%i when headingLevel is %i', async (level) => {
    const { container } = render(<ErrorState title="Something went wrong" headingLevel={level} />)
    expect(screen.getByRole('heading', { level, name: 'Something went wrong' })).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('renders nothing and logs an error without a title', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<ErrorState title="">Body.</ErrorState>)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
  })
})
