import { Problem } from './core.js'

type Stage = 'configuration' | 'authorization' | 'token' | 'profile'
export class DiscordFailure extends Problem {
  constructor(
    readonly stage: Stage,
    readonly reason: string,
    readonly upstreamStatus?: number,
    readonly retryable = false,
  ) {
    const authorization = stage === 'authorization'
    super(authorization ? 'AUTH_REQUIRED' : 'AUTH_UNAVAILABLE', authorization ? 401 : 503, {
      stage,
      reason,
      upstream_status: upstreamStatus,
    })
  }
}

// Only fixed reason codes cross the server boundary. Provider responses may
// contain tokens, identifiers or an echo of the original request.
async function discord(stage: 'token' | 'profile', origin: string, options: RequestInit) {
  const path = stage === 'token' ? 'oauth2/token' : 'users/@me'
  let response: Response
  try {
    response = await fetch(`https://discord.com/api/v10/${path}`, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/json',
        'User-Agent': `DiscordBot (${origin}, 1.0.0) CelesteTAS-Atelier`,
        ...options.headers,
      },
    })
  } catch {
    throw new DiscordFailure(stage, 'network', undefined, true)
  }
  const data = await response.json().catch(() => null)
  const status = response.status
  if (status === 429) throw new DiscordFailure(stage, 'rate_limited', status, true)
  if (status >= 500) throw new DiscordFailure(stage, 'upstream', status, true)
  if (!response.ok) {
    if (stage === 'token') {
      if (data?.error === 'invalid_client' || status === 401)
        throw new DiscordFailure(stage, 'invalid_client', status)
      if (data?.error === 'invalid_grant') throw new DiscordFailure(stage, 'invalid_grant', status)
      if (data?.error === 'invalid_request') throw new DiscordFailure(stage, 'invalid_request', status)
    }
    throw new DiscordFailure(stage, 'rejected', status)
  }
  if (!data || typeof data !== 'object') throw new DiscordFailure(stage, 'bad_response', status)
  return data
}

export function discordOAuth(origin: string, demo: boolean) {
  const clientId = process.env.DISCORD_CLIENT_ID?.trim()
  const secret = process.env.DISCORD_CLIENT_SECRET?.trim()
  const redirect_uri = `${origin}/api/auth/callback`

  function credentials() {
    if (demo || !clientId || !secret) throw new DiscordFailure('configuration', 'not_configured')
    if (!/^\d+$/.test(clientId)) throw new DiscordFailure('configuration', 'invalid_client')
    return { clientId, secret }
  }

  return {
    authorize(state: string) {
      const query = new URLSearchParams({
        client_id: credentials().clientId,
        state,
        response_type: 'code',
        scope: 'identify',
        redirect_uri,
      })
      return `https://discord.com/oauth2/authorize?${query}`
    },
    async identify(code: string) {
      const { clientId, secret } = credentials()
      const basic = Buffer.from(`${clientId}:${secret}`, 'utf8').toString('base64')
      const token = await discord('token', origin, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ code, grant_type: 'authorization_code', redirect_uri }).toString(),
      })
      if (typeof token.access_token !== 'string' || !token.access_token)
        throw new DiscordFailure('token', 'bad_response')
      const profile = await discord('profile', origin, {
        headers: { Authorization: `Bearer ${token.access_token}` },
      })
      if (typeof profile.id !== 'string' || !/^\d+$/.test(profile.id))
        throw new DiscordFailure('profile', 'bad_response')
      return profile.id as string
    },
  }
}
