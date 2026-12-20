// Data for the change highlighter (Vite plugin). Compares every t('中文', 'English') string in src/
// between a base commit and the current code, and serves the result as virtual:atelier-changes.
// src/review.ts loads it only after an admin ticks the footer checkbox.
// Base commit, in order:
//   1. the REVIEW_BASE environment variable;
//   2. the fork point from origin/main (or main);
//   3. on main itself with a clean tree: the parent commit, i.e. what the latest merge changed.
// Without a usable base (no git, shallow clone) the table is empty; dev and build are unaffected.
// The dev server can also show whole pages as they were at the base commit: before() builds that
// version once, and a frame opened by src/review.ts receives it instead of the current page.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import ts from 'typescript'
import type { Plugin } from 'vite'

export type Part = string | { hole: string }
export type Entry = {
  file: string
  line: number
  lang: 'zh' | 'en'
  now: Part[]
  old: Part[] | null
  shared?: boolean
}
export type Data = {
  base: string
  entries: Entry[]
  removed: { file: string; line: number; zh: string; en: string }[]
  /** Whether whole pages of the base commit can be shown (dev server with a usable base). */
  before?: boolean
}
export type Call = { line: number; zh: Part[]; en: Part[]; key: string }

const SELF = 'src/review.ts'
const VIRTUAL = 'virtual:atelier-changes'
const BEFORE = '/__before/'
const EMPTY: Data = { base: '', entries: [], removed: [] }
const git = (root: string, ...args: string[]) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 1 << 26,
  })

export function pickBase(root: string) {
  if (process.env.REVIEW_BASE) return git(root, 'rev-parse', process.env.REVIEW_BASE).trim()
  const head = git(root, 'rev-parse', 'HEAD').trim()
  const dirty = git(root, 'status', '--porcelain', '--', 'src').trim() !== ''
  for (const ref of ['origin/main', 'main']) {
    let base: string
    try {
      base = git(root, 'merge-base', 'HEAD', ref).trim()
    } catch {
      continue
    }
    if (base !== head || dirty) return base
    break
  }
  return dirty ? head : git(root, 'rev-parse', 'HEAD^').trim()
}

function parts(n: ts.Expression, sf: ts.SourceFile): Part[] | null {
  if (ts.isStringLiteralLike(n)) return [n.text]
  if (ts.isTemplateExpression(n))
    return [
      n.head.text,
      ...n.templateSpans.flatMap((s) => [{ hole: s.expression.getText(sf) }, s.literal.text]),
    ]
  return null
}

// Every t(string, string) call in one source file. A ${…} inside a template literal becomes a hole.
export function calls(path: string, source: string): Call[] {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const out: Call[] = []
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't') {
      const [a, b] = n.arguments
      const zh = a && parts(a, sf)
      const en = b && parts(b, sf)
      if (zh && en && n.arguments.length === 2)
        out.push({
          line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
          zh,
          en,
          key: JSON.stringify([zh, en]),
        })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

// Longest-common-subsequence alignment: unchanged calls anchor the walk, and calls in the gaps
// between anchors are paired up. Returns [old, new]; old only means removed, new only means added.
export function align(a: Call[], b: Call[]): [Call | null, Call | null][] {
  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i][j] = a[i].key === b[j].key ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: [Call | null, Call | null][] = []
  let gapA: Call[] = []
  let gapB: Call[] = []
  const same = (x: Part[], y: Part[]) => JSON.stringify(x) === JSON.stringify(y)
  const flush = () => {
    // Pair calls that kept one language first, then the rest in order.
    for (const pick of [(x: Call, y: Call) => same(x.en, y.en) || same(x.zh, y.zh), () => true])
      for (let i = 0; i < gapA.length; i++) {
        const j = gapB.findIndex((y) => pick(gapA[i], y))
        if (j < 0) continue
        out.push([gapA[i], gapB[j]])
        gapA.splice(i--, 1)
        gapB.splice(j, 1)
      }
    for (const x of gapA) out.push([x, null])
    for (const y of gapB) out.push([null, y])
    gapA = []
    gapB = []
  }
  let i = 0
  let j = 0
  while (i < m || j < n) {
    if (i < m && j < n && a[i].key === b[j].key) {
      flush()
      i++
      j++
    } else if (j < n && (i === m || dp[i][j + 1] >= dp[i + 1][j])) gapB.push(b[j++])
    else gapA.push(a[i++])
  }
  flush()
  return out
}

const flat = (p: Part[]) => p.map((x) => (typeof x === 'string' ? x : '${' + x.hole + '}')).join('')

