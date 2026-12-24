// The pages. Each has its own address after the #, filters included. What they show comes from
// /api/next; the rules are in core.ts.
import {
  get,
  look,
  type ChapterPage,
  type ChapterView,
  type Head,
  type HistoryPage,
  type Index,
  type Page,
  type Spot,
  type Standing,
  type Status,
  type TextPage,
  type Updates,
} from './api.js'
import { check, flat, rooms, split, strange, whichChapter, type Fingerprint } from './core.js'
import { mount } from './compare.js'
import { copy, pad } from './keys.js'
import { here as local, zone } from './time.js'

const REPOSITORY = 'https://github.com/VampireFlower/CelesteTAS'
const HOUR = 3600e3
const CHAPTERS = '1A 1B 1C 2A 2B 2C 3A 3B 3C 4A 4B 4C 5A 5B 5C 6A 6B 6C 7A 7B 7C 8A 8B 8C 9'.split(' ')
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
const main = $('#main')
const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c])
const ext = (url: string, text: string) => `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>`
/** Files, routes and lists live on this site, whatever address the server thinks it has. */
const here = (url: string) => new URL(url).pathname

let INDEX: Index
const all = () => INDEX.entries
const of = (chapter: string) => all().filter((e) => e.chapter === chapter)
const byId = (id: string) => all().find((e) => e.id === id)
/** Added to addresses, so that an answer can be kept until something on the site changes. */
const rev = () => '?rev=' + INDEX.rev

/* ---------- times, by the clock of this computer ---------- */
const timed = (at: string, text: string) =>
  `<time datetime="${at}" title="${local(at).join(' ')}，UTC ${at.slice(0, 19).replace('T', ' ')}">${text}</time>`
/** Without the year while it is this one. */
const recent = (day: string) => (day.startsWith(new Date().getFullYear() + '-') ? day.slice(5) : day)
const day = (at: string) => timed(at, recent(local(at)[0]))
const date = (at: string) => timed(at, local(at)[0])
const stamp = (at: string) => timed(at, `<span>${recent(local(at)[0])}</span> <span>${local(at)[1]}</span>`)
const moment = (at: string) => timed(at, local(at).join(' '))
const zoned = () => `时间按你这边的时区显示：${zone()}`

/* ---------- small parts ---------- */
const STATUS: Record<Status, string> = { verified: '实机验过', unverified: '做成，待实机', lead: '线索' }
const MARK = { already_has_it: '官方已有', base_changed: '底稿变了' }
type State = 'fast' | 'lead' | 'none'
const STATE: Record<ChapterView['state'], State> = {
  faster_than_official: 'fast',
  leads_only: 'lead',
  nothing_yet: 'none',
}
const SAY: Record<State, string> = { fast: '收录版比官方版快', lead: '只有线索', none: '暂无线索' }
const state = (chapter: string) => STATE[INDEX.chapters[chapter].state]
const room = (r: string) => `<span class="r">${esc(r)}</span>`
const roomList = (r: string[]) => r.map(room).join('、')
const few = (r: string[], n = 6) => roomList(r.slice(0, n)) + (r.length > n ? ` 等 ${r.length} 间` : '')
const partOf = (e: Head) => (e.part ? `<em>${esc(e.part)}</em>` : '')
const name = (e: Head) => `${e.chapter} ${e.rooms.join('、')}${e.part ? ' ' + e.part : ''}`
const link = (id: string) => {
  const e = byId(id)
  return e ? `<a href="#${e.id}">${esc(name(e))}</a>` : esc(id)
}
/** Sentences come with and without a full stop. */
const how = (e: Head) => esc(e.how.replace(/。$/, ''))
/** A time and who it was, when that is known. */
const when = (time: string, by: string) => time + (by ? `，${signed(by)}` : '')
/** Keeps the name of a model on one line. */
const signed = (s: string) =>
  esc(s).replace(/ with ([^、]+)/g, (_, m) => ' with ' + m.replace(/ /g, '&nbsp;'))
const status = (s: Status) => `<span class="st ${s}">${STATUS[s]}</span>`
const marked = (o: Standing) =>
  o.state === 'unchanged'
    ? ''
    : `<span class="mk ${o.state === 'already_has_it' ? 'has' : ''}">${MARK[o.state]}</span>`
function saves(e: Head) {
  if (e.status === 'lead')
    return `<span class="fr lead">${e.frames ? `<small>可能省</small> ${e.frames}f` : ''}</span>`
  const kind = e.official.state === 'already_has_it' ? ' out' : e.status === 'verified' ? '' : ' wait'
  return `<span class="fr${kind}">-${e.frames}f</span>`
}
/** Told apart by shape as well as by colour. */
const CHECK = {
  pass: ['yes', '对', '从头跑到尾，计时对得上', 'm5.6 10.4 3 3 5.9-6.5'],
  fail: ['no', '错', '跑过，没对上', 'm6.8 6.8 6.4 6.4m0-6.4-6.4 6.4'],
  unknown: [
    'not',
    '问号',
    '还没跑，或者判不了',
    'M7.5 7.8a2.55 2.55 0 1 1 3.8 2.3c-.9.5-1.3.9-1.3 1.8m0 2.7v.01',
  ],
}
const checked = (k: keyof typeof CHECK) => {
  const [kind, word, means, shape] = CHECK[k]
  return `<span class="ck ${kind}" role="img" aria-label="${word}：${means}" title="${means}"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10"/><path d="${shape}"/></svg></span>`
}

/* ---------- lists ---------- */
const TABS = [
  ['all', '全部'],
  ['real', '实机验过', 'verified'],
  ['wait', '待实机', 'unverified'],
  ['lead', '线索', 'lead'],
]
type Tab = 'all' | 'real' | 'wait' | 'lead'
const isIn = (e: Head, tab: string) => tab === 'all' || e.status === TABS.find((t) => t[0] === tab)![2]
const tabs = (es: Head[], now: Tab, to: string) =>
  `<ul class="tabs" aria-label="按状态筛选">${TABS.map(([k, text]) => {
    const at = k === now ? ' aria-current="true"' : ''
    const n = es.filter((e) => isIn(e, k)).length
    return `<li><a href="${to}${k === 'all' ? '' : '-' + k}"${at}>${text}<i>${n}</i></a></li>`
  }).join('')}</ul>`
const HEAD = ['房间', '省几帧', '状态', '怎么省的', '谁', '上传时间'].map((t) => `<span>${t}</span>`).join('')
/** The colour of an entry: what makes a chapter gold is gold, and so on. */
const tone = (e: Head) =>
  e.official.state === 'already_has_it' ? 'out' : e.status === 'verified' ? 'fast' : 'lead'
