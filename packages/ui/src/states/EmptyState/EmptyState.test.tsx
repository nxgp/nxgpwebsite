import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '../../basic/Button/Button'
import { expectNoAxeViolations } from '../../test/axe'
import { EmptyState } from './EmptyState'

afterEach(() => vi.restoreAllMocks())

describe('EmptyState', () => {
  it('renders the title as an h3 by default, in the board box', async () => {
    const { container } = render(<EmptyState title="Nothing here yet">Check back later.</EmptyState>)
    const heading = screen.getByRole('heading', { level: 3, name: 'Nothing here yet' })
    expect(heading.tagName).toBe('H3')
    expect(heading).toHaveClass('text-[16px]', 'font-medium', 'text-navy', 'm-0')
    const box = container.firstElementChild
    expect(box).toHaveClass('border', 'border-line', 'bg-surface', 'p-[22px]', 'min-h-[150px]', 'flex', 'flex-col', 'gap-3')
    expect(box?.className).not.toMatch(/rounded/)
    await expectNoAxeViolations(container)
  })

  it.each([2, 4] as const)('renders an h%i when headingLevel is %i', async (level) => {
    const { container } = render(<EmptyState title="Nothing here yet" headingLevel={level} />)
    expect(screen.getByRole('heading', { level, name: 'Nothing here yet' }).tagName).toBe(`H${level}`)
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('shows the sentence in the body style', () => {
    render(<EmptyState title="Nothing here yet">New submissions appear here.</EmptyState>)
    expect(screen.getByText('New submissions appear here.')).toHaveClass(
      'text-app-small',
      'leading-relaxed',
      'text-ink-soft',
    )
  })

  it('renders both actions and they work from the keyboard', async () => {
    const user = userEvent.setup()
    const onPrimary = vi.fn()
    const onSecondary = vi.fn()
    const { container } = render(
      <EmptyState
        title="Who do you need?"
        primaryAction={<Button onClick={onPrimary}>Post a brief</Button>}
        secondaryAction={
          <Button variant="secondary" onClick={onSecondary}>
            Browse talent
          </Button>
        }
      >
        Describe the role in a sentence.
      </EmptyState>,
    )
    const primary = screen.getByRole('button', { name: 'Post a brief' })
    const secondary = screen.getByRole('button', { name: 'Browse talent' })
    expect(primary.parentElement).toHaveClass('flex', 'flex-wrap', 'gap-2')
    await user.tab()
    expect(primary).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onPrimary).toHaveBeenCalledOnce()
    await user.tab()
    expect(secondary).toHaveFocus()
    await user.keyboard(' ')
    expect(onSecondary).toHaveBeenCalledOnce()
    await expectNoAxeViolations(container)
  })

  it('renders a single secondary action on its own', async () => {
    const { container } = render(
      <EmptyState title="Nothing here yet" secondaryAction={<Button variant="secondary">Check your profile</Button>} />,
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)
    await expectNoAxeViolations(container)
  })

  it('has no actions row when there are no actions (all-clear states)', async () => {
    const { container } = render(
      <EmptyState title="No profiles waiting for review">New submissions appear here.</EmptyState>,
    )
    expect(container.querySelector('.flex-wrap')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('renders nothing and logs an error without a title', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<EmptyState title="  ">Body.</EmptyState>)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
  })

  it('passes other props through', () => {
    render(<EmptyState title="Nothing here yet" data-testid="box" />)
    expect(screen.getByTestId('box')).toBeInTheDocument()
  })
})