export function diff(root: string): Data {
  const base = pickBase(root)
  const wanted = (f: string) => /\.tsx?$/.test(f) && f !== SELF
  const head = (readdirSync(join(root, 'src'), { recursive: true }) as string[])
    .map((f) => 'src/' + f.replaceAll('\\', '/'))
    .filter(wanted)
  const old = new Set(git(root, 'ls-tree', '-r', '--name-only', base, '--', 'src').split('\n').filter(wanted))
  const entries: Entry[] = []
  const removed: Data['removed'] = []
  const kept = { zh: new Set<string>(), en: new Set<string>() }
  for (const file of new Set([...head, ...old])) {
    const before = old.has(file) ? calls(file, git(root, 'show', `${base}:${file}`)) : []
    const after = head.includes(file) ? calls(file, readFileSync(join(root, file), 'utf8')) : []
    const touched = new Set<Call>()
    for (const [a, b] of align(before, after)) {
      if (!b) {
        removed.push({ file, line: a!.line, zh: flat(a!.zh), en: flat(a!.en) })
        continue
      }
      touched.add(b)
      for (const lang of ['zh', 'en'] as const)
        if (!a || JSON.stringify(a[lang]) !== JSON.stringify(b[lang]))
          entries.push({ file, line: b.line, lang, now: b[lang], old: a ? a[lang] : null })
        else kept[lang].add(flat(b[lang]))
    }
    for (const c of after)
      if (!touched.has(c)) for (const lang of ['zh', 'en'] as const) kept[lang].add(flat(c[lang]))
  }
  // New text identical to unchanged text elsewhere cannot be told apart on the page: flag it.
  for (const e of entries) if (kept[e.lang].has(flat(e.now))) e.shared = true
  return { base: base.slice(0, 7), entries, removed }
}

// The interface as it was at `base`, built once into the git-ignored .local folder: from there its
// imports still resolve against node_modules and its own tsconfig.json applies.
// Assets live under /__before/; the old highlighter is left out.
const builds = new Map<string, Promise<string>>()
export function before(root: string, base: string): Promise<string> {
  const dir = join(root, '.local', 'review-before', base)
  const out = join(dir, 'dist')
  let job = builds.get(dir)
  if (!job) {
    job = (async () => {
      if (existsSync(join(out, 'index.html'))) return out
      rmSync(dir, { recursive: true, force: true })
      const files = git(
        root,
        'ls-tree',
        '-r',
        '--name-only',
        '-z',
        base,
        '--',
        'index.html',
        'tsconfig.json',
        'src',
        'public',
      )
      for (const file of files.split('\0').filter(Boolean)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        writeFileSync(
          join(dir, file),
          execFileSync('git', ['-C', root, 'show', `${base}:${file}`], {
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 1 << 26,
          }),
        )
      }
      // Paths differ in spelling across platforms, so the old highlighter is replaced on disk
      // rather than intercepted by name.
      if (existsSync(join(dir, SELF))) writeFileSync(join(dir, SELF), 'export const start = () => () => {}')
      const { build } = await import('vite')
      await build({
        root: dir,
        base: BEFORE,
        configFile: false,
        logLevel: 'silent',
        build: { outDir: out, emptyOutDir: true },
        plugins: [
          {
            name: 'atelier-review-before',
            resolveId: (source) => (source === VIRTUAL ? '\0' + VIRTUAL : undefined),
            load: (key) => (key === '\0' + VIRTUAL ? `export default ${JSON.stringify(EMPTY)}` : undefined),
          },
        ],
      })
      return out
    })()
    builds.set(dir, job)
    job.catch(() => builds.delete(dir))
  }
  return job
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

export function review(): Plugin {
  let root = process.cwd()
  let serving = false
  return {
    name: 'atelier-review',
    configResolved(config) {
      root = config.root
      serving = config.command === 'serve'
    },
    resolveId: (source) => (source === VIRTUAL ? '\0' + VIRTUAL : undefined),
    load(key) {
      if (key !== '\0' + VIRTUAL) return
      let data = EMPTY
      try {
        data = { ...diff(root), before: serving }
      } catch {
        // No usable base: keep the empty table.
      }
      return `export default ${JSON.stringify(data)}`
    },
    // In dev, recompute after any source change.
    handleHotUpdate({ file, server }) {
      const module = server.moduleGraph.getModuleById('\0' + VIRTUAL)
      if (module && file.replaceAll('\\', '/').includes('/src/')) server.moduleGraph.invalidateModule(module)
    },
    // A page opened in a frame is the highlighter's "before" view: answer with the base commit's build.
    // Nothing else in the interface uses frames; API and file requests pass through untouched.
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || '').split('?')[0]
        const asset = url.startsWith(BEFORE)
        const page =
          req.headers['sec-fetch-dest'] === 'iframe' &&
          !/^\/(api\/|join(\.zh)?\.txt$|openapi\.json$)/.test(url)
        if (!asset && !page) return next()
        try {
          const out = await before(root, pickBase(root))
          const file = asset
            ? resolve(out, decodeURIComponent(url.slice(BEFORE.length)))
            : join(out, 'index.html')
          if (!file.startsWith(out + sep) || !existsSync(file)) {
            res.statusCode = 404
            return res.end()
          }
          res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream')
          res.setHeader('Cache-Control', 'no-store')
          res.end(readFileSync(file))
        } catch (e) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.end('The base version could not be built.\n' + String(e))
        }
      })
    },
  }
}
