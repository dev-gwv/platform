import { useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AlertTriangle, Instagram, Unplug } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { IconTile } from '@/shared/ui/icon-tile'
import { StatusBadge } from '@/shared/ui/status-badge'
import { useConfirm } from '@/shared/ui/confirm'
import { oauthStateMatches, rememberOauthState, takeOauthState, withOauthState } from '@/features/facebook/oauth-state'
import { useConnectInstagram, useDisconnectInstagram, useExchangeInstagram, useInstagram } from './api'

/**
 * Connect the studio's Instagram (0342), so a message there becomes a lead and
 * is answered from the lead. Drawn only for a studio it is switched on for:
 * until Meta approves it, nobody else sees a word of it.
 */
export function InstagramCard({ canManage }: { canManage: boolean }) {
  const q = useInstagram()
  const exchange = useExchangeInstagram()
  const connect = useConnectInstagram()
  const disconnect = useDisconnectInstagram()
  const confirm = useConfirm()
  const navigate = useNavigate()

  // Back from Facebook: trade the code once, and drop it from the address.
  const spent = useRef(false)
  useEffect(() => {
    if (spent.current) return
    const url = new URL(window.location.href)
    const code = url.searchParams.get('code')
    if (!code && !url.searchParams.get('error')) return
    spent.current = true
    const returned = url.searchParams.get('state')
    const kept = takeOauthState()
    for (const k of ['code', 'state', 'error', 'error_reason', 'error_description', 'error_code']) url.searchParams.delete(k)
    void navigate({ href: `${url.pathname}${url.search}`, replace: true })
    if (!code) return
    if (!oauthStateMatches(returned, kept)) {
      toast.error('That Instagram connection was not started here. Press Connect Instagram to try again.')
      return
    }
    void exchange.mutateAsync(code).catch(() => undefined)
  }, [navigate])

  const s = q.data
  if (!s?.entitled) return null
  const live = s.accounts.find((a) => a.is_connected)
  const found = s.accounts.filter((a) => !a.is_connected)

  async function onDisconnect() {
    const yes = await confirm({
      title: 'Disconnect Instagram?',
      description: 'New messages stop coming in. Leads and messages already here stay. Your Facebook lead ads are not touched.',
      confirmLabel: 'Disconnect',
      destructive: true,
    })
    if (yes) disconnect.mutate()
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <IconTile icon={Instagram} tone="rose" />
          <div className="min-w-[12rem] flex-1">
            <h3 className="font-semibold tracking-tight">Instagram messages</h3>
            <p className="text-sm text-muted-foreground">
              {live ? `@${live.username ?? live.ig_user_id}${live.page_name ? ` · ${live.page_name}` : ''}` : 'A message on your Instagram becomes a lead, and you answer it from the lead.'}
            </p>
          </div>
          {live && <StatusBadge tone="success">Connected</StatusBadge>}
          {canManage && live && (
            <Button size="sm" variant="outline" onClick={() => void onDisconnect()} disabled={disconnect.isPending}>
              <Unplug /> Disconnect
            </Button>
          )}
          {canManage && !live && s.connect_url && s.ready && (
            <Button onClick={() => window.location.assign(withOauthState(s.connect_url!, rememberOauthState()))} disabled={exchange.isPending}>
              <Instagram /> {exchange.isPending ? 'Connecting…' : 'Connect Instagram'}
            </Button>
          )}
        </div>
        {live?.last_error && (
          <p className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> The last answer did not go: {live.last_error}
          </p>
        )}
        {!s.ready && <p className="text-sm text-muted-foreground">Instagram connections are not set up on this server yet.</p>}
        {canManage && !live && found.length > 0 && (
          <div>
            <p className="text-sm font-medium">Pick your Instagram account</p>
            <ul className="mt-2 divide-y divide-border rounded-lg border border-primary/40 bg-primary/5">
              {found.map((a) => (
                <li key={a.ig_user_id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">@{a.username ?? a.ig_user_id}</span>
                    {a.page_name && <span className="text-muted-foreground"> · {a.page_name}</span>}
                  </span>
                  <Button size="sm" onClick={() => connect.mutate(a.ig_user_id)} disabled={connect.isPending}>
                    Connect
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
