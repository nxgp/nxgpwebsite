import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { SourceChip } from './SourceChip'

afterEach(() => vi.restoreAllMocks())

describe('SourceChip', () => {
  it('renders a link with href, reachable by Tab, with a focus ring', async () => {
    const user = userEvent.setup()
    const { container } = render(<SourceChip label="Maya: case studies" href="#case-studies" />)
    const link = screen.getByRole('link', { name: 'Maya: case studies' })
    expect(link).toHaveAttribute('href', '#case-studies')
    expect(link).toHaveClass(
      'inline-flex',
      'border',
      'border-hairline',
      'bg-surface',
      'px-2',
      'py-0.5',
      'text-app-caption',
      'text-accent',
      'focus-ring',
      'min-h-6',
      'cursor-pointer',
      'hover:text-navy',
      'hover:border-navy',
    )
    await user.tab()
    expect(link).toHaveFocus()
    await expectNoAxeViolations(container)
  })

  it('renders a plain span without href: not a link, not focusable, no pointer', async () => {
    const user = userEvent.setup()
    const { container } = render(<SourceChip label="Maya: case studies" />)
    const el = screen.getByText('Maya: case studies')
    expect(el.tagName).toBe('SPAN')
    expect(screen.queryByRole('link')).toBeNull()
    expect(el).not.toHaveClass('cursor-pointer', 'focus-ring')
    await user.tab()
    expect(el).not.toHaveFocus()
    await expectNoAxeViolations(container)
  })

  it('renders nothing and logs an error without a label', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<SourceChip label=" " href="#x" />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
  })
})
