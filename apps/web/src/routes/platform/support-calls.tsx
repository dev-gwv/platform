import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import qrcode from 'qrcode-generator'
import { Headphones, Plus, RefreshCw, Send, Unlink, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  normalizePhoneForWhatsApp,
  supportBotGroup,
  supportWhatsappOverview,
  type SupportCalendar,
  type SupportCallMessageRow,
  type SupportWhatsappOverview,
  type SupportWhatsappSettings,
  z,
} from '@ipc/contracts'
import { PlatformPage } from '@/shared/layout/PlatformPage'
import { PageHeader } from '@/shared/layout/page-header'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { StatusBadge } from '@/shared/ui/status-badge'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { TicketsCard } from '@/features/support/TicketsCard'
import { SheetCard } from '@/features/support/SheetCard'

/**
 * Platform -> Support calls (0280): who booked a support call and the WhatsApp
 * messages it sent. Platform admins only -- PlatformPage here, and the API's
 * requirePlatformAdmin again. Studios never see it.
 */
export function PlatformSupportCallsPage() {
  return (
    <PlatformPage>
      <SupportCalls />
    </PlatformPage>
  )
}

const KEY = ['platform', 'support-calls']
const ok = z.object({ ok: z.boolean() })

function SupportCalls() {
  const { session } = useAuth()
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => callApi('/platform/support-calls', { responseSchema: supportWhatsappOverview }),
    enabled: !!session,
    // Watch the link-up closely while a QR waits to be scanned.
    refetchInterval: (query) => (['qr', 'connecting'].includes(query.state.data?.bot.state ?? '') ? 4_000 : 30_000),
  })
  if (q.isLoading) return <SkeletonList rows={4} />
  if (q.isError || !q.data) return <ErrorState message="Couldn’t load support calls" onRetry={() => void q.refetch()} />
  return <Loaded data={q.data} />
}

function Loaded({ data }: { data: SupportWhatsappOverview }) {
  const qc = useQueryClient()
  const [s, setS] = useState<SupportWhatsappSettings>(data.settings)
  useEffect(() => {
    setS(data.settings)
  }, [data.settings])
  const changed = JSON.stringify(s) !== JSON.stringify(data.settings)
  const patch = (p: Partial<SupportWhatsappSettings>) => setS((v) => ({ ...v, ...p }))

  const save = useMutation({
    mutationFn: () => callApi('/platform/support-calls/settings', { method: 'PUT', body: s, responseSchema: ok }),
    onSuccess: () => {
      toast.success('Saved')
      void qc.invalidateQueries({ queryKey: KEY })
    },
  })
  const test = useMutation({
    mutationFn: (target: 'group' | 'team') => callApi('/platform/support-calls/test', { method: 'POST', body: { target }, responseSchema: ok }),
    onSuccess: () => {
      toast.success('Test queued. It shows under Messages in a few seconds.')
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: KEY }), 4_000)
    },
  })

  const summary = sentence(data, s)
  return (
    <>
      <PageHeader title="Support calls" description={summary} />
      <div className="flex flex-col gap-4">
        <TicketsCard />
        <CalendarsCard calendars={data.calendars} />
        <SheetCard />
        <ReadyCard ready={data.ready} />
        <BotCard data={data} s={s} patch={patch} onTest={() => test.mutate('group')} testing={test.isPending} />
        <OfficialCard s={s} patch={patch} ready={data.ready.official_api} onTest={() => test.mutate('team')} testing={test.isPending} />
        <LimitsCard s={s} patch={patch} />
        <div className="sticky bottom-0 z-10 -mx-1 flex items-center gap-2 bg-background/90 px-1 py-2 backdrop-blur">
          <Button disabled={!changed || save.isPending} onClick={() => save.mutate()} className={cn(changed && 'ipc-nudge')}>
            Save
          </Button>
          {changed && <span className="text-xs text-warning">Not saved yet</span>}
        </div>
        <BookingsCard bookings={data.bookings} />
        <MessagesCard messages={data.messages} />
      </div>
    </>
  )
}

function sentence(d: SupportWhatsappOverview, s: SupportWhatsappSettings): string {
  const group = s.bot_on && s.group_jid && d.bot.state === 'open' ? `posting in ${s.group_name ?? 'the group'}` : 'the group bot is not posting'
  const official = s.official_on ? 'confirmations and reminders on' : 'official messages off'
  const read = d.calendars.filter((c) => c.address)
  const ahead = read.reduce((n, c) => n + c.upcoming, 0)
  const from = read.length
    ? read.some((c) => c.error)
      ? 'a calendar could not be read'
      : `${ahead} calls ahead on ${read.length === 1 ? 'the calendar' : 'the calendars'}`
    : 'no calendar connected yet'
  return `${from[0]!.toUpperCase()}${from.slice(1)}; ${group}; ${official}.`
}

