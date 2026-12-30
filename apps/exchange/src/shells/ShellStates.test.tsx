import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import ClientError from '../app/shells/client/error'
import ClientLoading from '../app/shells/client/[page]/loading'
import DeveloperLoading from '../app/shells/developer/[page]/loading'
import DeveloperError from '../app/shells/developer/error'
import OpsError from '../app/shells/ops/error'
import OpsLoading from '../app/shells/ops/[page]/loading'
import { ShellEmpty, ShellError, ShellLoading } from './ShellStates'
import { count } from './testing'

type Props = Record<string, unknown>

describe('ShellEmpty', () => {
  it('says the page is not built yet and, given back, links to it as the one action', () => {
    const html = renderToStaticMarkup(
      <ShellEmpty back={{ page: { slug: 'home', label: 'Home' }, href: '/exchange/shells/client' }} />,
    )
    expect(html).toContain('<h2')
    expect(html).toContain('Nothing here yet')
    expect(html).toContain('This page isn&#x27;t built yet.')
    expect(html).toMatch(/<a [^>]*href="\/exchange\/shells\/client"[^>]*>Back to Home<\/a>/)
    expect(count(html, '<a ')).toBe(1)
  })

  it('has no action without back, as on a shell index', () => {
    const html = renderToStaticMarkup(<ShellEmpty />)
    expect(html).toContain('Nothing here yet')
    expect(html).toContain('This page isn&#x27;t built yet.')
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('<button')
  })
})

describe('ShellLoading', () => {
  // The "Loading {label}" text goes into the status region after mount (LiveMessage, tested in
  // @nxgp/ui), so the server HTML has the empty status region and the hidden placeholder bars.
  it('renders the skeleton with a status region, not a bare spinner', () => {
    const html = renderToStaticMarkup(<ShellLoading label="Placements" />)
    expect(html).toContain('<span role="status" class="sr-only"></span>')
    expect(html).toContain('<div aria-hidden="true"')
    expect(html).toContain('animate-pulse')
  })

  it('names what is loading', () => {
    const tree = ShellLoading({ label: 'Placements' }) as ReactElement<Props>
    expect(tree.props.label).toBe('Placements')
    expect((ShellLoading({}) as ReactElement<Props>).props.label).toBe('page')
  })
})

describe('ShellError', () => {
  it('says what happened and gives one next step', () => {
    const html = renderToStaticMarkup(<ShellError retryHref="/exchange/shells/ops" />)
    expect(html).toContain('This page didn&#x27;t load')
    expect(html).toMatch(/<a [^>]*href="\/exchange\/shells\/ops"[^>]*>Try again<\/a>/)
    expect(html).not.toContain('role="alert"')
  })

  it('wires onRetry to the Try again button, and announces itself when live', () => {
    const onRetry = vi.fn()
    const tree = ShellError({ onRetry, live: true }) as ReactElement<Props>
    expect(tree.props.live).toBe(true)
    const button = tree.props.primaryAction as ReactElement<Props>
    expect(button.props.onClick).toBe(onRetry)
    expect(button.props.children).toBe('Try again')
    expect(renderToStaticMarkup(tree)).toContain('role="alert"')
  })
})

describe('error.tsx boundaries', () => {
  it.each([
    ['client', ClientError],
    ['developer', DeveloperError],
    ['ops', OpsError],
  ] as const)('%s: shows ShellError wired to retry, live, and never the error message', (_kind, Boundary) => {
    const retry = vi.fn()
    const error = new Error('internal detail that must not be shown')
    const tree = Boundary({ error, retry }) as ReactElement<Props>
    const state = tree.props.children as ReactElement<Props>
    expect(state.type).toBe(ShellError)
    expect(state.props.onRetry).toBe(retry)
    expect(state.props.live).toBe(true)
    const html = renderToStaticMarkup(tree)
    expect(html).toContain('This page didn&#x27;t load')
    expect(html).not.toContain('internal detail')
  })
})

describe('loading.tsx', () => {
  const stacked = /^<div class="flex flex-col gap-6 py-\d px-4 sm:px-6 lg:px-8">/
  // Nx Ops pages pad the body to match the bar header's fixed px-7.
  const bar = /^<div class="flex flex-col gap-6 py-\d px-7">/

  it.each([
    ['client', ClientLoading, stacked],
    ['developer', DeveloperLoading, stacked],
    ['ops', OpsLoading, bar],
  ] as const)('%s: shows the skeleton inside the shell page area', (_kind, Loading, padding) => {
    const html = renderToStaticMarkup(<Loading />)
    expect(html).toMatch(padding)
    expect(html).toContain('role="status"')
    expect(html).toContain('animate-pulse')
  })
})
