import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { authToken, sessionState, type SessionState } from '@ipc/contracts'
import { api, onSignedOut, onUpdateRequired } from './api'
import { clearTokens, getTokens, setTokens } from './tokens'
import { forgetPush } from './push'

/**
 * Who is signed in, for the whole app. On start it reads the kept tokens and
 * asks GET /auth/session; a refused refresh anywhere signs out; a 426 shows the
 * update screen. Sign-in is email and password, or Apple on iPhone (Google once
 * the app's client ids exist -- docs/mobile-api.md).
 */
export type SessionStatus = 'loading' | 'signedOut' | 'signedIn'

interface SessionValue {
  status: SessionStatus
  session: SessionState | null
  update: { minVersion: string | null; updateUrl: string | null } | null
  signInWithPassword: (email: string, password: string) => Promise<void>
  signInWithApple: (identityToken: string) => Promise<void>
  signInWithGoogle: (idToken: string) => Promise<void>
  signOut: () => Promise<void>
  /** Read the session again (after switching studio, or coming back to the app). */
  reload: () => Promise<void>
}

const Ctx = createContext<SessionValue | null>(null)

export function useSession(): SessionValue {
  const v = use(Ctx)
  if (!v) throw new Error('useSession must be used inside <SessionProvider>')
  return v
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading')
  const [session, setSession] = useState<SessionState | null>(null)
  const [update, setUpdate] = useState<SessionValue['update']>(null)

  const dropLocal = useCallback(async () => {
    await clearTokens()
    setSession(null)
    setStatus('signedOut')
  }, [])

  const reload = useCallback(async () => {
    if (!(await getTokens())) {
      setStatus('signedOut')
      return
    }
    try {
      const s = sessionState.parse(await api.request('/auth/session'))
      setSession(s)
      setStatus('signedIn')
    } catch (e) {
      // No network: keep showing what we had rather than signing out.
      const status = (e as { status?: number }).status
      if (status === 401 || status === 403) await dropLocal()
      else setStatus((s) => (s === 'loading' ? (session ? 'signedIn' : 'signedOut') : s))
    }
  }, [dropLocal, session])

  useEffect(() => {
    void reload()
    const a = onSignedOut(() => void dropLocal())
    const b = onUpdateRequired((info) => setUpdate(info))
    return () => {
      a()
      b()
    }
    // Once, on start.
  }, [])

  const keep = useCallback(
    async (raw: unknown) => {
      const t = authToken.parse(raw)
      if (!t.refresh_token) throw new Error('The server did not return a session for the app.')
      await setTokens({ access_token: t.access_token, refresh_token: t.refresh_token })
      if (t.needs_setup) {
        // A brand-new Google/Apple login with no studio: the studio is named on the website.
        setStatus('signedIn')
        return
      }
      await reload()
    },
    [reload],
  )

  const value = useMemo<SessionValue>(
    () => ({
      status,
      session,
      update,
      signInWithPassword: async (email, password) =>
        keep(await api.request('/auth/login', { method: 'POST', body: { email: email.trim(), password }, anonymous: true })),
      signInWithApple: async (identityToken) =>
        keep(await api.request('/auth/apple', { method: 'POST', body: { identity_token: identityToken }, anonymous: true })),
      signInWithGoogle: async (idToken) => keep(await api.request('/auth/google', { method: 'POST', body: { id_token: idToken }, anonymous: true })),
      signOut: async () => {
        await forgetPush().catch(() => undefined)
        const t = await getTokens()
        if (t) await api.request('/auth/logout', { method: 'POST', body: { refresh_token: t.refresh_token }, anonymous: true }).catch(() => undefined)
        await dropLocal()
      },
      reload,
    }),
    [status, session, update, keep, reload, dropLocal],
  )

  return <Ctx value={value}>{children}</Ctx>
}
