import { parseBase } from '../server/core.js'
import { submit, write } from '../server/domain.js'
import type { Store, Row } from '../server/store.js'

export const users = ['Lin', 'Kai', 'Mira', 'Noel', 'Sol', 'Reviewer', 'Admin', 'Admin2']
const examples = [
  ['4A', 'd-02', '提前出泡后保住移动块借速', '出泡更靠右，但第二次抓跳仍然差一点距离。', 'boost', 'velocity'],
  ['7B', '1500m', '反向过角接第二次墙跳', '首次贴墙高度足够，松方向时会掉速。', 'corner', 'contact'],
  ['1A', '01', '缩短起跳前的地面滑行', '到墙更早，下一次攀爬会耗尽体力。', 'retention', 'position'],
  ['5A', 'b-08', '保留红泡前的冲刺库存', '可以带冲刺进下段，尚未接回原路线。', 'resource', 'resource'],
  ['9', 'g-03', '调整水母抛出后的空中路线', '越过首个尖刺后无法再次抓住水母。', 'rewrite', 'route'],
  ['2C', '02', '晚一拍释放抓墙保持横速', '离墙横速更高，末端会撞到上沿。', 'retention', 'velocity'],
  ['6A', 'a-04', '利用下落相位衔接羽毛', '进羽毛时更低，后段角度还没有验证。', 'phase', 'position'],
  ['8B', '01b', '跨房保留一次空中冲刺', '进房后资源有余，等待平台的相位已变。', 'cross_room', 'resource'],
  ['3A', '3b', '改写前半段穿越移动障碍', '保住了第一次接触，第二段仍会死亡。', 'rewrite', 'route'],
  ['4A', 'd-02', '低位进泡的替代路线', '低位入口绕开墙角，但后续的借速会丢失。', 'phase', 'route'],
  ['1A', '01', '左侧墙面提前转向', '起跳顺序变化，未找到更好的接续。', 'corner', 'position'],
  ['2A', 'end', '从梦块带速落地', '到达终点前的最后一次落地还需复查。', 'boost', 'velocity'],
  ['3C', '01', '重定位第二次起跳', '房间入口有变化，需要重新观察时钟。', 'rewrite', 'route'],
  ['5A', 'b-08', '调查抛出后再抓取的时机', '飞行阶段仍未验证是否能稳定接回。', 'binding', 'resource'],
]
export const vector = '3,R\n2,R,J\n4\n3,L\n'
export function sample(b: Row, start = 3) {
  return {
    new_opportunity: { title: '测试起跳后的第二次接触', visit_id: 'v01', tags: ['retention'] },
    patch: {
      format: 'atelier.patch/1',
      baseline_id: b.id,
      baseline_sha256: b.sha256,
      edits: [
        { segment_id: 's1', start, delete: 2, insert: ['1,J'] },
        { segment_id: 's1', start: 6, delete: 1, insert: [] },
      ],
    },
    advantage_types: ['route'],
    advantage: '改变起跳附近的输入顺序，可能更早到达后续墙面。',
    blocker: '后续抓角没有验证，原稿输入不一定接得上。',
    next_step: '比较第一次碰墙时还剩多少保速时间。',
    source: 'claim',
  }
}
/** The accounts to try. A database that came out of a backup does not have them yet. */
export function people(db: Store) {
  for (const id of users.filter((id) => !db.find('accounts', id)))
    db.put('accounts', {
      id,
      name: id,
      role: id.startsWith('Admin') ? 'admin' : id === 'Reviewer' ? 'moderator' : 'contributor',
      admitted: id !== 'Sol',
    })
}
export function seed(db: Store) {
  if (db.data.accounts.size) return
  const time = (n: number) => new Date(Date.now() - n * 3600000).toISOString()
  people(db)
  const ai = db.put('agents', { name: 'Alpine', owner: 'Noel', type: 'ai', scopes: ['review:write'] })
  const actor = (name: string) => ({ user: db.get('accounts', name) })
  const meta = {
    source: 'Synthetic fixture / CC0',
    environment: 'Synthetic / no replay',
    timing_metric: 'chapter_time',
    ticks: 3100,
    reason: 'Demo',
  }
  db.publish(db.get('projects', '1B-main'), parseBase(vector), { ...meta, id: 'base_demo_01' }, 'Admin')
  for (const [i, [map, room, title, blocker, tag, adv]] of examples.entries()) {
    const p = db.get('projects', map + '-main')
    const script = `#lvl_${room}\n8,R\n4,R,J\n12\n5,X\n6,L\n#lvl_next\n4,R\nStunPause\n2\nEndStunPause\n2,F,341.34\n#lvl_${room}\n4,R,J\n${i + 1},G\nChapterTime: 0:51.666\n`
    const b = p.current_id
      ? db.get('baselines', p.current_id)
      : db.publish(p, parseBase(script), meta, 'Admin')
    const form = {
      ...sample(b),
      new_opportunity: { title, visit_id: 'v01', tags: [tag] },
      blocker,
      advantage: `${title}。第一次接触的位置比对照更有利。`,
      advantage_types: [adv],
      source: ['native', 'sim', 'claim'][i % 3],
      key_points: [
        {
          kind: 'peak',
          visit_id: 'v01',
          basis: 'room',
          clock: 14,
          position_space: 'room',
          old: { observed_input: 14, x: '347.833', vx: '-18.33' },
          new: { observed_input: 14, x: '343.917', vx: '-68.33' },
          source: 'sim',
          scope: 'point',
          notes: 'Observed during freeze',
        },
      ],
    }
    const ids: Row[] = []
    for (let j = 0; j < (i < 9 ? 1 + ((i + 2) % 3) : 1); j++) {
      const input = {
        ...form,
        patch: {
          ...form.patch,
          edits: [
            { segment_id: 's1', start: 1 + i + j, delete: 1, insert: [`${2 + j},${j ? 'K' : 'J'}`] },
            ...(i === 0 ? [{ segment_id: 's5', start: 45, delete: 1, insert: ['1,G'] }] : []),
          ],
        },
        ...(j
          ? { opportunity_id: ids[0].opportunity, new_opportunity: undefined, parent_candidate_id: ids[0].id }
          : {}),
      }
      const result = submit(db, actor('Lin'), input, '')
      if (!('candidate_id' in result.body)) throw Error('Missing fixture candidate')
      const c = db.get('candidates', result.body.candidate_id)
      ids.push(
        db.put('candidates', {
          ...c,
          visibility: i === 13 ? 'pending' : 'published',
          published: time(i * 3 + 1),
        }),
      )
    }
    const c = ids[0],
      o = db.get('opportunities', c.opportunity)
    if (i === 13) continue
    const api = (path: string, d: any, user = 'Kai', method = 'POST') =>
      write(
        db,
        user === 'ai' ? { ...actor('Noel'), agent: ai } : actor(user),
        path,
        method,
        d,
        new URLSearchParams(),
        null,
        '',
      ).body
    const cp = 'candidates/' + c.id,
      op = 'opportunities/' + o.id
    if (i % 3 !== 2) {
      const e = api(cp + '/evidence', {
        baseline_id: b.id,
        source: form.source,
        scope: 'segment',
        conclusion: '在标注范围内观察到局部优势，后文未验证。',
      })
      if (i < 6)
        db.put('activities', {
          ...e,
          status: 'reviewed',
          reviewer: 'Reviewer',
          local: i < 3 ? 24 : 16,
          resources: i ? 5 : 10,
          persistence: i === 0 ? 12 : 6,
        })
    }
    if (i < 7) {
      for (const [u, grade] of [
        ['Kai', i % 2 ? 'A' : 'S'],
        ['Mira', i === 1 ? 'D' : 'B'],
        ['ai', i % 2 ? 'S' : 'A'],
      ].slice(0, i === 6 ? 1 : 3))
        api(
          op + '/reviews/me',
          {
            baseline_id: b.id,
            grade,
            basis: 'inspection',
            reason: grade === 'D' ? '后续无法保持稳定接触，建议暂缓。' : '可以先复查第一次碰墙时的速度。',
          },
          u,
          'PUT',
        )
      if (i % 3 === 0) api(op + '/work/me', { direction: '比较起跳高度与横速。' }, 'Mira', 'PUT')
      for (let j = 0; j < 3 - (i % 3); j++)
        api(cp + '/attempts', {
          baseline_id: b.id,
          method: ['提早松开方向', '延后起跳', '调整第二段'][j],
          finding: blocker,
          not_tried: '未调整后续攀爬高度。',
          source: 'sim',
          scope: 'segment',
          outcome: 'failed',
        })
    }
    if (i === 10) db.put('opportunities', { ...o, status: 'archived' })
    if (i === 11) db.put('opportunities', { ...o, status: 'solved', adopted: b.id })
    if (i === 12) db.publish(db.get('projects', p.id), parseBase(script.replace('8,R', '8,L')), meta, 'Admin')
  }
}
