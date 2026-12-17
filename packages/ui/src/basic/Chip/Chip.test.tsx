import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { Chip } from './Chip'

describe('Chip', () => {
  it('renders the default variant as plain text', async () => {
    const { container } = render(<Chip label="Expo" />)
    expect(screen.getByText('Expo')).toHaveClass(
      'border-hairline',
      'bg-surface',
      'text-ink-soft',
      'inline-flex',
      'text-app-caption',
      'px-2.5',
      'py-[3px]',
    )
    expect(screen.queryByRole('button')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('renders the verified variant with a hidden check and spoken "(verified)"', async () => {
    const { container } = render(<Chip variant="verified" label="React Native" />)
    const chip = screen.getByText('React Native')
    expect(chip).toHaveClass('border-accent', 'bg-wash', 'text-navy')
    expect(chip.querySelector('[aria-hidden="true"]')).toHaveTextContent('✓')
    expect(chip.querySelector('.sr-only')).toHaveTextContent('(verified)')
    expect(chip).toHaveTextContent(/^React Native\s*✓\s*\(verified\)$/)
    await expectNoAxeViolations(container)
  })

  it('renders the filter variant as plain text without handlers', async () => {
    const { container } = render(<Chip variant="filter" label="TypeScript" />)
    expect(screen.getByText('TypeScript')).toHaveClass('border-accent', 'bg-surface', 'text-navy')
    expect(screen.queryByRole('button')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('makes the filter label a named edit button (label in name) and adds a named remove button', async () => {
    const onEdit = vi.fn()
    const onRemove = vi.fn()
    const user = userEvent.setup()
    const { container } = render(
      <Chip variant="filter" label="Overlaps your time zone" onEdit={onEdit} onRemove={onRemove} />,
    )
    const edit = screen.getByRole('button', { name: 'Edit filter: Overlaps your time zone' })
    const remove = screen.getByRole('button', { name: 'Remove filter: Overlaps your time zone' })
    expect(edit).toHaveClass('focus-ring')
    expect(remove).toHaveClass('focus-ring', 'min-h-6', 'min-w-6')
    expect(remove.querySelector('[aria-hidden="true"]')).toHaveTextContent('×')

    await user.tab()
    expect(edit).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onEdit).toHaveBeenCalledTimes(1)

    await user.tab()
    expect(remove).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onRemove).toHaveBeenCalledTimes(2)
    expect(onEdit).toHaveBeenCalledTimes(1)
    await expectNoAxeViolations(container)
  })

  it('shows only a remove button when only onRemove is given', async () => {
    const onRemove = vi.fn()
    const user = userEvent.setup()
    const { container } = render(<Chip variant="filter" label="TypeScript" onRemove={onRemove} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Remove filter: TypeScript' }))
    expect(onRemove).toHaveBeenCalledTimes(1)
    await expectNoAxeViolations(container)
  })

  it('shows only an edit button when only onEdit is given', async () => {
    const onEdit = vi.fn()
    const user = userEvent.setup()
    const { container } = render(<Chip variant="filter" label="TypeScript" onEdit={onEdit} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    const edit = screen.getByRole('button', { name: 'Edit filter: TypeScript' })
    expect(edit).toHaveClass('cursor-pointer', 'hover:text-accent')
    await user.tab()
    expect(edit).toHaveFocus()
    await user.keyboard(' ')
    expect(onEdit).toHaveBeenCalledTimes(1)
    await expectNoAxeViolations(container)
  })

  it('ignores onEdit and onRemove on non-filter chips', () => {
    render(<Chip label="Expo" onEdit={() => {}} onRemove={() => {}} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
