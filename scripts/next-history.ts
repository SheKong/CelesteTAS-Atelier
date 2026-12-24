// The history of every chapter in the official repository, from a local clone of it. Needed once, to
// start a new database. After that the site follows the repository by itself.
import { execFileSync } from 'node:child_process'
import { CHAPTERS, advance, credit, gather, type Commit, type Official } from '../server/next-official.js'
import { check } from '../server/core.js'

export async function history(clone: string, until = 'origin/HEAD') {
  const git = (args: string[], input?: string) =>
    execFileSync('git', ['-C', clone, ...args], {
      input,
      maxBuffer: 1 << 30,
      stdio: ['pipe', 'pipe', 'inherit'],
    })
  const log = (args: string[]) => {
    // %x01 starts a commit, %x02 separates its fields, and the file names follow on their own lines.
    const format = '--format=%x01%H%x02%cI%x02%an%x02%s'
    const text = git(['log', '--name-status', format, until, ...args]).toString()
    return text
      .split('\x01')
      .slice(1)
      .map((chunk) => {
        const [head, ...names] = chunk.split('\n')
        const [commit, date, author, title] = head.split('\x02')
        const path = names.find(Boolean)?.split('\t').pop() ?? ''
        return { commit, date, who: credit(title, author), path }
      })
  }
  const cache = new Map<string, string | null>()
  const read = (names: string[]) => {
    const want = [...new Set(names)].filter((n) => !cache.has(n))
    if (!want.length) return
    const out = git(['cat-file', '--batch'], want.join('\n') + '\n')
    let at = 0
    for (const name of want) {
      const end = out.indexOf(10, at)
      const head = out.subarray(at, end).toString()
      at = end + 1
      if (head.endsWith(' missing')) {
        cache.set(name, null)
        continue
      }
      const size = +head.split(' ')[2]
      cache.set(name, out.subarray(at, at + size).toString())
      at += size + 1
    }
  }
  const result: Record<string, Official> = {}
  for (const chapter of CHAPTERS) {
    const path = chapter + '.tas'
    const main: Commit[] = log(['--follow', '--', path])
    read(main.map((c) => `${c.commit}:${c.path}`))
    const newest = await gather(path, async (p) => {
      read([`${main[0].commit}:${p}`])
      return cache.get(`${main[0].commit}:${p}`) ?? null
    })
    check(newest, 'CHAPTER_NOT_FOUND', 422, { chapter })
    // Commits to a file this chapter reads count too, from the day the chapter began to read it.
    const reads = Object.keys(newest.reads).filter((name) => name !== path)
    const others = reads.length ? log(['--', ...reads]) : []
    const seen = new Set(main.map((c) => c.commit))
    let list = [...main, ...others.filter((c) => !seen.has(c.commit))]
    const order = new Map(
      git(['rev-list', '--reverse', until])
        .toString()
        .split('\n')
        .map((c, i) => [c, i]),
    )
    list.sort((a, b) => order.get(a.commit)! - order.get(b.commit)!)
    let record: Official | null = null
    let at = ''
    for (const c of list) {
      const own = seen.has(c.commit)
      if (own) at = c.path
      else if (!at || !record?.now.reads.length) continue
      const text = await gather(at, async (p) => {
        read([`${c.commit}:${p}`])
        return cache.get(`${c.commit}:${p}`) ?? null
      })
      if (text) record = advance(record, { ...c, path: at }, text)
    }
    check(record, 'CHAPTER_NOT_FOUND', 422, { chapter })
    result[chapter] = record
  }
  return { head: git(['rev-parse', until]).toString().trim(), chapters: result }
}
