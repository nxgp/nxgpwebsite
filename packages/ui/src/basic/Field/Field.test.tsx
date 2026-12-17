import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { Field } from './Field'

describe('Field', () => {
  it('associates the label with the input', async () => {
    const { container } = render(<Field label="Display name" />)
    const input = screen.getByLabelText('Display name')
    expect(input.tagName).toBe('INPUT')
    expect(input).toHaveClass('focus-ring', 'min-h-touch', 'border-border-input', 'bg-surface', 'text-ink')
    expect(input).not.toHaveClass('border-status-danger')
    expect(input).not.toHaveAttribute('aria-describedby')
    expect(input).not.toHaveAttribute('aria-invalid')
    await expectNoAxeViolations(container)
  })

  it.each([
    ['neutral', 'text-ink-soft'],
    ['ok', 'text-status-ok'],
  ] as const)('describes the input with the %s help', async (tone, cls) => {
    const { container } = render(
      <Field label="Display name" help="That name is available." helpTone={tone} />,
    )
    const input = screen.getByLabelText('Display name')
    const help = screen.getByText('That name is available.')
    expect(help).toHaveClass(cls)
    expect(help.id).not.toBe('')
    expect(input).toHaveAttribute('aria-describedby', help.id)
    expect(input).not.toHaveAttribute('aria-invalid')
    await expectNoAxeViolations(container)
  })

  it('shows the error instead of the help, with a danger border, and wires the error id only', async () => {
    const { container } = render(
      <Field label="Display name" help="Shown on your profile." error="Use 2 to 40 characters." />,
    )
    const input = screen.getByLabelText('Display name')
    const error = screen.getByText('Use 2 to 40 characters.')
    expect(screen.queryByText('Shown on your profile.')).toBeNull()
    expect(error).toHaveClass('text-status-danger')
    expect(error).not.toHaveAttribute('role')
    expect(input).toHaveClass('border-status-danger')
    expect(input).not.toHaveClass('border-border-input')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAttribute('aria-describedby', error.id)
    await expectNoAxeViolations(container)
  })

  it('keeps a caller aria-describedby alongside its own', () => {
    render(<Field label="Display name" help="Hint" aria-describedby="other" />)
    const help = screen.getByText('Hint')
    expect(screen.getByLabelText('Display name')).toHaveAttribute(
      'aria-describedby',
      `other ${help.id}`,
    )
  })

  it('announces the error with role="alert" only when asked', async () => {
    const { container } = render(<Field label="Display name" error="Use 2 to 40 characters." announceError />)
    expect(screen.getByRole('alert')).toHaveTextContent('Use 2 to 40 characters.')
    await expectNoAxeViolations(container)
  })

  it('renders a textarea with 3 rows by default when multiline', async () => {
    const { container, rerender } = render(<Field label="Design note" multiline />)
    const area = screen.getByLabelText('Design note')
    expect(area.tagName).toBe('TEXTAREA')
    expect(area).toHaveAttribute('rows', '3')
    expect(area).toHaveClass('focus-ring', 'min-h-touch')
    await expectNoAxeViolations(container)
    rerender(<Field label="Design note" multiline rows={6} error="Add a sentence." />)
    expect(screen.getByLabelText('Design note')).toHaveAttribute('rows', '6')
    expect(screen.getByLabelText('Design note')).toHaveAttribute('aria-invalid', 'true')
    await expectNoAxeViolations(container)
  })

  it('conveys required with the native attribute and visible text', async () => {
    const { container } = render(<Field label="Display name" required />)
    const input = screen.getByRole('textbox', { name: 'Display name' })
    expect(input).toBeRequired()
    expect(screen.getByText('(required)')).toBeVisible()
    await expectNoAxeViolations(container)
  })

  it('passes native props through and renders disabled', async () => {
    const { container } = render(
      <Field label="Display name" name="displayName" type="text" maxLength={40} placeholder="Your name" disabled />,
    )
    const input = screen.getByLabelText('Display name')
    expect(input).toHaveAttribute('name', 'displayName')
    expect(input).toHaveAttribute('type', 'text')
    expect(input).toHaveAttribute('maxlength', '40')
    expect(input).toHaveAttribute('placeholder', 'Your name')
    expect(input).toBeDisabled()
    await expectNoAxeViolations(container)
  })

  it('accepts typing in an input and a textarea', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Field label="Display name" />
        <Field label="Design note" multiline />
      </>,
    )
    await user.type(screen.getByLabelText('Display name'), 'Maya')
    await user.type(screen.getByLabelText('Design note'), 'Offline first')
    expect(screen.getByLabelText('Display name')).toHaveValue('Maya')
    expect(screen.getByLabelText('Design note')).toHaveValue('Offline first')
  })

  it('is reached by Tab', async () => {
    const user = userEvent.setup()
    render(<Field label="Display name" />)
    await user.tab()
    expect(screen.getByLabelText('Display name')).toHaveFocus()
  })

  it('lets the id be overridden and derives the message ids from it', () => {
    render(<Field label="Display name" id="display-name" help="Hint" />)
    const input = screen.getByLabelText('Display name')
    expect(input).toHaveAttribute('id', 'display-name')
    expect(screen.getByText('Hint')).toHaveAttribute('id', 'display-name-help')
    expect(input).toHaveAttribute('aria-describedby', 'display-name-help')
  })

  it('gives two fields different ids', () => {
    render(
      <>
        <Field label="One" />
        <Field label="Two" />
      </>,
    )
    expect(screen.getByLabelText('One').id).not.toBe(screen.getByLabelText('Two').id)
  })
})
