// Change highlighter, loaded only after an admin ticks the footer checkbox. Highlights interface text
// that differs from the base commit; hovering shows the previous text and where it lives in the code.
// scripts/review.ts computes the data in dev or at build time.
// React-managed nodes keep their structure: text is marked with the CSS Custom Highlight API,
// and controls only receive a data attribute.
// On the dev server a button also swaps in the whole page as the base commit rendered it, so that
// layout changes and removed elements can be compared too.
import data from 'virtual:atelier-changes'
import type { Entry, Part } from '../scripts/review.js'
import { t, zh } from './shared.js'

type Rule = { entry: Entry; exact: string | null; re: RegExp | null }
type Found = { now: string; before: string[]; where: string[]; added: boolean; shared: boolean }
type Hit = Found & { el: Element; range: Range | null }

const NAME = 'atelier-review'
const ATTRS = ['placeholder', 'aria-label', 'title']
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const html = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const literal = (p: Part[]) => p.filter((x) => typeof x === 'string').join('')
const rules: Rule[] = data.entries
  .filter((e) => literal(e.now).trim().length > (e.now.length > 1 ? 1 : 0))
  .map((entry) =>
    entry.now.length === 1
      ? { entry, exact: literal(entry.now).trim(), re: null }
      : {
          entry,
          exact: null,
          re: new RegExp(
            '^' + entry.now.map((x) => (typeof x === 'string' ? esc(x) : '(.+?)')).join('') + '$',
            's',
          ),
        },
  )
const exact = new Map<string, Rule[]>()
for (const r of rules) if (r.exact) exact.set(r.exact, [...(exact.get(r.exact) || []), r])
// Inside longer text only long strings count, so two-character words do not light up everywhere.
const long = [...exact.keys()].filter((s) => s.length >= (/[\u4e00-\u9fff]/.test(s) ? 4 : 8))

function before(r: Rule, match: RegExpMatchArray | null) {
  if (!r.entry.old) return null
  const holes = r.entry.now.filter((x): x is { hole: string } => typeof x !== 'string')
  const filled = new Map(holes.map((h, i) => [h.hole, match?.[i + 1] ?? '…']))
  return r.entry.old.map((x) => (typeof x === 'string' ? x : (filled.get(x.hole) ?? '…'))).join('')
}

function lookup(value: string): { found: Found; start: number; end: number }[] {
  const v = value.trim()
  if (!v) return []
  const offset = value.indexOf(v)
  const make = (hits: [Rule, RegExpMatchArray | null][], start: number, end: number, now: string) => ({
    start,
    end,
    found: {
      now,
      before: [...new Set(hits.map(([r, m]) => before(r, m)).filter((x) => x !== null))],
      where: [...new Set(hits.map(([r]) => `${r.entry.file}:${r.entry.line}`))],
      added: hits.every(([r]) => !r.entry.old),
      shared: hits.some(([r]) => r.entry.shared),
    },
  })
  const whole: [Rule, RegExpMatchArray | null][] = (exact.get(v) || []).map((r) => [r, null])
  for (const r of rules) {
    const m = r.re && v.match(r.re)
    if (m) whole.push([r, m])
  }
  if (whole.length) return [make(whole, offset, offset + v.length, v)]
  const out = []
  for (const s of long)
    for (let i = value.indexOf(s); i >= 0; i = value.indexOf(s, i + s.length))
      out.push(
        make(
          exact.get(s)!.map((r) => [r, null]),
          i,
          i + s.length,
          s,
        ),
      )
  return out
}

