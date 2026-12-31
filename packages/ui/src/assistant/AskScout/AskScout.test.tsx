import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { AskScout } from './AskScout'

describe('AskScout', () => {
  it('starts closed with the launcher collapsed and pointing at the dialog', () => {
    render(<AskScout variant="light" />)
    const launcher = screen.getByRole('button', { name: 'Ask Scout' })
    expect(launcher).toHaveAttribute('aria-expanded', 'false')
    expect(launcher).toHaveAttribute('aria-haspopup', 'dialog')
    expect(screen.queryByRole('dialog')).toBeNull()
    const dialog = document.querySelector('dialog')
    expect(dialog).not.toBeNull()
    expect(launcher).toHaveAttribute('aria-controls', dialog?.id)
    expect(dialog?.id).toBeTruthy()
  })

  it('opens on click, closes with Close Scout and returns focus to the launcher', async () => {
    const user = userEvent.setup()
    render(<AskScout variant="light" />)
    const launcher = screen.getByRole('button', { name: 'Ask Scout' })
    await user.click(launcher)
    expect(screen.getByRole('dialog', { name: 'Scout' })).toHaveAttribute('open')
    expect(launcher).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Close Scout' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Close Scout' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(launcher).toHaveAttribute('aria-expanded', 'false')
    expect(launcher).toHaveFocus()
  })

  it('opens with Enter and closes with Esc, focus back on the launcher', async () => {
    const user = userEvent.setup()
    render(<AskScout variant="dark" />)
    await user.tab()
    const launcher = screen.getByRole('button', { name: 'Ask Scout' })
    expect(launcher).toHaveFocus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: 'Scout' })
    expect(dialog).toHaveAttribute('open')
    // jsdom does not map Esc to cancel, so fire the event the browser would.
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(launcher).toHaveFocus()
  })

  it('returns focus to the launcher when the click did not focus it (Safari)', () => {
    render(<AskScout variant="dark" />)
    const launcher = screen.getByRole('button', { name: 'Ask Scout' })
    // fireEvent.click does not move focus, which is what Safari does with a clicked button.
    fireEvent.click(launcher)
    expect(launcher).not.toHaveFocus()
    expect(screen.getByRole('dialog', { name: 'Scout' })).toHaveAttribute('open')
    fireEvent.click(screen.getByRole('button', { name: 'Close Scout' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(launcher).toHaveFocus()
  })

  it('passes context, children, className and launcherLabel through', async () => {
    const user = userEvent.setup()
    render(
      <AskScout variant="light" context="Brief for a mobile app" className="ml-auto" launcherLabel="Ask Scout about this brief">
        <p>Custom body</p>
      </AskScout>,
    )
    const launcher = screen.getByRole('button', { name: 'Ask Scout about this brief' })
    expect(launcher).toHaveClass('ml-auto')
    await user.click(launcher)
    expect(screen.getByText(/Looking at:/)).toHaveTextContent('Brief for a mobile app')
    expect(screen.getByText('Custom body')).toBeInTheDocument()
  })

  it('passes compact to the launcher and still opens the dialog', async () => {
    const user = userEvent.setup()
    render(<AskScout variant="light" compact />)
    const launcher = screen.getByRole('button', { name: 'Ask Scout' })
    expect(launcher).toHaveClass('min-w-touch', 'max-sm:px-0')
    expect(screen.getByText('Ask Scout', { selector: 'span' })).toHaveClass('max-sm:sr-only')
    await user.click(launcher)
    expect(screen.getByRole('dialog', { name: 'Scout' })).toHaveAttribute('open')
  })

  it('shows the stub by default', async () => {
    const user = userEvent.setup()
    render(<AskScout variant="light" />)
    await user.click(screen.getByRole('button', { name: 'Ask Scout' }))
    expect(screen.getByText('Everything else on this page still works.')).toBeInTheDocument()
  })

  it('has no axe violations closed or open', async () => {
    const user = userEvent.setup()
    const { container } = render(<AskScout variant="light" />)
    await expectNoAxeViolations(container)
    await user.click(screen.getByRole('button', { name: 'Ask Scout' }))
    await expectNoAxeViolations(container)
  })
})
