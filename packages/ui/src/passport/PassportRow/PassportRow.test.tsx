import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { PassportRow } from './PassportRow'

afterEach(() => vi.restoreAllMocks())

const evidence = { href: '#replay', label: 'Replay' }
const base = {
  title: 'Build challenge · Mobile',
  subtitle: 'Offline sync, hidden tests',
  score: 88,
  passLine: 70,
  evidence,
}

/** The bar track is the aria-hidden element that holds the fill and the tick. */
function bar(container: HTMLElement) {
  const track = container.querySelector('span[aria-hidden="true"].bg-line') as HTMLElement
  return {
    track,
    fill: track.querySelector('.bg-accent') as HTMLElement,
    tick: track.querySelector('.bg-navy') as HTMLElement,
  }
}

describe('PassportRow', () => {
  it('renders the title, subtitle and styled row', async () => {
    const { container } = render(<PassportRow {...base} />)
    expect(screen.getByText('Build challenge · Mobile')).toHaveClass('font-medium', 'text-navy')
    expect(screen.getByText('Offline sync, hidden tests')).toBeVisible()
    expect(container.firstElementChild).toHaveClass(
      'grid',
      'border',
      'border-line',
      'px-3.5',
      'py-3',
      'text-app-small',
    )
    await expectNoAxeViolations(container)
  })

  it('works without a subtitle', async () => {
    const { container } = render(<PassportRow {...base} subtitle={undefined} />)
    expect(screen.queryByText('Offline sync, hidden tests')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it.each([
    ['missing', undefined],
    ['empty', { href: '', label: 'Replay' }],
    ['blank', { href: '   ', label: 'Replay' }],
  ])('renders nothing and logs an error when evidence is %s', (_name, bad) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(
      <PassportRow {...base} evidence={bad as unknown as typeof evidence} />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('does not log when evidence is present', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<PassportRow {...base} />)
    expect(error).not.toHaveBeenCalled()
  })

  it('says the score once to screen readers and hides the bar and number', () => {
    const { container } = render(<PassportRow {...base} />)
    expect(screen.getByText('Score 88 of 100, pass line 70')).toHaveClass('sr-only')
    const { track } = bar(container)
    expect(track).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('88').closest('[aria-hidden="true"]')).toBe(screen.getByText('88'))
    expect(track).toHaveClass('h-2', 'bg-line')
  })

  it('sizes the fill by score and places the tick at the pass line', () => {
    const { container } = render(<PassportRow {...base} />)
    const { fill, tick } = bar(container)
    expect(fill).toHaveStyle({ width: '88%' })
    expect(tick).toHaveStyle({ left: '70%' })
    expect(tick).toHaveClass('w-0.5', '-top-1', '-bottom-1')
  })

  it.each([
    [150, -20, '100%', '0%', 'Score 100 of 100, pass line 0'],
    [-5, 140, '0%', '100%', 'Score 0 of 100, pass line 100'],
    [Number.NaN, Number.NaN, '0%', '0%', 'Score 0 of 100, pass line 0'],
  ])('clamps score %s and pass line %s', (score, passLine, width, left, text) => {
    const { container } = render(<PassportRow {...base} score={score} passLine={passLine} />)
    const { fill, tick } = bar(container)
    expect(fill).toHaveStyle({ width })
    expect(tick).toHaveStyle({ left })
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('names the evidence link after the row and makes it keyboard reachable', async () => {
    const user = userEvent.setup()
    const { container } = render(<PassportRow {...base} />)
    const link = screen.getByRole('link', { name: 'Replay: Build challenge · Mobile' })
    expect(link).toHaveAttribute('href', '#replay')
    expect(link).toHaveClass(
      'focus-ring',
      'min-h-touch',
      'text-accent',
      'font-medium',
      'hover:text-navy',
      'inline-flex',
      'items-center',
      'cursor-pointer',
    )
    await user.tab()
    expect(link).toHaveFocus()
    await expectNoAxeViolations(container)
  })

  it('stacks on narrow screens and uses three columns from sm up', () => {
    const { container } = render(<PassportRow {...base} />)
    expect(container.firstElementChild).toHaveClass('grid-cols-1')
    expect(container.firstElementChild?.className).toContain('sm:grid-cols-[')
  })

  it('keeps rows aligned: link not stretched, fixed-width score, 70px minimum link column, centred tick', () => {
    const { container } = render(<PassportRow {...base} />)
    expect(container.firstElementChild?.className).toContain('minmax(70px,auto)')
    expect(screen.getByRole('link')).toHaveClass('justify-self-start')
    expect(container.querySelector('strong')).toHaveClass('tabular-nums')
    expect(container.querySelector('.bg-navy')).toHaveClass('-translate-x-1/2')
  })

  it('merges className and passes other props to the row', () => {
    render(<PassportRow {...base} className="mt-4" data-testid="row" />)
    expect(screen.getByTestId('row')).toHaveClass('mt-4', 'border-line')
  })
})