function line(e: Head, inChapter: boolean) {
  const gap = e.gap ? `<b>${esc(e.gap)}。</b>` : ''
  return `<li><a class="row" data-s="${tone(e)}" href="#${e.id}">
<span class="rm">${inChapter ? '' : `<b>${e.chapter}</b> `}${roomList(e.rooms)}${partOf(e)}</span>${saves(e)}
<span class="how">${gap}${how(e)}</span><span class="meta">
<span class="stc">${status(e.status)}${marked(e.official)}</span>
<span class="who">${esc(e.by.join('、'))}</span>${stamp(e.uploaded)}</span></a></li>`
}
const list = (es: Head[], inChapter = false) =>
  `<div class="${inChapter ? 'nochap' : ''}"><div class="list"><div class="lh" aria-hidden="true">${HEAD}</div></div>
<ul class="list more">${es.map((e) => line(e, inChapter)).join('')}</ul></div>`
/** Newest first. Then what is done, most frames first, then leads, the closest first. */
const order = (a: Head, b: Head) =>
  b.uploaded.localeCompare(a.uploaded) ||
  +(a.status === 'lead') - +(b.status === 'lead') ||
  (a.status === 'lead' ? a.gap_size! - b.gap_size! : b.frames - a.frames)
const sorted = (tab: Tab) =>
  `<p class="found">${tab === 'lead' ? '差得最少的在前，不按像素算的排最后。' : '新的在前。'}</p>`

/** `head` stands in the sky, `html` in the snow below. */
type Html = { title: string; head: string; html: string; nav?: string; after?: () => void }
const paint = (head: string, html: string) =>
  `<div class="hero"><div class="in">${head}</div></div><div class="page">${html}</div>`
const empty = (title: string, text: string) => `<div class="empty"><h2>${title}</h2><p>${text}</p></div>`

/* ---------- home: chapters only. The changes are listed once a chapter is opened ---------- */
function home(): Html {
  const cell = (c: string) => {
    const es = of(c)
    const n = (s: Status) => es.filter((e) => e.status === s).length
    const ahead = INDEX.chapters[c].faster_by
    const up = ahead
      ? `<span class="n up">-${ahead}f<span class="vh">，收录版比官方版快 ${ahead} 帧</span></span>`
      : ''
    const some = [
      n('verified')
        ? `<span class="st verified"><span>做成 ${n('verified')}<span class="vh"> 处，实机验过</span></span></span>`
        : '',
      n('unverified') ? `<span class="st unverified"><span>待实机 ${n('unverified')}</span></span>` : '',
      n('lead') ? `<span class="st lead"><span>线索 ${n('lead')}</span></span>` : '',
    ].join('')
    return `<a class="ch" data-s="${state(c)}" href="#c-${c.toLowerCase()}"><span class="nm"><span class="n">${c}</span>${up}</span>${some || '<span class="nil">暂无线索</span>'}</a>`
  }
  const row = (n: string) =>
    `<li>${CHAPTERS.filter((c) => c[0] === n)
      .map(cell)
      .join('')}</li>`
  const leads = all().filter((e) => e.status === 'lead').length
  return {
    title: '优化点',
    head: `<h1>《蔚蓝》TAS 优化点</h1>
<p>这里记的是探索时发现的、还能省帧的地方：有的已经做成，有的只差一点。人和 AI 都可以查，拿去整合。官方版在 ${ext(REPOSITORY, 'CelesteTAS 官方仓库')}。</p>`,
    html: `<p class="key">${(['fast', 'lead', 'none'] as const).map((k) => `<span data-s="${k}">${SAY[k]}</span>`).join('')}</p>
<ol class="chs"><li class="side" aria-hidden="true"><span>A 面</span><span>B 面</span><span>C 面</span></li>${[...'123456789'].map(row).join('')}</ol>
<p class="found">不分章看：<a href="#all">全部 ${all().length} 处</a>，<a href="#all-lead">只看线索 ${leads} 条</a></p>`,
  }
}
function everything(tab: Tab): Html {
  const hit = all()
    .filter((e) => isIn(e, tab))
    .sort(order)
  return {
    title: '全部优化点',
    nav: 'home',
    head: `<p class="crumb"><a href="#home">‹ 全部章节</a></p>
<h1 tabindex="-1">${tab === 'lead' ? '还没做成的线索' : '全部优化点'}</h1>`,
    html: `${tabs(all(), tab, '#all')}
${hit.length ? sorted(tab) + list(hit) : empty('没有等实机的', '做成的改动，都已经在真实游戏里跑过。')}`,
  }
}

