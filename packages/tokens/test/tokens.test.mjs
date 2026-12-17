import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { originalRoot, originalTheme } from './original-tokens.mjs'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const norm = (s) => s.replace(/\s+/g, ' ').trim()
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '')

const themeCss = stripComments(read('../theme.css'))

/** Collect `--name: value;` pairs from the body of every block opened by `header`. */
function blocks(css, header) {
  const out = []
  let i = 0
  while ((i = css.indexOf(header, i)) !== -1) {
    const open = css.indexOf('{', i)
    let depth = 1
    let j = open + 1
    while (depth && j < css.length) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    out.push(css.slice(open + 1, j - 1))
    i = j
  }
  return out
}
function decls(body) {
  const map = {}
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map[m[1]] = norm(m[2])
  return map
}

const theme = Object.assign({}, ...blocks(themeCss, '@theme').map(decls))
// top-level :root only (the media-query copies are nested and handled below)
const rootBlocks = blocks(themeCss, ':root')
const rootDecls = decls(rootBlocks[0]) // base values; media blocks only override
const rootNames = new Set(rootBlocks.flatMap((b) => Object.keys(decls(b))))

test('(a) every original theme token keeps its value', () => {
  for (const [name, value] of Object.entries(originalTheme)) {
    assert.equal(theme[name], norm(value), name)
  }
})

test('(a) original :root vars keep their value', () => {
  for (const [name, value] of Object.entries(originalRoot)) {
    assert.equal(rootDecls[name], norm(value), name)
  }
})

test('(d) no new :root declarations', () => {
  const allowed = new Set(Object.keys(originalRoot))
  for (const name of rootNames) assert.ok(allowed.has(name), `unexpected :root var ${name}`)
})

test('(b) both apps import the package and do not redefine its tokens', () => {
  const names = Object.keys(theme)
  for (const rel of ['../../../apps/web/src/index.css', '../../../apps/exchange/src/app/globals.css']) {
    const css = stripComments(read(rel))
    assert.match(css, /@import\s+['"]@nxgp\/tokens\/theme\.css['"]/, `${rel} imports tokens`)
    assert.ok(!css.includes('@theme'), `${rel} has no @theme`)
    for (const name of names) {
      assert.ok(!new RegExp(`${name}\\s*:`).test(css), `${rel} redefines ${name}`)
    }
  }
  for (const rel of ['../../../apps/web/package.json', '../../../apps/exchange/package.json']) {
    const pkg = JSON.parse(read(rel))
    const dep = { ...pkg.dependencies, ...pkg.devDependencies }['@nxgp/tokens']
    assert.equal(dep, 'workspace:*', rel)
  }
})

test('(c) Exchange additions match the UI kit', () => {
  const expected = {
    '--color-wash': 'var(--color-accent-wash)',
    '--color-muted': 'var(--color-ink-faint)',
    '--color-ops': 'var(--color-rail)',
    '--color-status-ok': '#17733a',
    '--color-status-ok-fill': '#e7f8ec',
    '--color-status-warn': '#8f4f0e',
    '--color-status-warn-fill': '#fff3e4',
    '--color-status-danger': '#b3261e',
    '--color-status-danger-fill': '#fdecea',
    '--color-status-info': '#0000f4',
    '--color-status-info-fill': '#ececfe',
    '--color-status-neutral': '#565963',
    '--color-status-neutral-fill': '#f3f4f6',
    '--text-app-display': '52px',
    '--text-app-display--font-weight': '500',
    '--text-app-display--letter-spacing': '-0.035em',
    '--text-app-h1': '32px',
    '--text-app-h1--font-weight': '500',
    '--text-app-h1--letter-spacing': '-0.03em',
    '--text-app-h2': '22px',
    '--text-app-h2--font-weight': '500',
    '--text-app-h2--letter-spacing': '-0.02em',
    '--text-app-h3': '17px',
    '--text-app-h3--font-weight': '500',
    '--text-app-h3--letter-spacing': '0',
    '--text-app-body': '15px',
    '--text-app-body--font-weight': '400',
    '--text-app-small': '13.5px',
    '--text-app-small--font-weight': '400',
    '--text-app-caption': '12px',
    '--text-app-caption--font-weight': '400',
    '--text-app-label': '11px',
    '--text-app-label--font-weight': '400',
    '--text-app-label--letter-spacing': '0.12em',
    '--spacing-sp-4': '4px',
    '--spacing-sp-8': '8px',
    '--spacing-sp-12': '12px',
    '--spacing-sp-16': '16px',
    '--spacing-sp-24': '24px',
    '--spacing-sp-32': '32px',
    '--spacing-sp-48': '48px',
    '--radius-square': '0px',
    '--chamfer-app': '22px',
    '--line-width': '1px',
    '--focus-ring-width': '2px',
    '--focus-ring-color': 'var(--color-accent)',
    '--focus-ring-color-on-dark': 'var(--color-peri)',
    '--color-border-input': '#868a93',
    '--spacing-touch': '44px',
  }
  for (const [name, value] of Object.entries(expected)) assert.equal(theme[name], value, name)
})

test('(c) focus-ring-on-dark utility only swaps the ring colour variable', () => {
  const found = blocks(themeCss, '@utility focus-ring-on-dark')
  assert.equal(found.length, 1, '@utility focus-ring-on-dark exists once')
  assert.deepEqual(decls(found[0]), { '--focus-ring-color': 'var(--focus-ring-color-on-dark)' })
})

test('(c) input border meets 3:1 (WCAG 1.4.11) on surface and bg', () => {
  const rgb = (name) => {
    const m = /^#([0-9a-f]{6})$/i.exec(theme[name] ?? '')
    assert.ok(m, `${name} must be a 6-digit hex, got ${theme[name]}`)
    return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
  }
  const luminance = (name) => {
    const [r, g, b] = rgb(name).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }
  for (const bg of ['--color-surface', '--color-bg']) {
    const r = ratio('--color-border-input', bg)
    assert.ok(r >= 3, `border-input on ${bg} is ${r.toFixed(2)}:1, needs 3:1`)
  }
})