/** Turns the highlighter on and returns the function that turns it off. `off` runs when its ✕ is pressed. */
export function start(off: () => void) {
  const host = document.createElement('div')
  host.id = NAME
  document.documentElement.append(host)
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>
  :host { all: initial; font: 13px/1.5 system-ui, sans-serif; color: #1c1917 }
  .bar { position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; display: flex; gap: 6px; align-items: center;
    padding: 6px 10px; border-radius: 999px; background: #fffbeb; border: 1px solid #b45309; box-shadow: 0 2px 10px #0003 }
  .bar b { color: #92400e } button { font: inherit; cursor: pointer; border: 1px solid #d6d3d1; background: #fff; border-radius: 999px; padding: 1px 9px }
  .tip { position: fixed; z-index: 2147483647; max-width: min(420px, 90vw); padding: 8px 10px; border-radius: 8px; pointer-events: none;
    background: #1c1917; color: #fafaf9; box-shadow: 0 4px 16px #0006; white-space: pre-wrap; overflow-wrap: anywhere }
  .tip small { display: block; opacity: .7; margin-top: 4px } .tip i { font-style: normal; color: #fcd34d } [hidden] { display: none !important }
  .list { position: fixed; right: 12px; bottom: 52px; z-index: 2147483647; width: min(520px, 92vw); max-height: 60vh; overflow: auto;
    background: #fff; border: 1px solid #b45309; border-radius: 10px; box-shadow: 0 4px 16px #0004; padding: 8px 12px }
  .list p { margin: 6px 0 } .list del { color: #b91c1c } .list ins { color: #166534; text-decoration: none } .list small { opacity: .6 }
  .before { position: fixed; inset: 0; z-index: 2147483646; width: 100%; height: 100%; border: 0; background: #fff }
  .old { background: #1c1917; color: #fafaf9 } .old b { color: #fcd34d } .old .hits { display: none }
</style>
<div class="list" hidden></div>
<div class="bar"><b>${t('开发改动', 'Dev changes')}</b><span class="count"></span>
<span class="hits"><button class="prev" title="${t('上一处', 'Previous')}">‹</button> <button class="next" title="${t('下一处', 'Next')}">›</button>
<button class="all">${t('清单', 'List')}</button></span>${data.before ? '<button class="flip"></button>' : ''}<button class="off" title="${t('关闭高亮', 'Turn off')}">✕</button></div>
<div class="tip" hidden></div>`
  const $ = (s: string) => root.querySelector<HTMLElement>(s)!
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(
    `::highlight(${NAME}) { background-color: #fde047aa; text-decoration: underline; text-decoration-color: #b45309 }
     [data-${NAME}] { outline: 2px dashed #b45309 !important; outline-offset: 2px }`,
  )
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]

  let hits: Hit[] = []
  let cursor = -1
  const rects = (h: Hit) => (h.range ? [...h.range.getClientRects()] : [h.el.getBoundingClientRect()])

  function scan() {
    const next: Hit[] = []
    const controls = new Map<Element, Hit>()
    const control = (el: Element, f: Found) => {
      const c = controls.get(el)
      if (!c) return void controls.set(el, { ...f, el, range: null })
      c.now += ' / ' + f.now
      c.before.push(...f.before)
      c.where.push(...f.where)
      c.added &&= f.added
      c.shared ||= f.shared
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement
      if (!parent || parent.closest('script,style,textarea')) continue
      for (const { found, start, end } of lookup((n as Text).data)) {
        // Options inside a select cannot be highlighted one by one: mark the whole select.
        const select = parent.closest('select')
        if (select) control(select, found)
        else {
          const range = new Range()
          range.setStart(n, start)
          range.setEnd(n, end)
          next.push({ ...found, el: parent, range })
        }
      }
    }
    for (const el of document.body.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(',')))
      for (const a of ATTRS) for (const { found } of lookup(el.getAttribute(a) || '')) control(el, found)
    next.push(...controls.values())
    for (const el of document.querySelectorAll(`[data-${NAME}]`))
      if (!controls.has(el)) el.removeAttribute(`data-${NAME}`)
    for (const el of controls.keys()) el.setAttribute(`data-${NAME}`, '')
    if ('highlights' in CSS)
      CSS.highlights.set(NAME, new Highlight(...next.flatMap((h) => (h.range ? [h.range] : []))))
    hits = next
    status()
    if (!$('.list').hidden) list()
  }

  // The same address as the base commit rendered it, in a frame over the current page.
  let old: HTMLIFrameElement | null = null
  let ready = false
  function status() {
    $('.bar').classList.toggle('old', !!old)
    if (data.before)
      $('.flip').textContent = old ? t('回到改动后', 'Back to after') : t('看改动前', 'Show before')
    $('.count').textContent = old
      ? ready
        ? t(` · 正在看改动前 · 基准 ${data.base}`, ` · showing before · base ${data.base}`)
        : t(
            ' · 正在准备改动前的页面，第一次要等几秒',
            ' · preparing the page before; the first time takes a few seconds',
          )
      : !data.base
        ? t(' · 取不到可对比的基准提交', ' · no base commit to compare with')
        : t(` · 本页 ${hits.length} 处 · 基准 ${data.base}`, ` · ${hits.length} here · base ${data.base}`) +
          ('highlights' in CSS
            ? ''
            : t(' · 此浏览器不支持文字高亮，悬停仍可用', ' · no text highlight in this browser'))
  }
  function flip() {
    const y = old ? old.contentWindow?.scrollY : scrollY
    if (old) {
      old.remove()
      old = null
      if (y !== undefined) scrollTo(0, y)
      return status()
    }
    const frame = document.createElement('iframe')
    frame.className = 'before'
    frame.title = t('改动前的页面', 'The page before the changes')
    frame.src = location.href
    // Keep the scroll position once the old page has loaded its data and grown tall enough.
    frame.onload = () => {
      ready = true
      status()
      let tries = 30
      const settle = () => {
        const page = frame.contentDocument?.documentElement
        if (old !== frame || !page) return
        if (page.scrollHeight >= y! + innerHeight || !--tries) frame.contentWindow!.scrollTo(0, y!)
        else setTimeout(settle, 100)
      }
      settle()
    }
    ready = false
    old = frame
    $('.list').hidden = true
    show(undefined, 0, 0)
    root.prepend(frame)
    status()
  }

  const describe = (h: Hit) =>
    (h.added
      ? `<i>${t('新增的文字，改动前没有', 'New text, nothing here before')}</i>`
      : `<i>${t('改动前', 'Before')}</i>\n${h.before.map(html).join(t('\n或\n', '\nor\n'))}`) +
    (h.shared
      ? `<small>${t('同样的文字别处本来就有，这一处也可能没改', 'The same text exists unchanged elsewhere; this spot may be unchanged')}</small>`
      : '') +
    `<small>${h.where.map(html).join(' · ')}</small>`

  function show(h: Hit | undefined, x: number, y: number) {
    const tip = $('.tip')
    tip.hidden = !h
    if (!h) return
    tip.innerHTML = describe(h)
    const box = tip.getBoundingClientRect()
    tip.style.left = Math.max(8, Math.min(x + 14, innerWidth - box.width - 8)) + 'px'
    tip.style.top = (y + 22 + box.height > innerHeight ? y - box.height - 12 : y + 22) + 'px'
  }

  function list() {
    const row = (a: string, b: string, where: string) =>
      `<p>${a ? `<del>${html(a)}</del> → ` : ''}<ins>${html(b)}</ins> <small>${html(where)}</small></p>`
    $('.list').innerHTML =
      `<b>${t('本页改动', 'Changes on this page')}</b>` +
      (hits.map((h) => row(h.before.join(' / '), h.now, h.where.join(' · '))).join('') ||
        `<p>${t('无', 'None')}</p>`) +
      `<b>${t(`全站已删除的文字（${data.removed.length}）`, `Removed strings (${data.removed.length})`)}</b>` +
      data.removed
        .map((r) => row(zh ? r.zh : r.en, t('（已删除）', '(removed)'), `${r.file}:${r.line}`))
        .join('')
  }

  let frame = 0
  const move = (e: PointerEvent) => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const under = document.elementFromPoint(e.clientX, e.clientY)
      const inside = (r: DOMRect) =>
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      show(
        under
          ? hits.find(
              (h) =>
                (h.el === under || h.el.contains(under) || under.contains(h.el)) && rects(h).some(inside),
            )
          : undefined,
        e.clientX,
        e.clientY,
      )
    })
  }
  const jump = (step: number) => {
    if (!hits.length) return
    cursor = (cursor + step + hits.length) % hits.length
    const h = hits[cursor]
    h.el.scrollIntoView({ block: 'center' })
    const r = rects(h)[0]
    if (r) show(h, r.left, r.bottom - 16)
  }
  $('.prev').onclick = () => jump(-1)
  $('.next').onclick = () => jump(1)
  $('.off').onclick = off
  if (data.before) $('.flip').onclick = flip
  $('.all').onclick = () => {
    $('.list').hidden = !$('.list').hidden
    list()
  }

  let timer = 0
  const observer = new MutationObserver(() => {
    clearTimeout(timer)
    timer = window.setTimeout(scan, 80)
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  })
  addEventListener('pointermove', move)
  scan()

  return () => {
    observer.disconnect()
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    removeEventListener('pointermove', move)
    host.remove()
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet)
    if ('highlights' in CSS) CSS.highlights.delete(NAME)
    for (const el of document.querySelectorAll(`[data-${NAME}]`)) el.removeAttribute(`data-${NAME}`)
  }
}
