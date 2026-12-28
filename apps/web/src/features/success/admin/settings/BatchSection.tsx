import { useMemo, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Copy, Pencil, QrCode, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StOverview, StReminderState, StReminderSwitches, StReminderWords } from '@ipc/contracts'
import { phoneNorm } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { Input } from '@/shared/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { RowMenu } from '@/shared/ui/row-menu'
import { Segmented } from '@/shared/ui/segmented'
import { Select } from '@/shared/ui/select'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'
import { useCreateProgram, useUpdateProgram } from '../../api'
import { useNewKey, useStudents, type BatchPatch } from '../../api-graduation'
import { useReminders } from '../api-reminders'
import { CONNECT_LABEL, CONNECT_LINE, maySwitch, REMINDER_SWITCHES, remindersGroup, switchLines, WHATSAPP_SETTINGS, WHATSAPP_SETTINGS_WORDS } from '../remind-logic'
import { joinLink } from '../students-logic'
import { WordsDialog } from '../WordsDialog'
import { wordsLine } from '../words-logic'
import { Group, SectionFrame, useCarefulSave, useDraft } from './frame'
import { copyText, Field, JoinQr, need, sayError } from './kit'
import { draftKey, joinOffAsk, same, STATUSES, statusAsk, statusWords, zoomIdFromLink, zoomIdWords, zoomToSave, zoomWords } from './logic'

export type Program = { id: string; name: string; app_title: string }
const NEW = '__new__'

interface Form {
  name: string
  program: string
  program_name: string
  app_title: string
  status: StBatch['status']
  open_signin: boolean
  join_url: string
  zoom_id: string
  help_email: string
  help_whatsapp: string
  /** The reminders that go by themselves (0349). */
  reminders: StReminderSwitches
}

const emailOk = (v: string) => !v.trim() || /^\S+@\S+\.\S+$/.test(v.trim())
const linkOk = (v: string) => !v.trim() || /^https?:\/\/\S+$/i.test(v.trim())