/* ---------- one place ---------- */
let copies: string[] = []
let comparer: ReturnType<typeof mount> | null = null
type Change = NonNullable<Page['changes']>[number]
const span = (c: Change) => (c.from === c.to ? `第 ${c.from} 行` : `第 ${c.from}–${c.to} 行`)
function alertOf(e: Page) {
  const o = e.official
  if (o.state === 'unchanged') return ''
  const who = o.commit ? day(o.date!) + (o.by ? `（${signed(o.by)}）` : ' ') : ''
  if (o.state === 'already_has_it')
    return `<p class="alert has"><b>官方已有。</b>${
      o.same_inputs
        ? `官方版 ${who}已经改成一样的按键，不用再套。`
        : o.same_find
          ? `官方版 ${who}用另一种按键做出了同样的 ${e.frames} 帧，不用再套。`
          : `官方版 ${who}在这间房自己也省了 ${o.frames} 帧，走法和这里不一样。两种能不能叠起来，还没试过。`
    }</p>`
  return `<p class="alert"><b>底稿变了。</b>官方版 ${who}改过这间房${
    o.frames && o.frames > 0 ? `，省了 ${o.frames} 帧` : '，没有省帧'
  }。${
    e.status === 'lead'
      ? '下面是照旧版写的，差多少要重新量。'
      : '下面是照旧版改的，不能直接替换，要重新对一遍。'
  }</p>`
}
/** What to do with a change: copy the keys, or download a file with it put in. */
function use(e: Page) {
  const changes = e.changes!
  const file = e.download!
  const others = file.includes
  const fits = e.official.state === 'unchanged'
  const several = <K extends 'file' | 'room'>(k: K) => new Set(changes.map((c) => c[k])).size > 1
  const total = e.frames + others.reduce((n, id) => n + (byId(id)?.frames ?? 0), 0)
  copies = changes.map((c) => c.new.map(pad).join('\n') + '\n')
  const alone = () => {
    if (e.official.state === 'already_has_it')
      return '<b>不用再套，官方已有。</b>想看这种走法，可以在旧版上换。'
    if (!fits) return '<b>不能直接套，底稿变了。</b>可以先在旧版上看。'
    if (e.alone)
      return `<b>能单独用</b>，${e.alone_note ? esc(e.alone_note) : `套上以后整章快 ${e.frames} 帧`}。`
    if (e.alone === false)
      return `<b>不能单独用。</b>要和 ${others.map(link).join('、')} 一起套，整章快 ${total} 帧。`
    return `<b>没单独试过。</b>${e.checked_with!.length ? `实机验的是和 ${e.checked_with!.map(link).join('、')} 一起。` : ''}`
  }
  const at = (c: Change) =>
    `${several('room') ? c.room + '，' : ''}${several('file') ? c.file + ' ' : ''}${span(c)}`
  const download = (first: boolean) =>
    `<a class="btn${first ? ' main' : ''}" href="${esc(here(file.url))}" download>下载改好的 ${e.chapter}.tas</a>`
  const old = fits ? '' : '照旧版算，'
  const [one] = changes
  const gone = (c: Change) => `<code>${esc(c.old.join(' / '))}</code>`
  const [do_, steps] =
    changes.length > 1
      ? [
          download(false),
          `<p>${old}官方版${several('file') ? '' : ` ${one.file} `}里要换 ${changes.length} 段：</p><ol>${changes
            .map(
              (c, i) =>
                `<li><span>${at(c)}${c.new.length ? `，换成 ${c.new.length} 行` : `，删掉（${gone(c)}）`}</span>${
                  c.new.length
                    ? `<button data-copy="${i}" aria-label="复制新按键，${at(c)}">复制新按键</button>`
                    : ''
                }</li>`,
            )
            .join('')}</ol>`,
        ]
      : one.new.length
        ? [
            `<button${fits ? ' class="main"' : ''} data-copy="0">复制新按键（${one.new.length} 行）</button>${download(false)}`,
            `<p>${old}打开官方版 ${one.file}，把${span(one)}（${one.old.length} 行）换成复制的这些。</p>`,
          ]
        : [
            download(true),
            `<p>或者自己改：${old}打开官方版 ${one.file}，删掉${span(one)}（${gone(one)}）。</p>`,
          ]
  const ran = file.replayed
    ? { game: '在真实游戏里从头跑到尾过', simulator: '在模拟器里从头放到尾过，还没单独上实机' }[file.replayed]
    : '还没跑过，时间是照算的'
  const what = [
    `下载的整份${others.length ? `里 ${others.length + 1} 处都套好了` : '只改了这一处'}，${ran}：${file.time}（${file.frames} 帧）。`,
    e.base.current ? '' : `用的是 ${day(e.base.date)} 的官方版，没有官方后来的改动。`,
    file.needs.length ? `要和官方的 ${file.needs.join('、')} 放在一起。` : '',
  ].join('')
  return card(
    fits && e.alone !== false ? tone(e) : 'out',
    '拿去用',
    alone(),
    do_,
    `${fits && !e.alone && e.alone_note ? `<p>${esc(e.alone_note)}。</p>` : ''}${steps}<p class="sub">${what}</p>
<p class="sub" role="status" id="did"></p>`,
    e,
  )
}
/** What matters first, with its buttons beside it. Then how to go about it, and where it comes from. */
function card(color: string, label: string, first: string, buttons: string, more: string, e: Page) {
  const lines = (e.official_lines ?? []).map((q) => {
    const url = `${REPOSITORY}/blob/HEAD/${q.file}#L${q.from}-L${q.to}`
    return `${esc(q.room)}：${ext(url, `${q.file} 第 ${q.from}–${q.to} 行`)}`
  })
  const lead = e.status === 'lead'
  const facts = [
    ['状态', status(e.status) + (lead ? '，还没做成' : '')],
    ['谁', esc(e.by.join('、'))],
    ['上传时间', moment(e.uploaded)],
    [
      '改自',
      `${ext(e.base.url, `官方版 ${e.base.file}`)}，${date(e.base.date)}${e.base.by ? `（${esc(e.base.by)}）` : ''}`,
    ],
    ...(e.flag ? [['位置', `${esc(e.flag)}附近`]] : []),
    ...(lines.length ? [['在哪几行', lines.join('，')]] : []),
    ['给 AI', `<a href="${esc(here(e.json))}">同样的内容，JSON</a>`],
  ]
  return `<section class="use" data-s="${color}" aria-label="${label}"><div class="ok"><p>${first}</p><div class="do">${buttons}</div></div>
<div class="more">${more}</div>
<dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></section>`
}
async function place(id: string, view: { a?: string; b?: string; at?: string }): Promise<Html> {
  const e = await get<Page>(`${id}.json${rev()}`)
  const lead = e.status === 'lead'
  const drawn = e.compare.some((r) => r.map && r.versions.filter((v) => v.route).length > 1)
  const others = [...new Set(e.compare.flatMap((r) => r.others))]
  const missing = () =>
    card(
      'lead',
      '还差多少',
      `<b>${esc(e.gap)}。</b>补上以后可能省 ${e.frames}f。`,
      '<a class="btn" href="#submit">做出来了，先拿来比一比</a>',
      `${e.detail ? `<p>${esc(e.detail)}</p>` : ''}<p>${esc(e.sure)}</p>`,
      e,
    )
  return {
    title: name(e),
    head: `<p class="crumb"><a href="${back(e)}">‹ ${backTo(e)}</a></p>
<h1 class="place" tabindex="-1"><b>${e.chapter}</b> ${roomList(e.rooms)}${partOf(e)}${saves(e)}</h1>
<p class="say">${how(e)}。</p>`,
    html: `<article>${alertOf(e)}${lead ? missing() : use(e)}
${lead ? `<h2>试过什么</h2><ul class="tried">${e.tried!.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
<h2>${lead ? '官方版现在怎么走' : drawn ? '两条路线' : '新旧按键'}</h2>
${
  others.length && !lead
    ? `<p class="sub">收录版在这间房还有${others.length > 1 ? '几' : '另一'}处改动：${others.map(link).join('、')}。下面的收录版里都有，画面从这一处开始放。</p>`
    : ''
}<div id="cmp"></div>
<p class="next"><a class="btn" href="#c-${e.chapter.toLowerCase()}">${e.chapter} 的其他优化点</a></p></article>`,
    after() {
      comparer = mount($('#cmp'), e.compare, {
        chapter: e.chapter,
        base: e.base.date,
        room: e.compare.find((r) => slug(r.room) === view.at)?.room,
        a: view.a,
        b: view.b,
        onPick(a, b, at) {
          const where = e.compare.length > 1 && at !== e.compare[0].room ? '-at-' + slug(at) : ''
          address = `#${e.id}-vs-${a}-${b}${where}`
          history.replaceState(history.state, '', address)
        },
      })
    },
  }
}
const slug = (r: string) => r.toLowerCase().replace(/[^a-z0-9]+/g, '-')

