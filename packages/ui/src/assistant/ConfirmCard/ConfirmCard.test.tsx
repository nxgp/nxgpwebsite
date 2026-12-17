import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { ConfirmCard } from './ConfirmCard'

const props = {
  heading: 'Confirm before Scout books',
  detail: '30-minute intro with Maya R. · Tue Dec 1, 9:30 am Pacific',
  confirmLabel: 'Book it',
  alternativeLabel: 'Pick another time',
  onConfirm: () => {},
  onAlternative: () => {},
}

describe('ConfirmCard', () => {
  it('is a region labelled by its heading and shows the detail (pending by default)', async () => {
    const { container } = render(<ConfirmCard {...props} />)
    const region = screen.getByRole('region', { name: 'Confirm before Scout books' })
    expect(region.tagName).toBe('SECTION')
    expect(region).toHaveClass('border', 'border-accent', 'bg-wash/20', 'p-3.5', 'gap-2.5', 'flex', 'flex-col')
    const heading = screen.getByText('Confirm before Scout books')
    expect(heading).toHaveClass('label-app', 'text-accent')
    expect(heading).not.toHaveClass('text-[10.5px]')
    expect(screen.getByText(props.detail)).toHaveClass('text-app-small', 'text-navy')
    await expectNoAxeViolations(container)
  })

  it('pending: two small buttons that fire the callbacks from the keyboard', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onAlternative = vi.fn()
    const { container } = render(<ConfirmCard {...props} onConfirm={onConfirm} onAlternative={onAlternative} />)
    const confirm = screen.getByRole('button', { name: 'Book it' })
    const alt = screen.getByRole('button', { name: 'Pick another time' })
    expect(confirm).toHaveClass('bg-accent', 'text-app-small')
    expect(alt).toHaveClass('bg-surface', 'text-app-small')

    await user.tab()
    expect(confirm).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onAlternative).not.toHaveBeenCalled()

    await user.tab()
    expect(alt).toHaveFocus()
    await user.keyboard(' ')
    expect(onAlternative).toHaveBeenCalledOnce()
    expect(onConfirm).toHaveBeenCalledOnce()
    await expectNoAxeViolations(container)
  })

  it('pending: nothing is announced yet', () => {
    render(<ConfirmCard {...props} />)
    const pendingStatus = screen.getByRole('status')
    expect(pendingStatus).toBeEmptyDOMElement()
    // Hidden with sr-only, not display:none, so it stays in the accessibility tree.
    expect(pendingStatus).toHaveClass('empty:sr-only')
    expect(pendingStatus).not.toHaveClass('empty:hidden')
  })

  it('confirmed: no buttons, and the default text is announced in a status', async () => {
    const { container } = render(<ConfirmCard {...props} state="confirmed" />)
    expect(screen.queryByRole('button')).toBeNull()
    const status = screen.getByRole('status')
    expect(within(status).getByText('Done.')).toHaveClass('text-status-ok')
    expect(screen.getByRole('region', { name: 'Confirm before Scout books' })).toHaveClass('border-accent')
    expect(screen.getByText(props.detail)).toBeVisible()
    await expectNoAxeViolations(container)
  })

  it('confirmed: shows custom confirmedText', () => {
    render(<ConfirmCard {...props} state="confirmed" confirmedText="Booked. Maya will get the invite." />)
    expect(screen.getByRole('status')).toHaveTextContent('Booked. Maya will get the invite.')
  })

  it('cancelled: no buttons; status holds the detail and "Nothing was sent."', async () => {
    const { container } = render(
      <ConfirmCard
        {...props}
        state="cancelled"
        cancelledHeading="Not booked"
        detail="Intro with Maya R. · Tue Dec 1, 9:30 am."
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Intro with Maya R. · Tue Dec 1, 9:30 am. Nothing was sent.')
    const sentence = within(status).getByText('Nothing was sent.')
    expect(sentence).toHaveClass('block')
    expect(sentence.parentElement).toHaveClass('text-ink-soft')
    const region = screen.getByRole('region', { name: 'Not booked' })
    expect(region).toHaveClass('border-hairline')
    expect(region).not.toHaveClass('border-accent')
    expect(screen.getByText('Not booked')).toHaveClass('text-ink-soft')
    expect(screen.queryByText('Confirm before Scout books')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('cancelled: heading defaults to "Not done"', () => {
    render(<ConfirmCard {...props} state="cancelled" />)
    expect(screen.getByRole('region', { name: 'Not done' })).toBeInTheDocument()
    const status = screen.getByRole('status')
    // A detail without a full stop stays its own sentence.
    expect(within(status).getByText(props.detail as string)).toHaveClass('block')
    expect(within(status).getByText('Nothing was sent.')).toHaveClass('block')
  })

  it('keeps one status element across state changes, and never moves focus by itself', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<ConfirmCard {...props} />)
    const status = screen.getByRole('status')
    await user.tab()
    rerender(<ConfirmCard {...props} state="confirmed" />)
    expect(screen.getByRole('status')).toBe(status)
    expect(document.body).toHaveFocus()
  })
})