/** The batch itself: its name and program, whether it is running, how students join, the weekly Zoom, and where a stuck student writes. */
export function BatchSection({ batch, programs, overview, fresh }: { batch: StBatch; programs: Program[]; overview: StOverview | null; fresh: boolean }) {
  const confirm = useConfirm()
  const careful = useCarefulSave(batch, fresh)
  const makeProgram = useCreateProgram()
  const saveProgram = useUpdateProgram()
  const newKey = useNewKey()
  const students = useStudents(batch.id).data
  // Null on an older server (the website is updated first): the group is not drawn and `reminders` is not sent.
  const reminders = useReminders(batch.id).data ?? null
  const own = programs.find((p) => p.id === batch.program_id)
  const server = useMemo<Form>(
    () => ({
      name: batch.name,
      program: batch.program_id,
      program_name: own?.name ?? batch.program_name,
      app_title: own?.app_title ?? batch.app_title,
      status: batch.status,
      open_signin: batch.open_signin,
      join_url: batch.join_url ?? '',
      // Shown only when the link holds no ID of its own.
      zoom_id: batch.join_url && zoomIdFromLink(batch.join_url) ? '' : (batch.zoom_meeting_id ?? ''),
      help_email: batch.settings.help_email ?? '',
      help_whatsapp: batch.settings.help_whatsapp ?? '',
      reminders: { class: batch.reminders.class, assignment: batch.reminders.assignment, at_risk: batch.reminders.at_risk },
    }),
    [batch, own],
  )
  const { value: f, set, dirty, reset, kept } = useDraft(server, draftKey(batch.id, 'batch'))
  const put = <K extends keyof Form>(k: K, v: Form[K]) => set((p) => ({ ...p, [k]: v }))

  const linkId = zoomIdFromLink(f.join_url)
  const typedId = f.zoom_id.replace(/\D/g, '')
  const typedOk = !typedId || /^\d{9,12}$/.test(typedId)
  const zoom = zoomToSave(f.join_url, f.zoom_id)
  const zoomSays = zoomWords(overview?.zoom.configured ?? false, !!zoom.zoom_meeting_id)
  const whatsapp = f.help_whatsapp.trim() ? phoneNorm(f.help_whatsapp) : ''
  const link = joinLink(window.location.origin, batch.join_code)
  const title = `${batch.program_name} · ${batch.name}`
  const valid =
    !!f.name.trim() && !!f.program_name.trim() && !!f.app_title.trim() && emailOk(f.help_email) && whatsapp !== null && linkOk(f.join_url) && typedOk

  async function save() {
    let programId = f.program
    try {
      if (f.program === NEW) {
        programId = (await makeProgram.mutateAsync({ name: f.program_name.trim(), app_title: f.app_title.trim() })).id
        // It has an id now: point the form at it, so a second Save does not make it again.
        put('program', programId)
      } else {
        const p = programs.find((x) => x.id === f.program)
        if (p && (p.name !== f.program_name.trim() || p.app_title !== f.app_title.trim())) await saveProgram.mutateAsync({ id: p.id, name: f.program_name.trim(), app_title: f.app_title.trim() })
      }
    } catch (e) {
      toast.error(sayError(e, 'We could not save the program.'))
      return
    }
    // Only what changed goes, so a name fix never asks about certificates.
    const patch: BatchPatch = {}
    if (f.name.trim() !== batch.name) patch.name = f.name.trim()
    if (programId !== batch.program_id) patch.program_id = programId
    if (f.status !== batch.status) patch.status = f.status
    if (f.open_signin !== batch.open_signin) patch.open_signin = f.open_signin
    if (zoom.join_url !== batch.join_url || zoom.zoom_meeting_id !== batch.zoom_meeting_id) Object.assign(patch, zoom)
    const email = f.help_email.trim().toLowerCase() || null
    if (email !== batch.settings.help_email || (whatsapp || null) !== batch.settings.help_whatsapp)
      patch.settings = { ...batch.settings, help_email: email, help_whatsapp: whatsapp || null }
    // Only to a server that has reminders, for a studio whose number is a Wasender one: an older server would drop it and say "saved".
    if (maySwitch(reminders) && !same(f.reminders, server.reminders)) patch.reminders = f.reminders
    if (!Object.keys(patch).length) {
      toast.success('Batch saved.')
      reset()
      return
    }
    const unpaidSelf = (students ?? []).filter((m) => !m.removed_at && m.source === 'self' && !m.paid).length
    const saved = await careful.save(patch, {
      done: 'Batch saved.',
      asks: [statusAsk(batch.status, f.status, batch.name, overview?.students ?? batch.members), batch.open_signin && !f.open_signin ? joinOffAsk(unpaidSelf) : null],
    })
    if (saved) reset()
  }

  async function newLink() {
    const ok = await confirm({
      title: 'Make a new join link?',
      description: 'The old link and QR stop working for new students. Students already in the batch are not affected.',
      confirmLabel: 'Make a new link',
    })
    if (!ok) return
    newKey.mutate(
      { batchId: batch.id, which: 'join' },
      {
        onSuccess: () => toast.success('New join link made. Send it to your students.'),
        onError: (e) => toast.error(sayError(e, 'We could not make a new link.')),
      },
    )
  }

  return (
    <SectionFrame title="Batch" dirty={dirty} kept={kept} busy={careful.busy || makeProgram.isPending || saveProgram.isPending} canSave={valid} onSave={() => void save()}>
      <Group title="Name and program">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Batch name">
            <Input value={f.name} maxLength={120} onChange={(e) => put('name', e.target.value)} className={need(!!f.name.trim())} />
          </Field>
          <Field label="Program">
            <Select
              value={f.program}
              onChange={(e) => {
                const p = programs.find((x) => x.id === e.target.value)
                set((prev) => ({ ...prev, program: e.target.value, program_name: p?.name ?? '', app_title: p?.app_title ?? prev.app_title }))
              }}
            >
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value={NEW}>+ Add a new program</option>
            </Select>
          </Field>
          <Field label="Program name">
            <Input value={f.program_name} maxLength={120} onChange={(e) => put('program_name', e.target.value)} className={need(!!f.program_name.trim())} />
          </Field>
          <Field label="Title of the student app">
            <Input value={f.app_title} maxLength={60} onChange={(e) => put('app_title', e.target.value)} className={need(!!f.app_title.trim())} />
          </Field>
        </div>
      </Group>

      <Group title="Status">
        <Segmented label="Batch status" value={f.status} onChange={(status) => put('status', status)} options={STATUSES.map((x) => ({ value: x.value, label: x.label }))} className="w-fit" />
        <p className="text-sm">{statusWords(f.status)}</p>
      </Group>

      <Group title="Joining">
        <div className="rounded-xl border border-border bg-card px-3 py-2.5">
          <Switch
            checked={f.open_signin}
            onChange={(next) => put('open_signin', next)}
            label="New students can join by themselves"
            description={f.open_signin ? 'Anyone with the join link types their name and is in.' : 'Only students on your list can sign in.'}
          />
        </div>
        {fresh && (
          <div className="flex flex-wrap items-center gap-2">
            <Input readOnly value={link} aria-label="Join link" onFocus={(e) => e.target.select()} className="min-w-0 flex-1 basis-56 bg-muted/40 text-sm" />
            <Button variant="outline" onClick={() => void copyText(link, 'Join link copied. Send it to your students.')}>
              <Copy aria-hidden /> Copy
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline">
                  <QrCode aria-hidden /> QR
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-60">
                <JoinQr link={link} title={title} />
              </PopoverContent>
            </Popover>
            <RowMenu label="More for the join link" variant="outline" className="h-9" items={[{ label: 'New link', icon: <RefreshCw aria-hidden />, disabled: newKey.isPending, onSelect: () => void newLink() }]} />
          </div>
        )}
      </Group>

      {fresh && (
        <Group title="Weekly Zoom">
          <Field label="Paste the Zoom join link">
            <Input
              value={f.join_url}
              inputMode="url"
              placeholder="https://zoom.us/j/…"
              onChange={(e) => put('join_url', e.target.value)}
              aria-invalid={!linkOk(f.join_url)}
              className={need(!!f.join_url.trim() && linkOk(f.join_url))}
            />
          </Field>
          {linkId ? (
            <p className="flex items-center gap-1.5 text-sm text-tone-green">
              <Check className="size-4" aria-hidden /> Meeting ID {zoomIdWords(linkId)}
            </p>
          ) : (
            // Asked only when the link holds no ID of its own (or an ID was typed before there was a link).
            ((f.join_url.trim() && linkOk(f.join_url)) || !!typedId) && (
              <Field label="Zoom meeting ID" hint="This link does not carry it. It is the 9 to 12 digits Zoom shows for the meeting.">
                <Input value={f.zoom_id} inputMode="numeric" placeholder="812 3456 7890" onChange={(e) => put('zoom_id', e.target.value)} aria-invalid={!typedOk} className={cn('sm:max-w-xs', need(!!typedId && typedOk))} />
              </Field>
            )
          )}
          <p className={cn('text-sm', zoomSays.tone === 'green' ? 'text-foreground' : 'text-muted-foreground')}>{zoomSays.words}</p>
        </Group>
      )}

      <Group title="Where a stuck student writes">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Help email">
            <Input type="email" value={f.help_email} placeholder="help@yourstudio.in" onChange={(e) => put('help_email', e.target.value)} aria-invalid={!emailOk(f.help_email)} />
          </Field>
          {fresh && (
            <Field label="Help WhatsApp number">
              <Input inputMode="tel" value={f.help_whatsapp} placeholder="98765 43210" onChange={(e) => put('help_whatsapp', e.target.value)} aria-invalid={whatsapp === null} />
            </Field>
          )}
        </div>
      </Group>

      <RemindersGroup state={reminders} value={f.reminders} saved={batch.reminders} onChange={(next) => put('reminders', next)} words={batch.reminder_words ? <WordsRow batch={batch} words={batch.reminder_words} /> : null} />
    </SectionFrame>
  )
}

