import { useState } from 'react'
import { Upload, FileCheck } from 'lucide-react'
import { api, message, t } from './shared.js'

type Entry = { code: string; pack: { family: string; title: string; external_id: string } }
type Group = { baseline: { project: string; source: string; ticks: number; sha256: string }; rows: Entry[] }
type Bundle = { format: 'atelier.transfer/1'; namespace: string; batch: string; groups: Group[] }
const labels: Record<string, string> = {
  shortlist: t('实机优先短表', 'Native shortlist'),
  sustained: t('其他持续优势', 'Other sustained leads'),
  other: t('其他实机线索', 'Other native observations'),
  unranked: t('仅失败记录', 'Failures only'),
  entry: t('局部模拟 · 早入', 'Simulated entries'),
  city: t('房内模拟', 'Room simulations'),
}
export function BatchImport() {
  const [bundle, setBundle] = useState<Bundle>()
  const [selected, setSelected] = useState<string[]>([])
  const [maps, selectMaps] = useState<string[]>([])
  const [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [status, setStatus] = useState('')
  const [direct, publish] = useState(false),
    [approved, approve] = useState(false)
  const codes = [...new Set(bundle?.groups.flatMap((g) => g.rows.map((r) => r.code)))]
  const selectedGroups =
    bundle?.groups
      .filter((g) => maps.includes(g.baseline.project))
      .map((g) => ({ ...g, rows: g.rows.filter((x) => selected.includes(x.code)) })) || []
  const count = selectedGroups.reduce((n, g) => n + g.rows.length, 0)
  async function run(preview: boolean) {
    if (!bundle || busy || !selectedGroups.length || (!preview && (!ready || !approved))) return
    if (
      !preview &&
      !confirm(
        t(
          `确认公开 ${selectedGroups.length} 份基线，${direct ? '发布' : '送审'} ${count} 种候选改法？`,
          `Publish ${selectedGroups.length} baselines and ${direct ? 'publish' : 'stage'} ${count} variants?`,
        ),
      )
    )
      return
    setBusy(true)
    let completed = 0,
      created = 0,
      existing = 0,
      promoted = 0,
      current = ''
    try {
      for (const { baseline, rows } of selectedGroups) {
        current = baseline.project
        for (let cursor = 0; cursor < Math.max(1, rows.length); cursor += 100) {
          setStatus(`${current} · ${completed}/${count}`)
          const result = await api(preview ? 'admin/import/preview' : 'admin/import', {
            namespace: bundle.namespace,
            batch: bundle.batch,
            baseline,
            items: rows.slice(cursor, cursor + 100).map((x) => x.pack),
            publish: direct,
            rights: approved,
            usable: approved,
            rules: approved,
          })
          completed += result.added + result.duplicates
          created += result.added
          existing += result.duplicates
          promoted += result.promoted
        }
      }
      setReady(preview)
      setStatus(
        `${preview ? t('预检通过', 'Preview passed') : t('导入完成', 'Imported')} · ${selectedGroups.length} ${t('基线', 'baselines')} · ${created} ${t('新增', 'new')} · ${existing} ${t('重复', 'duplicates')} · ${promoted} ${t('待审转公开', 'released from pending')}`,
      )
    } catch (e) {
      setReady(false)
      setStatus(`${current} · ${completed}/${count} · ${message(e)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="narrow stack">
      <div className="heading">
        <h1>{t('批量导入', 'Batch import')}</h1>
        <a href="/baselines">{t('基线', 'Baselines')}</a>
      </div>
      <fieldset disabled={busy} className="stack">
        <label>
          {t('基线与候选改法包', 'Baseline and variant bundle')} · atelier.transfer/1
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              setBundle(undefined)
              setReady(false)
              approve(false)
              publish(false)
              setStatus('')
              try {
                const file = e.target.files?.[0]
                if (!file) return
                if (file.size > 32 * 1024 * 1024) throw Error()
                const data = JSON.parse(await file.text())
                if (
                  data.format !== 'atelier.transfer/1' ||
                  !Array.isArray(data.groups) ||
                  !data.groups.length ||
                  data.groups.length > 100 ||
                  typeof data.namespace !== 'string' ||
                  typeof data.batch !== 'string' ||
                  data.groups.some(
                    (g: any) =>
                      typeof g.baseline?.project !== 'string' ||
                      typeof g.baseline?.source !== 'string' ||
                      typeof g.baseline?.sha256 !== 'string' ||
                      !Number.isInteger(g.baseline.ticks) ||
                      !Array.isArray(g.rows) ||
                      g.rows.some(
                        (r: any) => typeof r.code !== 'string' || typeof r.pack?.title !== 'string',
                      ),
                  )
                )
                  throw Error()
                setBundle(data)
                selectMaps(data.groups.map((g: Group) => g.baseline.project))
                setSelected(
                  [...new Set<string>(data.groups.flatMap((g: Group) => g.rows.map((r) => r.code)))].filter(
                    (x) => x !== 'unranked',
                  ),
                )
              } catch {
                setStatus(t('导入包格式错误或超过 32 MiB。', 'Invalid bundle or exceeds 32 MiB.'))
              }
            }}
          />
        </label>
        {bundle && (
          <>
            <h2>
              {bundle.namespace} · {bundle.batch}
            </h2>
            <div className="inline">
              {bundle.groups.map((g) => (
                <label key={g.baseline.project} className="inline">
                  <input
                    type="checkbox"
                    checked={maps.includes(g.baseline.project)}
                    onChange={(e) => {
                      selectMaps(
                        e.target.checked
                          ? [...maps, g.baseline.project]
                          : maps.filter((x) => x !== g.baseline.project),
                      )
                      setReady(false)
                      approve(false)
                      setStatus('')
                    }}
                  />
                  {g.baseline.project.replace(/-main$/, '')}
                </label>
              ))}
            </div>
            <div className="inline">
              {codes.map((k) => (
                <label key={k} className="inline">
                  <input
                    type="checkbox"
                    checked={selected.includes(k)}
                    onChange={(e) => {
                      setSelected(e.target.checked ? [...selected, k] : selected.filter((x) => x !== k))
                      setReady(false)
                      approve(false)
                      setStatus('')
                    }}
                  />
                  {Object.hasOwn(labels, k) ? labels[k] : k} (
                  {bundle.groups
                    .filter((g) => maps.includes(g.baseline.project))
                    .reduce((n, g) => n + g.rows.filter((x) => x.code === k).length, 0)}
                  )
                </label>
              ))}
            </div>
            <p>
              {selectedGroups.length} {t('份公开基线', 'public baselines')} · {count}{' '}
              {t('种候选改法', 'variants')}
            </p>
            <details>
              <summary>{t('版本、来源和样本', 'Versions, credits and samples')}</summary>
              {selectedGroups.map(({ baseline: b, rows }) => (
                <article key={b.project}>
                  <b>
                    {b.project} · {b.ticks} · {b.sha256.slice(0, 12)}
                  </b>
                  <p>{b.source}</p>
                  <small>
                    {rows.length} · {rows[0]?.pack.title}
                  </small>
                </article>
              ))}
            </details>
            <label className="inline">
              <input
                type="checkbox"
                checked={direct}
                onChange={(e) => {
                  publish(e.target.checked)
                  approve(false)
                  setReady(false)
                  setStatus('')
                }}
              />
              {t('同时公开所选候选改法（默认仅送审）', 'Publish selected variants too (otherwise pending)')}
            </label>
            <button disabled={!selectedGroups.length} onClick={() => run(true)}>
              <FileCheck />
              {t('预检所选数据', 'Preview selection')}
            </button>
            {ready && (
              <>
                <label className="inline">
                  <input type="checkbox" checked={approved} onChange={(e) => approve(e.target.checked)} />
                  {t(
                    '已确认基线 TAS 可用、规则一致、署名与公开再分发授权。',
                    'I confirm usability, rules, attribution and public redistribution rights.',
                  )}
                </label>
                <button className="primary" disabled={!approved} onClick={() => run(false)}>
                  <Upload />
                  {t('确认导入', 'Import')}
                </button>
              </>
            )}
          </>
        )}
      </fieldset>
      {status && (
        <p role="status" className="notice">
          {status}
        </p>
      )}
    </div>
  )
}
