// Compare two apps/web `dist` folders (before/after a change).
// Usage: node scripts/compare-dist.mjs <beforeDir> <afterDir>
//   pnpm --dir packages/tokens run compare:dist <beforeDir> <afterDir>
// HTML and JS must match after Vite hashes are normalised. CSS must be
// byte-identical, or contain the same top-level rules in a different order.
// Lives outside apps/web so Tailwind's source scan never reads it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const [before, after] = process.argv.slice(2)
if (!before || !after) {
  console.error('usage: compare-dist.mjs <beforeDir> <afterDir>')
  process.exit(2)
}

const HASH = /-[A-Za-z0-9_-]{8}(?=\.(js|css|woff2?|png|svg|webp|jpg)\b)/g
const norm = (s) => s.replace(HASH, '-[hash]')

function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, base, out)
    else out.push(relative(base, p))
  }
  return out
}

const index = (dir) => new Map(walk(dir).map((f) => [norm(f), join(dir, f)]))
const a = index(before)
const b = index(after)
const problems = []

for (const k of a.keys()) if (!b.has(k)) problems.push(`missing after: ${k}`)
for (const k of b.keys()) if (!a.has(k)) problems.push(`extra after: ${k}`)

function topLevelRules(css) {
  const rules = []
  let depth = 0
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) {
        rules.push(css.slice(start, i + 1).trim())
        start = i + 1
      }
    } else if (c === ';' && depth === 0) {
      rules.push(css.slice(start, i + 1).trim())
      start = i + 1
    }
  }
  return rules
}

const textExt = /\.(html|js|css|json|svg|txt|xml|webmanifest)$/
for (const [k, pathA] of a) {
  const pathB = b.get(k)
  if (!pathB) continue
  if (!textExt.test(k)) {
    if (!readFileSync(pathA).equals(readFileSync(pathB))) problems.push(`binary differs: ${k}`)
    continue
  }
  const ta = norm(readFileSync(pathA, 'utf8'))
  const tb = norm(readFileSync(pathB, 'utf8'))
  if (ta === tb) continue
  if (k.endsWith('.css')) {
    compareCss(ta, tb, `CSS ${k}`)
  } else if (k.endsWith('.html')) {
    // Inline <style> blocks get the CSS reorder check; everything else must be exact.
    const sa = splitStyles(ta)
    const sb = splitStyles(tb)
    if (sa.rest !== sb.rest || sa.styles.length !== sb.styles.length) {
      problems.push(`content differs: ${k} (non-style HTML differs or <style> block count changed)`)
      continue
    }
    sa.styles.forEach((css, i) => compareCss(css, sb.styles[i], `HTML ${k} <style> #${i + 1}`))
  } else {
    problems.push(`content differs: ${k}`)
  }
}

function compareCss(ta, tb, label) {
  if (ta === tb) return
  const ra = topLevelRules(ta)
  const rb = topLevelRules(tb)
  const sa = [...ra].sort()
  const sb = [...rb].sort()
  if (sa.length === sb.length && sa.every((r, i) => r === sb[i])) {
    const moved = ra.filter((r, i) => rb[i] !== r)
    console.log(`${label}: same rules, order differs (${moved.length} rules in a different position)`)
    for (const r of moved.slice(0, 20)) console.log('   ', r.slice(0, 100))
    return
  }
  const onlyA = ra.filter((r) => !rb.includes(r))
  const onlyB = rb.filter((r) => !ra.includes(r))
  problems.push(`${label} differs (${onlyA.length} only before, ${onlyB.length} only after)`)
  for (const r of onlyA.slice(0, 10)) problems.push(`  - ${r.slice(0, 160)}`)
  for (const r of onlyB.slice(0, 10)) problems.push(`  + ${r.slice(0, 160)}`)
}

// Replace each <style>…</style> body with a placeholder; return the rest and the bodies.
function splitStyles(html) {
  const styles = []
  const rest = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, open, body, close) => {
    styles.push(body)
    return `${open}[style]${close}`
  })
  return { rest, styles }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`OK: ${a.size} files compared`)
