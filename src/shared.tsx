import { useEffect, useState, createContext, useContext, useRef, type ReactNode, type FormEvent } from 'react'
import { Copy, Check, Download, TriangleAlert, X } from 'lucide-react'
export const zh = (localStorage.getItem('lang') || navigator.language).startsWith('zh')
document.documentElement.lang = zh ? 'zh-CN' : 'en'
export const t = (cn: string, en: string) => (zh ? cn : en)
export const path = location.pathname,
  query = new URLSearchParams(location.search)
export const label = (key: string) =>
  (
    ({
      priority: t('综合优先', 'Priority'),
      near: t('有望兑现', 'Promising'),
      explore: t('值得探索', 'Explore'),
      human: t('按人类评分', 'Human'),
      ai: t('按 AI 评分', 'AI'),
      unreviewed: t('待评价', 'Unreviewed'),
      disputed: t('有分歧', 'Disputed'),
      recent: t('最新', 'Recent'),
      solutions: t('已报告跑通', 'Proposed'),
      history: t('历史归档', 'History'),
      rebase: t('待迁移至新基线', 'Rebase'),
      position: t('位置', 'Position'),
      velocity: t('速度', 'Velocity'),
      contact: t('接触', 'Contact'),
      earlier_exit: t('早出', 'Earlier exit'),
      rejoin: t('接回原路线', 'Rejoin'),
      route: t('路线', 'Route'),
      retention: t('保速', 'Retention'),
      corner: t('过角', 'Corner'),
      boost: t('借速', 'Boost'),
      resource: t('资源', 'Resource'),
      phase: t('相位', 'Phase'),
      binding: t('绑定', 'Binding'),
      cross_room: t('跨房', 'Cross-room'),
      rewrite: t('需重写', 'Rewrite'),
      claim: t('未验证', 'Claim'),
      sim: t('模拟', 'Simulation'),
      native: t('实机', 'Native'),
      point: t('单点', 'Point'),
      segment: t('片段', 'Segment'),
      room: t('房间', 'Room'),
      chapter: t('整章', 'Chapter'),
      reported: t('未复核', 'Reported'),
      reviewed: t('已复核', 'Reviewed'),
      rejected: t('已退回', 'Rejected'),
      pending: t('待审', 'Pending'),
      published: t('已发布', 'Published'),
      withdrawn: t('已撤回', 'Withdrawn'),
      hidden: t('已隐藏', 'Hidden'),
      open: t('开放中', 'Open'),
      solved: t('已采纳', 'Solved'),
      proposed_solution: t('已报告跑通（待复核）', 'Proposed solution'),
      superseded: t('已覆盖', 'Superseded'),
      invalid: t('已证伪', 'Invalid'),
      merged: t('已合并', 'Merged'),
      archived: t('已归档', 'Archived'),
      needs_rebase: t('待迁移至新基线', 'Needs rebase'),
      current: t('现行', 'Current'),
      historical: t('历史', 'Historical'),
      inspection: t('检查差异', 'Inspection'),
      attempted: t('尝试过', 'Attempted'),
      replayed: t('回放过', 'Replayed'),
      other: t('其他', 'Other'),
      failed: t('失败', 'Failed'),
      partial: t('部分成功', 'Partial'),
      tied: t('持平', 'Tied'),
      improved_local: t('局部改善', 'Local improvement'),
      improved_chapter: t('整章改善', 'Chapter improvement'),
      disproved: t('反证', 'Disproved'),
      inconclusive: t('未定', 'Inconclusive'),
      approve: t('通过', 'Approve'),
      reject: t('退回', 'Reject'),
      request: t('要求补充', 'Request changes'),
      hide: t('隐藏', 'Hide'),
      restore: t('恢复', 'Restore'),
      archive: t('归档', 'Archive'),
      report: t('举报', 'Report'),
      appeal: t('申诉', 'Appeal'),
      publish: t('发布', 'Publish'),
      rollback: t('回滚', 'Rollback'),
      adopt: t('采纳', 'Adopt'),
      merge: t('合并', 'Merge'),
      split: t('拆回', 'Split'),
      represent: t('指定代表', 'Set representative'),
      reopen: t('重开', 'Reopen'),
      resolve: t('处理完成', 'Resolve'),
      purge: t('永久清除', 'Purge'),
      trust: t('授信', 'Trust'),
      untrust: t('撤销授信', 'Revoke trust'),
      admit: t('准入', 'Admit'),
      suspend: t('停权', 'Suspend'),
      resume: t('恢复权限', 'Resume'),
      moderator: t('审核员', 'Moderator'),
      contributor: t('贡献者', 'Contributor'),
      admin: t('管理员', 'Admin'),
      author: t('作者自评', 'Self review'),
      human_override: t('人类票优先', 'Human override'),
      direct_override: t('直接票优先', 'Direct override'),
      comment: t('讨论', 'Discussion'),
      attempt: t('尝试', 'Attempt'),
      evidence: t('证据', 'Evidence'),
      work: t('在试', 'Work'),
      follow: t('关注', 'Following'),
      unknown: t('未知', 'Unknown'),
      short_adjustment: t('短调', 'Short adjustment'),
      duplicate: t('重复', 'Duplicate'),
      outdated: t('过期', 'Outdated'),
      unsafe: t('安全风险', 'Unsafe'),
      spam: t('垃圾内容', 'Spam'),
      rights: t('权利问题', 'Rights'),
      peak: t('优势点', 'Peak'),
      loss: t('首次失去优势', 'Loss'),
      gate: t('必要接触', 'Gate'),
      death: t('首死', 'Death'),
      exit: t('过房', 'Exit'),
      AMBIGUOUS_VISIT: t('房间重复，请指定访问序号', 'Select a specific visit'),
      EDIT_OVERLAP: t('编辑范围重叠', 'Edit ranges overlap'),
      HASH_MISMATCH: t('文件指纹不一致', 'File fingerprint mismatch'),
      LIMIT_EXCEEDED: t('超过允许的上限', 'Limit exceeded'),
      CONFIRM_REQUIRED: t('请补充理由并再次确认', 'Add a reason and confirm'),
      CLOCK_MISMATCH: t('计时口径不同', 'Timing metrics differ'),
      CAPACITY_LIMIT: t('容量限制，暂时不能写入', 'Writes paused due to capacity'),
      NAME_TAKEN: t('此短名已被使用', 'Handle taken'),
      INVALID_INPUT: t('输入格式有误，请检查字段和按键', 'Check fields and key syntax'),
      PROTECTED_RANGE: t('编辑超出可写段或清空整段', 'Protected range or empty segment'),
      NO_CHANGE: t('输入没有变化', 'No change'),
      ANCHOR_REQUIRED: t('请选择访问与可写段', 'Select a visit and editable segment'),
      AUTH_REQUIRED: t('请先登录', 'Sign in first'),
      INVALID_CREDENTIAL_FORMAT: t(
        '登录名需 3–32 个字符，新密码至少 12 个字符。',
        'Use a 3–32 character login name and a new password of at least 12 characters.',
      ),
      BAD_CREDENTIALS: t('登录名、密码或恢复码不正确。', 'Incorrect login name, password or recovery code.'),
      LOGIN_UNAVAILABLE: t('此登录名不可用。', 'That login name is unavailable.'),
      REAUTH_REQUIRED: t('请先通过 Discord 重新验证身份。', 'Please reauthorize with Discord first.'),
      ALREADY_LINKED: t('此账户已有登录密码。', 'This account already has a password.'),
      ACCOUNT_NOT_EMPTY: t(
        '另一账号已有贡献、权限或代理，不能自动停用。请选择保留该账号或联系管理员。',
        'The other account has contributions, roles or agents. Keep that account or contact an administrator.',
      ),
      ALREADY_SIGNED_IN: t('已登录，请刷新页面。', 'Already signed in. Refresh the page.'),
      AUTH_CHANGED: t('登录信息已变更，请重新登录。', 'Credentials changed. Please sign in again.'),
      SCOPE_DENIED: t('没有操作权限', 'Permission denied'),
      ACCOUNT_SUSPENDED: t('请先恢复此账户的权限', 'Resume the account before changing its role'),
      bootstrap_admin: t('首次管理员授权', 'Initial administrator grant'),
      SELF_REVIEW: t('不能审核自己的投稿', 'Self-review is not allowed'),
      NOT_FOUND: t('未找到或尚未公开', 'Not found or not public'),
      RATE_LIMITED: t('请求过多，稍后重试', 'Rate limited'),
      BASELINE_CHANGED: t('基线已变更，请保留草稿并重新定位', 'Baseline changed. Keep draft and relocate'),
      CURSOR_STALE: t('列表已更新，请重新获取首页', 'List changed. Restart pagination'),
      REVISION_CONFLICT: t('内容已更新，请刷新后复查', 'Revision changed. Refresh and review'),
      UNSUPPORTED_COMMAND: t(
        '仅支持纯按键片段，请移除指令和引用',
        'Only key fragments allowed. Remove commands and references',
      ),
      OFFLINE: t('服务暂不可用，草稿保留在本机', 'Offline. Draft retained locally'),
      RECONSTRUCTION_FAILED: t('无法重建，下载暂停', 'Reconstruction failed. Download unavailable'),
      TEMPORARILY_UNAVAILABLE: t('服务暂不可用', 'Temporarily unavailable'),
      EVIDENCE_REQUIRED: t('请补齐证据', 'Evidence required'),
    }) as Record<string, string>
  )[key] || key