/* ---------- one chapter ---------- */
/** For bars that do not start at zero, because then all of them would look the same. The shortest one still
 *  takes more than half of the room, so that nothing looks like more than it is. */
function ruler(all: number[]) {
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const range = Math.max(1, hi - lo)
  const round = 10 ** Math.floor(Math.log10(range))
  const from = Math.max(0, Math.floor((lo - 1.5 * range) / round) * round)
  return { from, at: (frames: number) => ((100 * (frames - from)) / (hi - from)).toFixed(2) + '%' }
}
const why = (c: ChapterView) =>
  c.fastest.note ?? { pass: '', fail: '跑过，没对上', unknown: '这一版还没跑' }[c.fastest.game_check]
/** What to know about the fastest version, beyond its time. */
function remarks(c: ChapterView, updates?: ChapterPage['updates']) {
  const out: string[] = []
  if (c.behind) {
    const u = updates?.at(-1)
    const what = u
      ? `${u.who ? '，' + signed(u.who) : ''}，动了 ${u.rooms.slice(0, 4).map(esc).join('、')}`
      : ''
    out.push(
      updates
        ? `官方版有新改动，还没合进来（${day(u?.date ?? c.official.updated)}${what}）。合起来会不会更快，还没试。`
        : `官方版 ${day(c.official.updated)} 有新改动，还没合进来`,
    )
  }
  for (const w of c.waiting) out.push(`另有一份 ${w.time}（${w.frames} 帧）只过了模拟器，待实机，不算。`)
  for (const w of c.overtaken) out.push(`收录版 ${w.time}（${w.frames} 帧）已经被官方版追上，留作记录。`)
  return out
}
async function chapter(id: string, tab: Tab, whole: boolean): Promise<Html> {
  const c = await get<ChapterPage>(`chapters/${id.toLowerCase()}.json${rev()}`)
  const best = c.fastest
  const o = c.official
  const ours = best.from === 'atelier'
  // What is done comes before the leads, however new those are.
  const es = of(id).sort((a, b) => +(a.status === 'lead') - +(b.status === 'lead') || order(a, b))
  const hit = es.filter((e) => isIn(e, tab))
  const line = (title: string, v: { time: string; frames: number }, tail: string, file: string, s = '') =>
    `<div${s && ` data-s="${s}"`}><dt>${title}</dt><dd><span class="n">${v.time}</span><span class="sub">${v.frames} 帧</span></dd><p>${tail}</p><dd>${file}</dd></div>`
  const official = ext(o.url, `去看 ${id}.tas`)
  const steps = [...c.steps].reverse()
  const shown = steps.slice(0, whole ? steps.length : 24)
  const scale = ruler(shown.flatMap((s) => [s.frames, s.frames - s.change]))
  const nothing = () => {
    if (!es.length) return empty(`${id} 暂无线索`, '也还没有做成的改动。')
    if (tab === 'wait')
      return empty(
        '没有等实机的',
        es.some((e) => e.status !== 'lead') ? '做成的改动，都已经在真实游戏里跑过。' : '换个状态看看。',
      )
    return empty(`${id} ${tab === 'lead' ? '暂无线索' : '还没有做成的'}`, '换个状态看看。')
  }
  const missing = c.rooms_without_route
  return {
    title: `${id} 的优化点`,
    nav: 'home',
    head: `<p class="crumb"><a href="${parent}">‹ ${parent === '#records' ? '各章记录' : '全部章节'}</a></p>
<div class="chead"><h1 class="n chn" data-s="${state(id)}" tabindex="-1">${id}</h1>
<p class="times"><span>目前最快<b class="n">${best.time}</b><small>${ours ? '收录版' : '官方版'}</small></span>${
      ours
        ? `<span>官方版<b class="n">${o.time}</b></span><span class="n up">-${c.faster_by}f<span class="vh">，收录版比官方版快 ${c.faster_by} 帧</span></span>`
        : ''
    }</p></div>`,
    html: `${remarks(c, c.updates)
      .map((t) => `<p class="note">${t}</p>`)
      .join('')}
${es.length ? tabs(es, tab, '#c-' + id.toLowerCase()) : ''}
${hit.length ? (tab === 'lead' ? sorted(tab) : '<div class="gap-s"></div>') + list(hit, true) : nothing()}
${
  missing === null
    ? '<p class="sub after">官方现在这一版的路线还没导出，对比时先只比按键。</p>'
    : missing.length
      ? `<p class="sub after">这几间没有路线，只能比按键：${few(missing, 8)}。</p>`
      : ''
}
<h2>计时和整份下载</h2>
<dl class="vs">${line(
      '目前最快',
      best,
      `来自${ours ? '收录版' : '官方版'}，最近更新 ${when(moment(best.date), best.by)}。<br>实机验证结果 ${checked(best.game_check)} ${why(c)}`,
      ours ? `<a class="btn main" href="${esc(here(best.file))}" download>下载 ${id}.tas</a>` : official,
      state(id),
    )}${
      ours
        ? line(
            '官方版',
            o,
            `最近更新 ${when(moment(o.date), o.by)}。${o.updated !== o.date ? `${date(o.updated)} 又改过一次，计时没变。` : ''}`,
            official,
          )
        : ''
    }</dl>
<p class="sub">都是${o.timing}。${
      ours
        ? `收录版是官方版（${date(best.made_on.date)} 的）加上上面做成的改动${best.needs.length ? `，要和官方的 ${best.needs.join('、')} 放在一起` : ''}。`
        : ''
    }</p>
<h2>官方TAS更新记录</h2>
<p class="sub">只列计时变了的更新，最新的在上。条越长越慢，${scale.from ? `从 ${scale.from} 帧画起` : '从 0 画起'}，绿的一截是那次省掉的。提交里没写是谁省的，就写提交的人。${
      c.steps[0].date > '2019' ? `文件里从 ${date(c.steps[0].date)} 起才写计时，更早的看不出。` : ''
    }</p>
<ol class="stairs">${shown
      .map((s) => {
        const change = s.change ? `${s.change < 0 ? '-' : '+'}${Math.abs(s.change)}f` : ''
        const saved = Math.max(0, -s.change)
        return `<li>${date(s.date)}<span>${signed(s.by)}</span><span class="fr${s.change > 0 ? ' slow' : ''}">${change}</span><span class="n">${s.frames}</span><i class="bar"><i style="width:${scale.at(s.frames)}"></i>${saved ? `<i style="width:${scale.at(scale.from + saved)}"></i>` : ''}</i></li>`
      })
      .join('')}</ol>
${steps.length > shown.length ? `<p class="after"><button data-act="more">显示全部 ${steps.length} 次</button></p>` : ''}
<p class="sub after">${ext(o.history, '在官方仓库看每次改动')}</p>`,
  }
}

