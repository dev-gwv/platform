import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react'
import { seesStudioWork } from '@ipc/permissions'
import { useAccess } from '@/shared/auth/useAccess'
import { useWhatsapp } from './api'
import { sendBox } from './send-box'

const WhatsappSendDialog = lazy(() => import('./WhatsappSendDialog').then((m) => ({ default: m.WhatsappSendDialog })))

/** Mounted once in AppShell: knows whether the studio's own number sends, and shows the box. */
export function WhatsappSendHost() {
  // After the page's own requests, not among them.
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 1500)
    return () => clearTimeout(t)
  }, [])
  const s = useWhatsapp(settled).data
  const c = s?.connection
  const on = !!s?.entitled && c?.provider === 'wasender' && c.status === 'connected'
  // The same four rules as the server's (routes-send.ts, mayMessage).
  const access = useAccess()
  const lead = access.hasAction('crm', 'edit')
  const invoice = access.hasAction('billing', 'view')
  const project = seesStudioWork(access)
  const terms = project && access.hasAction('projects', 'edit')
  useEffect(() => {
    sendBox.setDirect(on, { lead, invoice, project, terms })
  }, [on, lead, invoice, project, terms])
  const target = useSyncExternalStore(sendBox.subscribe, sendBox.get, sendBox.get)
  if (!target) return null
  return (
    <Suspense fallback={null}>
      <WhatsappSendDialog key={`${target.kind}:${target.id}`} target={target} from={c?.display_phone ?? null} onClose={() => sendBox.open(null)} />
    </Suspense>
  )
}
