import { DB, pool, stats } from '../server/store.js'
import { check, Problem } from '../server/core.js'
import { migrate, local } from './local.js'
import { example, batch, backup, restore, importer, freezeBaseline } from './bundle.js'

const [cmd, dir, owner, approval, confirmation] = process.argv.slice(2)
if (cmd === 'example') {
  example(dir)
} else if (cmd === 'demo-dry-run') {
  const env = await local(55677)
  try {
    const { seed } = await import('./fixtures.js')
    await env.db.tx(true, seed)
    const receipt = await env.db.tx(false, (d) => importer(d, dir, 'Admin'))
    console.log(JSON.stringify(receipt, null, 2))
  } finally {
    await env.stop()
  }
} else {
  const db = new DB(pool(process.env.DATABASE_URL || ''))
  try {
    if (cmd === 'migrate') await migrate(db)
    else if (cmd === 'clean') {
      await db.pool.query(`begin;
        delete from atelier.requests where expires<now();
        delete from atelier.quotas where expires<now()-interval '7 days';
        delete from atelier.errors where time<now()-interval '7 days';
        delete from atelier.tokens where (d->>'expires')::timestamptz<now();
        update atelier.state set cleaned=now(),revision=revision+1;commit`)
    } else {
      const answer = await db.tx(
        !['dry-run', 'backup', 'export', 'stats', 'verify'].includes(cmd),
        async (d, sql) => {
          if (cmd === 'stats') return stats(sql)
          if (cmd === 'backup' || cmd === 'export') return backup(d, dir, cmd === 'export')
          if (cmd === 'restore') {
            check(owner === '--empty-db')
            return restore(d, dir)
          }
          if (cmd === 'verify') {
            for (const b of d.rows('baselines')) d.base(b)
            for (const c of d.rows('candidates')) if (c.visibility !== 'purged') d.materialize(c)
            return { verified: d.data.candidates.size }
          }
          if (cmd === 'dry-run' || cmd === 'import') {
            if (cmd === 'import') {
              check(approval && confirmation === '--private', 'APPROVAL_REQUIRED')
              check((await stats(sql)).percent < 85, 'CAPACITY_LIMIT')
            }
            const result = importer(d, dir, owner, cmd === 'import' ? approval : undefined)
            if (cmd === 'import') check(!result.batch.startsWith('synthetic:'), 'DEMO_ONLY')
            return result
          }
          if (cmd === 'publish' || cmd === 'undo') {
            check(approval === '--confirm', 'CONFIRM_REQUIRED')
            return batch(d, owner, dir, cmd)
          }
          if (cmd === 'baseline') {
            check(
              confirmation === '--confirm-rights-rules-usable' &&
                d.get('accounts', owner).role === 'admin' &&
                !d.get('accounts', owner).suspended,
              'APPROVAL_REQUIRED',
            )
            const { base, metadata, source } = freezeBaseline(dir, approval)
            check(!source.startsWith('synthetic '), 'DEMO_ONLY')
            const project = d.get('projects', metadata.project)
            check(!project.current_id && !d.find('baselines', metadata.id), 'BASELINE_CHANGED')
            const { path, ...meta } = metadata
            return d.publish(
              project,
              base,
              { ...meta, source, rights: true, rules: true, usable: true },
              owner,
            )
          }
          throw new Problem('UNKNOWN_COMMAND')
        },
      )
      console.log(JSON.stringify(answer, null, 2))
      if (
        answer &&
        'receipts' in answer &&
        answer.receipts.some((r: any) => !['new', 'family', 'duplicate'].includes(r.status))
      )
        process.exitCode = 2
    }
  } catch (e) {
    console.error(e instanceof Problem ? e.code : 'Operation failed. Check the database and input manifest.')
    process.exitCode = 1
  } finally {
    await db.pool.end()
  }
}
