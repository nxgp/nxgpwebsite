import { render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { DraftingStatus } from './DraftingStatus'

afterEach(() => vi.restoreAllMocks())

describe('DraftingStatus', () => {
  it('is a plain box with a heading and the default sentence', async () => {
    const { container } = render(<DraftingStatus title="Turning your description into requirements" />)
    expect(container.firstElementChild).not.toHaveAttribute('role')
    expect(
      screen.getByRole('heading', { level: 3, name: 'Turning your description into requirements' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText("You'll check every field before anything is sent.", { selector: 'p' }),
    ).toHaveClass('text-app-small', 'text-ink-soft')
    // No time commitment in the copy: Scout's speed is not known yet.
    expect(container).not.toHaveTextContent(/few\s+seconds/i)
    await expectNoAxeViolations(container)
  })

  it('announces the title and sentence through a hidden status that fills after mount', async () => {
    const html = renderToStaticMarkup(<DraftingStatus title="Drafting" />)
    expect(html).toContain('<span role="status" class="sr-only"></span>')
    render(<DraftingStatus title="Turning your description into requirements" />)
    const status = screen.getByRole('status')
    expect(status).toHaveClass('sr-only')
    await waitFor(() =>
      expect(status).toHaveTextContent(
        "Turning your description into requirements. You'll check every field before anything is sent.",
      ),
    )
    expect(status).not.toHaveTextContent(/few\s+seconds/i)
  })

  it('announces only the title when the sentence is not plain text', async () => {
    render(
      <DraftingStatus title="Drafting" headingLevel={2}>
        <strong>Reading</strong> your notes.
      </DraftingStatus>,
    )
    expect(screen.getByRole('heading', { level: 2, name: 'Drafting' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^Drafting$/))
  })

  it.each([
    ['Drafting…', 'Drafting… Reading your notes.'],
    ['Drafting?', 'Drafting? Reading your notes.'],
    ['Drafting!', 'Drafting! Reading your notes.'],
    ['Drafting.', 'Drafting. Reading your notes.'],
  ])('does not double the punctuation when the title is "%s"', async (title, expected) => {
    render(<DraftingStatus title={title}>Reading your notes.</DraftingStatus>)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(expected))
    expect(screen.getByRole('status').textContent).toBe(expected)
  })

  it('announces just the title when the sentence is empty or only spaces', async () => {
    const { rerender } = render(<DraftingStatus title="Drafting">{''}</DraftingStatus>)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Drafting'))
    rerender(<DraftingStatus title="Drafting…">{'   '}</DraftingStatus>)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Drafting…'))
  })

  it('has no bar without progress', () => {
    render(<DraftingStatus title="Drafting" />)
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('has no bar for a progress that is not a number', () => {
    render(<DraftingStatus title="Drafting" progress={Number.NaN} />)
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('shows a determinate bar named after the title when progress is given', async () => {
    const { container } = render(<DraftingStatus title="Turning your description into requirements" progress={60} />)
    const bar = screen.getByRole('progressbar', { name: 'Turning your description into requirements' })
    expect(bar).toHaveAttribute('aria-valuenow', '60')
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
    expect(bar).toHaveClass('h-1.5', 'bg-line')
    const fill = bar.firstElementChild as HTMLElement
    expect(fill).toHaveClass('bg-accent')
    expect(fill.style.width).toBe('60%')
    await expectNoAxeViolations(container)
  })

  it.each([
    [-20, '0'],
    [0, '0'],
    [100, '100'],
    [180, '100'],
  ])('clamps progress %i to %s', async (progress, expected) => {
    const { container } = render(<DraftingStatus title="Drafting" progress={progress} />)
    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAttribute('aria-valuenow', expected)
    expect((bar.firstElementChild as HTMLElement).style.width).toBe(`${expected}%`)
    await expectNoAxeViolations(container)
  })

  it('lets the sentence be replaced', () => {
    render(<DraftingStatus title="Drafting">Reading your notes.</DraftingStatus>)
    expect(screen.getByText('Reading your notes.', { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByText(/You'll check every field/)).toBeNull()
  })

  it('renders nothing and logs an error without a title', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<DraftingStatus title=" " />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
  })
})
