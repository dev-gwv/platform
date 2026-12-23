import { useState, type ReactNode } from 'react'
import { Check, Copy, Loader2, Plug, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { CreatedApiKey, StudioApiKey } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { cn } from '@/shared/ui/cn'
import { useConfirm } from '@/shared/ui/confirm'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { StatusBadge } from '@/shared/ui/status-badge'
import { useApiKeys, useMakeKey, useRemoveKey } from './api'

const said = (e: unknown, or: string) => (e instanceof ApiError ? e.message : or)
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

/** Keys that let a studio's own ChatGPT or Claude look at its studio. */
export function ApiKeysCard() {
  const q = useApiKeys()
  const [making, setMaking] = useState(false)
  const remove = useRemoveKey()
  const confirm = useConfirm()
  async function drop(k: StudioApiKey) {
    if (!(await confirm({ title: `Remove “${k.name}”?`, description: 'Whatever uses it stops working at once.', confirmLabel: 'Remove', destructive: true }))) return
    remove.mutate(k.id, { onSuccess: () => toast.success('Removed'), onError: (e) => toast.error(said(e, 'We could not remove it.')) })
  }
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-200">
            <Plug className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 basis-56">
            <h2 className="font-semibold">Use your studio inside ChatGPT or Claude</h2>
            <p className="text-sm text-muted-foreground">Make a Studio AutoPilot key, add it there once, and ask about your projects from their app.</p>
          </div>
          <Button onClick={() => setMaking(true)}>
            <Plus aria-hidden /> New key
          </Button>
        </div>
        {q.isLoading ? (
          <SkeletonList rows={2} />
        ) : !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : q.data.length === 0 ? null : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {q.data.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {k.name} <StatusBadge tone={k.can_act ? 'warning' : 'neutral'}>{k.can_act ? 'Can make changes' : 'Can only look'}</StatusBadge>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Ends {k.key_hint} · by {k.made_by}, {day(k.created_at)} · {k.last_used_at ? `last used ${day(k.last_used_at)}` : 'not used yet'}
                  </p>
                </div>
                <Button variant="outline" size="icon" onClick={() => void drop(k)} aria-label={`Remove ${k.name}`} className="hover:border-destructive hover:text-destructive">
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {making && <NewKey onClose={() => setMaking(false)} />}
    </Card>
  )
}

function NewKey({ onClose }: { onClose: () => void }) {
  const make = useMakeKey()
  const confirm = useConfirm()
  const [name, setName] = useState('')
  const [act, setAct] = useState(false)
  const [made, setMade] = useState<CreatedApiKey | null>(null)
  async function close() {
    if (made && !(await confirm({ title: 'Have you added the key?', description: 'It is shown only this once. You can always make a new one.', confirmLabel: 'Yes, close', cancelLabel: 'Not yet' }))) return
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) void close() }}>
      <DialogContent title={made ? 'Add it to your AI' : 'New key'} className="sm:max-w-xl">
        {made ? (
          <Steps made={made} onDone={() => void close()} />
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (name.trim()) make.mutate({ name: name.trim(), can_act: act }, { onSuccess: setMade, onError: (x) => toast.error(said(x, 'We could not make the key.')) })
            }}
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor="key-name" className="text-sm font-medium">
                Where will you use it?
              </label>
              <Input id="key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Claude on my phone" className={cn(name.trim() ? 'border-success/60' : 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/20')} />
              <div className="flex flex-wrap gap-2">
                {['Claude', 'ChatGPT'].map((n) => (
                  <Button key={n} type="button" size="sm" variant="outline" onClick={() => setName(n)}>
                    {n}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What it may do">
              <Choice on={!act} onClick={() => setAct(false)} title="Only look" line="Answers questions. Changes nothing." />
              <Choice on={act} onClick={() => setAct(true)} title="Look and make changes" line="Can also give work, change due dates and add tasks. Never money, never a client." />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim() || make.isPending}>
                {make.isPending && <Loader2 className="animate-spin" aria-hidden />} Make key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Choice({ on, onClick, title, line }: { on: boolean; onClick: () => void; title: string; line: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={cn('rounded-xl border p-3 text-left transition-colors', on ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border bg-card hover:border-primary/50')}>
      <span className="block text-sm font-semibold">{title}</span>
      <span className="block text-sm text-muted-foreground">{line}</span>
    </button>
  )
}

const APPS = [
  { value: 'claude', label: 'Claude' },
  { value: 'chatgpt', label: 'ChatGPT' },
  { value: 'gpt', label: 'Custom GPT' },
  { value: 'other', label: 'Other' },
] as const

/** What to press in each app, with the one thing to paste. Their menus change names; the words here are the ones to look for. */
function Steps({ made, onDone }: { made: CreatedApiKey; onDone: () => void }) {
  const [app, setApp] = useState<string>(/gpt/i.test(made.row.name) ? 'chatgpt' : 'claude')
  return (
    <div className="flex flex-col gap-4">
      <Segmented value={app} onChange={setApp} options={[...APPS]} label="Which app" />
      {app === 'claude' && (
        <>
          <CopyBox label="Your private address" text={made.private_url} />
          <Numbered>
            <>In Claude, open Settings → Connectors → Add custom connector.</>
            <>Name it Studio AutoPilot and paste the address.</>
            <>Where it asks how to sign in, pick <b>No sign-in</b>, then Add.</>
            <>In a chat, turn Studio AutoPilot on and ask: “What needs me in my studio today?”</>
          </Numbered>
        </>
      )}
      {app === 'chatgpt' && (
        <>
          <CopyBox label="Your private address" text={made.private_url} />
          <Numbered>
            <>In ChatGPT on a computer, open Settings → Apps (or Connectors) → Advanced and turn on Developer mode.</>
            <>Press Create, name it Studio AutoPilot and paste the address as the server URL.</>
            <>For Authentication pick <b>No authentication</b>, then Create.</>
            <>In a new chat, add Studio AutoPilot from the + menu and ask about your studio.</>
          </Numbered>
          <p className="text-sm text-muted-foreground">On some ChatGPT plans it can only look, whatever the key allows.</p>
        </>
      )}
      {app === 'gpt' && (
        <>
          <CopyBox label="Import from this address" text={made.openapi_url} />
          <CopyBox label="API key" text={made.key} />
          <Numbered>
            <>In ChatGPT, make a GPT → Configure → Create new action → Import from URL, and paste the first one.</>
            <>For Authentication pick API key → Bearer, and paste the key.</>
            <>Save it for <b>Only me</b>.</>
          </Numbered>
        </>
      )}
      {app === 'other' && (
        <>
          <CopyBox label="MCP server address" text={made.mcp_url} />
          <CopyBox label="API key (send as Authorization: Bearer)" text={made.key} />
        </>
      )}
      <p className="rounded-lg border border-warning/50 bg-amber-50/70 px-3 py-2 text-sm dark:bg-amber-950/20">Treat this like a password: whoever has it sees your studio as you do. It is shown only this once.</p>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </div>
  )
}

const Numbered = ({ children }: { children: ReactNode[] }) => (
  <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm marker:font-semibold">
    {children.map((c, i) => (
      <li key={i} className="pl-1">
        {c}
      </li>
    ))}
  </ol>
)

function CopyBox({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setDone(true)
      setTimeout(() => setDone(false), 2000)
    } catch {
      toast.error('Press and hold the text to copy it.')
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 select-all break-all rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-xs">{text}</code>
        <Button type="button" variant={done ? 'success' : 'default'} onClick={() => void copy()}>
          {done ? <Check aria-hidden /> : <Copy aria-hidden />} {done ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  )
}