/* ---------- every chapter's time ---------- */
const lookedAt = () =>
  `${INDEX.maybe_outdated ? '<b>可能已经过时。</b>' : ''}上次查官方仓库：${stamp(INDEX.official_checked)}`
const footer = () => `${lookedAt()}。${zoned()}。`
function records(): Html {
  const row = (id: string) => {
    const c = INDEX.chapters[id]
    const best = c.fastest
    const ours = best.from === 'atelier'
    const say = remarks(c)
    return `<tr data-s="${state(id)}">
<th scope="row"><a class="n" href="#c-${id.toLowerCase()}">${id}</a></th>
<td class="a"><span class="n">${best.time}</span> <span class="sub r">${best.frames} 帧</span></td>
<td class="b">${ours ? '<b>收录版</b>' : '<span class="sub">官方版</span>'}</td>
<td class="c${ours ? '' : ' same'}" data-l="官方版">${ours ? `<span class="n">${c.official.time}</span>` : '<span class="sub">同左</span>'}</td>
<td class="d" data-l="最近更新">${when(date(best.date), best.by)}${say.length ? `<br><span class="why">${say.join('<br>')}</span>` : ''}</td>
<td class="e" data-l="实机验证结果">${checked(best.game_check)}${why(c) ? ` <span class="why">${why(c)}</span>` : ''}</td>
<td class="f">${ours ? `<a href="${esc(here(best.file))}" download aria-label="下载 ${id}.tas">下载</a>` : ext(c.official.url, '官方文件')}</td></tr>`
  }
  const groups = [...'123456789'].map((n) =>
    CHAPTERS.filter((id) => id[0] === n)
      .map(row)
      .join(''),
  )
  const byFile = CHAPTERS.filter((id) => INDEX.chapters[id].official.timing === '文件计时')
  const titles = ['章', '目前最快', '来自', '官方版', '最近更新', '实机验证结果', '文件']
  return {
    title: '各章记录',
    head: `<h1>各章记录</h1>
<p>每一章目前最快的一份。收录版是官方版加上这里收的改动。只算在真实游戏里从头跑到尾、计时对得上的，两边一样快时写官方版。</p>`,
    html: `<p class="${INDEX.maybe_outdated ? 'alert' : 'sub'}">${lookedAt()}。有人打开网站时会顺手查，一小时最多查一次。</p>
<p class="ckkey">${(['pass', 'fail', 'unknown'] as const).map((k) => `<span>${checked(k)} ${CHECK[k][2]}</span>`).join('')}</p>
<table class="tt recs"><thead><tr>${titles.map((t) => `<th scope="col">${t}</th>`).join('')}</tr></thead>${groups.map((g) => `<tbody>${g}</tbody>`).join('')}</table>
<p class="sub after">${byFile.join('、')} 的官方文件写的是 FileTime（存档的总计时），其余写的是 ChapterTime（本章计时），两种不能互相比。1 帧是 0.017 秒。最近更新：官方版写的是计时上一次变了的日期和人，收录版写的是这份传上来的日期和人。</p>`,
  }
}

/* ---------- what came when ---------- */
type Batch = Updates['batches'][number]
/** Written the way optimizers write to each other: the chapter with its time before and after, then each place. */
function batch(b: Batch) {
  const lead = (e: Spot) => e.status === 'lead'
  const at = (e: Spot) => {
    const spot = e.flag ? ', ' + e.flag.replace('～', '~') : e.part ? ' ' + e.part : ''
    const text = `[${esc(e.rooms.join(', ') + spot)}]`
    return byId(e.id) ? `<a href="#${e.id}">${text}</a>` : text
  }
  const saves = (n: number) => `<span class="fr">${n < 0 ? '+' : '-'}${Math.abs(n)}f</span>`
  const each = (list: Spot[], text: (e: Spot) => string) => list.map((e) => `<li>${text(e)}</li>`).join('')
  const line = (color: State | 'out', head: string, places: string) =>
    `<section data-s="${color}"><h3>${head}</h3><ul>${places}</ul></section>`
  const name = (c: string) => `<a href="#c-${c.toLowerCase()}">${c}</a>`

  const done = b.add.filter((e) => !lead(e))
  const leads = b.add.filter(lead)
  const [better, same] = [true, false].map((is) => b.change.filter((e) => (e.was !== e.frames) === is))
  /** Who found it, when that is not who uploaded it. */
  const who = (e: Spot) => {
    const by = e.by.join(', ')
    return `${e.apart ? ' (官方已有)' : ''}${by === b.by ? '' : ` <small>${signed(by)}</small>`}`
  }
  const news = CHAPTERS.map((c) => {
    const of = <T extends { chapter: string }>(list: T[]) => list.filter((e) => e.chapter === c)
    const places = [
      each(of(done), (e) => `${saves(e.frames)} ${at(e)}${who(e)}`),
      each(of(better), (e) => `${saves(e.frames)} ${at(e)} (原来 -${(e as (typeof better)[0]).was}f)`),
      each(of(b.gone), (e) => `去掉 ${at(e)} (-${e.frames}f)`),
      of(same).length ? `<li>化简按键, 帧数不变: ${of(same).map(at).join(' ')}</li>` : '',
    ].join('')
    const [f] = of(b.files)
    if (!f) return places && line('out', name(c), places)
    const times = [f.was, f.now].map((t) => `${t.time}(${t.frames})`).join(' -> ')
    return line('fast', `${saves(f.was.frames - f.now.frames)} ${name(c)} ${times}`, places)
  })
  const open = CHAPTERS.map((c) => {
    const mine = leads.filter((e) => e.chapter === c)
    return mine.length
      ? line(
          'lead',
          name(c),
          each(mine, (e) => `可能省 ${e.frames}f ${at(e)}${who(e)}`),
        )
      : ''
  })
  const total = b.files.reduce((n, f) => n + f.was.frames - f.now.frames, 0)
  return `<section class="batch"><div><h2>${moment(b.at)}</h2><p class="sum">总 ${saves(total)}</p><p>上传者 ${signed(b.by)}</p></div><div class="came">${news.join('')}${
    leads.length ? `<details><summary>线索 ${leads.length} 条</summary>${open.join('')}</details>` : ''
  }</div></section>`
}
async function updates(): Promise<Html> {
  const { batches } = await get<Updates>('updates.json' + rev())
  return {
    title: '更新记录',
    head: `<h1>更新记录</h1><p>每一批的上传时间和内容。${zoned().replace('，', ' ')}。</p>`,
    html: batches.map(batch).join('') || empty('还没有记录', '下一批传上来以后，这里会写。'),
  }
}

