import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { ScoutUnavailable } from './ScoutUnavailable'

describe('ScoutUnavailable', () => {
  it('has the exact default title and body', async () => {
    const { container } = render(<ScoutUnavailable />)
    const heading = screen.getByRole('heading', { level: 3 })
    expect(heading).toHaveTextContent(/^Scout is unavailable right now$/)
    expect(
      screen.getByText('Everything else on this page still works. Drafts you accepted are saved.'),
    ).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('lets the body be replaced without the drafts sentence', async () => {
    const { container } = render(<ScoutUnavailable>Everything else on this page still works.</ScoutUnavailable>)
    expect(screen.getByText('Everything else on this page still works.')).toBeInTheDocument()
    expect(screen.queryByText(/Drafts you accepted/)).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('lets the title and heading level be replaced', async () => {
    const { container } = render(<ScoutUnavailable title="Scout can't answer now" headingLevel={2} />)
    expect(screen.getByRole('heading', { level: 2, name: "Scout can't answer now" })).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('has no button without onRetry', () => {
    const { container } = render(<ScoutUnavailable />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(container.querySelector('.flex-wrap')).toBeNull()
  })

  it('has a secondary retry button that fires from the keyboard', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const { container } = render(<ScoutUnavailable onRetry={onRetry} />)
    const retry = screen.getByRole('button', { name: 'Try Scout again' })
    expect(retry).toHaveClass('bg-surface')
    await user.tab()
    expect(retry).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onRetry).toHaveBeenCalledOnce()
    await user.keyboard(' ')
    expect(onRetry).toHaveBeenCalledTimes(2)
    await expectNoAxeViolations(container)
  })

  it('lets the retry label change', () => {
    render(<ScoutUnavailable onRetry={() => {}} retryLabel="Ask again" />)
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeInTheDocument()
  })

  it('passes role through, for an alert after a request', () => {
    render(<ScoutUnavailable role="alert" />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})
