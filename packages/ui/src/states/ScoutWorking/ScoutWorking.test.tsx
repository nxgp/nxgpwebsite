import { render, screen, waitFor, within } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { ScoutWorking } from './ScoutWorking'
import type { ScoutWorkingStep } from './ScoutWorking'

afterEach(() => vi.restoreAllMocks())

const steps: ScoutWorkingStep[] = [
  { label: 'Read your brief and call notes', state: 'done' },
  { label: 'Filtered published Mobile developers', state: 'done' },
  { label: 'Checking availability and overlap', state: 'current' },
  { label: 'Write why each person fits', state: 'pending' },
]

const props = { title: 'Scout is building your shortlist', steps, onStop: () => {} }

describe('ScoutWorking', () => {
  it('is a plain box with a heading and an ordered list of steps', async () => {
    const { container } = render(<ScoutWorking {...props} />)
    expect(container.firstElementChild).not.toHaveAttribute('role')
    expect(screen.getByRole('heading', { level: 3, name: 'Scout is building your shortlist' })).toBeInTheDocument()
    const list = screen.getByRole('list')
    expect(list.tagName).toBe('OL')
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)
    await expectNoAxeViolations(container)
  })

  it('announces only the step in progress, never the heading, list or Stop button', async () => {
    render(<ScoutWorking {...props} />)
    const status = screen.getByRole('status')
    expect(status).toHaveClass('sr-only')
    await waitFor(() =>
      expect(status).toHaveTextContent('In progress: Checking availability and overlap, step 3 of 4'),
    )
    expect(status).not.toHaveTextContent('Scout is building your shortlist')
    expect(status).not.toHaveTextContent('Write why each person fits')
    expect(within(status).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Stop' }).closest('[role="status"]')).toBeNull()
  })

  it('updates the announcement as the caller moves the steps on, and says when all are done', async () => {
    const { rerender } = render(<ScoutWorking {...props} />)
    const status = screen.getByRole('status')
    const next: ScoutWorkingStep[] = steps.map((step, i) => ({
      ...step,
      state: i < 3 ? 'done' : 'current',
    }))
    rerender(<ScoutWorking {...props} steps={next} />)
    await waitFor(() => expect(status).toHaveTextContent('In progress: Write why each person fits, step 4 of 4'))
    rerender(<ScoutWorking {...props} steps={steps.map((step) => ({ ...step, state: 'done' }))} />)
    await waitFor(() => expect(status).toHaveTextContent('All steps done'))
    expect(screen.getByRole('status')).toBe(status)
  })

  it('mounts the status empty, so screen readers hear the text arrive', () => {
    const html = renderToStaticMarkup(<ScoutWorking {...props} />)
    expect(html).toContain('<span role="status" class="sr-only"></span>')
  })

  it('says each step state in words and marks only the current step', () => {
    render(<ScoutWorking {...props} />)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Done: Read your brief and call notes')
    expect(items[1]).toHaveTextContent('Done: Filtered published Mobile developers')
    expect(items[2]).toHaveTextContent('In progress: Checking availability and overlap…')
    expect(items[3]).toHaveTextContent('Next: Write why each person fits')
    expect(items.map((li) => li.getAttribute('aria-current'))).toEqual([null, null, 'step', null])
    expect(within(items[0]).getByText('Done:')).toHaveClass('sr-only')
    expect(within(items[2]).getByText('In progress:')).toHaveClass('sr-only')
    expect(within(items[3]).getByText('Next:')).toHaveClass('sr-only')
  })

  it('styles done, current and pending by state, and hides the check and ellipsis from screen readers', () => {
    render(<ScoutWorking {...props} />)
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveClass('text-status-ok')
    expect(items[2]).toHaveClass('font-medium', 'text-navy')
    expect(items[3]).toHaveClass('text-ink-faint')
    const check = within(items[0]).getByText('✓')
    expect(check).toHaveAttribute('aria-hidden', 'true')
    expect(within(items[2]).getByText('…')).toHaveAttribute('aria-hidden', 'true')
    expect(within(items[3]).queryByText('✓')).toBeNull()
  })

  it('Stop fires onStop from the keyboard', async () => {
    const user = userEvent.setup()
    const onStop = vi.fn()
    const { container } = render(<ScoutWorking {...props} onStop={onStop} />)
    const stop = screen.getByRole('button', { name: 'Stop' })
    expect(stop).toHaveClass('bg-surface')
    await user.tab()
    expect(stop).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onStop).toHaveBeenCalledOnce()
    await user.keyboard(' ')
    expect(onStop).toHaveBeenCalledTimes(2)
    await expectNoAxeViolations(container)
  })

  it('lets the stop label and heading level change', async () => {
    const { container } = render(<ScoutWorking {...props} stopLabel="Stop here" headingLevel={2} />)
    expect(screen.getByRole('button', { name: 'Stop here' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('requires onStop at the type level', () => {
    // @ts-expect-error onStop is required: Scout's work can always be stopped.
    const element = <ScoutWorking title="Scout is working" steps={[]} />
    expect(element).toBeDefined()
  })

  it('logs an error once when more than one step is current, and stays quiet otherwise', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ScoutWorking {...props} />)
    expect(error).not.toHaveBeenCalled()
    const twoCurrent: ScoutWorkingStep[] = steps.map((step, i) => ({
      ...step,
      state: i === 1 || i === 2 ? 'current' : step.state,
    }))
    render(<ScoutWorking {...props} steps={twoCurrent} />)
    expect(error).toHaveBeenCalledOnce()
  })

  it('renders nothing and logs an error without a title', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<ScoutWorking {...props} title="" />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
  })
})
