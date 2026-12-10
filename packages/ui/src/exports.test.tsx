import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  exports: Record<string, string | Record<string, string>>
}

const groups = ['basic', 'passport', 'assistant', 'layout', 'states', 'shells', 'lib']

/** Resolve a subpath such as `lib/cn` through the exports map, as a bundler would. */
function resolveExport(sub: string): string {
  const group = groups.find((g) => sub.startsWith(`${g}/`))
  if (!group) throw new Error(`no export for ${sub}`)
  const target = pkg.exports[`./${group}/*`] as string
  return resolve(root, target.replace('*', sub.slice(group.length + 1)))
}

describe('package exports', () => {
  it('maps every group wildcard and source.css', () => {
    for (const g of groups) expect(pkg.exports[`./${g}/*`]).toBeTypeOf('string')
    expect(pkg.exports['./source.css']).toBeDefined()
  })
  it('resolves cn and Button to existing files', () => {
    expect(existsSync(resolveExport('lib/cn'))).toBe(true)
    expect(existsSync(resolveExport('basic/Button'))).toBe(true)
  })
  it('imports cn and Button through the resolved paths', async () => {
    const { cn } = await import(/* @vite-ignore */ resolveExport('lib/cn'))
    expect(cn('a', false, 'b')).toBe('a b')
    const { Button } = await import(/* @vite-ignore */ resolveExport('basic/Button'))
    expect(renderToStaticMarkup(<Button>Save</Button>)).toContain('>Save</button>')
  })
})
