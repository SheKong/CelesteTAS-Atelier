import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

// Inspect the index's file list, never local credentials or untracked drafts.
// Diagnostics identify the file and rule, not the matching text.
test('AT28 tracked files exclude local secrets and workstation paths', { skip: !existsSync('.git') }, () => {
  const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  const rules = [
    [
      'home directory',
      /(?:[a-z]:[\\/]+(?:users|documents and settings)[\\/]|\/(?:home|Users)\/)[^/\\\s]+[/\\]/i,
    ],
    ['game installation path', /[a-z]:[\\/].{0,180}[\\/]steamapps[\\/]common[\\/]/i],
    ['database credentials', /postgres(?:ql)?:\/\/[^/\s:@]+:(?!\$\{)[^/\s@]+@/i],
    ['hosted database identifier', /\bdb\.[a-z0-9]{20}\.supabase\.co\b/i],
    ['private key', /-----BEGIN (?:EC |OPENSSH |RSA )?PRIVATE KEY-----/],
  ] as const
  for (const path of paths) {
    if (path === '.env.example') {
      const sample = readFileSync(path, 'utf8')
      assert.ok(
        !/^(?:DATABASE_URL|PGPASSWORD|DISCORD_CLIENT_SECRET|DISCORD_CLIENT_ID|CONTACT_EMAIL)=.+/m.test(
          sample,
        ),
        'Keep example credentials empty',
      )
      continue
    }
    assert.ok(
      !/(^|\/)(?:\.env(?:\..*)?|\.local\/|backups\/)|\.(?:pem|pfx|dump|backup|key|jsonl\.gz)$/i.test(path),
      `Private file: ${path}`,
    )
    if (!existsSync(path)) continue
    const data = readFileSync(path)
    if (data.includes(0)) continue
    const content = data.toString('utf8')
    for (const [rule, pattern] of rules) assert.ok(!pattern.test(content), `${rule}: ${path}`)
  }
})
