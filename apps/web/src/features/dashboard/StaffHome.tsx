import { useMemo, useState } from 'react'
import { todayInIndia } from '@/shared/ui/days-left'
import { useDailyDone } from '@/features/tasks/routines'
import { Link } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowRight, Check, ClipboardList, HardDrive, Inbox, MapPin, Phone, Play, Reply, UserRoundCheck } from 'lucide-react'
import { PROFILE_FIELD_LABEL, z } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { cn } from '@/shared/ui/cn'
import { DeliverableTile, EventTile, IconTile } from '@/shared/ui/icon-tile'
import { useSlots } from '@/features/allocation/api'
import { SlotAnswer } from '@/features/allocation/SlotAnswer'
import { TodayAttendanceCard } from '@/features/attendance/TodayAttendanceCard'
import { useMyData } from '@/features/data/api'
import { optedOut } from '@/features/data/stage'
import { useMyProfile } from '@/features/profile/api'
import { profileLine } from './profile-line'
import { useMyDeliverables, useNotesHeard } from '@/features/projects/api'
import { VoiceNotePlayer } from '@/features/projects/VoiceNotePlayer'
import { useMyOpenTasks, useUpdateMyTaskStatus } from '@/features/tasks/api'
import { SubmitWorkDialog } from '@/features/work/SubmitWorkDialog'
import { HandoverDialog } from '@/features/data/HandoverDialog'
import { localDate } from '@/features/shoots/assign'
import { useFollowUpDone, useMyFollowUps } from './api'
import { useMyLeads } from '@/features/my-leads/api'
import { isClosed, leadState, myLeadsSentence } from '@/features/my-leads/my-leads'
import { myDay, openWorkLine, type TodayItem } from './today'

/**
 * Everything given to the signed-in person, worked out once: their day in
 * time order, the week after it, and how much else is open.
 */
function useMyDay() {
  const { session } = useAuth()
  const me = session?.user_id ?? null
  // Only their own bookings, from two months back (cards still owed) on --
  // a manager's call would otherwise fetch the whole studio's calendar.
  const [from] = useState(() => localDate(new Date(Date.now() - 60 * 86_400_000)))
  const slots = useSlots(me ? { user_id: me, from } : undefined)
  const tasks = useMyOpenTasks()
  const edits = useMyDeliverables()
  const calls = useMyFollowUps()
  const data = useMyData()

  return useMemo(() => {
    const now = new Date()
    const nowIso = now.toISOString()
    const handedIn = new Map((data.data ?? []).filter((r) => r.slot_id).map((r) => [r.slot_id!, r.data_status]))
    const mine = (slots.data ?? []).filter((s) => s.user_id === me)
    const owedCards = new Set(
      mine
        .filter((s) => s.status === 'booked' && !!s.shoot_id && s.end_at < nowIso && !optedOut(s) && (handedIn.get(s.id) ?? 'with_shooter') === 'with_shooter')
        .map((s) => s.id),
    )
    const day = myDay({
      me,
      slots: mine,
      tasks: tasks.data ?? [],
      edits: edits.data ?? [],
      calls: calls.data ?? [],
      owedCards,
      now,
    })
    const openTasks = (tasks.data ?? []).filter((t) => t.status !== 'completed' && t.status !== 'cancelled').length
    return {
      ...day,
      open: { tasks: openTasks, edits: (edits.data ?? []).length, handovers: owedCards.size },
      loading: slots.isLoading || tasks.isLoading,
    }
  }, [me, slots.data, slots.isLoading, tasks.data, tasks.isLoading, edits.data, calls.data, data.data])
}

/**
 * A team member's Home: today's attendance, then one list of what to do
 * today -- each line with its one action -- then the week ahead, one line on
 * everything else, and a quiet nudge if their profile is unfinished.
 * (It replaced fourteen cards: tiles, score, reminders and quick links.)
 */