/**
 * Who takes support calls (0290): two people, each with their own Google
 * Calendar. The booking page is what Book a support call opens (a chooser
 * when both are set); the private iCal address is how bookings reach the
 * group (0283), read every five minutes.
 */
function CalendarsCard({ calendars }: { calendars: SupportCalendar[] }) {
  const qc = useQueryClient()
  const check = useMutation({
    mutationFn: () =>
      callApi('/platform/support-calls/calendar/check', {
        method: 'POST',
        responseSchema: z.object({ ok: z.boolean(), error: z.string().nullable(), booked: z.number(), moved: z.number(), cancelled: z.number() }),
      }),
    onSuccess: (r) => {
      if (r.error) toast.error(r.error)
      else toast.success(r.booked + r.moved + r.cancelled ? `${r.booked} new · ${r.moved} moved · ${r.cancelled} cancelled` : 'Nothing new on the calendars.')
      void qc.invalidateQueries({ queryKey: KEY })
    },
  })
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Google Calendars</h2>
          {calendars.some((c) => c.address) && (
            <Button size="sm" variant="outline" className="ml-auto" disabled={check.isPending} onClick={() => check.mutate()}>
              <RefreshCw /> Check now
            </Button>
          )}
        </div>
        {calendars.map((cal) => (
          <CalendarRow key={cal.slot} cal={cal} />
        ))}
      </CardContent>
    </Card>
  )
}

function CalendarRow({ cal }: { cal: SupportCalendar }) {
  const qc = useQueryClient()
  const [name, setName] = useState(cal.name ?? '')
  const [booking, setBooking] = useState(cal.booking_url ?? '')
  const [ical, setIcal] = useState('')
  const [editingIcal, setEditingIcal] = useState(!cal.address)
  useEffect(() => {
    setName(cal.name ?? '')
    setBooking(cal.booking_url ?? '')
    setEditingIcal(!cal.address)
  }, [cal.name, cal.booking_url, cal.address])
  const changed = name.trim() !== (cal.name ?? '') || booking.trim() !== (cal.booking_url ?? '') || !!ical.trim()
  const save = useMutation({
    mutationFn: (body: { name: string; booking_url: string; ical_url?: string | null }) =>
      callApi(`/platform/support-calls/calendars/${cal.slot}`, {
        method: 'PUT',
        body,
        responseSchema: z.object({ ok: z.boolean(), error: z.string().nullable() }),
      }),
    onSuccess: (r, body) => {
      if (r.error) toast.error(r.error)
      else if (body.ical_url) toast.success('Connected. Calls already on it were noted quietly; new ones will post.')
      else if (body.ical_url === null) toast.success('Calendar disconnected.')
      else toast.success('Saved')
      setIcal('')
      void qc.invalidateQueries({ queryKey: KEY })
      void qc.invalidateQueries({ queryKey: ['help'] })
    },
  })
  const send = (icalUrl?: string | null) =>
    save.mutate({ name: name.trim(), booking_url: booking.trim(), ...(icalUrl !== undefined ? { ical_url: icalUrl } : {}) })
  const checked = cal.checked_at
    ? new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }).format(new Date(cal.checked_at))
    : null
  const field = (v: string) => (v.trim() ? 'border-success/60' : 'border-warning bg-warning/5')
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{cal.name || `Person ${cal.slot}`}</h3>
        {cal.address && <StatusBadge tone={cal.error ? 'danger' : 'success'}>{cal.error ? 'Not reading' : 'Connected'}</StatusBadge>}
        {cal.address && !cal.error && (
          <span className="text-xs text-muted-foreground">
            {cal.upcoming} calls ahead{checked ? ` · read ${checked}` : ''}
          </span>
        )}
      </div>
      {cal.error && <p className="text-sm text-destructive">{cal.error}</p>}
      <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
        <label className="flex flex-col gap-1 text-xs font-medium">
          Name on the button
          <Input className={field(name)} placeholder={`e.g. Harsh`} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          Booking page (Google appointment schedule)
          <Input className={cn('font-mono text-xs', field(booking))} placeholder="https://calendar.app.google/…" value={booking} onChange={(e) => setBooking(e.target.value)} />
        </label>
      </div>
      {editingIcal ? (
        <label className="flex flex-col gap-1 text-xs font-medium">
          Secret address in iCal format
          <Input
            className={cn('font-mono text-xs', field(ical))}
            placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
            value={ical}
            onChange={(e) => setIcal(e.target.value)}
          />
        </label>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-md border border-success/60 px-2 py-1 font-mono text-xs">{cal.address}</span>
          <Button size="sm" variant="ghost" onClick={() => setEditingIcal(true)}>
            Change
          </Button>
          <Button size="sm" variant="ghost" className="hover:text-destructive" disabled={save.isPending} onClick={() => send(null)}>
            Disconnect
          </Button>
        </div>
      )}
      <div>
        <Button size="sm" disabled={!changed || save.isPending} className={cn(changed && 'ipc-nudge')} onClick={() => send(ical.trim() || undefined)}>
          Save
        </Button>
      </div>
    </div>
  )
}

