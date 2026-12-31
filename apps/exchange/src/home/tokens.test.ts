import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Colors and text sizes come from the tokens, in the public page sections, header and footer.
const src = join(import.meta.dirname, '..')
const files = [
  ...['home', 'vetting'].flatMap((dir) =>
    readdirSync(join(src, dir))
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => join(src, dir, f)),
  ),
  join(src, 'app', 'CurrentPageHeader.tsx'),
  join(src, 'app', 'ExchangeHeader.tsx'),
  join(src, 'app', 'ExchangeFooter.tsx'),
]

describe('public page sources', () => {
  it('scans the component files', () => {
    expect(files.length).toBeGreaterThanOrEqual(15)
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