export const Ctx = createContext<any>({})
export const useApp = () => useContext(Ctx)
export const api = async (
  url: string,
  body?: any,
  method = body ? 'POST' : 'GET',
  rev?: number,
  key = crypto.randomUUID(),
) => {
  const res = await fetch(url.startsWith('/') ? url : '/api/v1/' + url, {
    method,
    headers:
      method === 'GET'
        ? {}
        : {
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
            ...(rev ? { 'If-Match': String(rev) } : {}),
          },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 204) return {}
  const data = await res.json()
  if (!res.ok) throw data.error || { code: 'OFFLINE' }
  return data
}
export function useGet(url: string | null) {
  const [state, set] = useState<any>({})
  const { version } = useApp()
  useEffect(() => {
    if (!url) return
    let active = true
    api(url)
      .then((data) => active && set({ data, url }))
      .catch((error) => active && set({ error, url }))
    return () => {
      active = false
    }
  }, [url, version])
  return state.url === url ? state : {}
}
export function useSegments(id?: string) {
  const [state, set] = useState<any>({})
  useEffect(() => {
    if (!id) return
    let active = true
    async function load() {
      const items: any[] = []
      let cursor = ''
      do {
        const page = await api(
          `baselines/${id}/segments?limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`,
        )
        if (!active) return
        items.push(...page.items)
        cursor = page.next_cursor
      } while (cursor)
      set({ id, data: { items } })
    }
    load().catch((error) => active && set({ id, error }))
    return () => {
      active = false
    }
  }, [id])
  return id === state.id ? state : {}
}
export function message(e: any) {
  const details = e?.details || {}
  return [
    label(e?.code || 'OFFLINE'),
    details.field || details.fields?.[0]?.path.join('.'),
    details.retry_after ? `${details.retry_after}s` : '',
    details.limit ? `≤ ${details.limit}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
export function State({ data, error, children }: { data?: any; error?: any; children?: ReactNode }) {
  if (error)
    return (
      <div role="alert" className="notice">
        <TriangleAlert />
        {message(error)}{' '}
        <a href={error.code === 'CURSOR_STALE' ? '/' : location.href}>{t('重新加载', 'Reload')}</a>
      </div>
    )
  return !data ? (
    <div className="empty" role="status">
      {t('正在加载…', 'Loading…')}
    </div>
  ) : (
    children
  )
}
export function CopyButton({ value, caption }: { value: string; caption?: string }) {
  const [status, set] = useState(''),
    area = useRef<HTMLTextAreaElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      set('copied')
      setTimeout(() => set(''), 2000)
    } catch {
      set('manual')
      setTimeout(() => area.current?.select(), 30)
    }
  }
  return (
    <>
      <button className={caption ? 'copy' : 'icon'} type="button" onClick={copy} title={t('复制', 'Copy')}>
        {status === 'copied' ? <Check /> : <Copy />}
        {caption && (status === 'copied' ? t('已复制', 'Copied') : caption)}
      </button>
      {status === 'manual' && (
        <div className="manual">
          <textarea aria-label="Copy" ref={area} readOnly value={value} />
          <button type="button" title={t('关闭', 'Close')} onClick={() => set('')}>
            <X />
          </button>
        </div>
      )}
    </>
  )
}
export function DownloadLink({
  href,
  children,
  primary = false,
}: {
  href: string
  children?: ReactNode
  primary?: boolean
}) {
  const { notify } = useApp()
  return (
    <a
      className={'btn ' + (primary ? 'primary' : children ? '' : 'icon')}
      title={t('下载改后的 TAS', 'Download TAS')}
      href={href}
      onClick={async (e) => {
        e.preventDefault()
        try {
          const res = await fetch(href)
          if (!res.ok) throw (await res.json()).error
          const link = document.createElement('a')
          link.href = URL.createObjectURL(await res.blob())
          link.download = res.headers.get('content-disposition')?.split('"')[1] || 'atelier.tas'
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 5000)
        } catch (e) {
          notify(message(e))
        }
      }}
    >
      <Download />
      {children}
    </a>
  )
}
export function Action({
  submit,
  children,
  className = 'stack',
}: {
  submit: (f: FormData, form: HTMLFormElement) => Promise<any>
  children: ReactNode
  className?: string
}) {
  const [busy, setBusy] = useState(false),
    [error, set] = useState('')
  const { refresh } = useApp()
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget,
      fd = new FormData(form)
    setBusy(true)
    set('')
    try {
      const result = await submit(fd, form)
      if (result !== false) refresh()
    } catch (e: any) {
      set(message(e))
      if (e?.code === 'BASELINE_CHANGED') refresh()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={handle}>
      <fieldset disabled={busy} className={className}>
        {children}
        {error && (
          <div className="notice" role="alert">
            {error}
          </div>
        )}
      </fieldset>
    </form>
  )
}
export function Select({
  values,
  ...props
}: { values: string[] } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props}>
      {values.map((v) => (
        <option key={v} value={v}>
          {label(v)}
        </option>
      ))}
    </select>
  )
}
export const field = (f: FormData, k: string) => String(f.get(k) || '').trim() || undefined
export const date = (x: string) =>
  new Date(x).toLocaleString(zh ? 'zh-CN' : 'en', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
// Timing is stored in frames; the in-game clock advances 17 ms per frame.
export const clock = (metric: string, frames: number) => {
  const name =
    metric === 'chapter_time'
      ? t('章节计时', 'Chapter time')
      : metric === 'file_time'
        ? t('存档计时', 'File time')
        : t('其他计时', 'Other timing')
  if (metric !== 'chapter_time' && metric !== 'file_time') return `${name} ${frames} ${t('帧', 'f')}`
  const ms = frames * 17
  const two = (n: number) => String(n).padStart(2, '0')
  const s = `${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`
  const m = Math.floor(ms / 60000)
  const time = m >= 60 ? `${Math.floor(m / 60)}:${two(m % 60)}:${s}` : `${m}:${s}`
  return `${name} ${time}${t('（', ' (')}${frames} ${t('帧）', 'f)')}`
}
export const actor = (type: string, assisted = false) =>
  (type === 'human' ? t('人类', 'Human') : type === 'tool' ? t('工具', 'Tool') : 'AI') +
  (assisted ? t(' · AI 辅助', ' · AI-assisted') : '')
export const scope = (key: string) =>
  (
    ({
      'candidate:write': t('提交改法', 'Submit variants'),
      'review:write': t('评价', 'Review'),
      'attempt:write': t('报告尝试和证据、声明在试', 'Report attempts, evidence and work'),
      'discussion:write': t('参与讨论', 'Join discussion'),
    }) as Record<string, string>
  )[key] || key
export const prompt = (origin: string, scope = '') =>
  t(
    `请先阅读 ${origin}/join.txt，然后从 CelesteTAS Atelier 的现行基线中挑一个值得尝试的候选，说明局部优势、已知失败和下一步，给我基线 TAS 及改后的 TAS 的下载链接。只读，不要代我发布。`,
    `Read ${origin}/join.txt. Pick a promising current CelesteTAS Atelier candidate, explain its local advantage, known failure and next step, and give me the baseline and candidate TAS download links. Read only; do not publish on my behalf.`,
  ) + (scope ? ` ${t('限定范围', 'Scope')}: ${scope}` : '')
