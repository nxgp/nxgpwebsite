import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { AINote } from './AINote'

afterEach(() => vi.restoreAllMocks())

const label = 'Scout draft, checked by NXGP'

describe('AINote', () => {
  it('is a region named by its label, and shows the label and body', async () => {
    const { container } = render(<AINote label={label}>Body text</AINote>)
    const region = screen.getByRole('region', { name: label })
    expect(region.tagName).toBe('SECTION')
    // Named by the visible label, not a duplicate aria-label.
    expect(region).not.toHaveAttribute('aria-label')
    expect(region.getAttribute('aria-labelledby')).toBe(within(region).getByText(label).id)
    expect(within(region).getByText(label)).toBeVisible()
    expect(within(region).getByText(label)).toHaveClass('label-app', 'text-accent')
    expect(within(region).getByText('Body text')).toBeVisible()
    await expectNoAxeViolations(container)
  })

  it('styles the note variant by default: wash fill, no border, navy text', async () => {
    const { container } = render(<AINote label={label}>Body</AINote>)
    const region = screen.getByRole('region')
    expect(region).toHaveClass('bg-wash', 'px-4', 'py-3.5', 'gap-1.5', 'flex', 'flex-col')
    expect(region).not.toHaveClass('border')
    expect(screen.getByText('Body')).toHaveClass('text-app-small', 'leading-relaxed')
    expect(region).toHaveClass('text-navy')
    await expectNoAxeViolations(container)
  })

  it('styles the panel variant: surface fill, navy border, ink text', async () => {
    const { container } = render(
      <AINote label={label} variant="panel">
        Body
      </AINote>,
    )
    const region = screen.getByRole('region')
    expect(region).toHaveClass('bg-surface', 'border', 'border-navy', 'text-ink')
    expect(region).not.toHaveClass('bg-wash')
    await expectNoAxeViolations(container)
  })

  it('renders an optional footer in the caption style', async () => {
    const { container } = render(
      <AINote label={label} footer="Built from the project notes.">
        Body
      </AINote>,
    )
    expect(screen.getByText('Built from the project notes.')).toHaveClass('text-app-caption', 'text-ink-soft')
    await expectNoAxeViolations(container)
  })

  it('has no footer element without a footer', () => {
    render(<AINote label={label}>Body</AINote>)
    expect(document.querySelector('.text-app-caption')).toBeNull()
  })

  it.each(['', '  '])('renders nothing and logs an error for label %j', (blank) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<AINote label={blank}>Body</AINote>)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]?.[0]).toMatch(/AINote/)
  })
})
