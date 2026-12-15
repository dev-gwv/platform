import { Link } from '@tanstack/react-router'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  PlayCircle,
  BookOpen,
  Video,
  X,
} from 'lucide-react'
import type { StStudentAssignment, StStudentMission, StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { istDay, istTime, istWhen, minutesText } from '../format'
import { STATE_WORD } from './HomePage'
import { AiCheckCard, AssignmentCard } from './WorkCards'
import { PointsCard } from './PointsCard'
import { dueWords } from '../format'

const CHIP: Record<StStudentMission['state'], string> = {
  done: 'bg-tone-green-soft text-tone-green',
  left: 'bg-tone-amber-soft text-tone-amber',
  missed: 'bg-tone-rose-soft text-tone-rose',
  next: 'bg-tone-blue-soft text-tone-blue',
  later: 'bg-muted text-muted-foreground',
}

const ICON = { done: Check, left: Clock3, missed: X, next: Video, later: Video } as const

/** Every mission, in order (0324). */
export function StudentMissions({ s }: { s: StStudentState }) {
  const monthly = s.assignments.filter((a) => a.kind === 'monthly')
  const work = new Map(
    s.assignments.filter((a) => a.mission_number).map((a) => [a.mission_number!, a]),
  )
  return (
    <div className="space-y-4">
      <h1 className="flex h-[48px] items-center text-[24px] font-bold tracking-tight">Missions</h1>
      {monthly.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            This month
          </h2>
          {monthly.map((a) => (
            <Link
              key={a.id}
              to="/success/app/work/$id"
              params={{ id: a.id }}
              className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm"
            >
              <span
                className="flex size-[44px] shrink-0 items-center justify-center rounded-xl bg-tone-blue-soft text-tone-blue"
                aria-hidden
              >
                <CalendarDays className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-muted-foreground">Monthly assignment</span>
                <span className="block truncate text-[16px] font-semibold">{a.title}</span>
              </span>
              <WorkChip a={a} />
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ))}
          <h2 className="pt-1 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Weekly
          </h2>
        </section>
      )}
      <ol className="space-y-2.5">
        {s.missions.map((m) => {
          const Icon = ICON[m.state]
          return (
            <li key={m.number}>
              <Link
                to="/success/app/missions/$n"
                params={{ n: String(m.number) }}
                className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm"
              >
                <span
                  className={cn(
                    'flex size-[44px] shrink-0 items-center justify-center rounded-xl',
                    CHIP[m.state],
                  )}
                  aria-hidden
                >
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-muted-foreground">
                    Mission {m.number} · {m.live_at ? istWhen(m.live_at) : 'Time to be set'}
                  </span>
                  <span className="block truncate text-[16px] font-semibold">{m.title}</span>
                  {work.get(m.number) && <WorkLine a={work.get(m.number)!} />}
                </span>
                <span
                  className={cn(
                    'shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium',
                    CHIP[m.state],
                  )}
                >
                  {STATE_WORD[m.state]}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** One mission: the live session as Zoom saw the student, and its links. */
export function StudentMission({ s, n }: { s: StStudentState; n: number }) {
  const m = s.missions.find((x) => x.number === n)
  if (!m) {
    return (
      <div className="space-y-4 pt-4">
        <BackLink />
        <p className="text-base">There is no mission {n} in this batch.</p>
      </div>
    )
  }
  const a = m.attendance
  const work = s.assignments.find((x) => x.mission_number === m.number)
  const past = m.state === 'done' || m.state === 'left' || m.state === 'missed'
  return (
    <div className="space-y-4">
      <BackLink />
      <div className="flex flex-wrap gap-2">
        <span className="inline-flex h-[30px] items-center rounded-full bg-tone-blue-soft px-3 text-[14px] font-medium text-tone-blue">
          Mission {m.number}
          {m.live_at ? ` · ${istDay(m.live_at)}` : ''}
        </span>
        <span
          className={cn(
            'inline-flex h-[30px] items-center gap-1 rounded-full px-3 text-[14px] font-medium',
            CHIP[m.state],
          )}
        >
          {m.state === 'done' && <Check className="size-4" aria-hidden />}
          {STATE_WORD[m.state]}
        </span>
      </div>
      <h1 className="text-[26px] font-bold leading-tight tracking-tight">{m.title}</h1>

      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <h2 className="mb-2.5 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Live session
        </h2>
        {past ? (
          a ? (
            <>
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex h-[30px] items-center gap-1 rounded-full bg-tone-green-soft px-3 text-[14px] font-medium text-tone-green">
                  <Check className="size-4" aria-hidden /> Attended
                </span>
                {a.stayed ? (
                  <span className="inline-flex h-[30px] items-center rounded-full bg-tone-green-soft px-3 text-[14px] font-medium text-tone-green">
                    Stayed till the end
                  </span>
                ) : (
                  <span className="inline-flex h-[30px] items-center rounded-full bg-tone-amber-soft px-3 text-[14px] font-medium text-tone-amber">
                    Left early
                  </span>
                )}
              </div>
              <p className="mt-3 text-[15px] text-muted-foreground">
                Joined {istTime(a.joined_at)} · left {istTime(a.left_at)} · {minutesText(a.minutes)}
                {a.session_minutes ? ` of ${minutesText(a.session_minutes)}` : ''}
              </p>
              <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className={cn(
                    'h-full rounded-full',
                    a.stayed ? 'bg-tone-green' : 'bg-tone-amber',
                  )}
                  style={{
                    width: `${Math.min(100, a.session_minutes ? (a.minutes / a.session_minutes) * 100 : 100)}%`,
                  }}
                />
              </div>
              <p className="mt-3 text-[14px] text-muted-foreground">
                {m.points.toLocaleString('en-IN')} of {m.possible.toLocaleString('en-IN')} points
              </p>
            </>
          ) : (
            <p className="text-[15px] text-muted-foreground">
              <span className="font-medium text-tone-rose">Missed.</span> Watch the recording to
              catch up.
            </p>
          )
        ) : (
          <>
            <p className="text-[17px] font-semibold">{istWhen(m.live_at)}</p>
            <p className="text-[15px] text-muted-foreground">
              {minutesText(m.duration_min)} on Zoom. Stay till the end for the full points.
            </p>
            {m.join_url && (
              <a
                href={m.join_url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 flex h-[52px] items-center justify-center gap-2 rounded-full bg-tone-blue text-[16px] font-semibold text-white"
              >
                <Video className="size-5" aria-hidden /> Join the live
              </a>
            )}
          </>
        )}
      </section>

      {work && <AssignmentCard a={work} />}
      <PointsCard lines={s.how_points} title={`Points for mission ${m.number}`} />
      {work?.submission && work.submission.status !== 'submitted' && (
        <AiCheckCard sub={work.submission} criteria={work.criteria} />
      )}

      {(m.recording_url || m.how_to_url) && (
        <section className="space-y-2.5">
          {m.recording_url && (
            <LinkRow
              href={m.recording_url}
              icon={PlayCircle}
              label="Watch the recording"
              tone="text-tone-rose"
            />
          )}
          {m.how_to_url && (
            <LinkRow
              href={m.how_to_url}
              icon={BookOpen}
              label="How-to for this mission"
              tone="text-tone-teal"
            />
          )}
        </section>
      )}
    </div>
  )
}

function BackLink() {
  return (
    <Link
      to="/success/app/missions"
      className="-ml-1 inline-flex h-[44px] items-center gap-0.5 text-[16px] text-muted-foreground"
    >
      <ChevronLeft className="size-5" aria-hidden /> Missions
    </Link>
  )
}

function LinkRow({
  href,
  icon: Icon,
  label,
  tone,
}: {
  href: string
  icon: typeof PlayCircle
  label: string
  tone: string
}) {
  let host = ''
  try {
    host = new URL(href).hostname.replace(/^www\./, '')
  } catch {
    host = ''
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex min-h-[60px] items-center gap-3 rounded-2xl border border-border bg-card px-4 shadow-sm"
    >
      <Icon className={cn('size-6 shrink-0', tone)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-medium">{label}</span>
        {host && <span className="block truncate text-[13px] text-muted-foreground">{host}</span>}
      </span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </a>
  )
}

const WORK_CHIP: Record<string, string> = {
  todo: 'bg-tone-amber-soft text-tone-amber',
  late: 'bg-tone-rose-soft text-tone-rose',
  sent: 'bg-tone-violet-soft text-tone-violet',
  passed: 'bg-tone-green-soft text-tone-green',
  later: 'bg-muted text-muted-foreground',
}

function workState(a: StStudentAssignment): { key: keyof typeof WORK_CHIP; word: string } {
  const sub = a.submission
  if (sub?.status === 'passed') return { key: 'passed', word: 'Passed' }
  if (sub && sub.status !== 'needs_redo')
    return { key: 'sent', word: sub.status === 'needs_review' ? 'With mentor' : 'Checking' }
  if (!a.open) return { key: 'later', word: 'After the live' }
  if (a.due_at && new Date(a.due_at).getTime() < Date.now())
    return { key: 'late', word: sub ? 'Redo · late' : 'Late' }
  return { key: 'todo', word: sub ? 'Redo' : dueWords(a.due_at) }
}

function WorkChip({ a }: { a: StStudentAssignment }) {
  const w = workState(a)
  return (
    <span
      className={cn('shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium', WORK_CHIP[w.key])}
    >
      {w.word}
    </span>
  )
}

/** "Assignment: Due in 2 days" under a mission in the list. */
function WorkLine({ a }: { a: StStudentAssignment }) {
  const w = workState(a)
  return (
    <span className={cn('mt-0.5 block text-[13px] font-medium', WORK_CHIP[w.key]!.split(' ')[1])}>
      Assignment · {w.word}
    </span>
  )
}

/** A monthly assignment's own page (a weekly one lives on its mission). */
export function StudentWork({ s, id }: { s: StStudentState; id: string }) {
  const a = s.assignments.find((x) => x.id === id)
  return (
    <div className="space-y-4">
      <BackLink />
      {!a ? (
        <p className="text-base">This assignment is not in your batch.</p>
      ) : (
        <>
          <h1 className="text-[26px] font-bold leading-tight tracking-tight">{a.title}</h1>
          <AssignmentCard a={a} />
          {a.submission && a.submission.status !== 'submitted' && (
            <AiCheckCard sub={a.submission} criteria={a.criteria} />
          )}
        </>
      )}
    </div>
  )
}