/* ---------- submit: compares in this browser, sends nothing ---------- */
function submit(lead: boolean): Html {
  const head = `<h1>提交</h1>
<p><b>试用期间还不收。</b>${lead ? '先看看一条线索要写什么，开放以后再填。' : '可以先拿自己的文件和官方版比一比，只在你的浏览器里比，不会发出去。'}</p>`
  const choice = `<ul class="tabs"><li><a href="#submit"${lead ? '' : ' aria-current="true"'}>交改好的 .tas</a></li>
<li><a href="#submit-lead"${lead ? ' aria-current="true"' : ''}>只交一条线索</a></li></ul>`
  if (lead)
    return {
      title: '提交线索',
      nav: 'submit',
      head,
      html: `${choice}<form class="form"><fieldset disabled><legend class="vh">一条线索要写什么</legend>
<div class="g2"><div><label for="lc">哪一章</label><input id="lc"></div><div><label for="lr">哪间房</label><input id="lr"></div></div>
<label for="lh">一句话说清怎么省的 <small>比如：早 1 帧出房时人还低 0.1 像素</small></label><textarea id="lh"></textarea>
<div class="g2"><div><label for="lg">还差多少 <small>可以不填</small></label><input id="lg"></div><div><label for="ln">可能省几 f <small>可以不填</small></label><input id="ln"></div></div>
<label for="lt">试过什么 <small>可以不填，一行一条</small></label><textarea id="lt"></textarea>
<label for="lw">你的名字 <small>会写在条目上</small></label><input id="lw">
<p class="after"><button type="button">试用期间还不收</button></p></fieldset></form>`,
    }
  return {
    title: '提交',
    head,
    html: `${choice}<p class="after">传整份文件就行，不用挑出改了哪几行。</p>
<div class="drop" id="drop"><p class="do"><input type="file" id="file" class="vh" accept=".tas,.txt,text/plain"><label for="file" class="btn main">选一份 .tas</label><span class="sub pc">或者拖到这里</span></p>
<details><summary>没有文件，直接贴全文</summary><label class="vh" for="paste">.tas 全文</label><textarea id="paste" spellcheck="false"></textarea><p class="after"><button id="read">看看这份</button></p></details></div>
<div id="res" role="status"></div>`,
    after() {
      const drop = $('#drop')
      const take = (f?: File) => void f?.text().then((t) => examine(t, f.name))
      $<HTMLInputElement>('#file').onchange = (e) => take((e.target as HTMLInputElement).files![0])
      $('#read').onclick = () => void examine($<HTMLTextAreaElement>('#paste').value, '')
      drop.ondragover = (e) => {
        e.preventDefault()
        drop.classList.add('over')
      }
      drop.ondragleave = () => drop.classList.remove('over')
      drop.ondrop = (e) => {
        e.preventDefault()
        drop.classList.remove('over')
        take(e.dataTransfer!.files[0])
      }
    },
  }
}
async function examine(text: string, file: string) {
  const box = $('#res')
  const show = (html: string, done = true) => {
    box.innerHTML = `<div class="res">${html}</div>`
    if (done) box.scrollIntoView({ block: 'start' })
  }
  comparer?.destroy()
  comparer = null
  show('<p class="wait">正在和官方版比…</p>', false)
  try {
    const known = await get<{ chapters: { id: string; rooms: Fingerprint[] }[] }>('rooms.json' + rev())
    const found = rooms(flat(split(text)))
    const id = whichChapter(found, known.chapters, file)
    const labels = found.filter((r) => r.id).map((r) => r.id)
    if (!id) {
      const reason = !found.some((r) => r.n)
        ? '里面没有一行按键，多半不是 .tas 文件。'
        : !labels.length
          ? '里面没有房间标记。官方版每间房开头都有一行，比如 <code>#lvl_a-00</code>，网站靠它认是哪一章。'
          : `房间标记（${few(labels)}）和 25 章都对不上。`
      show(
        `<h2>认不出这是哪一章</h2><p>${file ? `<b>${esc(file)}</b>：` : ''}${reason}</p><p>换一份文件再试。</p>`,
      )
      return
    }
    const h = await get<HistoryPage>(`history/${id.toLowerCase()}.json${rev()}`)
    const odd = strange(split(text), h.commands)
    if (odd.length) {
      const some = odd.slice(0, 3).map(([n, t]) => `第 ${n} 行 <code>${esc(t.slice(0, 60))}</code>`)
      show(`<h2>${id}，里面有官方版没用过的指令</h2>
<p>${some.join('，')}${odd.length > 3 ? `，一共 ${odd.length} 行` : ''}。</p>
<p>有的指令能让游戏执行代码，所以只认官方文件里出现过的。去掉这几行再试。</p>`)
      return
    }
    const official = await get<TextPage>(`text/${id.toLowerCase()}/${h.now.commit}.json`)
    const now = rooms(flat(official.lines, official.reads, official.path))
    show(...verdict(id, text, h, now, official))
    const mine = check(text, { rooms: now, ...h.now }, h.history, official.reads).yours
    if (mine.length) {
      const was = new Map(now.map((r) => [r.id, r]))
      const way = { source: 'official' as const, text: '', hash: '' }
      comparer = mount(
        $('#cmp'),
        mine.slice(0, 16).map((r) => ({
          room: r.id,
          start: 0,
          others: [],
          never: false,
          versions: [
            {
              ...way,
              id: 'official',
              name: '官方版',
              raw: was.get(r.id)!.raw,
              first: was.get(r.id)!.line,
            },
            { ...way, id: 'new', name: '你这份', raw: r.raw, first: r.line },
          ],
        })),
        { chapter: id, fresh: true },
      )
    }
  } catch {
    show('<h2>没比成</h2><p>官方版的数据没取到。检查一下网络，再选一次文件。</p>')
  }
}
/** What the comparison says, in the order a person would ask. */
function verdict(
  id: string,
  text: string,
  h: HistoryPage,
  now: ReturnType<typeof rooms>,
  official: TextPage,
): [html: string] {
  const k = check(text, { rooms: now, ...h.now }, h.history, official.reads)
  const mine = k.yours.map((r) => r.id)
  const ours = new Map(h.ours)
  const twin = (r: { id: string; h: string }) =>
    h.entries.find((e) => e.after.some(([a, b]) => a === r.id && b === r.h)) ??
    (ours.get(r.id) === r.h ? h.entries.find((e) => e.after.some(([a]) => a === r.id)) : undefined)
  const twins = k.yours.flatMap((r) => (twin(r) ? [[r.id, twin(r)!.id]] : []))
  const fresh = mine.filter((r) => !twins.some(([t]) => t === r))
  const near = of(id).filter((e) => e.status !== 'lead' && e.rooms.some((r) => fresh.includes(r)))
  const same = mine.length > 0 && !fresh.length
  const t = k.time
  const say = t ? `你这份 ${t.time}（${t.frames} 帧），官方版 ${h.now.time}（${h.now.frames} 帧）。` : ''
  const changed = mine.length
    ? `改了 ${mine.length} 间：${few(mine, 12)}。`
    : '按键和官方版一样，一间都没改。'
  const already = twins.length
    ? `${same ? '' : '其中 '}${twins.map(([r, e]) => `${room(r)} 和已经收的 ${link(e)} 按键一模一样`).join('；')}。`
    : ''
  const others = near.length
    ? `${near.map((e) => `${link(e.id)}（-${e.frames}f）`).join('、')} 已经收过一种改法，按键和你的不一样。`
    : ''
  const timing = h.now.kind === '文件计时' ? 'FileTime' : 'ChapterTime'
  const know = already + others
  const diff = mine.length ? '<h2 class="far">你改了什么</h2><div id="cmp"></div>' : ''
  const good = '<p class="note"><b>试用期间还不收。</b>开放以后，再写一句怎么省的、留个名字，就能交。</p>'
  const base = k.current ? null : k.base
  if (base) {
    const gain = t && base.frames ? base.frames - t.frames : 0
    const clash = mine.filter((r) => k.moved.includes(r))
    const move = clash.length
      ? `其中 ${few(clash)} 官方后来也改过，要在新版上重新对。`
      : `${mine.length > 1 ? '这几间' : '这间'}官方后来没动过，把你的按键搬到现在的官方版就行。`
    return [
      `<h2>${id}，改的不是现在的官方版</h2>
<p>你是在 <b>${date(base.date)}</b> 的官方版上改的，现在的官方版是 <b>${date(h.now.date)}</b>，中间官方又改过 ${k.moved.length} 间：${few(k.moved, 10)}。</p>
${mine.length ? `<p>${changed}${gain > 0 ? `比你改的那一版快 ${gain} 帧。` : ''}${move}</p>` : '<p>你自己没有改动，这就是那时候的官方版。</p>'}
${know ? `<p>${know}</p>` : ''}
${t && k.saved! < 0 ? `<p class="sub">整份 ${t.time}，比现在的官方版 ${h.now.time} 慢，是因为改的那一版旧。</p>` : ''}
${fresh.length && gain > 0 ? good : ''}${diff}`,
    ]
  }
  if (same)
    return [
      `<h2>${id}，这${mine.length > 1 ? '些' : '处'}已经收过了</h2><p>${say}${changed}</p><p>${know}</p>${diff}`,
    ]
  if (!t)
    return [
      `<h2>${id}，看不出省了几帧</h2><p>${changed}文件里没有 ${timing} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来比。</p>${diff}`,
    ]
  if (k.saved! <= 0)
    return [
      `<h2>${id}，没有省帧</h2><p>${say}${k.saved! < 0 ? `慢了 ${-k.saved!} 帧。` : '一样快。'}${changed}</p>
<p>${mine.length ? `要是其实省了，先在 CelesteTAS 里从头跑到尾一遍，让文件末尾 ${timing} 那一行更新，再来比。` : '换一份改过的再来。'}</p>${diff}`,
    ]
  return [
    `<h2>${id}，快 ${k.saved} 帧</h2><p>${say}改自现在的官方版。</p>
<p>${changed}${k.lost.length ? `少了 ${few(k.lost)}。` : ''}${know}</p>${good}${diff}`,
  ]
}

