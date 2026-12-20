import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import {
  Plus,
  Bot,
  ArrowUpRight,
  Search,
  SlidersHorizontal,
  Map,
  ChevronsUpDown,
  ArrowDown,
  Globe2,
  Menu,
  X,
  Layers,
  Users,
  UserRound,
  LogOut,
  Clock3,
  ChevronRight,
  FlaskConical,
  Radio,
  MessageSquare,
  Compass,
  ScanEye,
} from 'lucide-react'
import {
  Ctx,
  api,
  zh,
  t,
  label,
  useApp,
  useGet,
  useSegments,
  query,
  path,
  prompt,
  State,
  CopyButton,
  DownloadLink,
  date,
  message,
} from './shared.js'
import { Detail, Submit } from './work.js'
import { Accounts, Baselines, Govern, Guide } from './pages.js'
import { PasswordForm } from './auth.js'
import './style.css'

function Handoff() {
  const { meta } = useApp()
  const scope = ['map', 'room', 'view', 'category']
    .filter((k) => query.has(k))
    .map((k) => k + '=' + encodeURIComponent(query.get(k)!))
    .join('&')
  const task = prompt(meta.origin, scope)
  return (
    <section className="handoff">
      <div className="ai-head">
        <Bot size={21} />
        <b>{t('让你的 AI 接手', 'Hand off to your AI')}</b>
        <a href="/join.txt">
          join.txt <ArrowUpRight />
        </a>
        <a href="/agents">
          {t('如何使用', 'Guide')} <ChevronRight />
        </a>
      </div>
      <div className="ai-body">
        <span>{task}</span>
        <CopyButton value={task} caption={t('复制指令', 'Copy task')} />
      </div>
    </section>
  )
}
function Tile({ map }: { map: string }) {
  const i = +map[0] || 1
  const [sky, snow, rock, shade] =
    [
      ['#86c6df', '#f8ffff', '#4089a5', '#255373'],
      ['#b6a1ed', '#fff2fc', '#8667c8', '#47366e'],
      ['#b7cf91', '#fff3d3', '#6d936a', '#395056'],
      ['#89dee1', '#f4ffff', '#299aaa', '#20577a'],
      ['#ffc18a', '#fff1da', '#cb6d57', '#783f59'],
      ['#7ebbd5', '#e1fffa', '#34838c', '#22435d'],
      ['#ffa8b5', '#fff1ee', '#ba547f', '#623d72'],
      ['#ff9785', '#ffe8c9', '#b8475f', '#5c3548'],
      ['#aca6f0', '#ecf9ff', '#7169bf', '#393674'],
    ][i - 1] || []
  return (
    <svg viewBox="0 0 32 26" className="tile" shapeRendering="crispEdges" aria-hidden>
      <path fill={sky} d="M0 0h32v26H0z" />
      <path fill={snow} d={i % 2 ? 'M21 4h5v5h-5zM4 6h2v2H4z' : 'M4 4h6v5H4zM26 6h2v2h-2z'} />
      <path fill={rock} d="M0 21v-5h3v-4h3V9h3v4h3v3h3v-5h3V7h4v4h3v4h3v3h4v8H0z" />
      <path fill={snow} d="M3 14h3V9h3v3h2v3H8v-2H6v2H3zM15 13v-2h3V7h4v4h3v3h-4v-2h-3v3z" />
      <path fill={shade} d="M0 19h4v2h4v2h4v-4h3v-2h3v-2h2v-2h2v4h3v3h3v2h4v4H0z" />
      <path fill={rock} d="M20 18h2v4h3v3h-5zM3 24h3v2H3z" />
    </svg>
  )
}
const tabIcons = [Layers, Radio, Compass, UserRound, Bot, ScanEye, MessageSquare, Clock3]
function Home() {
  const { meta, projects } = useApp()
  const view = query.get('view') || 'priority',
    map = query.get('map') || '',
    sel = projects.find((p: any) => p.map === map)
  const bases = useGet(sel ? `projects/${sel.id}/baselines?limit=100` : null).data?.items || []
  const baseline = query.get('baseline_id') || sel?.current_id
  const segments = useSegments(baseline).data?.items || []
  const state = useGet('opportunities?' + query)
  const [filters, toggle] = useState(false)
  const [group, setGroup] = useState(query.has('group'))
  const rows = state.data?.items || []
  const tabs = meta.views.slice(0, 8)
  const link = (options: Record<string, string>) => {
    const params = new URLSearchParams(query)
    params.delete('cursor')
    for (const [k, v] of Object.entries(options)) v ? params.set(k, v) : params.delete(k)
    return '/?' + params
  }
  const change = (k: string, v: string) =>
    location.assign(
      link({
        [k]: v,
        ...(k === 'map'
          ? { room: '', visit_id: '', baseline_id: '', project_id: '', input_from: '', input_to: '' }
          : {}),
      }),
    )
  const select = (k: string, title: string, values: string[]) => (
    <select aria-label={title} name={k} defaultValue={query.get(k) || ''}>
      <option value="">{title}</option>
      {values.map((v) => (
        <option key={v} value={v}>
          {label(v)}
        </option>
      ))}
    </select>
  )
  useEffect(() => {
    if (!state.data) return
    const key = 'scroll:' + location.search
    const pos = sessionStorage.getItem(key)
    if (pos) window.scrollTo(0, +pos)
    const save = () => sessionStorage.setItem(key, String(window.scrollY))
    window.addEventListener('pagehide', save)
    return () => window.removeEventListener('pagehide', save)
  }, [state.data])
  const row = (r: any) => (
    <div className="result" key={r.id + r.baseline_id}>
      <div className="score">
        <strong>{r.score.P.toFixed(2)}</strong>
        <i>
          <b style={{ width: `${r.score.P}%` }} />
        </i>
      </div>
      <div className="map">
        <Tile map={r.map} />
        <div>
          <b>{r.map}</b>
          <span>{r.rooms.join(', ')}</span>
        </div>
      </div>
      <div className="subject">
        <div>
          <a href={r.url}>{r.title}</a>
          <span className="variant">
            <Layers />
            {r.variant_count}
          </span>
          {r.working > 0 && (
            <small className="working">
              <Users />
              {t('有人在试', 'Active')}
            </small>
          )}
        </div>
        <p>{r.blocker}</p>
      </div>
      <div className="source">
        <span className={'tag ' + r.source}>{label(r.source)}</span>
        <small>{label(r.review_status)}</small>
      </div>
      <div className="counts">
        <UserRound />
        {r.score.counts.human}
        <Bot />
        {r.score.counts.ai}
      </div>
      <div className="attempts">
        <FlaskConical />
        {r.attempts}
      </div>
      <div className="time">
        {r.applicability !== 'current' || r.status !== 'open'
          ? `${label(r.status)} · v${r.version}`
          : date(r.updated)}
      </div>
      <DownloadLink href={r.tas_url} />
    </div>
  )
  return (
    <>
      <div className="heading">
        <h1>{t('候选仓库', 'Candidates')}</h1>
        <a className="btn primary" href="/submit">
          <Plus />
          {t('提交改法', 'Submit a variant')}
        </a>
      </div>
      <p className="lead">
        {t(
          '这里收集蔚蓝 TAS 里可能还能省帧的地方。每一行是一个候选：某个房间里的一个思路，附带改好的 TAS、和基线的差异，以及别人试过的结果。挑一个下载去试，再把结果报告回来；有自己的改法，就点“提交改法”。',
          'Places where the Celeste TAS might still save frames. Each row is one opportunity: an idea in one room, with a modified TAS, its diff against the baseline and what others have tried. Download one, try it and report back, or submit a variant of your own.',
        )}{' '}
        <a href="/rules">{t('规则与评分说明', 'Rules and scoring')}</a>
      </p>
      <Handoff />
      <nav className="tabs">
        {tabs.map((v: string, i: number) => {
          const Icon = tabIcons[i]
          return (
            <a key={v} className={v === view ? 'active' : ''} href={link({ view: v, sort: '', status: '' })}>
              <Icon />
              {label(v)}
            </a>
          )
        })}
      </nav>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault()
          const params = new URLSearchParams(query)
          for (const [k, v] of new FormData(e.currentTarget)) v ? params.set(k, String(v)) : params.delete(k)
          params.delete('cursor')
          const p = projects.find((p: any) => p.map === params.get('map'))
          if ((params.has('input_from') || params.has('input_to')) && p) params.set('project_id', p.id)
          if (!group) params.delete('group')
          location.assign('/?' + params)
        }}
      >
        <div className="filterbar">
          <label className="prefix">
            <Map />
            <select
              name="map"
              aria-label={t('地图', 'Map')}
              value={map}
              onChange={(e) => change('map', e.target.value)}
            >
              <option value="">{t('全部地图', 'All maps')}</option>
              {projects.map((p: any) => (
                <option key={p.id} value={p.map}>
                  {p.map}
                </option>
              ))}
            </select>
          </label>
          <input
            name="room"
            className="room"
            list="rooms"
            aria-label={t('房间', 'Room')}
            defaultValue={query.get('room') || ''}
            placeholder={t('房间号', 'Room')}
          />
          <datalist id="rooms">
            {segments.map((s: any) => (
              <option key={s.segment_id} value={s.room}>
                {s.visit_id}
              </option>
            ))}
          </datalist>
          <select
            aria-label={t('版本状态', 'Version status')}
            value={tabs.includes(view) ? '' : view}
            onChange={(e) => change('view', e.target.value || 'priority')}
          >
            <option value="">{t('仅现行', 'Current')}</option>
            {['history', 'rebase', 'solutions'].map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-expanded={filters}
            className={filters ? 'selected' : ''}
            onClick={() => toggle(!filters)}
          >
            <SlidersHorizontal />
            {t('筛选', 'Filters')}
          </button>
          <label className="search">
            <Search />
            <input
              type="search"
              aria-label={t('搜索', 'Search')}
              name="q"
              defaultValue={query.get('q') || ''}
              placeholder={t('搜索标题、标签、ID', 'Title, tag, ID')}
            />
            <button title={t('搜索', 'Search')}>
              <ChevronRight />
            </button>
          </label>
        </div>
        <div className="more" hidden={!filters}>
          <select
            name="baseline_id"
            aria-label={t('基线', 'Baseline')}
            defaultValue={query.get('baseline_id') || ''}
          >
            <option value="">{t('默认版本', 'Default version')}</option>
            {bases.map((b: any) => (
              <option key={b.id} value={b.id}>
                v{b.version} · {b.sha256.slice(0, 8)}
              </option>
            ))}
          </select>
          {select('category', t('类别', 'Category'), ['main'])}
          {select('visit_id', t('访问', 'Visit'), [...new Set<string>(segments.map((s: any) => s.visit_id))])}
          {select('tag', t('标签', 'Tag'), meta.tags)}
          {select('advantage', t('优势', 'Advantage'), meta.advantages)}
          {select('source', t('证据来源', 'Source'), ['claim', 'sim', 'native'])}
          {select('scope', t('范围', 'Scope'), ['point', 'segment', 'room', 'chapter'])}
          {select('status', t('状态', 'Status'), ['open', 'solved', 'archived', 'invalid', 'superseded'])}
          {['working', 'has_attempts'].map((k) => (
            <select key={k} name={k} defaultValue={query.get(k) || ''}>
              <option value="">
                {k === 'working' ? t('是否有人在试', 'Working') : t('尝试记录', 'Attempts')}
              </option>
              <option value="true">{t('有', 'Yes')}</option>
              <option value="false">{t('无', 'No')}</option>
            </select>
          ))}
          {['input_from', 'input_to', 'min_priority', 'author'].map((k, i) => (
            <input
              key={k}
              name={k}
              defaultValue={query.get(k) || ''}
              placeholder={zh ? ['起点', '终点', '最低优先度', '作者'][i] : k}
            />
          ))}
          <label className="inline">
            <input type="checkbox" name="group" checked={group} onChange={() => setGroup(!group)} />
            {t('按房间折叠', 'Group by room')}
          </label>
          <button className="accent">{t('应用筛选', 'Apply')}</button>
          <a href="/">{t('清空', 'Clear')}</a>
        </div>
      </form>
      {!!query.size && (
        <div className="inline filters-active">
          {[...query]
            .filter(([k, v]) => k !== 'cursor' && v)
            .map(([k, v]) => (
              <a key={k + v} href={link({ [k]: '' })}>
                {label(v)} <X />
              </a>
            ))}
          <a href="/">{t('重置', 'Reset')}</a>
        </div>
      )}
      <div className="listing">
        <div className="result columns">
          <a href={link({ sort: 'priority' })}>
            {t('优先度', 'Priority')}
            <ArrowDown />
          </a>
          <span>{t('地图 / 房间', 'Map / Room')}</span>
          <span>{t('候选与当前阻碍', 'Opportunity and blocker')}</span>
          <span>{t('证据', 'Evidence')}</span>
          <span>{t('人类 / AI', 'Human / AI')}</span>
          <a href={link({ sort: 'attempts_asc' })}>
            {t('尝试', 'Tries')}
            <ChevronsUpDown />
          </a>
          <a href={link({ sort: 'updated' })}>
            {t('更新', 'Updated')}
            <ChevronsUpDown />
          </a>
          <span />
        </div>
        <State {...state}>
          {rows.length ? (
            group ? (
              Object.entries(Object.groupBy<any, string>(rows, (r: any) => r.map + ' / ' + r.rooms[0])).map(
                ([key, items]) => (
                  <details key={key} open>
                    <summary>
                      {key} ({items!.length})
                    </summary>
                    {items!.map(row)}
                  </details>
                ),
              )
            ) : (
              rows.map(row)
            )
          ) : (
            <div className="empty">
              {sel && !sel.current_id
                ? t('该地图尚未发布基线', 'No baseline published')
                : t('没有符合条件的候选', 'No matching candidates')}{' '}
              <a href="/">{t('清空筛选', 'Clear filters')}</a>
            </div>
          )}
        </State>
      </div>
      {state.data?.next_cursor && (
        <a className="btn" href={link({ cursor: state.data.next_cursor })}>
          {t('下一页', 'Next page')} <ChevronRight />
        </a>
      )}
    </>
  )
}
function LoginError() {
  const { signIn } = useApp()
  const reason = query.get('reason') || ''
  const stage = query.get('stage') || ''
  const status = query.get('status') || ''
  const requestId = query.get('request_id') || ''
  const guidance: Record<string, string> = {
    not_configured: t(
      '本站尚未配置 Discord 登录，请联系管理员。',
      'Discord sign-in is not configured. Contact an administrator.',
    ),
    invalid_client: t(
      'Discord 应用凭据无效，请管理员核对同一应用的 Client ID 和 Client Secret。',
      'Check that the Client ID and Client Secret belong to the same Discord application.',
    ),
    invalid_grant: t(
      '授权码无效或已过期。请重新登录，若仍失败请管理员核对回调地址。',
      'The authorization code is invalid or expired. Sign in again, then check the redirect URI if this persists.',
    ),
    invalid_request: t(
      'Discord 拒绝了授权请求，请管理员核对回调地址和应用设置。',
      'Discord rejected the authorization request. Check the redirect URI and application settings.',
    ),
    state_mismatch: t(
      '登录会话已失效。请在同一浏览器中重新登录。',
      'The sign-in session expired. Start again in this browser.',
    ),
    cancelled: t('已取消 Discord 授权。', 'Discord authorization was cancelled.'),
    missing_code: t('未收到 Discord 授权码。', 'No authorization code was received.'),
    rate_limited: t('Discord 请求过多，请稍后重试。', 'Discord rate limit reached. Try again later.'),
    rejected:
      stage === 'profile'
        ? t('Discord 未允许读取基本账户资料。', 'Discord denied access to the account profile.')
        : t('Discord 拒绝了令牌请求。', 'Discord rejected the token request.'),
    upstream: t('Discord 服务暂不可用。', 'Discord is temporarily unavailable.'),
    network: t('暂时无法连接 Discord。', 'Could not reach Discord.'),
    bad_response: t('Discord 返回的资料不完整。', 'Discord returned an incomplete response.'),
    unavailable: t('暂时无法建立站内会话。', 'Could not establish a site session.'),
  }
  const known = Object.hasOwn(guidance, reason)
  const diagnostic = [
    ['configuration', 'authorization', 'token', 'profile', 'session'].includes(stage) ? stage : '',
    known ? reason : '',
    /^[1-5]\d{2}$/.test(status) ? `HTTP ${status}` : '',
    /^req_[a-zA-Z0-9_-]{12}$/.test(requestId) ? requestId : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <section className="narrow stack">
      <h1>{t('Discord 登录未完成', 'Discord sign-in incomplete')}</h1>
      <p role="alert">{known ? guidance[reason] : t('请重新登录。', 'Please sign in again.')}</p>
      {diagnostic && (
        <div className="inline">
          <code>{diagnostic}</code>
          <CopyButton value={diagnostic} caption={t('复制诊断信息', 'Copy diagnostics')} />
        </div>
      )}
      <div className="inline">
        <a className="btn accent" href="/api/auth/login">
          <UserRound />
          {t('重新登录', 'Sign in again')}
        </a>
        <button onClick={signIn}>{t('站内登录 / 注册', 'Sign in / register')}</button>
        <a href="/">{t('返回候选仓库', 'Back to candidates')}</a>
      </div>
    </section>
  )
}
function App() {
  const [version, set] = useState(0),
    [user, setUser] = useState<any>(),
    [meta, setMeta] = useState<any>(),
    [projects, setProjects] = useState<any[]>([])
  const [error, setError] = useState<any>(),
    [menu, toggle] = useState(false),
    [notice, notify] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const refresh = () => set((v) => v + 1)
  const [authOpen, setAuthOpen] = useState(false)
  const signIn = () => {
    setAuthOpen(true)
    modal.current?.showModal()
  }
  useEffect(() => {
    if (path === '/login-error') return
    // The server sets this marker beside the session cookie; without it nobody is signed in,
    // and asking for /me would only log a 401.
    const signed = () => document.cookie.split('; ').includes('atelier_signed=1')
    const me = () =>
      api('me').catch((e) => {
        if (e.code !== 'AUTH_REQUIRED') throw e
        document.cookie = 'atelier_signed=; Max-Age=0; path=/'
        return null
      })
    Promise.all([api('meta'), api('projects?limit=100'), signed() ? me() : null])
      .then(async ([m, p, user]) => {
        setMeta(m)
        setProjects(p.items)
        // A session older than the marker receives it with the replies above.
        setUser(user || (signed() ? await me() : null))
      })
      .catch(setError)
  }, [version])
  useEffect(() => {
    if (!projects.length) return
    const timer = setInterval(async () => {
      try {
        const latest = await api('projects?limit=100')
        if (latest.items.some((p: any) => projects.some((x) => x.id === p.id && x.rev !== p.rev)))
          notify(label('BASELINE_CHANGED'))
      } catch (e) {
        notify(message(e))
      }
    }, 45000)
    return () => clearInterval(timer)
  }, [projects])
  const staff = !user?.user.suspended && ['admin', 'moderator'].includes(user?.user.role)
  // Change highlighter: admins only, and its code loads only once ticked.
  const admin = !user?.user.suspended && user?.user.role === 'admin'
  const [reviewing, setReviewing] = useState(localStorage.getItem('review') === '1')
  useEffect(() => {
    if (!admin || !reviewing) return
    let stop = () => {}
    let gone = false
    void import('./review.js').then((m) => {
      if (!gone)
        stop = m.start(() => {
          localStorage.setItem('review', '0')
          setReviewing(false)
        })
    })
    return () => {
      gone = true
      stop()
    }
  }, [admin, reviewing])
  const routes = [
    ['/', t('候选', 'Candidates')],
    ['/baselines', t('基线', 'Baselines')],
    ['/me', t('我的协作', 'My work')],
    ['/agents', t('AI 接入', 'AI guide')],
    ...(staff ? [['/moderation', t('审核', 'Moderation')]] : []),
  ]
  const screen =
    path === '/' ? (
      <Home />
    ) : path === '/submit' ? (
      <Submit />
    ) : /^\/[oc]\//.test(path) ? (
      <Detail />
    ) : path.startsWith('/baselines') ? (
      <Baselines />
    ) : path === '/me' || path === '/settings/agents' ? (
      <Accounts />
    ) : path === '/moderation' || path === '/admin/baselines' || path === '/admin/import' ? (
      <Govern />
    ) : path === '/rules' || path === '/agents' ? (
      <Guide />
    ) : (
      <p>404</p>
    )
  return (
    <Ctx.Provider value={{ meta, user, projects, version, refresh, signIn, notify, staff }}>
      <header>
        <div className="wrap bar">
          <a href="/" className="brand">
            <img src="/peak.svg" width="36" height="32" alt="" />
            CelesteTAS Atelier
          </a>
          <nav className={menu ? 'visible' : ''}>
            {routes.map(([url, title]) => (
              <a key={url} className={path === url ? 'active' : ''} href={url}>
                {title}
                {url === '/me' && user?.notifications.length > 0 ? ' •' : ''}
              </a>
            ))}
          </nav>
          {meta?.demo && <span className="demo">{t('示例数据', 'Demo data')}</span>}
          <button
            className="plain lng"
            aria-label="Language"
            onClick={() => {
              localStorage.setItem('lang', zh ? 'en' : 'zh')
              location.reload()
            }}
          >
            <Globe2 />
            {zh ? 'EN' : '中文'}
          </button>
          {user ? (
            <>
              <a className="avatar" title={user.user.name} href="/me">
                {user.user.name[0]}
              </a>
              <button
                className="icon"
                title={t('退出登录', 'Sign out')}
                onClick={async () => {
                  await api('/api/auth/logout', {})
                  if (confirm(t('清除本机草稿？', 'Clear local drafts?')))
                    for (const k of Object.keys(localStorage))
                      if (k.startsWith('draft:' + user.user.id + ':')) localStorage.removeItem(k)
                  location.reload()
                }}
              >
                <LogOut />
              </button>
            </>
          ) : (
            <button className="login" onClick={signIn}>
              <UserRound />
              {t('登录', 'Sign in')}
            </button>
          )}
          <button className="icon menu" title={t('菜单', 'Menu')} onClick={() => toggle(!menu)}>
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <main className="wrap">
        {path === '/login-error' ? (
          <LoginError />
        ) : (
          <State data={meta} error={error}>
            {meta && screen}
          </State>
        )}
      </main>
      <footer className="wrap">
        <a href="/rules">{t('使用规则与来源', 'Rules & attribution')}</a>
        <a href="/openapi.json">OpenAPI</a>
        <a href="/join.txt">join.txt</a>
        {admin && (
          <label className="inline">
            <input
              type="checkbox"
              checked={reviewing}
              onChange={() => {
                localStorage.setItem('review', reviewing ? '0' : '1')
                setReviewing(!reviewing)
              }}
            />
            {t('高亮显示开发改动', 'Highlight dev changes')}
          </label>
        )}
        <span>CelesteTAS Atelier · v1</span>
      </footer>
      <dialog
        className="auth-dialog"
        ref={modal}
        onClose={() => {
          setAuthOpen(false)
          refresh()
        }}
        aria-labelledby="auth-title"
      >
        <div className="heading">
          <h2 id="auth-title">CelesteTAS Atelier</h2>
          <button className="icon" title="Close" onClick={() => modal.current?.close()}>
            <X />
          </button>
        </div>
        {authOpen && <PasswordForm />}
        {import.meta.env.DEV && meta?.demo && (
          <>
            <h3>{t('示例身份', 'Demo profiles')}</h3>
            <div className="inline">
              {meta?.dev_users?.map((id: string) => (
                <button
                  key={id}
                  onClick={async () => {
                    await api('/api/auth/local', { id })
                    location.reload()
                  }}
                >
                  {id}
                </button>
              ))}
            </div>
          </>
        )}
      </dialog>
      {notice && (
        <aside role="alert">
          {notice} <button onClick={() => location.reload()}>{t('刷新', 'Refresh')}</button>
          <button className="icon" title="Close" onClick={() => notify('')}>
            <X />
          </button>
        </aside>
      )}
    </Ctx.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