function ReadyCard({ ready }: { ready: SupportWhatsappOverview['ready'] }) {
  const row = (ok: boolean, label: string, fix: string) => (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <StatusBadge tone={ok ? 'success' : 'warning'}>{ok ? 'Ready' : 'Missing'}</StatusBadge>
      <span>{label}</span>
      {!ok && <span className="text-xs text-muted-foreground">{fix}</span>}
    </li>
  )
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="font-semibold">On the server</h2>
        <ul className="flex flex-col gap-1.5">
          {row(ready.official_api, 'Official WhatsApp number', 'Set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN.')}
          {row(ready.bot_secret, 'Group bot', 'Set WA_BOT_SECRET in .env, then deploy.')}
        </ul>
      </CardContent>
    </Card>
  )
}

const BOT_WORDS: Record<string, { tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string }> = {
  open: { tone: 'success', text: 'Linked' },
  qr: { tone: 'warning', text: 'Waiting for the phone' },
  connecting: { tone: 'neutral', text: 'Connecting…' },
  logged_out: { tone: 'warning', text: 'Unlinked' },
  unreachable: { tone: 'danger', text: 'Not running' },
  off: { tone: 'neutral', text: 'Not set up' },
}

function BotCard({
  data,
  s,
  patch,
  onTest,
  testing,
}: {
  data: SupportWhatsappOverview
  s: SupportWhatsappSettings
  patch: (p: Partial<SupportWhatsappSettings>) => void
  onTest: () => void
  testing: boolean
}) {
  const qc = useQueryClient()
  const bot = data.bot
  const word = BOT_WORDS[bot.state] ?? BOT_WORDS.off!
  const [showGroups, setShowGroups] = useState(false)
  const groups = useQuery({
    queryKey: [...KEY, 'groups'],
    queryFn: () => callApi('/platform/support-calls/groups', { responseSchema: supportBotGroup.array() }),
    enabled: showGroups && bot.state === 'open',
  })
  const sample = useMutation({
    mutationFn: () => callApi('/platform/support-calls/sample', { method: 'POST', responseSchema: ok }),
    onSuccess: () => {
      toast.success('Sample booking made. Its group post shows under Messages in a few seconds.')
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: KEY }), 5_000)
    },
  })
  const unlink = useMutation({
    mutationFn: () => callApi('/platform/support-calls/bot/logout', { method: 'POST', responseSchema: ok }),
    onSuccess: () => {
      toast.success('Unlinked. A new QR appears in a moment.')
      void qc.invalidateQueries({ queryKey: KEY })
    },
  })

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Support group bot</h2>
          <StatusBadge tone={word.tone}>{word.text}</StatusBadge>
          {bot.state === 'open' && (
            <span className="text-xs text-muted-foreground">
              {bot.me ? `+${bot.me.slice(0, -4).replace(/\d/g, '•')}${bot.me.slice(-4)} · ` : ''}
              {bot.sent_last_hour} in the last hour · {bot.sent_today} today
            </span>
          )}
        </div>

        {bot.state === 'qr' && bot.qr && (
          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-warning/40 bg-warning/5 p-3">
            <Qr value={bot.qr} />
            <p className="max-w-sm text-sm">
              On the <b>spare phone</b>: WhatsApp → Settings → <b>Linked devices</b> → <b>Link a device</b>, and scan this. Never your business number.
            </p>
          </div>
        )}

        {bot.state === 'open' && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Posts in</span>
              <span className={cn('rounded-md border px-2 py-1', s.group_jid ? 'border-success/60' : 'border-dashed border-warning bg-warning/5 text-warning')}>
                {s.group_name ?? 'No group picked yet'}
              </span>
              <Button size="sm" variant="outline" onClick={() => setShowGroups((v) => !v)}>
                {showGroups ? 'Close' : s.group_jid ? 'Change group' : 'Pick the group'}
              </Button>
            </div>
            {showGroups && (
              <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2">
                {groups.isLoading && <SkeletonList rows={2} />}
                {groups.data?.length === 0 && <p className="p-2 text-sm text-muted-foreground">The bot is in no groups yet. Add the spare number to the support group first.</p>}
                {groups.data?.map((g) => (
                  <button
                    key={g.jid}
                    type="button"
                    onClick={() => {
                      patch({ group_jid: g.jid, group_name: g.name })
                      setShowGroups(false)
                    }}
                    className={cn('flex items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent', g.jid === s.group_jid && 'bg-success/10')}
                  >
                    <span>{g.name || 'Unnamed group'}</span>
                    <span className="text-xs text-muted-foreground">{g.size} people</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        <Switch
          checked={s.bot_on}
          onChange={(v) => patch({ bot_on: v })}
          label="Post support calls in the group"
          description="Off, or when the bot cannot post, the team numbers below get the official message instead."
        />
        <Switch
          checked={s.bot_dm_on}
          onChange={(v) => patch({ bot_dm_on: v })}
          label="Message the person who booked from this number"
          description="Two messages at most, no links: one when they book, and one 10 minutes into the call if the ticket has no note yet. Their chat is then ready on this WhatsApp. Needs the phone number asked on the booking page."
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={bot.state !== 'open' || !data.settings.group_jid || testing} onClick={onTest}>
            <Send /> Send a test to the group
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="A made-up booking through the whole path. Nobody is messaged personally."
            disabled={bot.state !== 'open' || !data.settings.group_jid || !data.settings.bot_on || sample.isPending}
            onClick={() => sample.mutate()}
          >
            <Headphones /> Try a sample booking
          </Button>
          {(bot.state === 'open' || bot.state === 'qr') && (
            <Button size="sm" variant="ghost" className="hover:text-destructive" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
              <Unlink /> Unlink the phone
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void qc.invalidateQueries({ queryKey: KEY })}>
            <RefreshCw /> Refresh
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function Qr({ value }: { value: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'L')
    qr.addData(value)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [value])
  // The generator's own SVG of the bot's QR: our data, not anyone's input.
  return <span role="img" aria-label="QR code to link the spare phone" className="inline-block size-48 bg-white" dangerouslySetInnerHTML={{ __html: svg }} />
}

function OfficialCard({
  s,
  patch,
  ready,
  onTest,
  testing,
}: {
  s: SupportWhatsappSettings
  patch: (p: Partial<SupportWhatsappSettings>) => void
  ready: boolean
  onTest: () => void
  testing: boolean
}) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const n = normalizePhoneForWhatsApp(draft)
    if (!/^\d{10,15}$/.test(n)) return toast.error('A number is 10 digits, or with the country code.')
    if (!s.team_numbers.includes(n)) patch({ team_numbers: [...s.team_numbers, n].slice(0, 10) })
    setDraft('')
  }
  const tpl = (key: 'tpl_booked' | 'tpl_reminder' | 'tpl_cancelled' | 'tpl_team' | 'tpl_followup' | 'tpl_missed', label: string) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input className="font-mono text-xs" value={s[key]} onChange={(e) => patch({ [key]: e.target.value.trim() })} />
    </label>
  )
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <h2 className="font-semibold">Official messages</h2>
        <Switch
          checked={s.official_on}
          onChange={(v) => patch({ official_on: v })}
          disabled={!ready}
          label="Send confirmations, reminders and team alerts"
          description="Only to people who ticked WhatsApp when booking, at most 6 messages a booking. Templates must be approved in Meta first."
        />
        <Switch
          checked={s.missed_on}
          onChange={(v) => patch({ missed_on: v })}
          disabled={!ready || !s.official_on}
          label="Send a new booking link when a call is missed"
          description="When you tap Missed on a ticket, they get your booking page on WhatsApp, and once more a day later unless they book again."
        />
        <Switch
          checked={s.chat_on}
          onChange={(v) => patch({ chat_on: v })}
          disabled={!ready}
          label="Let the assistant answer studios on WhatsApp"
          description="Messages to the official number become tickets. The assistant answers how-to questions and hands money, plans, bugs and anyone asking for a person to you in the group. Off: every message waits for you."
        />
        <div className="flex flex-col gap-2">
          <span className="text-sm">Support team numbers (when the group cannot be used)</span>
          <div className="flex flex-wrap gap-2">
            {s.team_numbers.map((n) => (
              <span key={n} className="inline-flex items-center gap-1 rounded-full border border-success/50 bg-success/10 px-2 py-0.5 text-xs">
                +{n}
                <button type="button" aria-label={`Remove ${n}`} className="hover:text-destructive" onClick={() => patch({ team_numbers: s.team_numbers.filter((x) => x !== n) })}>
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex max-w-sm gap-2">
            <Input
              placeholder="98765 43210"
              inputMode="tel"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && add()}
              className={cn(!s.team_numbers.length && 'border-warning bg-warning/5')}
            />
            <Button variant="outline" onClick={add} disabled={!draft.trim()}>
              <Plus /> Add
            </Button>
          </div>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Template names in Meta</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {tpl('tpl_booked', 'Booked or moved (to them)')}
            {tpl('tpl_reminder', 'Reminder an hour before')}
            {tpl('tpl_cancelled', 'Cancelled')}
            {tpl('tpl_team', 'Team alert')}
            {tpl('tpl_followup', 'Follow-up after a call')}
            {tpl('tpl_missed', 'Missed call: a new booking link')}
          </div>
        </details>
        <div>
          <Button size="sm" variant="outline" disabled={!ready || !s.official_on || !s.team_numbers.length || testing} onClick={onTest}>
            <Send /> Send a test to the first number
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function LimitsCard({ s, patch }: { s: SupportWhatsappSettings; patch: (p: Partial<SupportWhatsappSettings>) => void }) {
  const num = (key: 'hourly_cap' | 'daily_cap', label: string, max: number) => (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <Input
        className="w-24"
        inputMode="numeric"
        value={String(s[key])}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, ''))
          patch({ [key]: Math.max(1, Math.min(max, n || 1)) })
        }}
      />
    </label>
  )
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <h2 className="font-semibold">Limits</h2>
        <div className="flex flex-wrap gap-4">
          {num('hourly_cap', 'Group posts an hour', 60)}
          {num('daily_cap', 'Group posts a day', 300)}
        </div>
        <Switch checked={s.daily_summary} onChange={(v) => patch({ daily_summary: v })} label="Post the day's calls in the group at 9 am" description="Only on days with calls." />
      </CardContent>
    </Card>
  )
}

const BOOKING_TONE = { booked: 'success', rescheduled: 'info', cancelled: 'neutral' } as const
const istTime = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

function BookingsCard({ bookings }: { bookings: SupportWhatsappOverview['bookings'] }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <Headphones className="size-4 text-tone-teal" /> Latest bookings
        </h2>
        {bookings.length === 0 && <p className="text-sm text-muted-foreground">None yet. They appear here as calls are booked on the calendar.</p>}
        <ul className="flex flex-col divide-y divide-border">
          {bookings.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
              <StatusBadge tone={BOOKING_TONE[b.status]}>{b.status}</StatusBadge>
              <span className="font-medium">{b.name || 'Someone'}</span>
              {b.studio_name && <span className="text-muted-foreground">· {b.studio_name}</span>}
              <span className="text-muted-foreground">· {istTime(b.starts_at)}</span>
              {!b.whatsapp_ok && <span className="text-xs text-muted-foreground">· no WhatsApp asked</span>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

const MESSAGE_TONE: Record<SupportCallMessageRow['status'], 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = {
  sent: 'success',
  queued: 'info',
  sending: 'info',
  failed: 'danger',
  skipped: 'neutral',
}
const WHO = { booker: 'To them', team: 'To the team', group: 'Group' } as const

function MessagesCard({ messages }: { messages: SupportCallMessageRow[] }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="font-semibold">Messages</h2>
        {messages.length === 0 && <p className="text-sm text-muted-foreground">Nothing sent yet.</p>}
        <ul className="flex flex-col divide-y divide-border">
          {messages.map((m) => (
            <li key={m.id} className="flex flex-col gap-0.5 py-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={MESSAGE_TONE[m.status]}>{m.status === 'queued' && Date.parse(m.send_after) > Date.now() ? `due ${istTime(m.send_after)}` : m.status}</StatusBadge>
                <span className="text-muted-foreground">{WHO[m.audience]}</span>
                {m.to && <span className="text-muted-foreground">{m.to}</span>}
                <span>{m.what}</span>
                {m.sent_at && <span className="text-xs text-muted-foreground">· {istTime(m.sent_at)}</span>}
              </div>
              {m.last_error && <span className={cn('text-xs', m.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{m.last_error}</span>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
