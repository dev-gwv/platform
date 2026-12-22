import { Link } from '@tanstack/react-router'
import { Facebook, X } from 'lucide-react'
import type { FbStatusResponse } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { IconTile } from '@/shared/ui/icon-tile'
import { useAccess } from '@/shared/auth/useAccess'
import { useHints, useSetHint } from '@/features/team/hints-api'
import { rememberOauthState, withOauthState } from './oauth-state'
import { useMetaConnectUrl, useMetaStatus } from './api'

/**
 * What Home says about Facebook: connect it, pick the page (Facebook was
 * linked but no page was switched on, so no lead arrives), or nothing -- the
 * leads are coming, or this server cannot connect yet.
 */
export function facebookStep(status: Pick<FbStatusResponse, 'ready' | 'page_count' | 'webhook_subscribed_count'> | undefined, connectUrl: string | null | undefined): 'connect' | 'pick' | null {
  if (!status || !status.ready || status.webhook_subscribed_count > 0) return null
  if (status.page_count > 0) return 'pick'
  return connectUrl ? 'connect' : null
}

/**
 * "Get your Facebook leads here" on Home and Leads (owner, 22 Dec: "a very clear option
 * on the user's dashboard to connect with Meta ... that option is not
 * there"). It starts the same Connect with Facebook as Lead sources, which is
 * where Facebook sends the browser back to pick the page. Lead ads only:
 * WhatsApp and Instagram messages wait for Meta's approval.
 */
export function ConnectFacebookCard({ on = 'home' }: { on?: 'home' | 'leads' }) {
  const canEdit = useAccess().hasAction('crm', 'edit')
  return canEdit ? <ConnectCard hint={on === 'home' ? 'facebook_connect' : 'facebook_connect_leads'} /> : null
}

function ConnectCard({ hint }: { hint: 'facebook_connect' | 'facebook_connect_leads' }) {
  const status = useMetaStatus()
  const url = useMetaConnectUrl().data?.connect_url ?? null
  const hints = useHints()
  const setHint = useSetHint()
  const step = facebookStep(status.data, url)
  if (!step || !hints.data || hints.data[hint]?.closed) return null
  return (
    <Card className="mt-4 border-tone-blue/40 bg-tone-blue-soft/40">
      <CardContent className="flex flex-wrap items-center gap-3 p-4">
        <IconTile icon={Facebook} tone="blue" />
        <div className="min-w-[12rem] flex-1">
          <p className="font-semibold">{step === 'connect' ? 'Get your Facebook leads here' : 'One step left: pick your Facebook page'}</p>
          <p className="text-sm text-muted-foreground">
            {step === 'connect' ? 'Connect once. Every lead from your Facebook and Instagram ad forms lands in Leads by itself.' : 'Facebook is linked, but no page is switched on, so leads are not coming in yet.'}
          </p>
        </div>
        {step === 'connect' ? (
          <Button onClick={() => window.location.assign(withOauthState(url!, rememberOauthState()))}>
            <Facebook /> Connect with Facebook
          </Button>
        ) : (
          <Button asChild>
            <Link to="/lead-sources">
              <Facebook /> Pick your page
            </Link>
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          aria-label="Not now"
          title="Not now. It stays under Lead sources."
          onClick={() => setHint.mutate({ key: hint, value: { shown: hints.data?.[hint]?.shown ?? 1, closed: true } })}
        >
          <X />
        </Button>
      </CardContent>
    </Card>
  )
}
