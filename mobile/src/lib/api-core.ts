/**
 * The app's one way to talk to the API (docs/mobile-api.md). Kept free of
 * React Native so it can be tested on its own: the caller hands in how to
 * read and keep the tokens, and what to do when the person is signed out or
 * the app is too old.
 *
 * - Every request carries the Bearer token and X-App-Platform / X-App-Version.
 * - A 401 refreshes once and tries again; several requests that hit 401 at the
 *   same time share one refresh.
 * - A 409 from /auth/refresh means another refresh won: wait a moment and use
 *   the newest tokens. Only a 401/403 from /auth/refresh signs the person out.
 * - A 426 is "update the app": the caller shows the update screen.
 */

export interface Tokens {
  access_token: string
  refresh_token: string
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown = null,
  ) {
    super(message)
  }
}

export interface ApiDeps {
  baseUrl: string
  platform: 'android' | 'ios'
  version: string
  getTokens: () => Promise<Tokens | null>
  setTokens: (t: Tokens) => Promise<void>
  onSignedOut: () => void
  onUpdateRequired: (info: { minVersion: string | null; updateUrl: string | null }) => void
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** A multipart upload (POST /files): sent as it is, the phone sets the boundary. */
  form?: FormData
  /** No Bearer token: sign-in, refresh, public reads. */
  anonymous?: boolean
}

const messageOf = (body: unknown, status: number): string =>
  body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string'
    ? (body as { error: string }).error
    : status === 0
      ? 'Could not reach Studio AutoPilot. Check your internet and try again.'
      : 'Something went wrong. Please try again.'

export type RefreshResult = 'ok' | 'signedOut' | 'unknown'

export function createApi(deps: ApiDeps) {
  const doFetch = deps.fetch ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let refreshing: Promise<RefreshResult> | null = null
  // Bumped on sign-out: a refresh still in flight must not write tokens back
  // after the person has signed out (audit, 22 Dec).
  let generation = 0

  async function raw(path: string, opts: RequestOptions, token: string | null): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-App-Platform': deps.platform,
      'X-App-Version': deps.version,
    }
    if (opts.body !== undefined && !opts.form) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    let res: Response
    try {
      res = await doFetch(`${deps.baseUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers,
        ...(opts.form ? { body: opts.form } : opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      })
    } catch {
      return { status: 0, body: null }
    }
    const text = await res.text().catch(() => '')
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    if (res.status === 426) {
      const b = (body ?? {}) as { min_version?: string; update_url?: string }
      deps.onUpdateRequired({ minVersion: b.min_version ?? null, updateUrl: b.update_url ?? null })
    }
    return { status: res.status, body }
  }

  /**
   * One refresh at a time. 'ok': fresh tokens to use. 'signedOut': the server
   * refused the session. 'unknown': no network or a server error -- the session
   * may well be fine, so nothing is dropped.
   */
  function refresh(): Promise<RefreshResult> {
    refreshing ??= (async (): Promise<RefreshResult> => {
      const mine = generation
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const t = await deps.getTokens()
          if (!t?.refresh_token) return 'signedOut'
          const r = await raw('/auth/refresh', { method: 'POST', body: { refresh_token: t.refresh_token } }, null)
          if (r.status === 200) {
            const b = r.body as Partial<Tokens>
            if (!b.access_token || !b.refresh_token) return 'unknown'
            if (mine !== generation) return 'signedOut'
            await deps.setTokens({ access_token: b.access_token, refresh_token: b.refresh_token })
            return 'ok'
          }
          if (r.status === 401 || r.status === 403) {
            deps.onSignedOut()
            return 'signedOut'
          }
          // 409: another refresh won the race. Its tokens arrive in a moment.
          if (r.status === 409) {
            await sleep(400)
            const now = await deps.getTokens()
            if (now && now.refresh_token !== t.refresh_token) return 'ok'
            continue
          }
          // No network or a server error: keep the session, try later.
          return 'unknown'
        }
        return 'unknown'
      } finally {
        refreshing = null
      }
    })()
    return refreshing
  }

  async function request<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
    const token = opts.anonymous ? null : ((await deps.getTokens())?.access_token ?? null)
    let r = await raw(path, opts, token)
    if (r.status === 401 && !opts.anonymous) {
      const got = await refresh()
      if (got === 'ok') r = await raw(path, opts, (await deps.getTokens())?.access_token ?? null)
      // The refresh could not be tried properly: this is "cannot reach", not "signed out".
      else if (got === 'unknown') r = { status: 0, body: null }
    }
    if (r.status >= 200 && r.status < 300) return r.body as T
    throw new ApiError(r.status, messageOf(r.body, r.status), r.body)
  }

  /** Signing out: whatever refresh is in flight no longer writes tokens. */
  function forget() {
    generation++
  }

  return { request, refresh, forget }
}

export type Api = ReturnType<typeof createApi>
