import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Colors and text sizes come from the tokens, in the home sections, header and footer.
const src = join(import.meta.dirname, '..')
const files = [
  ...readdirSync(join(src, 'home'))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(src, 'home', f)),
  join(src, 'app', 'ExchangeHeader.tsx'),
  join(src, 'app', 'ExchangeFooter.tsx'),
]

describe('home page sources', () => {
  it('scans the component files', () => {
    expect(files.length).toBeGreaterThanOrEqual(9)
  })

  it.each([
    ['hex colors', /#[0-9a-f]{3,8}\b/i],
    ['rgb or hsl colors', /\b(rgba?|hsla?)\(/i],
    ['named colors', /\b(bg|text|border|fill|stroke|outline)-(white|black)\b/],
    ['hard-coded text sizes', /\btext-\[\d/],
  ])('has no %s', (_, pattern) => {
    expect(files.filter((f) => pattern.test(readFileSync(f, 'utf8')))).toEqual([])
  })
})
