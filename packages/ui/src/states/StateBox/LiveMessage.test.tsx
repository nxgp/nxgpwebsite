import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIVE_MESSAGE_DELAY_MS, LiveMessage } from './LiveMessage'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LiveMessage', () => {
  it('is an empty status right after render', () => {
    render(<LiveMessage text="Drafting" />)
    const status = screen.getByRole('status')
    expect(status).toHaveClass('sr-only')
    expect(status).toBeEmptyDOMElement()
  })

  it('is still empty just before the delay', () => {
    render(<LiveMessage text="Drafting" />)
    act(() => {
      vi.advanceTimersByTime(LIVE_MESSAGE_DELAY_MS - 1)
    })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('is filled once the delay has passed', () => {
    render(<LiveMessage text="Drafting" />)
    act(() => {
      vi.advanceTimersByTime(LIVE_MESSAGE_DELAY_MS)
    })
    expect(screen.getByRole('status')).toHaveTextContent('Drafting')
  })

  it('shows changed text after the same delay', () => {
    const { rerender } = render(<LiveMessage text="One" />)
    act(() => {
      vi.advanceTimersByTime(LIVE_MESSAGE_DELAY_MS)
    })
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('One')
    rerender(<LiveMessage text="Two" />)
    act(() => {
      vi.advanceTimersByTime(LIVE_MESSAGE_DELAY_MS - 1)
    })
    expect(status).toHaveTextContent('One')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(status).toHaveTextContent('Two')
    expect(screen.getByRole('status')).toBe(status)
  })

  it('announces nothing, throws nothing and clears the timer when unmounted before the delay', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount } = render(<LiveMessage text="Drafting" />)
    expect(vi.getTimerCount()).toBe(1)
    act(() => {
      vi.advanceTimersByTime(LIVE_MESSAGE_DELAY_MS - 1)
    })
    expect(() => unmount()).not.toThrow()
    expect(vi.getTimerCount()).toBe(0)
    act(() => {
      vi.advanceTimersByTime(LIVE_MESSAGE_DELAY_MS * 2)
    })
    expect(error).not.toHaveBeenCalled()
  })
})
