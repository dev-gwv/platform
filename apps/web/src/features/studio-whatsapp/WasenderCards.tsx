import { useState, type FormEvent } from 'react'
import { AlertTriangle, CheckCircle2, Copy, KeyRound, RefreshCw, Send } from 'lucide-react'
import { toast } from 'sonner'
import type { WhatsappStatus } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input, Label } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'
import { useConfirm } from '@/shared/ui/confirm'
import { useCheckWasender, useConnectWasender, useDisconnectWhatsapp, useSendFromNumber, useWasenderSettings } from './api'

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Paste the key; it is tried against Wasender before anything is saved. */
export function WasenderKeyForm({ replacing = false, onDone }: { replacing?: boolean; onDone?: () => void }) {
  const connect = useConnectWasender()
  const [key, setKey] = useState('')
  function onSubmit(e: FormEvent) {
    e.preventDefault()
    connect.mutate(
      { api_key: key.trim() },
      {
        onSuccess: () => {
          setKey('')
          onDone?.()
        },
      },
    )
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {!replacing && (
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
          <li>
            Sign in at{' '}
            <a href="https://wasenderapi.com" target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
              wasenderapi.com
            </a>{' '}
            and press <b>Create New Session</b>.
          </li>
          <li>
            Scan its QR code from your phone: WhatsApp → <b>Linked devices</b>.
          </li>
          <li>
            Copy that session's <b>API key</b> and paste it here.
          </li>
        </ol>
      )}
      <div>
        <Label htmlFor="wasender-key">{replacing ? 'New API key' : 'API key'}</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="wasender-key"
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            className={cn('flex-1', !key.trim() && 'border-dashed border-warning/70 bg-warning/10')}
          />
          <Button type="submit" disabled={!key.trim() || connect.isPending}>
            {connect.isPending ? 'Checking…' : replacing ? 'Save key' : 'Connect'}
          </Button>
        </div>
      </div>
      {!replacing && (
        <p className="text-xs text-muted-foreground">
          Wasender links your WhatsApp the way WhatsApp Web does. It is not WhatsApp's official service: WhatsApp can block a number that messages many
          strangers.
        </p>
      )}
    </form>
  )
}

export function WasenderConnected({ s, canManage }: { s: WhatsappStatus; canManage: boolean }) {
  const c = s.connection!
  const ok = c.status === 'connected'
  const check = useCheckWasender()
  const disconnect = useDisconnectWhatsapp()
  const test = useSendFromNumber()
  const confirm = useConfirm()
  const [changing, setChanging] = useState(false)

  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex items-start gap-3">
            {ok ? <CheckCircle2 className="size-6 shrink-0 text-emerald-600" /> : <AlertTriangle className="size-6 shrink-0 text-destructive" />}
            <div className="min-w-0 flex-1">
              <p className="font-medium">{c.display_phone ?? c.phone_number_id}</p>
              <p className="text-sm text-muted-foreground">
                {c.verified_name ? `${c.verified_name} · ` : ''}WasenderAPI · {ok ? `Connected ${when.format(new Date(c.connected_at))}` : 'Not sending'}
              </p>
              {c.last_error && <p className="mt-1 text-sm text-destructive">{c.last_error}</p>}
            </div>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {ok ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={test.isPending}
                  onClick={() =>
                    test.mutate(
                      { kind: 'test', text: 'Test from Studio AutoPilot: your WhatsApp number is connected.' },
                      {
                        onSuccess: () => toast.success('Sent. Look at the chat with your own number.'),
                        onError: (e) => toast.error(e.message),
                      },
                    )
                  }
                >
                  <Send /> {test.isPending ? 'Sending…' : 'Send a test to yourself'}
                </Button>
              ) : (
                <Button size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
                  <RefreshCw className={check.isPending ? 'animate-spin' : ''} /> Check again
                </Button>
              )}
              <Button variant="outline" size="sm" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
                <KeyRound /> Change key
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                disabled={disconnect.isPending}
                onClick={() =>
                  void confirm({
                    title: 'Disconnect WhatsApp?',
                    description: 'Follow-ups will wait in Send now again, and replies will stop coming in.',
                    confirmLabel: 'Disconnect',
                    destructive: true,
                  }).then((yes) => yes && disconnect.mutate())
                }
              >
                Disconnect
              </Button>
            </div>
          )}
          {changing && <WasenderKeyForm replacing onDone={() => setChanging(false)} />}
        </CardContent>
      </Card>
      {canManage && <Replies c={c} />}
    </>
  )
}

/** Wasender posts what comes in to this address; the lead it belongs to shows it. */
function Replies({ c }: { c: NonNullable<WhatsappStatus['connection']> }) {
  const save = useWasenderSettings()
  const [secret, setSecret] = useState('')
  const [editing, setEditing] = useState(false)
  const copy = () => void navigator.clipboard?.writeText(c.webhook_url).then(() => toast.success('Copied'))
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-4 text-sm">
        <div>
          <h3 className="text-base font-semibold tracking-tight">Replies on the lead</h3>
          <p className="mt-0.5 text-muted-foreground">
            In Wasender, open your session's <b>Webhook</b>, paste this address, and tick <b>messages.received</b> and <b>session.status</b>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded border border-border bg-muted px-2 py-2 text-xs">{c.webhook_url}</code>
          <Button variant="outline" size="sm" onClick={copy}>
            <Copy /> Copy
          </Button>
        </div>
        {c.has_app_secret && !editing ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-tone-green">
              <CheckCircle2 className="size-4" aria-hidden /> Webhook secret saved
            </span>
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Edit
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              save.mutate(
                { webhook_secret: secret.trim() },
                {
                  onSuccess: () => {
                    setSecret('')
                    setEditing(false)
                  },
                },
              )
            }}
          >
            <div className="flex-1">
              <Label htmlFor="wasender-secret">Webhook secret Wasender shows there</Label>
              <Input
                id="wasender-secret"
                type="password"
                autoComplete="off"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                className={cn(!secret.trim() && 'border-dashed border-warning/70 bg-warning/10')}
              />
            </div>
            <Button type="submit" variant="outline" disabled={!secret.trim() || save.isPending}>
              Save
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </form>
        )}
        <Switch
          checked={c.new_leads}
          disabled={save.isPending}
          onChange={(v) => save.mutate({ new_leads: v })}
          label="A new number becomes a new lead"
          description="Leave it off if family and friends write to this number too."
        />
      </CardContent>
    </Card>
  )
}
