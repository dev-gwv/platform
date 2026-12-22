import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { authToken, sessionState, type SessionState } from '@ipc/contracts'
import { api, onSignedOut, onUpdateRequired } from './api'
import { clearTokens, getTokens, setTokens } from './tokens'
import { forgetPush, registerForPush } from './push'
import { queryClient } from './query'

/**
 * Who is signed in, for the whole app. On start it reads the kept tokens and
 * asks GET /auth/session.
 *
 * - Signed out happens in one place only: the server refusing the refresh
 *   (api-core's onSignedOut), or the person pressing Sign out. A request that
 *   merely failed -- no network, a server error -- never drops the session
 *   (audit, 22 Dec: a cold start with no signal showed the sign-in screen).
 * - 'offline': tokens are held but the server could not be reached; the app
 *   shows "Can't reach Studio AutoPilot" with Retry.
 * - signedIn with no `session`: a login made with Google or Apple that has no
 *   studio yet; Home sends it to name one on the website.
 * - A 426 anywhere shows the update screen.
 */
export type SessionStatus = 'loading' | 'signedOut' | 'signedIn' | 'offline'

interface SessionValue {
  status: SessionStatus
  session: SessionState | null
  update: { minVersion: string | null; updateUrl: string | null } | null
  signInWithPassword: (email: string, password: string) => Promise<void>
  signInWithApple: (identityToken: string) => Promise<void>
  signInWithGoogle: (idToken: string) => Promise<void>
  signOut: () => Promise<void>
  /** Open another of this login's studios: new tokens for it, and nothing of the old one kept. */
  switchStudio: (profileId: string) => Promise<void>
  /** Read the session again (Retry, or coming back from the website). */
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
  // The latest session without re-making `reload` each time it changes.
  const held = useRef<SessionState | null>(null)

  const dropLocal = useCallback(async () => {
    api.forget()
    await clearTokens()
    // Nothing of the last person stays for the next one on this phone.
    queryClient.clear()
    held.current = null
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
      held.current = s
      setSession(s)
      setStatus('signedIn')
    } catch (e) {
      const err = e as { status?: number; message?: string }
      if (err.status === 403 && /no studio/i.test(err.message ?? '')) {
        // A login with no studio yet: signed in, to name one.
        held.current = null
        setSession(null)
        setStatus('signedIn')
      } else if (err.status === 403) {
        // Sign-in turned off for this person: the server has said no.
        await dropLocal()
      } else if (err.status !== 401) {
        // Could not reach the server: keep what we have, or say so.
        setStatus(held.current ? 'signedIn' : 'offline')
      }
      // A 401 is settled by the refresh: it signs out through onSignedOut, or
      // comes back here as "cannot reach".
    }
  }, [dropLocal])

  useEffect(() => {
    void reload()
    const a = onSignedOut(() => void dropLocal())
    const b = onUpdateRequired((info) => setUpdate(info))
    return () => {
      a()
      b()
    }
  }, [reload, dropLocal])

  const keep = useCallback(
    async (raw: unknown) => {
      const t = authToken.parse(raw)
      if (!t.refresh_token) throw new Error('The server did not return a session for the app.')
      await setTokens({ access_token: t.access_token, refresh_token: t.refresh_token })
      queryClient.clear()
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
      switchStudio: async (profileId) => {
        const t = await getTokens()
        // This phone stops getting the old studio's alerts before it moves.
        await forgetPush().catch(() => undefined)
        await keep(await api.request('/auth/switch', { method: 'POST', body: { profile_id: profileId, ...(t ? { refresh_token: t.refresh_token } : {}) } }))
        void registerForPush().catch(() => undefined)
      },
      reload,
    }),
    [status, session, update, keep, reload, dropLocal],
  )

  return <Ctx value={value}>{children}</Ctx>
}