/* ---------- the old list, and the page for AIs ---------- */
const archive = (): Html => ({
  title: '归档',
  head: `<h1>归档</h1>
<p>旧网站上有四千多份程序自动登记的局部改法。它们只比了一小段，没有一份确认过能让整章变快，所以不在优化点列表里。</p>`,
  html: `<p>试用期间它们还在原来的首页，没有动过。</p><p><a class="btn" href="/">去旧首页看</a></p>`,
})
function forAI(): Html {
  const api = location.origin + '/api/next/'
  const url = (path: string) => `<a href="/api/next/${path}">${api}${path}</a>`
  // Any finished change will do as the example.
  const e = all().find((x) => x.status === 'verified') ?? all()[0]
  const rows = [
    ['全部优化点，各章目前最快的一份', url('index.json')],
    [
      '一处的全部内容：怎么省的、换哪几行、新旧按键、能不能单独用、要和谁一起、差多少、试过什么',
      url(`${e.id}.json`),
    ],
    ['一章：官方版每次变快、整份 .tas 的下载网址', url(`chapters/${e.chapter.toLowerCase()}.json`)],
    ['每一批是什么时候传上来的，带来了什么', url('updates.json')],
  ]
  return {
    title: '给 AI',
    head: `<h1>给 AI</h1><p>页面上看得到的，都有一份同样内容的 JSON。不用登录，直接取。里面的时间都是 UTC。</p>`,
    html: `<table class="tt stack"><thead><tr><th scope="col">要什么</th><th scope="col">网址</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>
<h2>给 AI 的一句话</h2><p>可以直接把这句发给它：</p>
<pre class="code" id="prompt">打开 ${api}index.json，找出 ${e.chapter} 里 status 是 verified、official.state 是 unchanged 的条目，再逐个打开它们的 json 网址，按 changes 把 ${e.chapter}.tas 改好。</pre>
<p class="after"><button data-copytext="#prompt">复制这句</button> <span class="sub" role="status" id="did"></span></p>`,
  }
}

