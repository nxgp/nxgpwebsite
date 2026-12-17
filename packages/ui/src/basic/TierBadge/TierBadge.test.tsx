import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { TierBadge } from './TierBadge'

describe('TierBadge', () => {
  it.each([
    ['verified', 'Verified', 'bg-ink-soft'],
    ['certified', 'Certified', 'bg-accent'],
    ['core', 'Nx Core', 'bg-navy'],
  ] as const)('renders %s as the word "%s"', async (tier, label, bg) => {
    const { container } = render(<TierBadge tier={tier} />)
    const el = screen.getByText(label)
    expect(el).toHaveClass(bg, 'text-surface', 'text-app-caption', 'px-2.5', 'py-1')
    expect(el.children).toHaveLength(0)
    await expectNoAxeViolations(container)
  })

  it('merges className and native attributes', () => {
    render(<TierBadge tier="core" className="ml-2" data-testid="t" />)
    expect(screen.getByTestId('t')).toHaveClass('ml-2', 'bg-navy')
  })
})
