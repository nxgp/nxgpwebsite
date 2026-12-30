import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The lint rules in .oxlintrc.json stop `import ... from` of the secret-key
// client (src/server/db/admin) and of the jobs module, but not a dynamic
// import() or a require(). This test closes that gap: it reads every source
// file and fails if one outside the allowed places reaches either by those routes.
//   - the admin client: only src/server/jobs/**, and admin.ts and its test
//   - the jobs module: only src/server/jobs/** and src/app/api/jobs/**
// A call whose argument isn't a plain string (a variable, a
// concatenation, a template with ${}), so it can't be checked, counts too,
// outside those places.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url)) // apps/exchange/
const SCANNED_DIRS = ['src', 'scripts']
const EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.js'])
const SKIPPED_DIRS = new Set(['node_modules', '.next'])

const inJobsModule = (file: string) => file.startsWith('src/server/jobs/')
const inJobsRoutes = (file: string) => file.startsWith('src/app/api/jobs/')
const isAdminFile = (file: string) => file === 'src/server/db/admin.ts' || file === 'src/server/db/admin.test.ts'

// A file could also skip both and build its own client with the secret key, so
// under src/ only the jobs module, admin.ts and its test may name the variable.
const namesSecretKey = (source: string, file: string) =>
  file.startsWith('src/') && !inJobsModule(file) && !isAdminFile(file) && source.includes('SUPABASE_SECRET_KEY')

type Reach = { kind: 'admin' | 'jobs' | 'unknown'; specifier: string }

