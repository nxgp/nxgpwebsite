import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { metadata } from '../layout'
import Home from './page'

describe('Exchange placeholder', () => {
  it('renders the heading', () => {
    expect(renderToStaticMarkup(<Home />)).toContain('<h1>Nx Exchange</h1>')
  })

  it('is not indexable', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false })
  })
})