/**
 * WhatsApp reminders that go by themselves (0349): three switches, off until
 * the studio turns one on, saved with the section. Not drawn on an older
 * server, for Meta's official number or a plan that has ended; with no
 * number yet, one line and the way to connect one.
 */
export function RemindersGroup({
  state,
  value,
  saved,
  onChange,
  words = null,
}: {
  state: StReminderState | null
  value: StReminderSwitches
  saved: StReminderSwitches
  onChange: (next: StReminderSwitches) => void
  /** What the messages say (0352): there for every studio, because the by-hand WhatsApp buttons say it too. */
  words?: ReactNode
}) {
  const shows = remindersGroup(state)
  if (!state || shows === 'none') return words ? <Group title="WhatsApp reminders">{words}</Group> : null
  if (shows === 'connect') {
    return (
      <Group title="WhatsApp reminders">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 basis-56 text-sm">{CONNECT_LINE}</p>
          <Button asChild>
            <Link to={WHATSAPP_SETTINGS}>{CONNECT_LABEL}</Link>
          </Button>
        </div>
        {words}
      </Group>
    )
  }
  return (
    <Group title="WhatsApp reminders">
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        {REMINDER_SWITCHES.map((x) => (
          <div key={x.key} className="px-3 py-2.5">
            <Switch checked={value[x.key]} onChange={(next) => onChange({ ...value, [x.key]: next })} label={x.label} />
          </div>
        ))}
      </div>
      {switchLines(state, saved).map((line) => (
        <p key={line.text} className={cn('text-sm', line.tone === 'red' ? 'font-medium text-tone-rose' : 'text-muted-foreground')}>
          {line.text}
          {line.toNumber && (
            <>
              {' '}
              <Link to={WHATSAPP_SETTINGS} className="underline underline-offset-4">
                {WHATSAPP_SETTINGS_WORDS}
              </Link>
            </>
          )}
        </p>
      ))}
      {words}
    </Group>
  )
}

/** What the reminders say, and the way to change it. */
function WordsRow({ batch, words }: { batch: StBatch; words: StReminderWords }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-3 py-2.5">
      <p className="min-w-0 flex-1 basis-40 text-sm">
        <span className="font-medium">Words</span> <span className="text-muted-foreground">{wordsLine(words)}</span>
      </p>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Pencil aria-hidden /> Edit the words
      </Button>
      <WordsDialog batch={batch} words={words} open={open} onClose={() => setOpen(false)} />
    </div>
  )
}
