import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { StatusPill } from './StatusPill'

afterEach(() => vi.restoreAllMocks())

describe('StatusPill', () => {
  it.each([
    ['ok', 'Shortlist ready', 'bg-status-ok-fill', 'text-status-ok'],
    ['warn', 'Waiting for you', 'bg-status-warn-fill', 'text-status-warn'],
    ['info', 'In review', 'bg-status-info-fill', 'text-status-info'],
    ['neutral', 'Completed', 'bg-status-neutral-fill', 'text-status-neutral'],
    ['danger', 'Needs a fix', 'bg-status-danger-fill', 'text-status-danger'],
  ] as const)('renders %s with its word and token pair', async (status, word, fill, text) => {
    const { container } = render(<StatusPill status={status}>{word}</StatusPill>)
    expect(screen.getByText(word)).toHaveClass(fill, text, 'text-app-caption', 'px-2.5', 'py-[3px]')
    await expectNoAxeViolations(container)
  })

  it.each(['', '   '])('renders nothing and logs an error for %j', (word) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<StatusPill status="ok">{word}</StatusPill>)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('does not log for a real word', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<StatusPill status="ok">Done</StatusPill>)
    expect(error).not.toHaveBeenCalled()
  })
})
