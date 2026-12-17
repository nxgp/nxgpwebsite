import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { SkipLink } from './SkipLink'

describe('SkipLink', () => {
  it('links to #content with the text "Skip to content" by default', () => {
    render(<SkipLink />)
    const link = screen.getByRole('link', { name: 'Skip to content' })
    expect(link).toHaveAttribute('href', '#content')
  })

  it('takes a target id and children', () => {
    render(<SkipLink targetId="main-region">Skip to the page</SkipLink>)
    expect(screen.getByRole('link', { name: 'Skip to the page' })).toHaveAttribute('href', '#main-region')
  })

  it('is hidden until focused, then visible with a focus ring and a 44px target', () => {
    render(<SkipLink />)
    expect(screen.getByRole('link')).toHaveClass(
      'sr-only',
      'focus:not-sr-only',
      'focus:absolute',
      'focus:top-0',
      'focus:left-0',
      'focus:z-50',
      'focus:bg-surface',
      'focus:text-accent',
      'focus:border',
      'focus:border-accent',
      'focus:px-4',
      'focus:py-2',
      'focus:min-h-touch',
      'focus-ring',
    )
  })

  it('is the first Tab stop when placed first', async () => {
    const user = userEvent.setup()
    render(
      <>
        <SkipLink />
        <a href="#elsewhere">Elsewhere</a>
        <main id="content" tabIndex={-1}>
          <h1>Page</h1>
        </main>
      </>,
    )
    await user.tab()
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Elsewhere' })).toHaveFocus()
  })

  it('has no axe violations', async () => {
    const { container } = render(
      <>
        <SkipLink />
        <main id="content" tabIndex={-1}>
          <h1>Page</h1>
        </main>
      </>,
    )
    await expectNoAxeViolations(container)
  })

  it('has square corners', () => {
    render(<SkipLink />)
    expect(screen.getByRole('link').className).not.toMatch(/roun[d]ed/)
  })
})
