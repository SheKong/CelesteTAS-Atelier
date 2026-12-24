import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { randomBytes } from 'node:crypto'
import { ZodError } from 'zod'
import { byteLength, check, hash, now, Problem, uid } from './core.js'
import { admin, write, type Actor } from './domain.js'
import { join, meta, openapi } from './docs.js'
import { FileResult, read } from './read.js'
import { DB, stats, type Store } from './store.js'
import { DiscordFailure, discordOAuth } from './discord.js'
import { passwordAuth } from './password.js'
import { intake } from './intake.js'
import { nextRoutes } from './next.js'
import type { Fetch } from './next-official.js'

function authenticate(db: Store, ctx: Context): Actor | undefined {
  const header = ctx.req.header('Authorization')
  const key = header ? header.match(/^Bearer (\S+)$/)?.[1] : getCookie(ctx, 'atelier')
  if (!header && !key) return
  const token = key && db.find('tokens', hash(key))
  if (!header && (!token || Date.parse(token.expires) <= Date.now() || token.revoked)) return
  check(
    token && !!token.agent === !!header && !token.revoked && Date.parse(token.expires) > Date.now(),
    'TOKEN_REVOKED',
    401,
  )
  const agent = token.agent ? db.get('agents', token.agent) : undefined
  check(!agent?.revoked && (!agent || agent.owner === token.owner), 'TOKEN_REVOKED', 401)
  return { user: db.get('accounts', token.owner), token, agent }
}
// A readable marker beside the HttpOnly session cookie. It holds no secret and grants nothing: the
// page reads it to decide whether to ask for /me at all, so signed-out visitors no longer get a 401.
function markSignedIn(ctx: Context) {
  setCookie(ctx, 'atelier_signed', '1', {
    secure: ctx.req.url.startsWith('https:') || !!process.env.VERCEL,
    sameSite: 'Lax',
    path: '/',
    maxAge: 604800,
  })
}
function issueSession(db: Store, ctx: Context, userId: string, method: 'demo' | 'discord' | 'password') {
  const secret = randomBytes(32).toString('base64url')
  db.put('tokens', {
    id: hash(secret),
    owner: userId,
    method,
    expires: new Date(Date.now() + 7 * 86400000).toISOString(),
  })
  setCookie(ctx, 'atelier', secret, {
    httpOnly: true,
    secure: ctx.req.url.startsWith('https:') || !!process.env.VERCEL,
    sameSite: 'Lax',
    path: '/',
    maxAge: 604800,
  })
  markSignedIn(ctx)
}
function source(c: Context) {
  return process.env.VERCEL
    ? c.req.header('x-vercel-forwarded-for') || c.req.header('x-forwarded-for') || 'anon'
    : 'localhost'
}
async function requestBody(ctx: Context, max: number) {
  const reader = ctx.req.raw.body?.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  while (reader) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    check(size <= max, 'LIMIT_EXCEEDED', 413, { limit: max })
    chunks.push(value)
  }
  if (!size) return {}
  check(ctx.req.header('content-type')?.startsWith('application/json'))
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new Problem('INVALID_INPUT', 400)
  }
}
/** `github` stands in for the network in tests. */
export function makeApp(db: DB, origin: string, devUsers?: string[], github?: Fetch) {
  const demo = !!devUsers
  check(
    !demo ||
      (!process.env.VERCEL &&
        process.env.NODE_ENV !== 'production' &&
        /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)),
  )
  check(demo || (new URL(origin).protocol === 'https:' && new URL(origin).origin === origin))
  const app = new Hono()
  app.use('*', async (ctx, next) => {
    ctx.header('X-Request-ID', uid('req'))
    ctx.header('X-Content-Type-Options', 'nosniff')
    ctx.header('Cache-Control', 'private, no-store')
    ctx.header('Link', `<${origin}/join.txt>; rel="help", <${origin}/openapi.json>; rel="service-desc"`)
    if (ctx.req.method === 'GET') ctx.header('Access-Control-Allow-Origin', '*')
    else check(!ctx.req.header('origin') || ctx.req.header('origin') === origin, 'SCOPE_DENIED', 403)
    await next()
  })
  app.onError(async (e, ctx) => {
    const err =
      e instanceof Problem
        ? e
        : e instanceof ZodError
          ? new Problem('INVALID_INPUT', 422, {
              fields: e.issues.map((i) => ({ path: i.path, message: i.message })).slice(0, 5),
            })
          : new Problem('TEMPORARILY_UNAVAILABLE', 503)
    const auth = ctx.req.path.startsWith('/api/auth/')
    if (!auth && demo && err.code === 'TEMPORARILY_UNAVAILABLE') console.error(e)
    const request_id = ctx.res.headers.get('X-Request-ID') || uid('req')
    if (err.status === 429) ctx.header('Retry-After', String(err.details.retry_after))
    if ([403, 409, 503].includes(err.status) && !ctx.req.path.startsWith('/api/next/'))
      await db.pool
        .query('insert into atelier.errors(request_id,code) values ($1,$2)', [request_id, err.code])
        .catch(() => {})
    if (auth && ctx.req.method === 'GET') {
      const stage = err instanceof DiscordFailure ? err.stage : 'session'
      const reason = err instanceof DiscordFailure ? err.reason : 'unavailable'
      const status = err instanceof DiscordFailure ? err.upstreamStatus : undefined
      if (!demo && err.status >= 500)
        console.warn('Atelier OAuth', { request_id, stage, reason, upstream_status: status })
      if (ctx.req.header('accept')?.includes('text/html')) {
        const params = new URLSearchParams({ stage, reason, request_id })
        if (status) params.set('status', String(status))
        ctx.header('Referrer-Policy', 'no-referrer')
        return ctx.redirect(`${origin}/login-error?${params}`, 303)
      }
    }
    return ctx.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          retryable: err instanceof DiscordFailure ? err.retryable : err.status === 429 || err.status >= 500,
        },
        request_id,
      },
      err.status as 400,
    )
  })
  app.get('/join.txt', (c) => c.text(join(origin, false, demo)))
  app.get('/join.zh.txt', (c) => c.text(join(origin, true, demo)))
  app.get('/openapi.json', (c) => c.json(openapi(origin)))
  app.get('/api/v1/meta', (c) =>
    c.json({ ...meta(origin, demo), dev_users: devUsers, request_id: c.res.headers.get('X-Request-ID') }),
  )
  if (demo)
    app.post('/api/auth/local', async (c) => {
      check(c.req.header('origin') === origin)
      const { id } = await requestBody(c, 1024)
      check(devUsers.includes(id), 'NOT_FOUND', 404)
      await db.tx(true, (d) => issueSession(d, c, id, 'demo'))
      return c.json({ ok: true })
    })
  app.post('/api/auth/password', async (c) => {
    check(c.req.header('origin') === origin && !c.req.header('authorization'), 'SCOPE_DENIED', 403)
    const body = await requestBody(c, 4096)
    const response = await passwordAuth(
      db,
      body,
      source(c),
      (d) => authenticate(d, c),
      (d, user) => issueSession(d, c, user.id, 'password'),
    )
    return c.json(response)
  })
  app.post('/api/auth/logout', async (c) => {
    check(c.req.header('origin') === origin)
    await db.tx(true, (d) => {
      const a = authenticate(d, c)
      if (a?.token && !a.agent) d.put('tokens', { ...a.token, revoked: now() })
    })
    deleteCookie(c, 'atelier', { path: '/' })
    deleteCookie(c, 'atelier_signed', { path: '/' })
    return c.json({ ok: true })
  })
  const oauth = discordOAuth(origin, demo)
  app.get('/api/auth/login', (c) => {
    const state = uid('oauth')
    const destination = oauth.authorize(state)
    setCookie(c, 'oauth_state', state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: true,
      maxAge: 600,
      path: '/',
    })
    return c.redirect(destination)
  })
  app.get('/api/auth/callback', async (c) => {
    const { state, code, error } = c.req.query()
    if (!state || getCookie(c, 'oauth_state') !== state)
      throw new DiscordFailure('authorization', 'state_mismatch')
    deleteCookie(c, 'oauth_state', { path: '/' })
    if (error === 'access_denied') throw new DiscordFailure('authorization', 'cancelled')
    if (error || !code) throw new DiscordFailure('authorization', 'missing_code')
    const id = await oauth.identify(code)
    const provider = hash('discord:' + id)
    await db.tx(true, (d) => {
      const user =
        d.rows('accounts').find((x) => x.provider === provider || x.discord_provider === provider) ??
        d.put('accounts', {
          name: uid('tas'),
          provider,
          role: 'contributor',
          admitted: false,
        })
      issueSession(d, c, user.id, 'discord')
    })
    return c.redirect(origin + '/me')
  })
  nextRoutes(app, db.pool, origin, github)
  app.all('/api/v1/*', async (c) => {
    const req = c.req,
      path = req.path.slice(8),
      q = new URL(req.url).searchParams,
      method = req.method
    const request_id = c.res.headers.get('X-Request-ID')!
    const ip = source(c)
    const preview = ['admin/preview', 'candidates/preview', 'admin/import/preview'].includes(path),
      isGet = method === 'GET'
    const data = isGet ? null : await requestBody(c, path.startsWith('admin/') ? 3200000 : 131072)
    if (!isGet) check(data && typeof data === 'object' && !Array.isArray(data))
    let readerId: string | undefined
    if (isGet) {
      const kind = path.endsWith('/context') ? 'context' : path.endsWith('.tas') ? 'download' : 'read'
      if (kind !== 'read') await db.quota(ip, kind, 30)
    }
    if (
      isGet &&
      !req.header('authorization') &&
      !getCookie(c, 'atelier') &&
      !path.endsWith('.tas') &&
      !path.endsWith('/context')
    )
      await db.quota(ip, 'read', 120)
    const result = await db.tx(!isGet && path !== 'admin/import/preview', async (d, sql) => {
      const a = authenticate(d, c)
      readerId = a?.user.id
      if (isGet) {
        if (path === 'admin/stats') {
          check(admin(a), 'SCOPE_DENIED', 403)
          return { status: 200, body: await stats(sql) }
        }
        return { status: 200, body: read(d, a, path, q, origin, request_id) }
      }
      check(a, 'AUTH_REQUIRED', 401)
      const bulk = method === 'POST' && (path === 'admin/import' || path === 'admin/import/preview')
      if (bulk) check(admin(a), 'SCOPE_DENIED', 403)
      const key = req.header('Idempotency-Key')
      const id = hash(JSON.stringify([a.agent?.id || a.user.id, method, path, key])),
        digest = hash(JSON.stringify([q.toString(), data]))
      if (!preview) {
        check(key && key.length <= 160, 'IDEMPOTENCY_REQUIRED', 400)
        const prior = (
          await sql.query('select digest,reply from atelier.requests where id=$1 and expires>now()', [id])
        ).rows[0]
        if (prior) {
          check(prior.digest === digest, 'IDEMPOTENCY_CONFLICT', 409)
          return prior.reply
        }
        if (!admin(a) && !path.startsWith('moderation') && method !== 'DELETE')
          check((await stats(sql)).percent < 95, 'CAPACITY_LIMIT', 503)
      }
      if (bulk && !preview) check((await stats(sql)).percent < 85, 'CAPACITY_LIMIT', 503)
      const reply = bulk
        ? { status: 200, body: intake(d, a, data, preview) }
        : write(d, a, path, method, data, q, req.header('if-match') || null, origin)
      const bucket = preview
        ? 'preview'
        : path === 'candidates'
          ? 'candidate'
          : path.includes('reviews')
            ? 'review'
            : path.endsWith('/attempts') || path.endsWith('/evidence')
              ? 'attempt'
              : path === 'flags' || path === 'appeals'
                ? 'flag'
                : 'reply'
      const limits = {
        preview: 20,
        candidate: a.user.admitted ? 30 : 5,
        review: 60,
        attempt: 30,
        flag: 10,
        reply: 60,
      }
      if (!admin(a) && !reply.body?.deduplicated)
        await db.quota(a.user.id, bucket, limits[bucket], preview ? 60 : 86400, 1, sql)
      if (!preview) {
        const { secret, ...fields } = reply.body
        const safe = fields.kind ? { id: fields.id, rev: fields.rev } : fields
        await sql.query(
          `insert into atelier.requests(id,digest,reply) values ($1,$2,$3)
          on conflict(id) do update set digest=$2,reply=$3,expires=now()+interval '24 hours'`,
          [id, digest, { status: reply.status, body: safe }],
        )
      }
      return reply
    })
    if (
      isGet &&
      (req.header('authorization') || getCookie(c, 'atelier')) &&
      !path.endsWith('.tas') &&
      !path.endsWith('/context')
    )
      await db.quota(readerId ? 'user:' + readerId : ip, 'read', readerId ? 300 : 120)
    // Sessions issued before the marker existed get it with their next reply.
    if (readerId && !req.header('authorization') && !getCookie(c, 'atelier_signed')) markSignedIn(c)
    const body = result.body
    if (result.status === 204) return c.body(null, 204)
    if (body instanceof FileResult) {
      const etag = `"${body.digest}"`
      c.header('ETag', etag)
      c.header('X-SHA256', body.digest)
      c.header('X-Result-SHA256', body.resultHash)
      c.header('X-Baseline-SHA256', body.baseHash)
      c.header(
        'Content-Type',
        body.name.endsWith('.tas') ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      )
      c.header('Content-Disposition', `attachment; filename="${body.name}"`)
      if (!readerId) c.header('Cache-Control', 'private, no-cache, must-revalidate')
      if (req.header('if-none-match') === etag) return c.body(null, 304)
      await db.quota(ip, 'transfer', +(process.env.DAILY_BYTES || 1073741824), 86400, byteLength(body.body))
      return c.body(body.body)
    }
    return c.json({ ...body, request_id }, result.status)
  })
  return app
}
