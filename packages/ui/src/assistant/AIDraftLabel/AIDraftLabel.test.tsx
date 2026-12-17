import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { AIDraftLabel } from './AIDraftLabel'

afterEach(() => vi.restoreAllMocks())

describe('AIDraftLabel', () => {
  it('renders visible mono uppercase text in a span, in the accent tone by default', async () => {
    const { container } = render(<AIDraftLabel>Scout draft, checked by NXGP</AIDraftLabel>)
    const el = screen.getByText('Scout draft, checked by NXGP')
    expect(el.tagName).toBe('SPAN')
    expect(el).toHaveClass('label-app', 'text-accent')
    expect(el).not.toHaveClass('text-[10.5px]')
    expect(el).not.toHaveAttribute('aria-hidden')
    await expectNoAxeViolations(container)
  })

  it('has an ok tone', async () => {
    const { container } = render(<AIDraftLabel tone="ok">Fits you · Scout</AIDraftLabel>)
    const el = screen.getByText('Fits you · Scout')
    expect(el).toHaveClass('text-status-ok')
    expect(el).not.toHaveClass('text-accent')
    await expectNoAxeViolations(container)
  })

  it('has a peri tone for dark panels', async () => {
    const { container } = render(
      <div className="bg-navy">
        <AIDraftLabel tone="peri">Scout summary of your briefs</AIDraftLabel>
      </div>,
    )
    const el = screen.getByText('Scout summary of your briefs')
    expect(el).toHaveClass('text-peri')
    expect(el).not.toHaveClass('text-accent')
    await expectNoAxeViolations(container)
  })

  it('passes className through', () => {
    render(<AIDraftLabel className="block">Scout draft</AIDraftLabel>)
    expect(screen.getByText('Scout draft')).toHaveClass('block', 'label-app')
  })

  it.each(['', '   '])('renders nothing and logs an error for %j', (text) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<AIDraftLabel>{text}</AIDraftLabel>)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]?.[0]).toMatch(/AIDraftLabel/)
  })
})
