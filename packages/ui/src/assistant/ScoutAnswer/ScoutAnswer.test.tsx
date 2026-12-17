import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '../../basic/Button/Button'
import { expectNoAxeViolations } from '../../test/axe'
import { ScoutAnswer } from './ScoutAnswer'

describe('ScoutAnswer', () => {
  it('is a named group with the answer in a paragraph', async () => {
    const { container } = render(<ScoutAnswer sources={[]}>Maya has built two apps.</ScoutAnswer>)
    expect(screen.getByRole('group', { name: 'Scout answer' })).toBeInTheDocument()
    const p = screen.getByText('Maya has built two apps.')
    expect(p.tagName).toBe('P')
    expect(p).toHaveClass('text-app-small', 'leading-relaxed', 'text-ink')
    await expectNoAxeViolations(container)
  })

  it('lists the sources as links in a list, after a "Sources:" label', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <ScoutAnswer
        sources={[
          { label: 'Maya: case studies', href: '#maya' },
          { label: 'Tomás: track record', href: '#tomas' },
        ]}
      >
        Answer.
      </ScoutAnswer>,
    )
    const list = screen.getByRole('list', { name: 'Sources:' })
    expect(list).toHaveClass('list-none')
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    const links = within(list).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Maya: case studies', 'Tomás: track record'])
    expect(links[0]).toHaveAttribute('href', '#maya')
    expect(screen.getByText('Sources:')).toHaveClass('text-ink-soft')
    expect(screen.queryByText('Sources: none found')).toBeNull()
    await user.tab()
    expect(links[0]).toHaveFocus()
    await user.tab()
    expect(links[1]).toHaveFocus()
    await expectNoAxeViolations(container)
  })

  it('renders a source without href as plain text', () => {
    render(<ScoutAnswer sources={[{ label: 'Intake form' }]}>Answer.</ScoutAnswer>)
    expect(screen.getByText('Intake form')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('says "Sources: none found" with no list when sources is empty', async () => {
    const { container } = render(<ScoutAnswer sources={[]}>Answer.</ScoutAnswer>)
    expect(screen.getByText('Sources: none found')).toHaveClass('text-ink-soft', 'text-app-caption')
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText('Sources:')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('ignores sources with a blank label, so all-blank means "none found"', () => {
    render(
      <ScoutAnswer sources={[{ label: ' ' }, { label: '', href: '/x' }]}>Answer.</ScoutAnswer>,
    )
    expect(screen.getByText('Sources: none found')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('keeps the real sources when only some labels are blank', () => {
    render(<ScoutAnswer sources={[{ label: '' }, { label: 'Case studies', href: '/c' }]}>Answer.</ScoutAnswer>)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('renders actions below the text', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const { container } = render(
      <ScoutAnswer
        sources={[]}
        actions={
          <Button size="sm" variant="secondary" onClick={onClick}>
            Add to intro questions
          </Button>
        }
      >
        Ask her on the intro call.
      </ScoutAnswer>,
    )
    const button = screen.getByRole('button', { name: 'Add to intro questions' })
    const text = screen.getByText('Ask her on the intro call.')
    expect(text.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.tab()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledOnce()
    await expectNoAxeViolations(container)
  })

  it('does not render an actions row without actions', () => {
    const { container } = render(<ScoutAnswer sources={[]}>Answer.</ScoutAnswer>)
    expect(container.querySelector('button')).toBeNull()
    expect(container.querySelector('.flex-wrap')).toBeNull()
  })

  it('makes sources a required prop at the type level', () => {
    // @ts-expect-error sources is required: every answer cites or says it has none.
    const element = <ScoutAnswer>Answer.</ScoutAnswer>
    expect(element).toBeDefined()
  })
})
