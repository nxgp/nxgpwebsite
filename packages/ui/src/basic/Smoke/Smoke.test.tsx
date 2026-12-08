import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Smoke } from './Smoke'

describe('Smoke', () => {
  it('renders its label', () => {
    render(<Smoke label="Smoke" />)
    expect(screen.getByText('Smoke')).toBeInTheDocument()
  })
  it('adds the ok fill for tone ok', () => {
    render(<Smoke label="Smoke" tone="ok" />)
    expect(screen.getByText('Smoke')).toHaveClass('bg-status-ok-fill')
  })
})
