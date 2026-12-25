import { useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Square } from 'lucide-react'
import { toast } from 'sonner'
import {
  crewMessage,
  crewSendResponse,
  crewWhatsappSetup,
  z,
  type CrewField,
  type CrewFieldKind,
  type ShootListItem,
  type TeamSlot,
} from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label, Textarea } from '@/shared/ui/input'
import { Select } from '@/shared/ui/select'
import { cn } from '@/shared/ui/cn'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'

/** What fills each {{n}} of the template, in the studio's words. */
const FIELD_WORDS: Record<CrewFieldKind, string> = {
  first_name: 'Their first name',
  name: 'Their full name',
  function: 'The function (Haldi)',
  date: 'The date',
  time: 'The start time',
  venue: 'The venue',
  map: 'The map link',
  project: 'The project',
  role: 'Their role',
  studio: 'Your studio’s name',
  text: 'Words I type',
}
const DEFAULT_ORDER: CrewFieldKind[] = ['first_name', 'function', 'date', 'time', 'venue', 'map', 'project', 'role']

const placeholders = (body: string | null) => {
  const n = new Set<number>()
  for (const m of (body ?? '').matchAll(/\{\{(\d+)\}\}/g)) n.add(Number(m[1]))
  return Math.max(0, ...n)
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

/** What a person will read, filled in for the first one on the list. */
export function crewPreview(
  body: string,
  fields: readonly CrewField[],
  person: { name: string | null; role: string | null },
  shoot: Pick<ShootListItem, 'name' | 'shoot_date' | 'start_at' | 'location' | 'project_name'>,
  studio: string,
): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => crewValue(fields[Number(n) - 1], person, shoot, studio) || '-')
}

type PreviewShoot = Pick<ShootListItem, 'name' | 'shoot_date' | 'start_at' | 'location' | 'project_name'>