// Group 2 is a plain string argument and group 3 what follows it; group 4 is the first character of any other argument.
const CALL = /\b(?:import|require)\s*\(\s*(?:(['"`])([^'"`\n]*)\1\s*([^\s]?)|([^\s)]?))/g

/** The dynamic import() and require() calls in a source file, and what each reaches. */
function dynamicReaches(source: string, file: string): Reach[] {
  const found: Reach[] = []
  for (const m of source.matchAll(CALL)) {
    const specifier = m[2]
    if (specifier === undefined) {
      found.push({ kind: 'unknown', specifier: m[4] ?? '' })
    } else if (specifier.includes('${') || (m[3] !== ')' && m[3] !== ',')) {
      found.push({ kind: 'unknown', specifier })
    } else if (
      /(?:^|\/)db\/admin(?:\.\w+)?$/.test(specifier) ||
      (path.posix.dirname(file) === 'src/server/db' && /^\.\/admin(?:\.\w+)?$/.test(specifier))
    ) {
      found.push({ kind: 'admin', specifier })
    } else if (/(?:^|\/)(?:server|api)\/jobs(?:\/|$)/.test(specifier) || /^\.{1,2}\/(?:[^'"]*\/)?jobs(?:\/|$)/.test(specifier)) {
      found.push({ kind: 'jobs', specifier })
    }
  }
  return found
}

function sourceFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(rel)
      } else if (EXTENSIONS.has(path.extname(entry.name))) {
        out.push(rel)
      }
    }
  }
  for (const dir of SCANNED_DIRS) walk(dir)
  return out
}

describe('the secret-key and jobs boundary, beyond lint', () => {
  it('sees dynamic imports and requires of the admin client and the jobs module (the detector works)', () => {
    const f = 'src/lib/x.ts'
    expect(dynamicReaches("const a = () => import('@/server/db/admin')", f)).toEqual([{ kind: 'admin', specifier: '@/server/db/admin' }])
    expect(dynamicReaches('const a = await import("../server/db/admin.ts")', f)).toHaveLength(1)
    expect(dynamicReaches("const a = require('../db/admin')", f)).toEqual([{ kind: 'admin', specifier: '../db/admin' }])
    expect(dynamicReaches("import( '@/server/db/admin' )", f)[0]?.kind).toBe('admin')
    expect(dynamicReaches('import(`@/server/db/admin`)', f)[0]?.kind).toBe('admin')
    expect(dynamicReaches("import('./admin')", 'src/server/db/other.ts')).toEqual([{ kind: 'admin', specifier: './admin' }])
    expect(dynamicReaches("import('./admin')", 'src/lib/other.ts')).toEqual([])
    expect(dynamicReaches("import('@/server/jobs')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("import('@/server/jobs/http')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("require('../../server/jobs/worker')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("import('./jobs/worker')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("import('../jobs')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("import('@/app/api/jobs/worker/route')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("require('../../app/api/jobs/worker/route')", f)[0]?.kind).toBe('jobs')
    expect(dynamicReaches("import('./api/jobs/worker/route')", 'src/app/x.ts')[0]?.kind).toBe('jobs')
    expect(dynamicReaches("import('@/server/db/' + 'admin')", f)[0]?.kind).toBe('unknown')
    expect(dynamicReaches('import(name)', f)[0]?.kind).toBe('unknown')
    expect(dynamicReaches('import(`@/server/${name}`)', f)[0]?.kind).toBe('unknown')
    // Things that are fine.
    expect(dynamicReaches("import('./thing')", f)).toEqual([])
    expect(dynamicReaches("import('@/lib/flags')", f)).toEqual([])
    expect(dynamicReaches("import('@/server/db/server')", f)).toEqual([])
    expect(dynamicReaches("import('@/server/jobsy')", f)).toEqual([])
    expect(dynamicReaches("import('@/app/api/jobsy/route')", f)).toEqual([])
    expect(dynamicReaches("import('@/app/api/health/route')", f)).toEqual([])
    expect(dynamicReaches("import { a } from '@/lib/x'", f)).toEqual([])
    expect(dynamicReaches('const reimport = 1', f)).toEqual([])
  })

  it('sees the secret key named outside the allowed places (the detector works)', () => {
    const source = 'createClient(url, process.env.SUPABASE_SECRET_KEY!)'
    expect(namesSecretKey(source, 'src/lib/x.ts')).toBe(true)
    expect(namesSecretKey(source, 'src/app/api/jobs/worker/route.ts')).toBe(true)
    expect(namesSecretKey("process.env['SUPABASE_SECRET_KEY']", 'src/server/db/server.ts')).toBe(true)
    expect(namesSecretKey(source, 'src/server/db/admin.ts')).toBe(false)
    expect(namesSecretKey(source, 'src/server/jobs/x.ts')).toBe(false)
    expect(namesSecretKey('process.env.SUPABASE_PUBLISHABLE_KEY', 'src/lib/x.ts')).toBe(false)
  })

  it('reads the sources it is meant to read', () => {
    const files = sourceFiles()
    expect(files.length).toBeGreaterThan(30)
    expect(files).toContain('src/server/jobs/worker.ts')
    expect(files).toContain('src/server/db/admin.ts')
    expect(files).toContain('src/app/api/jobs/worker/route.ts')
    expect(files).toContain('scripts/check-flag.mjs')
    expect(files.some((f) => f.includes('node_modules') || f.startsWith('.next'))).toBe(false)
  })

  it('no source under src/ outside the jobs module and admin.ts names the secret key', () => {
    const offenders = sourceFiles().filter((file) => namesSecretKey(readFileSync(path.join(ROOT, file), 'utf8'), file))
    expect(offenders).toEqual([])
  })

  it('no file outside the jobs module dynamically imports or requires the admin client', () => {
    const offenders: string[] = []
    for (const file of sourceFiles()) {
      if (inJobsModule(file) || isAdminFile(file)) continue
      for (const reach of dynamicReaches(readFileSync(path.join(ROOT, file), 'utf8'), file)) {
        if (reach.kind === 'admin' || reach.kind === 'unknown') offenders.push(`${file}: ${reach.kind} (${reach.specifier})`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('no file outside the jobs module and the jobs routes dynamically imports or requires the jobs module', () => {
    const offenders: string[] = []
    for (const file of sourceFiles()) {
      if (inJobsModule(file) || inJobsRoutes(file)) continue
      for (const reach of dynamicReaches(readFileSync(path.join(ROOT, file), 'utf8'), file)) {
        if (reach.kind === 'jobs' || reach.kind === 'unknown') offenders.push(`${file}: ${reach.kind} (${reach.specifier})`)
      }
    }
    expect(offenders).toEqual([])
  })
})
