import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '../../basic/Button/Button'
import { expectNoAxeViolations } from '../../test/axe'
import { Notice } from './Notice'

describe('Notice', () => {
  it('warn: warn fill and warn text, square, not the info wash', async () => {
    const { container } = render(
      <Notice tone="warn">In review. Clients see your last approved profile until NXGP approves these changes.</Notice>,
    )
    const text = screen.getByText(/^In review\./)
    expect(text).toHaveClass('bg-status-warn-fill', 'text-status-warn', 'px-3.5', 'py-3', 'text-app-small')
    expect(text).not.toHaveClass('bg-wash')
    expect(text.className).not.toMatch(/rounded/)
    await expectNoAxeViolations(container)
  })

  it('info: wash fill and navy text', async () => {
    const { container } = render(<Notice tone="info">You&apos;re viewing a private link.</Notice>)
    const text = screen.getByText("You're viewing a private link.")
    expect(text).toHaveClass('bg-wash', 'text-navy')
    expect(text).not.toHaveClass('bg-status-warn-fill')
    await expectNoAxeViolations(container)
  })

  it('renders the action under the notice, and it works from the keyboard', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const { container } = render(
      <Notice
        tone="info"
        action={
          <Button variant="secondary" onClick={onClick}>
            Sign in
          </Button>
        }
      >
        You&apos;re viewing a private link. Sign in to keep this shortlist.
      </Notice>,
    )
    const button = screen.getByRole('button', { name: 'Sign in' })
    const text = screen.getByText(/^You're viewing a private link\./)
    expect(text.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.tab()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledOnce()
    await expectNoAxeViolations(container)
  })

  it('has no actions row without an action', () => {
    const { container } = render(<Notice tone="warn">In review.</Notice>)
    expect(container.querySelector('.flex-wrap')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('passes className through to the wrapper', () => {
    const { container } = render(
      <Notice tone="info" className="max-w-md">
        Heads up.
      </Notice>,
    )
    expect(container.firstElementChild).toHaveClass('max-w-md', 'flex', 'flex-col')
  })
})
