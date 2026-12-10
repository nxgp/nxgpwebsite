import { render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { Skeleton } from './Skeleton'

afterEach(() => vi.restoreAllMocks())

describe('Skeleton', () => {
  it('announces what is loading through a hidden status that fills after mount, and hides the bars', async () => {
    const { container } = render(<Skeleton variant="profile" label="shortlist" />)
    const box = container.firstElementChild as HTMLElement
    // The visible box is not a live region and is not busy: busy regions hold back announcements.
    expect(box).not.toHaveAttribute('role')
    expect(box).not.toHaveAttribute('aria-busy')
    const status = screen.getByRole('status')
    expect(status).toHaveClass('sr-only')
    expect(await screen.findByText('Loading shortlist')).toBe(status)
    const hidden = box.querySelector('[aria-hidden="true"]')
    expect(hidden).not.toBeNull()
    expect(hidden?.querySelectorAll('span').length).toBeGreaterThan(0)
    // Everything that is not the status sits inside the hidden group.
    expect(box.children).toHaveLength(2)
    await expectNoAxeViolations(container)
  })

  it('mounts the status empty, so screen readers hear the text arrive', () => {
    const html = renderToStaticMarkup(<Skeleton variant="list" label="shortlist" />)
    expect(html).toContain('<span role="status" class="sr-only"></span>')
    expect(html).not.toContain('Loading shortlist')
  })

  it('has grey bars that pulse only when motion is allowed', () => {
    const { container } = render(<Skeleton variant="profile" label="profile" />)
    const bars = container.querySelectorAll('.bg-line')
    expect(bars.length).toBeGreaterThan(0)
    bars.forEach((bar) => {
      expect(bar).toHaveClass('motion-safe:animate-pulse')
      expect(bar.className).not.toMatch(/(^|\s)animate-pulse/)
    })
  })

  it('profile and list have different structures', async () => {
    const { container: profile } = render(<Skeleton variant="profile" label="profile" />)
    const profileBars = profile.querySelectorAll('.bg-line').length
    const profileSquares = profile.querySelectorAll('.size-12').length
    const { container: list } = render(<Skeleton variant="list" label="shortlist" />)
    const listBars = list.querySelectorAll('.bg-line').length
    const listSquares = list.querySelectorAll('.size-10').length
    expect(profileSquares).toBe(1)
    expect(listSquares).toBe(4)
    expect(profileBars).toBe(1 + 2 + 3)
    expect(listBars).toBe(4 * 3)
    expect(profileBars).not.toBe(listBars)
    await expectNoAxeViolations(profile)
    await expectNoAxeViolations(list)
  })

  it('uses the shared box with square corners', () => {
    const { container } = render(<Skeleton variant="list" label="shortlist" />)
    expect(container.firstElementChild).toHaveClass('border', 'border-line', 'bg-surface', 'p-[22px]')
    expect(container.innerHTML).not.toMatch(/rounded/)
  })

  it('renders nothing and logs an error without a label', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<Skeleton variant="list" label="" />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledOnce()
  })
})
