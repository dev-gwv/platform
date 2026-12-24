import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react'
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
  useEffect(() => {
    sendBox.setDirect(on)
  }, [on])
  const target = useSyncExternalStore(sendBox.subscribe, sendBox.get, sendBox.get)
  if (!target) return null
  return (
    <Suspense fallback={null}>
      <WhatsappSendDialog key={`${target.kind}:${target.id}`} target={target} from={c?.display_phone ?? null} onClose={() => sendBox.open(null)} />
    </Suspense>
  )
}
