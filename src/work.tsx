import { useEffect, useState, useRef } from 'react'
import { ArrowLeft, Plus, GitBranch, Bookmark, Trash2, Users, MessageSquare, ArrowRight } from 'lucide-react'
import {
  t,
  label,
  path,
  query,
  State,
  Action,
  api,
  useApp,
  useGet,
  useSegments,
  date,
  field,
  Select,
  CopyButton,
  DownloadLink,
  message,
  clock,
  actor,
} from './shared.js'
import { advantages, tags, sources, ranges, outcomes } from './vocab.js'

export function Login() {
  const { signIn } = useApp()
  return (
    <div className="empty">
      <button onClick={signIn}>{t('登录参与协作', 'Sign in to collaborate')}</button>
    </div>
  )
}
function Diff({ rows }: { rows: any[] }) {
  const [split, set] = useState(false)
  return (
    <div className="diff">
      <label className="inline">
        <input type="checkbox" checked={split} onChange={() => set(!split)} />
        {t('并排对照', 'Side by side')}
      </label>
      {rows.map((r, i) => (
        <div key={i}>
          <div className="inline">
            <code>
              {r.room} · {r.visit_id} / {r.segment_id} · {r.start}
              {r.delete ? '–' + (r.start + r.delete - 1) : ' +'}
            </code>
            <details>
              <summary>{t('上下文', 'Context')}</summary>
              <pre>
                {r.prefix.join('\n')}
                {'\n…\n'}
                {r.suffix.join('\n')}
              </pre>
            </details>
          </div>
          <div className={split ? 'split' : ''}>
            {[r.before, r.insert].map((lines: string[], j) => (
              <div className={j ? 'insert' : 'delete'} key={j}>
                <pre>
                  {lines.length
                    ? lines.map((l) => (j ? '+ ' : '− ') + l).join('\n')
                    : j
                      ? t('纯删除', 'Deleted')
                      : t('纯插入', 'Insertion')}
                </pre>
                {!!lines.length && <CopyButton value={lines.join('\n')} />}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
export function Submit() {
  const { user, projects } = useApp()
  const parent = query.get('parent'),
    pid = query.get('baseline_id')
  const prior = useGet(parent ? 'candidates/' + parent : null)
  const initial = pid || prior.data?.baseline || projects.find((p: any) => p.current_id)?.current_id
  const [choice, set] = useState('')
  const id = choice || initial
  const b = useGet(id ? 'baselines/' + id : null)
  const segments = useSegments(id)
  if (!user) return <Login />
  if (parent && !prior.data) return <State {...prior} />
  if (!id) return <p>{t('尚未发布基线', 'No published baseline')}</p>
  return (
    <div className="narrow">
      <h1>{parent ? t('提交改进', 'Submit improvement') : t('提交改法', 'Submit a variant')}</h1>
      <select
        aria-label={t('选择基线', 'Baseline')}
        value={id}
        disabled={!!parent}
        onChange={(e) => {
          const next = e.target.value
          history.replaceState({}, '', `/submit?baseline_id=${next}`)
          set(next)
        }}
      >
        {projects.map((p: any) => (
          <option disabled={!p.current_id} value={p.current_id || p.id} key={p.id}>
            {p.map} / {p.category} · {p.current ? 'v' + p.current.version : t('尚未发布', 'Unpublished')}
          </option>
        ))}
      </select>
      <State {...b}>
        <State {...segments}>
          {b.data && segments.data && (
            <Editor key={id} b={b.data} segments={segments.data.items} prior={prior.data} />
          )}
        </State>
      </State>
    </div>
  )
}
function Editor({ b, segments, prior }: any) {
  const { user, notify } = useApp()
  const storage = `draft:${user.user.id}:${b.id}:${prior?.id || query.get('opportunity_id') || 'new'}`
  const migrating = prior && prior.baseline !== b.id
  const previous = query.get('from')
  const saved = useRef(
    JSON.parse(
      localStorage.getItem(storage) ||
        (previous && localStorage.getItem(storage.replace(`:${b.id}:`, `:${previous}:`))) ||
        'null',
    ),
  ).current
  const empty = () => ({ segment_id: '', start: 1, delete: 1, keys: '', relative: false })
  const [edits, set] = useState<any[]>(
    saved?.edits?.map((d: any) =>
      previous && !localStorage.getItem(storage) ? { ...d, segment_id: '' } : d,
    ) ||
      prior?.diff.map((d: any) => ({
        ...empty(),
        segment_id: migrating ? '' : d.segment_id,
        start: d.start,
        delete: d.delete,
        keys: d.insert.join('\n'),
      })) || [empty()],
  )
  const [draft, update] = useState<any>(
    saved?.draft || {
      opportunity_id: query.get('opportunity_id') || prior?.opportunity.id || '',
      advantage_types: prior?.advantage_types || [],
      tags: [],
      source: 'claim',
    },
  )
  const [preview, show] = useState<any>()
  const [points, add] = useState<any[]>(saved?.points || [])
  const dirty = useRef(!!saved)
  useEffect(() => {
    if (!query.has('baseline_id')) {
      const q = new URLSearchParams(location.search)
      q.set('baseline_id', b.id)
      history.replaceState({}, '', '/submit?' + q)
    }
  }, [b.id])
  const key = useRef(crypto.randomUUID())
  const mark = () => {
    dirty.current = true
    show(undefined)
    key.current = crypto.randomUUID()
  }
  useEffect(() => {
    if (dirty.current) localStorage.setItem(storage, JSON.stringify({ draft, edits, points }))
  }, [draft, edits, points])
  useEffect(() => {
    const stop = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', stop)
    return () => window.removeEventListener('beforeunload', stop)
  }, [])
  const modify = (i: number, part: any) => {
    mark()
    set(edits.map((e, j) => (j === i ? { ...e, ...part } : e)))
  }
  const edit = (k: string, v: any) => {
    mark()
    update({ ...draft, [k]: v })
  }
  const input = (k: string) => ({ value: draft[k] || '', onChange: (e: any) => edit(k, e.target.value) })
  const multi = (k: string, values: string[]) =>
    values.map((v) => (
      <label className="inline" key={v}>
        <input
          type="checkbox"
          checked={draft[k].includes(v)}
          onChange={(e) =>
            edit(k, e.target.checked ? [...draft[k], v] : draft[k].filter((x: string) => x !== v))
          }
        />
        {label(v)}
      </label>
    ))
  const absolute = (e: any) => {
    const s = segments.find((s: any) => s.segment_id === e.segment_id)
    return (
      Number(e.start) + (e.relative && s ? segments.find((x: any) => x.visit_id === s.visit_id).start - 1 : 0)
    )
  }
  const build = () => {
    const { title, opportunity_id, tags, ...info } = draft
    const visit_id = segments.find((x: any) => x.segment_id === edits[0].segment_id)?.visit_id
    return {
      ...info,
      next_step: info.next_step || undefined,
      tested_until: info.tested_until || undefined,
      new_opportunity: opportunity_id ? undefined : { title, visit_id, tags },
      opportunity_id: opportunity_id || undefined,
      parent_candidate_id: prior?.id,
      key_points: points.map((k) => ({
        kind: k.kind,
        visit_id: k.visit_id || visit_id,
        basis: 'room',
        clock: Number(k.clock),
        position_space: 'room',
        source: draft.source,
        scope: 'point',
        old: { x: k.old },
        new: { x: k.new },
      })),
      patch: {
        format: 'atelier.patch/1',
        baseline_id: b.id,
        baseline_sha256: b.sha256,
        edits: edits.map((e) => ({
          segment_id: e.segment_id,
          start: absolute(e),
          delete: Number(e.delete),
          insert: e.keys.trim() ? e.keys.trim().split(/\r?\n/) : [],
        })),
      },
    }
  }
  return (
    <Action
      submit={async () => {
        if (!preview) {
          show(await api('candidates/preview', build()))
          return false
        }
        const res = await api('candidates', build(), 'POST', undefined, key.current)
        dirty.current = false
        localStorage.removeItem(storage)
        location.assign(res.url || '/me')
        return false
      }}
    >
      <code>
        v{b.version} · {b.sha256}
      </code>
      {!b.is_current && (
        <div className="notice">
          {label('BASELINE_CHANGED')}{' '}
          <a
            href={`/submit?baseline_id=${b.project_info.current_id}&from=${b.id}${prior ? '&parent=' + prior.id : ''}${query.has('opportunity_id') ? '&opportunity_id=' + query.get('opportunity_id') : ''}`}
          >
            {t('保留文字并重新定位', 'Relocate draft')}
          </a>
        </div>
      )}
      {saved && <small>{t('已恢复本机草稿', 'Local draft restored')}</small>}
      {prior && (
        <details open={!!migrating}>
          <summary>
            {t('来源改法', 'Parent')} {prior.id} · v{prior.baseline_info.version}
          </summary>
          <Diff rows={prior.diff} />
        </details>
      )}
      {(migrating || previous) && (
        <div className="notice">
          {t(
            '重新指定位置。入口状态、机关相位与旧版可能不同。',
            'Relocate explicitly. Entry state and timing may differ.',
          )}
        </div>
      )}
      <label>
        {t('已有候选 ID（新候选留空）', 'Opportunity ID (blank for new)')}
        <input {...input('opportunity_id')} readOnly={!!prior} />
      </label>
      {!draft.opportunity_id && (
        <>
          <label>
            {t('新候选标题', 'New opportunity title')}
            <input required {...input('title')} />
          </label>
          <div className="inline">{multi('tags', tags)}</div>
        </>
      )}
      {edits.map((e, i) => (
        <div className="edit stack" key={i}>
          <div className="heading">
            <h3>
              {t('按键片段', 'Fragment')} {i + 1}
            </h3>
            {edits.length > 1 && (
              <button
                className="icon"
                type="button"
                title={t('移除', 'Remove')}
                onClick={() => {
                  mark()
                  set(edits.filter((_, j) => j !== i))
                }}
              >
                <Trash2 />
              </button>
            )}
          </div>
          <label>
            {t('房间 / 访问 / 可写段', 'Room / visit / segment')}
            <select
              required
              name="segment"
              value={e.segment_id}
              onChange={(x) =>
                modify(i, {
                  segment_id: x.target.value,
                  start: segments.find((y: any) => y.segment_id === x.target.value)?.start || 1,
                  relative: false,
                })
              }
            >
              <option value="">{t('选择位置', 'Select anchor')}</option>
              {segments.map((s: any) => (
                <option key={s.segment_id} value={s.segment_id} disabled={!s.editable}>
                  {s.room} / {s.visit_id} / {s.segment_id} · {s.start}–{s.start + s.length - 1} {s.reason}
                </option>
              ))}
            </select>
          </label>
          <div className="inline">
            <label>
              {t('起点', 'Start')}
              <input
                name="start"
                type="number"
                min="1"
                required
                value={e.start}
                onChange={(x) => modify(i, { start: x.target.value })}
              />
            </label>
            <label>
              {t('替换数量（0 插入）', 'Replace (0 inserts)')}
              <input
                type="number"
                name="delete"
                required
                min="0"
                max="4096"
                value={e.delete}
                onChange={(x) => modify(i, { delete: x.target.value })}
              />
            </label>
            <label className="inline">
              <input
                type="checkbox"
                checked={e.relative}
                onChange={() => modify(i, { relative: !e.relative })}
              />
              {t('访问内位置', 'Visit-relative')}
            </label>
            <code>
              {absolute(e)} → {absolute(e) + Math.max(+e.delete - 1, 0)}
            </code>
          </div>
          <label>
            {t('替换按键（留空为纯删除）', 'Keys (blank deletes)')}
            <textarea
              name="keys"
              className="mono"
              rows={4}
              placeholder={'6,R,J\n1,F,180'}
              value={e.keys}
              onChange={(x) => modify(i, { keys: x.target.value })}
            />
          </label>
          <input
            aria-label="TAS"
            type="file"
            accept=".tas,.txt"
            onChange={async (x) => {
              const f = x.target.files?.[0]
              if (f && f.size <= 131072) modify(i, { keys: await f.text() })
              else notify('≤128 KiB')
            }}
          />
        </div>
      ))}
      <button
        type="button"
        disabled={edits.length >= 32}
        onClick={() => {
          mark()
          set([...edits, empty()])
        }}
      >
        <Plus />
        {t('增加片段', 'Add fragment')}
      </button>
      <h3>{t('优势类型', 'Advantage types')}</h3>
      <div className="inline">{multi('advantage_types', advantages)}</div>
      {['advantage', 'blocker', 'next_step', 'tested_until'].map((k, i) => (
        <label key={k}>
          {
            [
              t('局部优势', 'Advantage'),
              t('当前阻碍', 'Blocker'),
              t('下一步', 'Next step'),
              t('已测试至', 'Tested until'),
            ][i]
          }
          <textarea name={k} required={i < 2} rows={2} {...input(k)} />
        </label>
      ))}
      <div className="inline">
        <Select values={sources} {...input('source')} />
        <label className="inline">
          <input
            type="checkbox"
            checked={!!draft.assisted}
            onChange={(e) => edit('assisted', e.target.checked)}
          />
          {t('AI 辅助', 'AI assisted')}
        </label>
      </div>
      {points.map((k, i) => (
        <div className="inline" key={i}>
          <Select
            values={['peak', 'loss', 'gate', 'death', 'rejoin', 'exit']}
            value={k.kind}
            onChange={(e) => {
              mark()
              add(points.map((x) => (x === k ? { ...x, kind: e.target.value } : x)))
            }}
          />
          {['clock', 'old', 'new'].map((y) => (
            <label key={y}>
              {y === 'clock' ? t('房间时钟', 'Room clock') : y + ' X'}
              <input
                required
                value={k[y] || ''}
                onChange={(e) => {
                  mark()
                  add(points.map((x) => (x === k ? { ...x, [y]: e.target.value } : x)))
                }}
              />
            </label>
          ))}
          <button
            type="button"
            title="Remove"
            onClick={() => {
              mark()
              add(points.filter((x) => x !== k))
            }}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={points.length >= 4}
        onClick={() => {
          mark()
          add([...points, { kind: 'peak' }])
        }}
      >
        <Plus />
        {t('增加观测点', 'Add observation')}
      </button>
      {preview && (
        <div className="stack">
          <h2>{t('静态预检 · 非游戏验证', 'Static preview · not replayed')}</h2>
          <code>
            {b.input_count} → {preview.input_count} · Δ {preview.input_delta}
            <br />
            {preview.result_sha256}
          </code>
          <Diff rows={preview.diff} />
          {preview.duplicate_id && (
            <a href={'/c/' + preview.duplicate_id}>
              {t('已有相同输入', 'Identical variant')} {preview.duplicate_id}
            </a>
          )}
          {preview.similar.map((o: any) => (
            <div key={o.id}>
              <a target="_blank" rel="noreferrer" href={'/o/' + o.id}>
                {o.title}
              </a>{' '}
              · {o.match} {o.attempts.map((a: any) => a.finding).join(' / ')}
            </div>
          ))}
        </div>
      )}
      <div className="inline">
        {preview && (
          <button type="button" onClick={() => show(null)}>
            {t('返回修改', 'Edit')}
          </button>
        )}
        <button className="primary">
          {preview ? t('确认投稿', 'Confirm submission') : t('预检', 'Preview')} <ArrowRight />
        </button>
      </div>
    </Action>
  )
}

function Review({ c, o }: any) {
  const { user } = useApp()
  const [target, setTarget] = useState(
    path.startsWith('/o/') ? 'opportunities/' + o.id : 'candidates/' + c.id,
  )
  const [blind, hide] = useState(false),
    [filter, choose] = useState('')
  const score = useGet(target + '/score?baseline_id=' + c.baseline).data
  const rs = useGet(target + '/reviews?limit=100&baseline_id=' + c.baseline).data?.items || []
  const own = user?.reviews.find(
    (r: any) => !r.agent && r.target === target.split('/')[1] && r.baseline === c.baseline,
  )
  const active = own?.visibility !== 'withdrawn' ? own : null
  return (
    <section className="panel stack">
      <div className="heading">
        <h2>{t('评价', 'Reviews')}</h2>
        <label className="inline">
          <input type="checkbox" checked={blind} onChange={() => hide(!blind)} />
          {t('屏蔽他人评价', "Hide others' reviews")}
        </label>
      </div>
      <select
        aria-label={t('评价对象', 'Review target')}
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value={'opportunities/' + o.id}>
          {t('整个候选', 'Opportunity')} {o.id}
        </option>
        <option value={'candidates/' + c.id}>
          {t('仅此改法', 'Variant only')} {c.id}
        </option>
      </select>
      {!blind && score && (
        <>
          <div className="inline">
            <small>{t('优先度', 'Priority')}</small>
            <strong className="big">{score.P.toFixed(2)}</strong>
            <small>
              {t('客观分', 'Objective')} {score.O} · {t('人类评分', 'Human')} {score.H.toFixed(2)} ·{' '}
              {t('AI 评分', 'AI')} {score.A.toFixed(2)}
            </small>
          </div>
          <div className="split">
            {['human', 'ai'].map((k) => (
              <div key={k}>
                <b>
                  {k === 'human' ? t('人类', 'Human') : 'AI'} · {score.counts[k]}
                </b>{' '}
                {score.means[k]?.toFixed(1) ?? t('暂无评价', 'No reviews')}
                <p className="mono">{Object.entries(score.distribution[k]).map(([g, n]) => `${g}:${n} `)}</p>
              </div>
            ))}
          </div>
          <details>
            <summary>{t('为什么排在这里', 'Ranking details')}</summary>
            <p>
              {t(
                '优先度 = 45% 客观分 + 45% 人类评分 + 10% AI 评分。没人评价时，人类评分和 AI 评分都按 50 算。',
                'Priority = 45% objective + 45% human + 10% AI. With no reviews, human and AI both count as 50.',
              )}
            </p>
            <p>
              {t('客观分', 'Objective')} {score.objective.O} = {t('底分', 'base')} 25 +{' '}
              {t('来源可信度', 'source')} {score.objective.E} + {t('局部优势', 'local advantage')}{' '}
              {score.objective.L} + {t('后续能力', 'resources')} {score.objective.R} +{' '}
              {t('持续性', 'persistence')} {score.objective.T} + {t('可复查性', 'documentation')}{' '}
              {score.objective.D}
              {score.objective.evidence_id &&
                t(
                  `（依据证据 ${score.objective.evidence_id}）`,
                  ` (from evidence ${score.objective.evidence_id})`,
                )}
            </p>
            <p>
              {t('直接 / 间接 / 未计入', 'Direct / indirect / excluded')} {score.counts.direct} /{' '}
              {score.counts.indirect} / {score.counts.excluded}
            </p>
            <a href="/rules">
              {t('评分准则', 'Scoring rules')} · {score.score_version}
            </a>
          </details>
        </>
      )}
      {user && c.applicability === 'current' && (
        <Action
          key={target + own?.rev}
          submit={async (f) => {
            const url = target + '/reviews/me'
            if (f.get('remove')) await api(url + '?baseline_id=' + c.baseline, undefined, 'DELETE', own.rev)
            else
              await api(
                url,
                {
                  baseline_id: c.baseline,
                  grade: f.get('grade'),
                  reason: f.get('reason'),
                  basis: f.get('basis'),
                  effort_hint: field(f, 'effort_hint'),
                  direction: field(f, 'direction'),
                },
                'PUT',
                own?.rev,
              )
            hide(false)
          }}
        >
          <small>
            {o.authors?.includes(user.user.id)
              ? t('作者自评不计分', 'Self review excluded')
              : user.user.admitted
                ? t('每位用户（含其名下 AI）最多计一票', 'One vote per owner')
                : t('首次评价需审核', 'First review pending moderation')}
          </small>
          <div className="grades">
            {['S', 'A', 'B', 'C', 'D'].map((g, i) => (
              <label key={g}>
                <input type="radio" name="grade" required defaultChecked={active?.grade === g} value={g} />
                {g}
                <small>
                  {
                    [
                      t('立即投入', 'Immediate'),
                      t('优先尝试', 'Prioritize'),
                      t('值得验证', 'Investigate'),
                      t('证据偏弱', 'Weak evidence'),
                      t('回报很低', 'Low return'),
                    ][i]
                  }
                </small>
              </label>
            ))}
          </div>
          <Select
            name="basis"
            defaultValue={active?.basis}
            values={['inspection', 'attempted', 'replayed', 'other']}
          />
          <textarea
            name="reason"
            defaultValue={active?.reason}
            required
            placeholder={t('评价理由（8–600 字）', 'Reason (8–600 characters)')}
          />
          <details>
            <summary>{t('工作量与建议方向', 'Effort and direction')}</summary>
            <Select
              name="effort_hint"
              defaultValue={active?.effort_hint}
              values={['unknown', 'short_adjustment', 'rewrite', 'cross_room']}
            />
            <input
              name="direction"
              defaultValue={active?.direction}
              placeholder={t('建议检查点', 'Suggested checkpoint')}
            />
          </details>
          <div className="inline">
            <button className="accent">
              {active ? t('修改评价', 'Update review') : t('提交评价', 'Submit review')}
            </button>
            {active && (
              <button
                type="button"
                onClick={async (e) => {
                  const form = e.currentTarget.form!
                  const input = document.createElement('input')
                  input.name = 'remove'
                  input.value = '1'
                  input.type = 'hidden'
                  form.append(input)
                  form.requestSubmit()
                  input.remove()
                }}
              >
                {t('撤回评价', 'Withdraw vote')}
              </button>
            )}
          </div>
        </Action>
      )}
      {!blind && (
        <>
          <select aria-label="Filter" value={filter} onChange={(e) => choose(e.target.value)}>
            <option value="">{t('全部评价', 'All reviews')}</option>
            <option value="human">{t('人类', 'Human')}</option>
            <option value="ai">AI</option>
            <option value="attempted">{t('有尝试', 'Attempted')}</option>
            <option value="low">{t('保留意见', 'Dissent')}</option>
          </select>
          {rs
            .filter(
              (r: any) =>
                !filter ||
                r.actor_type === filter ||
                filter === r.basis ||
                (filter === 'low' && 'CD'.includes(r.grade)),
            )
            .map((r: any) => (
              <article key={r.id}>
                <b>
                  {r.grade} · {r.name}
                </b>{' '}
                <small>
                  {label(r.basis)} · {date(r.time)} {r.rev > 1 ? t('已修改', 'Edited') : ''}{' '}
                  {label(r.excluded || '')}
                </small>
                <p>{r.reason}</p>
                <Reply o={o} target={r.id} />
              </article>
            ))}
        </>
      )}
    </section>
  )
}
function Reply({ o, target, reply_to }: any) {
  const { user } = useApp()
  return user ? (
    <details>
      <summary>{t('回应', 'Reply')}</summary>
      <Action
        submit={async (f, form) => {
          await api(`opportunities/${o.id}/discussion`, { target, reply_to, body: f.get('body') })
          form.reset()
        }}
      >
        <textarea required name="body" />
        <button>{t('发送', 'Send')}</button>
      </Action>
    </details>
  ) : null
}
export function Flag({ target, appeal = false, what }: { target: string; appeal?: boolean; what?: string }) {
  const { notify } = useApp()
  return (
    <details>
      <summary>
        {appeal ? t('申诉', 'Appeal') : t('举报或建议归档', 'Report or nominate for archive')}
        {what && t('：', ': ') + what}
      </summary>
      <Action
        submit={async (f, form) => {
          await api(appeal ? 'appeals' : 'flags', {
            ...Object.fromEntries(f),
            target,
            duplicate_id: field(f, 'duplicate_id'),
          })
          form.reset()
          notify(t('已送审', 'Queued'))
        }}
      >
        <code>{target}</code>
        <Select name="kind" values={appeal ? ['appeal'] : ['report', 'archive']} />
        <Select
          name="reason"
          values={['duplicate', 'outdated', 'invalid', 'unsafe', 'spam', 'rights', 'other']}
        />
        <input name="duplicate_id" placeholder={t('重复目标 ID', 'Duplicate ID')} />
        <textarea name="body" required />
        <button>{t('送审', 'Send')}</button>
      </Action>
    </details>
  )
}
function Activity({ o, c }: any) {
  const { user } = useApp()
  const cp = 'candidates/' + c.id,
    op = 'opportunities/' + o.id
  const comments = useGet(op + '/discussion?limit=100&baseline_id=' + c.baseline).data?.items || []
  const tries = useGet(cp + '/attempts?limit=100').data?.items || []
  const [filter, set] = useState('')
  const [solution, solve] = useState(false)
  const [source, choose] = useState('')
  const b = c.baseline_info
  const fields = (e = false) => (
    <div className="inline">
      <label>
        {t('来源', 'Source')}
        <Select
          name="source"
          key={e && solution ? 'external' : 'source'}
          values={e && solution ? ['sim', 'native'] : sources}
        />
      </label>
      <label>
        {t('范围', 'Scope')}
        <Select name="scope" values={e && solution ? ['chapter'] : ranges} />
      </label>
    </div>
  )
  return (
    <>
      <section className="panel stack">
        <h2>{t('外部证据与整章跑通报告', 'Evidence and solutions')}</h2>
        {c.evidence.map((e: any) => (
          <article key={e.id}>
            <b>
              {label(e.source)} · {label(e.scope)} · {label(e.status)}
            </b>{' '}
            <small>
              {e.name} {e.reviewer} · {e.id}
            </small>
            <p>
              {e.conclusion}
              {e.ticks != null && ' · ' + clock(e.timing_metric || b.timing_metric, e.ticks)}{' '}
              {e.reason_public}
            </p>
            {e.url && (
              <a rel="noreferrer" target="_blank" href={e.url}>
                {e.url}
              </a>
            )}
          </article>
        ))}
        {user && (
          <details>
            <summary>{t('补充证据 / 报告整章跑通', 'Add evidence / propose solution')}</summary>
            <Action
              submit={async (f, form) => {
                await api(cp + '/evidence', {
                  baseline_id: c.baseline,
                  source: f.get('source'),
                  scope: f.get('scope'),
                  conclusion: f.get('conclusion'),
                  url: field(f, 'url'),
                  solution,
                  ...(solution
                    ? {
                        complete: true,
                        collectibles: f.get('collectibles'),
                        deaths: +f.get('deaths')!,
                        ticks: +f.get('ticks')!,
                        ruleset: c.project_info.ruleset,
                        timing_metric: b.timing_metric,
                      }
                    : {}),
                })
                form.reset()
                solve(false)
              }}
            >
              {c.applicability === 'current' && (
                <label className="inline">
                  <input type="checkbox" checked={solution} onChange={() => solve(!solution)} />
                  {t('整章完成，申请复核', 'Chapter complete, propose solution')}
                </label>
              )}
              {fields(true)}
              <textarea name="conclusion" required placeholder={t('结论', 'Conclusion')} />
              <input name="url" type="url" placeholder="https://" />
              {solution && (
                <>
                  <small>
                    {t('规则', 'Ruleset')} {c.project_info.ruleset} · {t('基线', 'Baseline')}{' '}
                    {clock(b.timing_metric, b.ticks)}
                  </small>
                  <label>
                    {t('实测时钟（帧）', 'Ticks (frames)')}
                    <input required type="number" name="ticks" />
                  </label>
                  <label>
                    {t('死亡次数', 'Deaths')}
                    <input required type="number" name="deaths" />
                  </label>
                  <input required name="collectibles" placeholder={t('收集情况', 'Collectibles')} />
                </>
              )}
              <button>{t('提交证据', 'Submit evidence')}</button>
            </Action>
          </details>
        )}
      </section>
      <section className="panel stack">
        <h2>
          {t('尝试记录', 'Attempts')} · {tries.length}
        </h2>
        <div className="inline">
          <select value={filter} onChange={(e) => set(e.target.value)}>
            <option value="">{t('全部结果', 'All outcomes')}</option>
            {outcomes.map((x) => (
              <option value={x} key={x}>
                {label(x)}
              </option>
            ))}
          </select>
          <select value={source} onChange={(e) => choose(e.target.value)}>
            <option value="">{t('全部来源', 'All sources')}</option>
            {sources.map((x) => (
              <option key={x} value={x}>
                {label(x)}
              </option>
            ))}
          </select>
        </div>
        {tries
          .filter((r: any) => (!filter || r.outcome === filter) && (!source || r.source === source))
          .map((r: any) => (
            <article key={r.id}>
              <b>
                {label(r.outcome)} · {r.method}
              </b>{' '}
              <small>
                {r.name} · {label(r.source)} · {date(r.time)}
              </small>
              <p>{r.finding}</p>
              {r.not_tried && (
                <p>
                  {t('未试', 'Untried')}: {r.not_tried}
                </p>
              )}
              <Reply o={o} target={r.id} />
            </article>
          ))}
        {user && (
          <details>
            <summary>{t('报告尝试', 'Report attempt')}</summary>
            <Action
              submit={async (f, form) => {
                const result = field(f, 'outcome')
                await api(cp + '/attempts', {
                  ...Object.fromEntries(f),
                  baseline_id: c.baseline,
                  evidence_id: field(f, 'evidence_id'),
                  not_tried: field(f, 'not_tried'),
                  result_ticks: field(f, 'result_ticks') ? +f.get('result_ticks')! : undefined,
                  ...(result === 'improved_chapter'
                    ? { baseline_ticks: b.ticks, result_sha256: c.result_sha256 }
                    : {}),
                })
                form.reset()
              }}
            >
              {fields()}
              <Select name="outcome" values={outcomes} />
              <input name="method" required placeholder={t('试过什么', 'Method')} />
              <textarea name="finding" required placeholder={t('结果与断点', 'Finding and failure')} />
              <input name="not_tried" placeholder={t('未试方向', 'Untried')} />
              <input name="evidence_id" placeholder={t('关联证据 ID', 'Evidence ID')} />
              <input
                type="number"
                name="result_ticks"
                placeholder={t('整章结果时钟（帧）', 'Chapter ticks (frames)')}
              />
              <button>{t('提交尝试', 'Submit attempt')}</button>
            </Action>
          </details>
        )}
      </section>
      <section className="panel stack">
        <h2>{t('讨论', 'Discussion')}</h2>
        {comments.map((r: any) => (
          <article key={r.id}>
            <b>{r.name}</b>{' '}
            <small>
              {date(r.time)} {r.edited ? t('已编辑', 'Edited') : ''} {r.target}{' '}
              {r.reply_to && '↳ ' + comments.find((x: any) => x.id === r.reply_to)?.name}
            </small>
            <p>{r.body}</p>
            {!r.reply_to && <Reply o={o} reply_to={r.id} />}
            {user && <Flag target={r.id} />}
            {user?.user.id === r.owner && !r.agent && (
              <Action
                className="inline"
                submit={async (f) => {
                  await api(
                    'comments/' + r.id,
                    field(f, 'body') ? { body: f.get('body') } : undefined,
                    field(f, 'body') ? 'PATCH' : 'DELETE',
                    r.rev,
                  )
                }}
              >
                <input name="body" defaultValue={r.body} />
                <button>{t('修改（留空撤回）', 'Edit (clear to withdraw)')}</button>
              </Action>
            )}
          </article>
        ))}
        {user && (
          <Action
            submit={async (f, form) => {
              await api(op + '/discussion', { body: f.get('body') })
              form.reset()
            }}
          >
            <textarea required name="body" />
            <button>
              <MessageSquare />
              {t('发表讨论', 'Comment')}
            </button>
          </Action>
        )}
      </section>
    </>
  )
}
export function Detail() {
  const { user, meta, refresh, notify } = useApp()
  const id = path.split('/')[2],
    isO = path.startsWith('/o/')
  const opportunity = useGet(isO ? 'opportunities/' + id + location.search : null)
  const cid = isO ? opportunity.data?.representative_id : id
  const current = useGet(cid ? 'candidates/' + cid : null),
    c = current.data
  const os = useGet(
    c?.visibility === 'published' ? `opportunities/${c.opportunity.id}?baseline_id=${c.baseline}` : null,
  )
  if (isO && !opportunity.data) return <State {...opportunity} />
  if (!c) return <State {...current} />
  const o = os.data || c.opportunity,
    p = c.project_info,
    b = c.baseline_info,
    op = 'opportunities/' + o.id
  const own = (kind: string) => user?.activities.find((r: any) => r.kind === kind && r.opportunity === o.id)
  const follow = own('follow'),
    work = own('work')
  const pub = c.visibility === 'published'
  const task =
    t(
      `先阅读 ${meta.origin}/join.txt，只分析这一条，只读。`,
      `Read ${meta.origin}/join.txt. Analyze only this item. Read only.`,
    ) + ` opportunity_id=${o.id} candidate_id=${cid} baseline_id=${b.id} ${c.context_url}`
  return (
    <>
      <div className="inline">
        <a href="/">
          <ArrowLeft />
          {t('候选', 'Candidates')}
        </a>
        <span>/</span>
        <a href={'/baselines/' + b.id}>
          {p.map} / {p.category} · v{b.version} · {b.sha256.slice(0, 8)}
        </a>
        <small>{clock(b.timing_metric, b.ticks)}</small>
      </div>
      {c.applicability !== 'current' && (
        <p className="notice">
          {label(c.applicability)} ·{' '}
          <a href={'/baselines/' + p.current_id}>{t('查看现行版', 'Current baseline')}</a>
        </p>
      )}
      {opportunity.data?.merged_from && (
        <p>
          {id} → {o.id} · {label('merged')}
        </p>
      )}
      {o.status === 'solved' && o.adopted && (
        <p>
          <a href={'/baselines/' + o.adopted}>
            {t('采纳版本', 'Adopted baseline')} · {o.adopted}
          </a>{' '}
          · {o.adopted_candidate} · {o.solution}
        </p>
      )}
      <div className="heading">
        <h1>{o.title}</h1>
        <div className="inline">
          <CopyButton value={location.href} caption={t('永久链接', 'Permalink')} />
          {pub && <CopyButton value={task} caption={t('AI 任务', 'AI task')} />}
        </div>
      </div>
      <div className="inline">
        <span className="tag">{label(pub ? o.status : c.visibility)}</span>
        <span>
          {c.name} · {actor(c.actor_type, c.assisted)}
        </span>
        <span title={t('房间 / 第几次访问', 'Room / visit')}>
          {t('位置', 'Where')} {c.ranges.map((r: any) => r.room + ' / ' + r.visit_id).join(t('、', ', '))}
        </span>
        <small>
          {t('候选编号', 'Opportunity')} <a href={'/o/' + o.id}>{o.id}</a> · {t('改法编号', 'Variant')}{' '}
          <code>{cid}</code>
        </small>
        {c.parent && (
          <a href={'/c/' + c.parent}>
            <GitBranch />
            {c.parent}
          </a>
        )}
      </div>
      <div className="layout">
        <div>
          <section className="panel stack">
            <h3>
              {t('局部优势', 'Advantage')} · {label(c.source)}
            </h3>
            <p>{c.advantage}</p>
            <h3>{t('阻碍与下一步', 'Blocker and next step')}</h3>
            <p>
              {c.blocker} {c.next_step}
            </p>
            {c.reason_public && <p>{c.reason_public}</p>}
            {pub && (
              <label>
                {t('选择改法', 'Variant')}
                <select value={cid} onChange={(e) => location.assign('/c/' + e.target.value)}>
                  {c.variants.map((x: any) => (
                    <option key={x.id} value={x.id}>
                      v{x.version} · {x.name} · {label(x.source)} · {t('优先度', 'priority')} {x.score.P} ·{' '}
                      {x.id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {pub && o.rep && (
              <small>
                {t('指定代表', 'Representative')}: {o.rep} · {o.rep_by} · {o.rep_reason}
              </small>
            )}
            {c.source_credit && (
              <p>
                {t('来源署名', 'Source credits')}: {c.source_credit} · {c.license}
              </p>
            )}
            <small>
              {t('后文沿用基线，未验证，可能死亡', 'Unverified baseline tail. May die.')} ·{' '}
              {t('已测试至', 'Tested until')}
              {t('：', ': ')}
              {c.tested_until || t('未填', 'not stated')} · <a href="/rules">{t('使用规则', 'Rules')}</a>
            </small>
            <div className="inline">
              <DownloadLink primary href={c.tas_url}>
                {t('改后的 TAS', 'Candidate TAS')}
              </DownloadLink>
              <DownloadLink href={c.baseline_url}>{t('基线 TAS', 'Baseline')}</DownloadLink>
              <DownloadLink href={c.patch_url}>Diff</DownloadLink>
              {pub && <DownloadLink href={c.context_url}>{t('上下文', 'Context')}</DownloadLink>}
            </div>
            <small>
              {t('改后文件的指纹', 'Result fingerprint')} <code>SHA-256 {c.result_sha256}</code>{' '}
              <CopyButton value={c.result_sha256} />
            </small>
            {pub && (
              <a href={'/submit?parent=' + cid + '&baseline_id=' + p.current_id}>
                <GitBranch />
                {c.applicability === 'current'
                  ? t('提交改进', 'Submit improvement')
                  : t('迁移到当前版', 'Rebase')}
              </a>
            )}
          </section>
          <section className="panel">
            <h2>
              {t('输入差异', 'Input diff')} · Δ {c.input_delta}
            </h2>
            <Diff rows={c.diff} />
            {!!c.key_points?.length && (
              <details>
                <summary>{t('观测点 · 原始精度', 'Observations · exact')}</summary>
                <pre>{JSON.stringify(c.key_points, null, 2)}</pre>
              </details>
            )}
          </section>
          {pub && <Activity o={o} c={c} />}
        </div>
        <div>
          {!user && <Login />}
          {pub && (
            <section className="panel stack">
              <div className="heading">
                <h2>
                  {t('有人在试', 'Working')} · {o.work?.length || 0}
                </h2>
                {user && (
                  <button
                    onClick={async () => {
                      try {
                        await api(
                          op + '/follow',
                          follow ? undefined : {},
                          follow ? 'DELETE' : 'PUT',
                          follow?.rev,
                        )
                        refresh()
                      } catch (e) {
                        notify(message(e))
                      }
                    }}
                  >
                    <Bookmark />
                    {follow ? t('取消关注', 'Unfollow') : t('关注', 'Follow')}
                  </button>
                )}
              </div>
              {o.work?.map((w: any) => (
                <p key={w.id}>
                  {w.name} · {w.direction} · {date(w.until)}
                </p>
              ))}
              {user && (
                <Action
                  submit={async (f) => {
                    await api(
                      op + '/work/me',
                      { direction: f.get('direction'), hours: +f.get('hours')! },
                      'PUT',
                      work?.rev,
                    )
                  }}
                >
                  <input
                    required
                    name="direction"
                    placeholder={t('拟试方向', 'Direction')}
                    defaultValue={work?.direction}
                  />
                  <div className="inline">
                    <input
                      aria-label={t('声明在试多少小时', 'Hours')}
                      name="hours"
                      type="number"
                      min="1"
                      max="168"
                      defaultValue="72"
                    />{' '}
                    {t('小时', 'h')}{' '}
                    <button>
                      <Users />
                      {work ? t('延期', 'Extend') : t('我来试', "I'll try this")}
                    </button>
                    {work && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api(op + '/work/me', undefined, 'DELETE', work.rev)
                            refresh()
                          } catch (e) {
                            notify(message(e))
                          }
                        }}
                      >
                        {t('结束', 'End')}
                      </button>
                    )}
                  </div>
                </Action>
              )}
            </section>
          )}
          {pub && <Review c={c} o={o} />}
          {user && (
            <div className="stack panel">
              {pub && <Flag target={o.id} what={t('整个候选', 'whole opportunity')} />}
              <Flag target={cid} appeal={!pub} what={pub ? t('仅此改法', 'this variant') : undefined} />
            </div>
          )}
        </div>
      </div>
    </>
  )
}
