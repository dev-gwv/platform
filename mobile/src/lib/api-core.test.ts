import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApi, type Tokens } from './api-core'

function setup(replies: Record<string, Array<[number, unknown]>>) {
  let tokens: Tokens | null = { access_token: 'a1', refresh_token: 'r1' }
  const calls: { path: string; auth: string | null; headers: Record<string, string>; body: unknown }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('https://api.test', '')
    const headers = init.headers as Record<string, string>
    calls.push({ path, auth: headers.Authorization ?? null, headers, body: init.body ? JSON.parse(String(init.body)) : null })
    const queue = replies[path] ?? []
    const [status, body] = queue.length > 1 ? queue.shift()! : (queue[0] ?? [404, { error: 'Not here.' }])
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof globalThis.fetch
  const signedOut = vi.fn()
  const update = vi.fn()
  const api = createApi({
    baseUrl: 'https://api.test',
    platform: 'android',
    version: '1.0.0',
    getTokens: async () => tokens,
    setTokens: async (t) => {
      tokens = t
    },
    onSignedOut: signedOut,
    onUpdateRequired: update,
    fetch,
    sleep: async () => undefined,
  })
  return { api, calls, signedOut, update, tokens: () => tokens }
}

describe('the app API client', () => {
  it('sends the token and says which app and version is asking', async () => {
    const t = setup({ '/auth/session': [[200, { ok: 1 }]] })
    expect(await t.api.request('/auth/session')).toEqual({ ok: 1 })
    expect(t.calls[0]!.auth).toBe('Bearer a1')
    expect(t.calls[0]!.headers['X-App-Platform']).toBe('android')
    expect(t.calls[0]!.headers['X-App-Version']).toBe('1.0.0')
  })

  it('refreshes once on a 401 and tries again with the new token', async () => {
    const t = setup({
      '/me/due': [[401, { error: 'expired' }], [200, { late: 0 }]],
      '/auth/refresh': [[200, { access_token: 'a2', refresh_token: 'r2' }]],
    })
    expect(await t.api.request('/me/due')).toEqual({ late: 0 })
    expect(t.calls.map((c) => c.path)).toEqual(['/me/due', '/auth/refresh', '/me/due'])
    expect(t.calls[1]!.body).toEqual({ refresh_token: 'r1' })
    expect(t.calls[2]!.auth).toBe('Bearer a2')
    expect(t.tokens()).toEqual({ access_token: 'a2', refresh_token: 'r2' })
  })

  it('shares one refresh between requests that fail together', async () => {
    const t = setup({
      '/a': [[401, {}], [200, 'A']],
      '/b': [[401, {}], [200, 'B']],
      '/auth/refresh': [[200, { access_token: 'a2', refresh_token: 'r2' }]],
    })
    expect(await Promise.all([t.api.request('/a'), t.api.request('/b')])).toEqual(['A', 'B'])
    expect(t.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1)
  })

  it('signs out only when the refresh itself is refused', async () => {
    const t = setup({ '/x': [[401, {}]], '/auth/refresh': [[401, { error: 'gone' }]] })
    await expect(t.api.request('/x')).rejects.toBeInstanceOf(ApiError)
    expect(t.signedOut).toHaveBeenCalledOnce()
  })

  it('keeps the session when the refresh fails for the network or the server', async () => {
    const t = setup({ '/x': [[401, {}]], '/auth/refresh': [[503, {}]] })
    // Reported as "cannot reach" (status 0), never as the 401 that started it,
    // so no screen takes it for a sign-out.
    await expect(t.api.request('/x')).rejects.toMatchObject({ status: 0 })
    expect(t.signedOut).not.toHaveBeenCalled()
    expect(t.tokens()).toEqual({ access_token: 'a1', refresh_token: 'r1' })
  })

  it('asks for an update on 426 and passes the server words through', async () => {
    const t = setup({ '/x': [[426, { error: 'Too old.', min_version: '1.4.0', update_url: 'https://up' }]] })
    await expect(t.api.request('/x')).rejects.toThrow('Too old.')
    expect(t.update).toHaveBeenCalledWith({ minVersion: '1.4.0', updateUrl: 'https://up' })
  })

  it('sends no token on an anonymous request', async () => {
    const t = setup({ '/auth/login': [[200, { access_token: 'n', refresh_token: 'm' }]] })
    await t.api.request('/auth/login', { method: 'POST', body: { email: 'a@b.c', password: 'x' }, anonymous: true })
    expect(t.calls[0]!.auth).toBeNull()
  })
})

describe('uploads', () => {
  it('sends a form as it is, with no JSON content type, so the phone sets the boundary', async () => {
    let seen: RequestInit | null = null
    const api = createApi({
      baseUrl: 'https://api.test',
      platform: 'ios',
      version: '1.0.0',
      getTokens: async () => ({ access_token: 'a', refresh_token: 'r' }),
      setTokens: async () => undefined,
      onSignedOut: () => undefined,
      onUpdateRequired: () => undefined,
      fetch: (async (_u: string, init: RequestInit) => {
        seen = init
        return new Response(JSON.stringify({ id: 'f1' }), { status: 201 })
      }) as unknown as typeof fetch,
    })
    const form = new FormData()
    form.append('file', 'x')
    expect(await api.request('/files', { method: 'POST', form })).toEqual({ id: 'f1' })
    expect(seen!.body).toBe(form)
    expect((seen!.headers as Record<string, string>)['Content-Type']).toBeUndefined()
  })
})

describe('signing out during a refresh', () => {
  it('does not write the new tokens back once the person has signed out', async () => {
    let tokens: Tokens | null = { access_token: 'a1', refresh_token: 'r1' }
    let release: (() => void) | null = null
    const gate = new Promise<void>((r) => {
      release = r
    })
    const api = createApi({
      baseUrl: 'https://api.test',
      platform: 'android',
      version: '1.0.0',
      getTokens: async () => tokens,
      setTokens: async (t) => {
        tokens = t
      },
      onSignedOut: () => undefined,
      onUpdateRequired: () => undefined,
      sleep: async () => undefined,
      fetch: (async (url: string) => {
        if (String(url).endsWith('/auth/refresh')) {
          await gate
          return new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2' }), { status: 200 })
        }
        return new Response('{}', { status: 401 })
      }) as unknown as typeof fetch,
    })
    const pending = api.request('/x').catch(() => 'failed')
    await new Promise((r) => setTimeout(r, 5))
    tokens = null
    api.forget()
    release!()
    await pending
    expect(tokens).toBeNull()
  })
})

