import { useEffect } from 'react'
import { AppState, Linking } from 'react-native'
import { router } from 'expo-router'
import { measuredSeconds } from '@ipc/domain'

/**
 * Calling from the phone: tapping Call notes the moment and opens the dialer;
 * when the person comes back to the app, the after-call sheet opens with the
 * call's length already measured (the website's measuredSeconds rule).
 */
let pending: { leadId: string; name: string; at: number; left: boolean } | null = null

export function callLead(lead: { id: string; name: string | null; phone: string | null }) {
  if (!lead.phone) return
  pending = { leadId: lead.id, name: lead.name ?? 'this lead', at: Date.now(), left: false }
  // No dialer (a tablet), or the call refused: nothing to ask about afterwards.
  void Linking.openURL(`tel:${lead.phone.replace(/[^\d+]/g, '')}`).catch(() => {
    pending = null
  })
}

/** Mounted once in the signed-in layout. */
export function useAfterCallPrompt() {
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (!pending) return
      // Only a real trip away counts. iPhone's "Call ...?" prompt makes the app
      // inactive and active again without leaving it; that is not a call, and
      // the sheet used to open for calls never made (audit, 22 Dec).
      if (state === 'background') {
        pending.left = true
        return
      }
      if (state !== 'active' || !pending.left) return
      const p = pending
      pending = null
      const secs = measuredSeconds(p.at, Date.now())
      router.push({
        pathname: '/after-call',
        params: { id: p.leadId, name: p.name, dialedAt: new Date(p.at).toISOString(), seconds: secs === null ? '' : String(secs) },
      })
    })
    return () => sub.remove()
  }, [])
}