function crewValue(f: CrewField | undefined, person: { name: string | null; role: string | null }, shoot: PreviewShoot, studio: string): string {
    switch (f?.kind) {
      case 'first_name':
        return (person.name ?? '').split(/\s+/)[0] ?? ''
      case 'name':
        return person.name ?? ''
      case 'function':
        return shoot.name
      case 'date':
        return shoot.shoot_date
          ? new Date(`${shoot.shoot_date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
          : ''
      case 'time':
        return shoot.start_at ? clock(shoot.start_at) : ''
      case 'venue':
      case 'map':
        return shoot.location ?? ''
      case 'project':
        return shoot.project_name ?? ''
      case 'role':
        return person.role ?? ''
      case 'studio':
        return studio
      case 'text':
        return f.text ?? ''
      default:
        return ''
    }
}

/** The details a studio's own message can carry (WasenderAPI, 0346), as chips. */
const OWN_WORDS: { kind: Exclude<CrewFieldKind, 'text' | 'name'>; label: string }[] = [
  { kind: 'first_name', label: 'First name' },
  { kind: 'function', label: 'Function' },
  { kind: 'date', label: 'Date' },
  { kind: 'time', label: 'Start time' },
  { kind: 'venue', label: 'Venue' },
  { kind: 'map', label: 'Map link' },
  { kind: 'role', label: 'Their role' },
  { kind: 'project', label: 'Project' },
  { kind: 'studio', label: 'Studio name' },
]
const FIRST_WORDS = 'Hi {{first_name}}, you are booked for {{function}} on {{date}} at {{time}}.\nVenue: {{venue}}\nYour role: {{role}}\n{{studio}}'

/** The studio's own words, filled in the way the server fills them. */
export function crewOwnPreview(text: string, person: { name: string | null; role: string | null }, shoot: PreviewShoot, studio: string): string {
  const known = new Set<string>([...OWN_WORDS.map((w) => w.kind), 'name'])
  return text
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (all, k: string) => (known.has(k) ? crewValue({ kind: k as CrewFieldKind }, person, shoot, studio) : all))
    .trim()
}

function useCrewSetup(open: boolean) {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['whatsapp', 'crew-setup'],
    queryFn: () => callApi('/whatsapp/crew/setup', { responseSchema: crewWhatsappSetup }),
    enabled: !!session && open,
    staleTime: 30_000,
  })
}

export function useCrewMessages(projectId: string | null) {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['whatsapp', 'crew', projectId],
    queryFn: () => callApi(`/whatsapp/crew?project_id=${projectId}`, { responseSchema: z.object({ items: crewMessage.array() }) }),
    enabled: !!session && !!projectId,
    // While messages are going out, follow them.
    refetchInterval: (q) => ((q.state.data?.items ?? []).some((m) => m.status === 'queued' || m.status === 'sending') ? 8_000 : false),
  })
}

/**
 * "Message the crew": one approved template -- or the studio's own words, on
 * WasenderAPI (0346) -- from its own WhatsApp number to everyone booked on this function, each with their own name and
 * the day's details, a pause apart (0339).
 */
export function CrewWhatsappDialog({
  shoot,
  slots,
  studioName,
  canChangeGap,
  onClose,
}: {
  shoot: Pick<ShootListItem, 'id' | 'project_id' | 'name' | 'shoot_date' | 'start_at' | 'location' | 'project_name'>
  slots: readonly Pick<TeamSlot, 'user_id' | 'user_name' | 'service_name'>[]
  studioName: string
  canChangeGap: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const setup = useCrewSetup(true)
  const sent = useCrewMessages(shoot.project_id)
  const people = useMemo(() => {
    const seen = new Map<string, { user_id: string; name: string | null; role: string | null }>()
    for (const s of slots) if (!seen.has(s.user_id)) seen.set(s.user_id, { user_id: s.user_id, name: s.user_name, role: s.service_name })
    return [...seen.values()]
  }, [slots])
  const [off, setOff] = useState<Set<string>>(new Set())
  const [pick, setPick] = useState('')
  const [fields, setFields] = useState<CrewField[]>([])
  const [gap, setGap] = useState<{ min: string; max: string } | null>(null)

  const own = setup.data?.provider === 'wasender'
  // What went last time, until the studio types something else.
  const [typed, setTyped] = useState<string | null>(null)
  const words = typed ?? setup.data?.text ?? FIRST_WORDS
  const wordsRef = useRef<HTMLTextAreaElement>(null)
  const insert = (kind: string) => {
    const el = wordsRef.current
    const at = el?.selectionStart ?? words.length
    const token = `{{${kind}}}`
    setTyped(words.slice(0, at) + token + words.slice(el?.selectionEnd ?? at))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    })
  }

  const templates = setup.data?.templates ?? []
  const template = templates.find((t) => `${t.name}|${t.language}` === pick) ?? null
  const slotsN = template ? Math.max(template.param_count, placeholders(template.body)) : 0
  const chosen = people.filter((p) => !off.has(p.user_id))

  const choose = (key: string) => {
    setPick(key)
    const t = templates.find((x) => `${x.name}|${x.language}` === key)
    const n = t ? Math.max(t.param_count, placeholders(t.body)) : 0
    setFields(Array.from({ length: n }, (_, i) => ({ kind: DEFAULT_ORDER[i] ?? 'text', text: null })))
  }

  const send = useMutation({
    mutationFn: () =>
      callApi('/whatsapp/crew/send', {
        method: 'POST',
        body: {
          shoot_id: shoot.id,
          user_ids: chosen.map((p) => p.user_id),
          ...(own ? { text: words } : { template_name: template!.name, language: template!.language, fields }),
        },
        responseSchema: crewSendResponse,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['whatsapp', 'crew'] })
      // The words just sent are the ones offered next time.
      void qc.invalidateQueries({ queryKey: ['whatsapp', 'crew-setup'] })
      const skipped = r.skipped.length ? ` ${r.skipped.map((s) => `${s.name} (${s.reason.toLowerCase()})`).join(', ')} left out.` : ''
      toast.success(`${r.queued} ${r.queued === 1 ? 'message' : 'messages'} lined up${r.last_at && r.queued > 1 ? `; the last goes about ${clock(r.last_at)}` : ''}.${skipped}`)
      onClose()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const saveGap = useMutation({
    mutationFn: (g: { min: number; max: number }) => callApi('/whatsapp/crew/gap', { method: 'PUT', body: g, responseSchema: z.unknown() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['whatsapp', 'crew-setup'] })
      setGap(null)
      toast.success('Pause saved')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const stop = useMutation({
    mutationFn: () => callApi('/whatsapp/crew/cancel', { method: 'POST', body: { project_id: shoot.project_id }, responseSchema: z.object({ stopped: z.number() }) }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['whatsapp', 'crew'] })
      toast.success(`${r.stopped} ${r.stopped === 1 ? 'message' : 'messages'} stopped`)
    },
  })

  const forThis = (sent.data?.items ?? []).filter((m) => m.shoot_id === shoot.id)
  const waiting = forThis.filter((m) => m.status === 'queued' || m.status === 'sending').length
  const done = forThis.filter((m) => m.status === 'sent').length
  const failed = forThis.filter((m) => m.status === 'failed')

  const s = setup.data
  const ready = !!s?.entitled && !!s.connected
  const preview = !chosen[0]
    ? null
    : own
      ? crewOwnPreview(words, chosen[0], shoot, studioName) || null
      : template?.body
        ? crewPreview(template.body, fields, chosen[0], shoot, studioName)
        : null
  const fieldsOk = fields.every((f) => f.kind !== 'text' || (f.text ?? '').trim())

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Message the crew of ${shoot.name}`} className="max-w-xl">
        {setup.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading your WhatsApp number…</p>
        ) : setup.isError ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p>We could not load your WhatsApp number.</p>
            <Button size="sm" variant="outline" onClick={() => void setup.refetch()}>
              Try again
            </Button>
          </div>
        ) : !ready ? (
          <div className="flex flex-col gap-2 text-sm">
            <p>
              {s?.entitled
                ? 'Messages go from your own WhatsApp number. Connect it first, then come back here.'
                : 'Your plan does not have this WhatsApp number any more.'}
            </p>
            <Link to="/settings/whatsapp" className="font-medium text-primary hover:underline">
              Settings → Messaging · WhatsApp →
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {(waiting > 0 || done > 0 || failed.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                <span className="flex-1">
                  {done} sent{waiting > 0 ? ` · ${waiting} on the way` : ''}
                  {failed.length > 0 ? ` · ${failed.length} did not go (${failed[0]!.person_name ?? 'someone'}: ${failed[0]!.error ?? 'refused'})` : ''}
                </span>
                {waiting > 0 && (
                  <Button size="sm" variant="outline" onClick={() => stop.mutate()} disabled={stop.isPending}>
                    <Square className="size-3.5" aria-hidden /> Stop the rest
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label>Who gets it · {chosen.length} of {people.length}</Label>
              <div className="flex flex-wrap gap-1.5">
                {people.map((p) => {
                  const on = !off.has(p.user_id)
                  return (
                    <button
                      key={p.user_id}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setOff((prev) => {
                          const next = new Set(prev)
                          if (on) next.add(p.user_id)
                          else next.delete(p.user_id)
                          return next
                        })
                      }
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs font-medium',
                        on ? 'border-tone-green/60 bg-tone-green-soft text-foreground' : 'border-dashed border-border bg-card text-muted-foreground',
                      )}
                    >
                      {p.name ?? 'Someone'}
                      {p.role ? ` · ${p.role}` : ''}
                    </button>
                  )
                })}
              </div>
            </div>

            {own && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="crew-words">Message</Label>
                <Textarea
                  id="crew-words"
                  ref={wordsRef}
                  value={words}
                  maxLength={3000}
                  onChange={(e) => setTyped(e.target.value)}
                  className={cn('min-h-32 text-sm', !words.trim() && 'border-dashed border-warning/70 bg-warning/10')}
                />
                <div className="flex flex-wrap gap-1">
                  {OWN_WORDS.map((w) => (
                    <button
                      key={w.kind}
                      type="button"
                      onClick={() => insert(w.kind)}
                      className="rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium hover:bg-muted"
                    >
                      + {w.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!own && <div className="flex flex-col gap-1.5">
              <Label htmlFor="crew-template">Message (your approved WhatsApp template)</Label>
              {templates.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No approved template yet. Make one in WhatsApp Manager, then press Sync in{' '}
                  <Link to="/settings/whatsapp" className="font-medium text-primary hover:underline">
                    Settings → WhatsApp
                  </Link>
                  .
                </p>
              ) : (
                <Select
                  id="crew-template"
                  value={pick}
                  onChange={(e) => choose(e.target.value)}
                  className={cn(!pick && 'border-dashed border-warning/70 bg-warning/10')}
                >
                  <option value="">Choose a template</option>
                  {templates.map((t) => (
                    <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
                      {t.name} ({t.language})
                    </option>
                  ))}
                </Select>
              )}
            </div>}

            {!own && template && slotsN > 0 && (
              <div className="flex flex-col gap-2">
                {fields.map((f, i) => (
                  <div key={i} className="grid grid-cols-[3rem_1fr] items-center gap-2 sm:grid-cols-[3rem_1fr_1fr]">
                    <span className="text-xs font-medium text-muted-foreground">{`{{${i + 1}}}`}</span>
                    <Select
                      aria-label={`What fills {{${i + 1}}}`}
                      value={f.kind}
                      onChange={(e) => setFields((prev) => prev.map((x, j) => (j === i ? { kind: e.target.value as CrewFieldKind, text: x.text } : x)))}
                    >
                      {(Object.keys(FIELD_WORDS) as CrewFieldKind[]).map((k) => (
                        <option key={k} value={k}>
                          {FIELD_WORDS[k]}
                        </option>
                      ))}
                    </Select>
                    {f.kind === 'text' && (
                      <Input
                        aria-label={`Words for {{${i + 1}}}`}
                        value={f.text ?? ''}
                        onChange={(e) => setFields((prev) => prev.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                        placeholder="Reach by 7 am"
                        className={cn('col-span-2 sm:col-span-1', !(f.text ?? '').trim() && 'border-dashed border-warning/70 bg-warning/10')}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}

            {preview && (
              <div className="rounded-lg border border-tone-green/40 bg-tone-green-soft/40 p-3 text-sm whitespace-pre-wrap">
                <p className="mb-1 text-xs font-semibold text-muted-foreground">{chosen[0]?.name ?? 'They'} will read</p>
                {preview}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {gap ? (
                <>
                  <span>One message every</span>
                  <Input aria-label="Shortest pause in seconds" inputMode="numeric" value={gap.min} onChange={(e) => setGap({ ...gap, min: e.target.value })} className="h-8 w-16" />
                  <span>to</span>
                  <Input aria-label="Longest pause in seconds" inputMode="numeric" value={gap.max} onChange={(e) => setGap({ ...gap, max: e.target.value })} className="h-8 w-16" />
                  <span>seconds</span>
                  <Button size="sm" variant="outline" disabled={saveGap.isPending} onClick={() => saveGap.mutate({ min: Number(gap.min) || 0, max: Number(gap.max) || 0 })}>
                    Save
                  </Button>
                </>
              ) : (
                <>
                  <span>
                    One message every {s!.gap.min}–{s!.gap.max} seconds from {s!.display_phone ?? 'your number'}, so WhatsApp never sees a burst.
                  </span>
                  {canChangeGap && (
                    <button type="button" className="font-medium text-primary hover:underline" onClick={() => setGap({ min: String(s!.gap.min), max: String(s!.gap.max) })}>
                      Change
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {ready && (
            <Button onClick={() => send.mutate()} disabled={(own ? !words.trim() : !template) || chosen.length === 0 || !fieldsOk || send.isPending}>
              <MessageCircle /> {send.isPending ? 'Lining up…' : `Send to ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