export function StaffHome() {
  const day = useMyDay()
  const line = openWorkLine(day.open)
  return (
    <div className="flex flex-col gap-4">
      <TodayAttendanceCard />

      <Card>
        <CardContent className="p-4">
          <p className="mb-2 text-sm font-semibold">
            Today <span className="font-normal text-muted-foreground">· {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</span>
          </p>
          {day.loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : day.today.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing due today.</p>
          ) : (
            <ul className="divide-y divide-border">
              {day.today.map((i) => (
                <TodayRow key={`${i.kind}:${i.id}`} item={i} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {day.next.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <p className="mb-2 text-sm font-semibold">Coming up</p>
            <ul className="flex flex-col gap-2">
              {day.next.slice(0, 8).map((i) => (
                <li key={`${i.kind}:${i.id}`} className="flex items-center gap-2 text-sm">
                  <KindIcon item={i} size="sm" />
                  <span className="line-clamp-2 min-w-0 flex-1 break-words">{i.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{i.note}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {line && (
        <Link
          to="/my-work"
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm hover:bg-accent"
        >
          <ClipboardList className="size-4 text-muted-foreground" aria-hidden />
          <span className="flex-1">{line}</span>
          <span className="inline-flex items-center gap-1 font-medium text-primary">
            My work <ArrowRight className="size-4" aria-hidden />
          </span>
        </Link>
      )}

      <MyLeadsLine />

      <ProfileNudge />
    </div>
  )
}

/** The leads given to them (0282), one line that opens My leads; amber while one is late. */
function MyLeadsLine() {
  const q = useMyLeads()
  const leads = q.data ?? []
  const now = new Date()
  const open = leads.filter((l) => !isClosed(l))
  if (!open.length) return null
  const late = open.some((l) => leadState(l, now) === 'late')
  return (
    <Link
      to="/my-leads"
      className={cn(
        'flex items-center gap-2 rounded-lg border bg-card px-4 py-3 text-sm hover:bg-accent',
        late ? 'border-warning/60 bg-warning/5' : 'border-border',
      )}
    >
      <Inbox className="size-4 text-muted-foreground" aria-hidden />
      <span className="flex-1">{myLeadsSentence(leads, now)}</span>
      <span className="inline-flex items-center gap-1 font-medium text-primary">
        My leads <ArrowRight className="size-4" aria-hidden />
      </span>
    </Link>
  )
}

function KindIcon({ item, size = 'md' }: { item: TodayItem; size?: 'sm' | 'md' }) {
  if (item.kind === 'shoot') return <EventTile name={item.slot?.shoot_name ?? item.slot?.service_name} size={size} />
  if (item.kind === 'edit') return <DeliverableTile title={item.edit?.title} size={size} />
  if (item.kind === 'handover') return <IconTile icon={HardDrive} tone="amber" size={size} />
  if (item.kind === 'call') return <IconTile icon={Phone} tone="blue" size={size} />
  return <IconTile icon={ClipboardList} tone="violet" size={size} />
}

function TodayRow({ item }: { item: TodayItem }) {
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <KindIcon item={item} />
      {/* The words keep at least 7rem: with two buttons (Confirm · Can't make it) the
          buttons drop under the words instead of squeezing them one word a line. */}
      <div className="min-w-[7rem] flex-1">
        {/* Two lines, then cut: a long edit name was cut to nothing on a phone. */}
        <p className="line-clamp-2 break-words text-sm font-medium">{item.title}</p>
        <p className={cn('text-xs', item.late ? 'font-medium text-warning' : 'text-muted-foreground')}>
          {item.note}
          {item.kind === 'shoot' && item.slot?.location ? ` · ${item.slot.location}` : ''}
        </p>
      </div>
      <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
        <RowAction item={item} />
      </div>
    </li>
  )
}

function RowAction({ item }: { item: TodayItem }) {
  if (item.kind === 'shoot' && item.slot) {
    return (
      <>
        {/* Only a web link is ever a link (audit, 22 Dec), as on the project page. */}
        {item.slot.map_link && /^https?:\/\//i.test(item.slot.map_link) && (
          <Button asChild size="sm" variant="outline">
            <a href={item.slot.map_link} target="_blank" rel="noreferrer">
              <MapPin /> Venue
            </a>
          </Button>
        )}
        <SlotAnswer slot={item.slot} />
      </>
    )
  }
  if (item.kind === 'task' && item.task) return <TaskAction task={item.task} />
  if (item.kind === 'edit' && item.edit && item.heard === false) return <NoteAction edit={item.edit} />
  if (item.kind === 'edit' && item.edit) return <EditAction item={item} />
  if (item.kind === 'handover' && item.slot) return <HandoverAction slot={item.slot} />
  if (item.kind === 'call' && item.call) return <CallAction call={item.call} />
  return null
}

function TaskAction({ task }: { task: NonNullable<TodayItem['task']> }) {
  const move = useUpdateMyTaskStatus()
  const daily = useDailyDone()
  // A daily task needs no review: one tap and it is done for today.
  if (task.routine_id) {
    return (
      <Button size="sm" disabled={daily.isPending} onClick={() => daily.mutate({ id: task.id, done: true })}>
        <Check /> Done
      </Button>
    )
  }
  if (task.status === 'to_do') {
    return (
      <Button size="sm" disabled={move.isPending} onClick={() => move.mutate({ id: task.id, status: 'in_progress' })}>
        <Play /> Start
      </Button>
    )
  }
  return (
    <SubmitWorkDialog
      taskId={task.id}
      projectId={task.project_id}
      trigger={
        <Button size="sm" variant="outline">
          Submit
        </Button>
      }
    />
  )
}

function EditAction({ item }: { item: TodayItem }) {
  const qc = useQueryClient()
  const start = useMutation({
    mutationFn: (id: string) => callApi(`/projects/deliverables/${id}/start`, { method: 'POST', responseSchema: z.unknown() }),
    onSuccess: () => {
      toast.success('Started. Good luck!')
      void qc.invalidateQueries({ queryKey: ['projects', 'my-deliverables'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const d = item.edit!
  if (!d.started_at && !d.changes_requested) {
    return (
      <Button size="sm" disabled={start.isPending} onClick={() => start.mutate(d.id)}>
        <Play /> I&apos;ve started
      </Button>
    )
  }
  return (
    <Button asChild size="sm" variant="outline">
      <Link to="/my-work" search={{ d: d.id } as never}>
        Open
      </Link>
    </Button>
  )
}

/** Hand over the cards right here: the same box as My shoots, without going there. */
function HandoverAction({ slot }: { slot: NonNullable<TodayItem['slot']> }) {
  const [open, setOpen] = useState(false)
  const data = useMyData()
  const record = (data.data ?? []).find((r) => r.slot_id === slot.id)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <HardDrive /> Hand over
      </Button>
      {open && (
        <HandoverDialog
          slot={slot}
          shootName={slot.shoot_name ?? slot.service_name ?? 'Shoot'}
          record={record}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

/** A note waiting for the editor: play it (or read it) right here, and Reply on My work. */
function NoteAction({ edit }: { edit: NonNullable<TodayItem['edit']> }) {
  const heard = useNotesHeard()
  const n = edit.last_note!
  const markHeard = () => {
    if (!heard.isPending) heard.mutate(edit.id)
  }
  return (
    <>
      {n.kind === 'voice' && n.file_id ? (
        <VoiceNotePlayer fileId={n.file_id} seconds={n.duration_seconds} onPlay={markHeard} />
      ) : (
        <span className="max-w-[16rem] truncate rounded-full bg-muted px-3 py-1 text-xs" title={n.body ?? undefined}>
          “{n.body}”
        </span>
      )}
      <Button asChild size="sm">
        <Link to="/my-work" search={{ d: edit.id } as never}>
          <Reply /> Reply
        </Link>
      </Button>
    </>
  )
}

function CallAction({ call }: { call: NonNullable<TodayItem['call']> }) {
  const done = useFollowUpDone()
  return (
    <>
      {call.lead_phone && (
        <Button asChild size="sm" variant="outline">
          <a href={`tel:${call.lead_phone}`}>
            <Phone /> Call
          </a>
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={done.isPending} onClick={() => done.mutate(call.id)}>
        <Check /> Done
      </Button>
    </>
  )
}

const laterKey = (me: string | undefined) => `profile-nudge-later:${me ?? ''}`
// India's day, so "Later" lasts until India's tomorrow, wherever the device's clock is set.
const todayKey = () => todayInIndia()

/**
 * One line while the profile is unfinished. "Later" hides it until tomorrow;
 * it comes back each day until the profile is done, by design.
 */
function ProfileNudge() {
  const { session } = useAuth()
  const { data } = useMyProfile()
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(laterKey(session?.user_id)) === todayKey()
    } catch {
      return false
    }
  })
  if (!data || session?.is_owner || hidden || data.completeness.missing.length === 0) return null
  const line = profileLine(data.completeness.percent, data.completeness.missing.map((m) => PROFILE_FIELD_LABEL[m]))
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm">
      <UserRoundCheck className="size-4 text-warning" aria-hidden />
      <span className="min-w-0 flex-1">
        {line}
      </span>
      <Button asChild size="sm">
        <Link to="/profile">Finish it</Link>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          try {
            localStorage.setItem(laterKey(session?.user_id), todayKey())
          } catch {
            /* private window: it simply shows again */
          }
          setHidden(true)
        }}
      >
        Later
      </Button>
    </div>
  )
}

/**
 * For an owner, admin or manager who also shoots and edits: their own day in
 * one line above the studio's command centre. Nothing when there is nothing.
 */
export function YourDayStrip() {
  const day = useMyDay()
  if (day.loading || day.today.length === 0) return null
  const shoots = day.today.filter((i) => i.kind === 'shoot')
  const rest = day.today.length - shoots.length
  const bits = [
    ...shoots.slice(0, 2).map((i) => i.title),
    rest > 0 ? `${rest} more thing${rest === 1 ? '' : 's'} to do` : null,
  ].filter(Boolean)
  return (
    <Link
      to={shoots.length ? '/shoots/my' : '/my-work'}
      className="mt-4 flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm hover:bg-accent"
    >
      <span className="font-semibold">Your day</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">· {bits.join(' · ')}</span>
      <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
    </Link>
  )
}
