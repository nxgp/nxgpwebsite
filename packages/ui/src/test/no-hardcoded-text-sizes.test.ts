import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// Text sizes come from the text-app-* tokens. A hard-coded text-[Npx] class bypasses them.
const srcDir = join(import.meta.dirname, '..')
const pattern = /\btext-\[\d+(\.\d+)?px\]/

function componentFiles(): string[] {
  return (readdirSync(srcDir, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => !/\.(test|stories)\.tsx?$/.test(file))
    .filter((file) => file.split(sep)[0] !== 'test')
    .map((file) => join(srcDir, file))
}

describe('no hard-coded text sizes in components', () => {
  it('scans the component files', () => {
    expect(componentFiles().length).toBeGreaterThanOrEqual(30)
  })

  it('uses text-app-* tokens instead of text-[Npx]', () => {
    const offenders: string[] = []
    for (const file of componentFiles()) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (pattern.test(line)) offenders.push(`${relative(srcDir, file)}:${index + 1}  ${line.trim()}`)
        })
    }
    expect(offenders, `Hard-coded text sizes found:\n${offenders.join('\n')}`).toEqual([])
  })
})
