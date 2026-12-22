import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { authToken, z } from '@ipc/contracts'
import { callApi, markCookieSession } from '@/shared/api/client'
import { setTokens } from '@/shared/auth/token'
import { safeRedirect } from '@/shared/auth/safe-redirect'
import { Wordmark } from '@/shared/ui/wordmark'
import { inStoreApp } from '@/shared/platform/store-app'

/**
 * /handoff#code=… (0329): the phone app opens a screen it shows as the website,
 * already signed in. The code is in the address's #part, so it never reaches a
 * server log or a Referer; it works once, within two minutes. The page trades
 * it for a session and loads the page the app asked for, as a full load so the
 * whole app starts from the new session.
 */
export function HandoffPage() {
  const [failed, setFailed] = useState<string | null>(null)
  const navigate = useNavigate()
  useEffect(() => {
    const code = new URLSearchParams(window.location.hash.slice(1)).get('code') ?? ''
    // The code leaves the address bar at once: Back or a shared link never carries it.
    void navigate({ href: '/handoff', replace: true })
    if (!code) {
      setFailed('This link is missing its sign-in code. Open it again from the app.')
      return
    }
    // Inside the phone app this page is the app signing its own person in. In
    // an ordinary browser a /handoff link can only have been sent by someone
    // else, and would quietly sign this browser into THEIR account (audit, 22
    // Dec): there it is refused.
    if (!inStoreApp()) {
      setFailed('This link opens only inside the Studio AutoPilot phone app.')
      return
    }
    void callApi('/auth/handoff', { method: 'POST', body: { code }, responseSchema: authToken.extend({ next: z.string() }) })
      .then((r) => {
        setTokens(r)
        markCookieSession(!r.refresh_token)
        window.location.replace(safeRedirect(r.next, window.location.origin) ?? '/dashboard')
      })
      .catch((e: unknown) => setFailed(e instanceof Error ? e.message : 'This sign-in link did not work. Open it again from the app.'))
  }, [navigate])
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-center">
      <div className="flex flex-col items-center gap-4">
        <Wordmark />
        <p className="text-sm text-muted-foreground">{failed ?? 'Opening…'}</p>
      </div>
    </main>
  )
}
