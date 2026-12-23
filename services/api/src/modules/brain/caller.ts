import type { Hono } from 'hono'
import type { AppEnv, Env } from '../../context'

/**
 * The brain looks and acts through the app's own API, in this same process, as
 * the person asking. Every permission check, every "staff see their own work"
 * rule and every audit line therefore holds for it exactly as it does for
 * their screens; there is no second set of rules to keep in step.
 *
 * index.ts hands the app over once it is built (`useApp`): importing it here
 * would be a circle.
 */
let app: Pick<Hono<AppEnv>, 'fetch'> | null = null
export const useApp = (a: Pick<Hono<AppEnv>, 'fetch'>): void => {
  app = a
}

export type Answer = { ok: true; data: unknown } | { ok: false; status: number; error: string }

export interface Caller {
  get(path: string, query?: Record<string, string | number | undefined>): Promise<Answer>
  send(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<Answer>
  /** Without it the API sends money as 0, which is not "worth nothing": leave it out. */
  seesMoney: boolean
}

export function callerFor(env: Env, token: string, seesMoney: boolean): Caller {
  async function call(method: string, path: string, body?: unknown): Promise<Answer> {
    if (!app) return { ok: false, status: 503, error: 'Not ready yet.' }
    const res = await app.fetch(
      new Request(`http://internal${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    )
    const data = res.status === 204 ? null : await res.json().catch(() => null)
    if (res.ok) return { ok: true, data }
    const error = (data as { error?: unknown } | null)?.error
    return { ok: false, status: res.status, error: typeof error === 'string' ? error : 'That did not work.' }
  }
  return {
    seesMoney,
    get: (path, query) => {
      const q = new URLSearchParams()
      for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') q.set(k, String(v))
      const s = q.toString()
      return call('GET', s ? `${path}?${s}` : path)
    },
    send: (method, path, body) => call(method, path, body),
  }
}
