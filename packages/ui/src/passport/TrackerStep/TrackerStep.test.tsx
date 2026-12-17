import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { StatusPill } from '../../basic/StatusPill'
import { expectNoAxeViolations } from '../../test/axe'
import { Tracker, TrackerStep } from './TrackerStep'

const step = (el: HTMLElement) => el.closest('li') as HTMLElement
const circle = (li: HTMLElement) => li.querySelector('span.rounded-full') as HTMLElement

describe('TrackerStep', () => {
  it('renders a done step: filled circle, check, spoken state, default Done status', async () => {
    const { container } = render(
      <Tracker>
        <TrackerStep state="done" number={1} title="Skills screen" subtitle="Passed" />
      </Tracker>,
    )
    const li = step(screen.getByText('Skills screen'))
    expect(circle(li)).toHaveClass('bg-accent', 'rounded-full', 'size-7')
    expect(circle(li)).toHaveAttribute('aria-hidden', 'true')
    const svg = circle(li).querySelector('svg')!
    expect(svg).toHaveAttribute('stroke', 'currentColor')
    expect(svg).toHaveClass('text-surface')
    expect(circle(li)).not.toHaveTextContent('1')
    expect(li.querySelector('.sr-only')).toHaveTextContent('Done:')
    const status = screen.getByText('Done', { selector: '.text-status-ok' })
    // Read once, from the sr-only prefix: the visible default status is hidden.
    expect(status).toHaveAttribute('aria-hidden', 'true')
    expect(li).not.toHaveAttribute('aria-current')
    expect(li).not.toHaveClass('bg-wash')
    await expectNoAxeViolations(container)
  })

  it('lets a custom status replace the default Done', async () => {
    const { container } = render(
      <Tracker>
        <TrackerStep state="done" number={1} title="Skills screen" status="Passed" />
      </Tracker>,
    )
    expect(screen.getByText('Passed')).toBeInTheDocument()
    expect(screen.queryByText('Done', { selector: '.text-status-ok' })).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('renders a current step: outlined number, wash row, aria-current, spoken state, status slot', async () => {
    const { container } = render(
      <Tracker>
        <TrackerStep
          state="current"
          number={4}
          title="Build challenge"
          subtitle="Submitted Nov 27"
          status={<StatusPill status="info">In review</StatusPill>}
        />
      </Tracker>,
    )
    const li = step(screen.getByText('Build challenge'))
    expect(li).toHaveAttribute('aria-current', 'step')
    expect(li).toHaveClass('bg-wash')
    expect(circle(li)).toHaveClass('border-2', 'border-accent', 'text-accent')
    expect(circle(li)).toHaveTextContent('4')
    expect(li.querySelector('.sr-only')).toHaveTextContent('Current step:')
    expect(screen.getByText('In review')).toBeInTheDocument()
    expect(screen.queryByText('Done')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('renders an upcoming step: hairline circle, soft title, spoken state, no status', async () => {
    const { container } = render(
      <Tracker>
        <TrackerStep state="upcoming" number={5} title="Live defense" />
      </Tracker>,
    )
    const li = step(screen.getByText('Live defense'))
    expect(circle(li)).toHaveClass('border', 'border-hairline', 'text-ink-soft')
    expect(circle(li)).toHaveTextContent('5')
    expect(screen.getByText('Live defense')).toHaveClass('text-ink-soft')
    expect(li.querySelector('.sr-only')).toHaveTextContent('Upcoming:')
    expect(li).not.toHaveAttribute('aria-current')
    expect(li).not.toHaveClass('bg-wash')
    expect(screen.queryByText('Done')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('shows children under a step in any state, indented to the title', async () => {
    const { container } = render(
      <Tracker>
        <TrackerStep state="done" number={1} title="One">
          <p>Shown on done</p>
        </TrackerStep>
        <TrackerStep state="current" number={2} title="Two">
          <p>Shown on current</p>
        </TrackerStep>
        <TrackerStep state="upcoming" number={3} title="Three">
          <p>Shown on upcoming</p>
        </TrackerStep>
      </Tracker>,
    )
    for (const text of ['Shown on done', 'Shown on current', 'Shown on upcoming']) {
      expect(screen.getByText(text).parentElement).toHaveClass('ml-[46px]')
    }
    await expectNoAxeViolations(container)
  })

  it('adds no content wrapper when a current step has no children', () => {
    render(
      <Tracker>
        <TrackerStep state="current" number={2} title="Two" />
      </Tracker>,
    )
    expect(step(screen.getByText('Two')).querySelector('.ml-\\[46px\\]')).toBeNull()
  })

  it('gives the current row the taller padding from sm up', () => {
    render(
      <Tracker>
        <TrackerStep state="current" number={1} title="Now" />
        <TrackerStep state="upcoming" number={2} title="Later" />
      </Tracker>,
    )
    const [current, upcoming] = screen.getAllByRole('listitem')
    expect(current).toHaveClass('sm:py-5')
    expect(upcoming).toHaveClass('sm:py-4')
    expect(upcoming).not.toHaveClass('sm:py-5')
  })

  it('merges className and passes other props to the li', () => {
    render(
      <Tracker>
        <TrackerStep state="upcoming" number={5} title="Live" className="mt-2" data-testid="s" />
      </Tracker>,
    )
    expect(screen.getByTestId('s')).toHaveClass('mt-2', 'border-b', 'border-line')
  })
})

describe('Tracker', () => {
  it('renders an ordered list of list items with the bordered surface', async () => {
    const { container } = render(
      <Tracker aria-label="Onboarding steps">
        <TrackerStep state="done" number={1} title="One" />
        <TrackerStep state="current" number={2} title="Two" />
        <TrackerStep state="upcoming" number={3} title="Three" />
      </Tracker>,
    )
    const list = screen.getByRole('list', { name: 'Onboarding steps' })
    expect(list.tagName).toBe('OL')
    expect(list).toHaveClass('list-none', 'm-0', 'p-0', 'border', 'border-line', 'bg-surface')
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    for (const li of items) expect(li.parentElement).toBe(list)
    expect(items[2]).toHaveClass('last:border-b-0')
    await expectNoAxeViolations(container)
  })

  it('does not put anything in the tab order by itself', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Tracker>
          <TrackerStep state="current" number={1} title="One" />
        </Tracker>
        <button type="button">After</button>
      </>,
    )
    await user.tab()
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus()
  })
})
