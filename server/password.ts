import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { check, hash, now, uid } from './core.js'
import type { Actor } from './domain.js'
import type { DB, Row, Store } from './store.js'

const name = z
  .string()
  .max(100)
  .transform((s) => s.trim().normalize('NFKC').toLowerCase())
  .pipe(z.string().regex(/^[\p{L}\p{N}_-]{3,32}$/u))
const password = z
  .string()
  .max(256)
  .refine((s) => [...s].length >= 12 && !!s.trim())
const input = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('register'), username: name, password }),
  z.strictObject({ mode: z.literal('login'), username: name, password: z.string().min(1).max(256) }),
  z.strictObject({
    mode: z.literal('recover'),
    username: name,
    password,
    recovery_code: z.string().trim().min(1).max(128),
  }),
  z.strictObject({ mode: z.literal('link'), username: name, password }),
  z.strictObject({
    mode: z.literal('merge'),
    username: name,
    password,
    keep: z.enum(['discord', 'password']),
    confirm: z.literal(true),
  }),
  z.strictObject({ mode: z.literal('change'), current_password: z.string().min(1).max(256), password }),
])
type Credentials = { login: string; verifier: string; recovery: string }
const dummySalt = randomBytes(16).toString('hex')

function derive(value: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      value,
      Buffer.from(salt, 'hex'),
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    )
  })
}

async function matches(value: string, stored?: Credentials) {
  const [scheme, salt, digest] = stored?.verifier.split('$') ?? []
  const actual = await derive(value, salt || dummySalt)
  return scheme === 'scrypt-v1' && timingSafeEqual(actual, Buffer.from(digest, 'hex'))
}

export async function passwordAuth(
  database: DB,
  raw: unknown,
  ip: string,
  actor: (db: Store) => Actor | undefined,
  issue: (db: Store, account: Row) => void,
) {
  await database.quota(ip, 'auth', 30, 600)
  const parsed = input.safeParse(raw)
  check(parsed.success, 'INVALID_CREDENTIAL_FORMAT', 422)
  const data = parsed.data
  const login = 'username' in data ? hash('login:' + data.username) : undefined
  if (login) await database.quota(login, 'account-auth', 12, 600)
  if (data.mode === 'register') await database.quota(ip, 'register', 5, 3600)
  const find = (d: Store) => d.rows('accounts').find((x) => x.credentials && x.credentials.login === login)
  if (data.mode === 'merge') {
    const discordAccount = (d: Store) => {
      const a = actor(d)
      check(a && !a.agent && !a.user.suspended && !a.user.credentials && a.user.provider, 'SCOPE_DENIED', 403)
      check(
        a.token?.method === 'discord' && Date.parse(a.token.time) > Date.now() - 600000,
        'REAUTH_REQUIRED',
        401,
      )
      return a.user
    }
    const [discord, local] = await database.tx(false, (d) => [discordAccount(d), find(d)] as const)
    check((await matches(data.password, local?.credentials)) && local, 'BAD_CREDENTIALS', 401)
    await database.tx(true, (d) => {
      const current = discordAccount(d),
        other = find(d)
      check(
        current.id === discord.id &&
          other?.id === local.id &&
          other.credentials.verifier === local.credentials.verifier,
        'AUTH_CHANGED',
        409,
      )
      check(
        other.provider === login && !other.discord_provider && !other.suspended && other.id !== current.id,
        'ALREADY_LINKED',
        409,
      )
      const [target, retire] = data.keep === 'discord' ? [current, other] : [other, current]
      // Retire only a blank account. Neither privileges nor contributions can move.
      check(
        retire.role === 'contributor' &&
          !retire.trusted &&
          !retire.admitted &&
          !(
            ['agents', 'opportunities', 'baselines', 'candidates', 'reviews', 'activities', 'events'] as const
          ).some((t) =>
            d
              .rows(t)
              .some(
                (r) =>
                  r.owner === retire.id ||
                  r.reviewer === retire.id ||
                  r.target === retire.id ||
                  r.credits?.includes(retire.id),
              ),
          ),
        'ACCOUNT_NOT_EMPTY',
        409,
      )
      for (const token of d.rows('tokens')) {
        if (!token.agent && !token.revoked && [target.id, retire.id].includes(token.owner))
          d.put('tokens', { ...token, revoked: now() })
      }
      d.put('accounts', {
        id: retire.id,
        name: uid('retired'),
        retired: true,
        suspended: true,
        role: 'contributor',
      })
      const merged = d.put('accounts', {
        ...target,
        credentials: other.credentials,
        ...(data.keep === 'password' ? { discord_provider: current.provider } : {}),
      })
      d.event('merge_login', retire.id, target.id, '', { public: false })
      issue(d, merged)
    })
    return { ok: true }
  }
  function account(d: Store) {
    const a = actor(d)
    check(!a?.agent, 'SCOPE_DENIED', 403)
    if (data.mode === 'change' || data.mode === 'link') {
      check(a && !a.user.suspended, 'AUTH_REQUIRED', 401)
      if (data.mode === 'link') {
        check(!a.user.credentials, 'ALREADY_LINKED', 409)
        check(
          a.token?.method === 'discord' && Date.parse(a.token.time) > Date.now() - 600000,
          'REAUTH_REQUIRED',
          401,
        )
        check(!find(d), 'LOGIN_UNAVAILABLE', 409)
      }
      return a.user
    }
    check(!a, 'ALREADY_SIGNED_IN', 409)
    const existing = find(d)
    if (data.mode === 'register') check(!existing, 'LOGIN_UNAVAILABLE', 409)
    return existing
  }

  // Never hold the shared database write lock while computing a password hash.
  const before = await database.tx(false, account)
  const old: Credentials | undefined = before?.credentials
  if (data.mode === 'login' || data.mode === 'change') {
    check(
      await matches(data.mode === 'login' ? data.password : data.current_password, old),
      'BAD_CREDENTIALS',
      401,
    )
  } else if (data.mode === 'recover') {
    const expected = Buffer.from(old?.recovery ?? hash(dummySalt), 'hex')
    check(
      timingSafeEqual(expected, Buffer.from(hash(data.recovery_code), 'hex')) && old,
      'BAD_CREDENTIALS',
      401,
    )
  }
  let recovery_code: string | undefined, credentials: Credentials | undefined
  if (data.mode !== 'login') {
    const salt = randomBytes(16).toString('hex')
    const digest = await derive(data.password, salt)
    recovery_code = randomBytes(24).toString('base64url')
    credentials = {
      login: login ?? old!.login,
      verifier: `scrypt-v1$${salt}$${digest.toString('hex')}`,
      recovery: hash(recovery_code),
    }
  }
  await database.tx(true, (d) => {
    let user = account(d)
    check(before?.id === user?.id && old?.verifier === user?.credentials?.verifier, 'AUTH_CHANGED', 409)
    if (data.mode === 'register') {
      user = d.put('accounts', {
        name: uid('tas'),
        provider: login,
        role: 'contributor',
        admitted: false,
        credentials,
      })
    } else {
      check(user, 'BAD_CREDENTIALS', 401)
      if (credentials) {
        user = d.put('accounts', { ...user, credentials })
        for (const token of d.rows('tokens')) {
          if (token.owner === user.id && !token.revoked && (!token.agent || data.mode === 'recover')) {
            d.put('tokens', { ...token, revoked: now() })
            if (token.agent) d.put('agents', { ...d.get('agents', token.agent), revoked: now() })
          }
        }
        d.event('password_' + data.mode, user.id, user.id, '', { public: false })
      }
    }
    issue(d, user)
  })
  return { ok: true, recovery_code }
}