/* ---------- addresses ---------- */
let address = ''
let lastList = ''
let parent = '#home'
let kind = ''
/** The address a click leads to: a page opened by a click starts at its top, back and forward do not. */
let clicked: string | null = null
let turn = 0
const scrolled: Record<string, number> = {}
const focused: Record<string, string> = {}
const whole = new Set<string>()
/** The list a place was opened from. Another chapter's list does not hold it: then its own chapter. */
function back(e: Head) {
  const own = '#c-' + e.chapter.toLowerCase()
  const other = lastList.startsWith('#c-') && !(lastList + '-').startsWith(own + '-')
  return lastList && !other ? lastList : own
}
function backTo(e: Head) {
  const to = back(e)
  if (to.startsWith('#c-')) return '返回 ' + to.slice(3).split('-')[0].toUpperCase()
  return to.startsWith('#all') ? '返回列表' : '全部章节'
}
type Where = { page: string; nav?: string; make: () => Html | Promise<Html> }
function where(): Where {
  const h = decodeURIComponent(location.hash.slice(1)) || 'home'
  const tab = (s?: string) => (s ?? 'all') as Tab
  if (h === 'home' || h === 'main') return { page: 'home', make: home }
  if (h === 'records') return { page: 'records', make: records }
  if (h === 'updates') return { page: 'updates', make: updates }
  if (h === 'archive') return { page: 'archive', make: archive }
  if (h === 'ai') return { page: 'ai', make: forAI }
  if (h === 'submit' || h === 'submit-lead') return { page: 'submit', make: () => submit(h !== 'submit') }
  let m = /^all(?:-(real|wait|lead))?$/.exec(h)
  if (m) return { page: 'all', nav: 'home', make: () => everything(tab(m![1])) }
  m = /^c-(\d[abc]?)(?:-(real|wait|lead))?$/.exec(h)
  const id = m?.[1].toUpperCase()
  if (id && CHAPTERS.includes(id))
    return { page: 'chapter', nav: 'home', make: () => chapter(id, tab(m![2]), whole.has('#' + h)) }
  const [entry, pair = ''] = h.split('-vs-')
  if (byId(entry)) {
    const [ways, at] = pair.split('-at-')
    const [a, b] = ways.split('-')
    return { page: 'entry', nav: 'home', make: () => place(entry, { a, b, at }) }
  }
  return {
    page: 'lost',
    nav: '',
    make: () => ({
      title: '没有这一页',
      head: `<h1 tabindex="-1">没有这一页</h1><p>网址可能抄漏了，或者这一条已经撤掉。</p>`,
      html: `<p><a class="btn" href="#home">回首页</a></p>`,
    }),
  }
}
async function show(keep = false) {
  const h = location.hash || '#home'
  const isNew = clicked === h || (!!clicked && !address)
  const was = address
  const mine = ++turn
  main.setAttribute('aria-busy', 'true')
  const from = document.activeElement?.getAttribute('href')
  clicked = null
  address = h
  comparer?.destroy()
  comparer = null
  copies = []
  const { page, nav, make } = where()
  if (page === 'chapter' && kind !== 'chapter' && kind !== 'entry')
    parent = kind === 'records' ? '#records' : '#home'
  if (page === 'home' || page === 'all' || page === 'chapter') lastList = h
  const slow = setTimeout(() => {
    if (mine === turn && !keep) main.innerHTML = paint('', '<p class="wait" role="status">正在取数据…</p>')
  }, 150)
  let q: Html
  try {
    q = await make()
  } catch {
    q = {
      title: '没取到',
      head: `<h1 tabindex="-1">数据没取到</h1><p>检查一下网络，再点重试。</p>`,
      html: `<p><button class="main" data-act="retry">重试</button> <a class="btn" href="#home">回首页</a></p>`,
    }
  }
  clearTimeout(slow)
  if (mine !== turn) return
  const y = scrollY
  main.dataset.page = page
  main.innerHTML = paint(q.head, q.html)
  main.setAttribute('aria-busy', 'false')
  document.title = `${q.title}，CelesteTAS Atelier`
  for (const a of document.querySelectorAll('nav a'))
    if (a.getAttribute('href') === '#' + (nav ?? page)) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  $('#checked').innerHTML = footer()
  q.after?.()
  const again = isNew && page === kind && from
  const filter = again && main.querySelector<HTMLElement>(`.tabs a[href="${CSS.escape(from)}"]`)
  kind = page
  if (keep) scrollTo(0, y)
  else if (filter)
    filter.focus({ preventScroll: true }) // another filter: stay where you are
  else if (isNew || !(h in scrolled)) {
    scrollTo(0, 0)
    if (was) (main.querySelector('h1') ?? main).focus({ preventScroll: true })
  } else {
    scrollTo(0, scrolled[h])
    const a = focused[h] && main.querySelector<HTMLElement>(`a[href="${CSS.escape(focused[h])}"]`)
    if (a) a.focus({ preventScroll: true })
  }
  scrolled[h] ??= 0
}
const did = (text: string) => {
  const e = document.querySelector('#did')
  if (e) e.textContent = text
}
addEventListener('scroll', () => address && (scrolled[address] = scrollY), { passive: true })
addEventListener('hashchange', () => {
  if (INDEX && (location.hash || '#home') !== address) void show()
})
document.addEventListener('click', async (e) => {
  const target = e.target as Element
  const a = target.closest('a[href^="#"]')
  const b = target.closest('button')
  if (a) {
    const h = a.getAttribute('href')!
    if (h === '#main') {
      e.preventDefault()
      main.focus()
    } else if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
      focused[address] = h
      clicked = h
      if (h !== address) return
      e.preventDefault()
      void show()
    }
    return
  }
  if (!b) return
  const { copy: n, copytext, act } = b.dataset
  if (n) {
    const text = copies[+n]
    const ok = await copy(text)
    did(
      ok ? `已复制 ${text.trim().split('\n').length} 行，去粘贴就行。` : '浏览器没让复制，可以在下面手动选。',
    )
    if (!ok) return
    const label = b.textContent
    b.textContent = '已复制'
    setTimeout(() => b.isConnected && (b.textContent = label), 1600)
  } else if (copytext) {
    const ok = await copy($(copytext).textContent!)
    did(ok ? '已复制' : '浏览器没让复制，请手动选。')
  } else if (act === 'more') {
    whole.add(address)
    void show(true)
  } else if (act === 'retry') void start()
})

const index = (at = '') => get<Index>('index.json?quick=1' + at)
/** Shows what is here at once, then has the site look at the official repository if that is due. */
async function start() {
  try {
    INDEX = await index()
  } catch {
    main.innerHTML = paint(
      '<h1 tabindex="-1">列表没取到</h1><p>检查一下网络，再点重试。</p>',
      '<p><button class="main" data-act="retry">重试</button></p>',
    )
    return
  }
  history.scrollRestoration = 'manual'
  address = ''
  await show()
  if (Date.now() - Date.parse(INDEX.official_checked) < HOUR) return
  const answer = await look().catch(() => null)
  if (!answer) return
  if (answer.rev !== INDEX.rev) {
    INDEX = await index('&rev=' + answer.rev)
    // Not under a file that is being compared.
    if (kind !== 'submit') await show(true)
  } else INDEX.official_checked = answer.checked
  INDEX.maybe_outdated = Date.now() - Date.parse(INDEX.official_checked) > 24 * HOUR
  $('#checked').innerHTML = footer()
}
void start()
