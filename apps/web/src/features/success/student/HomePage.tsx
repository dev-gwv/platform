import { Link } from '@tanstack/react-router'
import { CalendarDays, Check, ChevronRight, Clock3, Flame, Video, X } from 'lucide-react'
import type { StStudentAssignment, StStudentMission, StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { dueWords, istWhen } from '../format'
import { Initials, TrackerTitle } from './StudentShell'
import { DueCard, homeAssignment } from './WorkCards'
import { PointsCard } from './PointsCard'

/** The student's Home (0324): how they are doing, their weeks, and the next live. */
export function StudentHome({ s }: { s: StStudentState }) {
  const p = s.progress
  const next = s.missions.find((m) => m.state === 'next')
  const onTrack = p.past === 0 || p.success_pct >= p.certificate_pct
  const due = homeAssignment(s.assignments)
  // A monthly one still to send gets its own line when the big card is about something else.
  const month = s.assignments.find(
    (a) =>
      a.kind === 'monthly' &&
      a.open &&
      a.id !== due?.id &&
      (!a.submission || a.submission.status === 'needs_redo'),
  )
  return (
    <div className="space-y-4">
      <header className="flex h-[48px] items-center justify-between">
        <TrackerTitle title={s.app_title} className="text-[20px]" />
        <Link to="/success/app/me" aria-label="Me">
          <Initials text={s.me.initials} tone="blue" size={44} />
        </Link>
      </header>

      <div>
        <h1 className="text-[26px] font-bold leading-tight tracking-tight">
          Hi {s.me.first_name} 👋
        </h1>
        <p className="text-[15px] text-muted-foreground">
          {s.program_name} · {s.batch_name}
        </p>
      </div>

      <section className="flex items-center gap-4 rounded-3xl bg-gradient-to-br from-tone-blue to-tone-violet p-4 text-white shadow-md">
        <Ring pct={p.success_pct} />
        <div className="min-w-0 space-y-1.5">
          <p className="text-[18px] font-semibold leading-snug">
            {p.past === 0
              ? 'Your first live is coming'
              : onTrack
                ? 'You are on track'
                : 'Let’s catch up'}
          </p>
          <p className="text-[14px] leading-snug text-white/85">
            Rank {p.rank} of {p.of} · {p.points.toLocaleString('en-IN')} points
            {p.past > 0 && !onTrack ? ` · ${p.certificate_pct}% gets your certificate` : ''}
          </p>
          {p.streak >= 2 && (
            <span className="inline-flex h-[30px] items-center gap-1.5 rounded-full bg-white/20 px-3 text-[13px] font-medium">
              <Flame className="size-4" aria-hidden /> {p.streak}-week streak
            </span>
          )}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2.5">
        <Tile value={p.points.toLocaleString('en-IN')} label="Points" tone="text-tone-amber" />
        <Tile value={`${p.attended}/${p.past}`} label="Attended" tone="text-tone-green" />
        <Tile value={`${p.stayed}/${p.attended}`} label="Stayed till end" tone="text-tone-teal" />
        <Tile
          value={`${p.work_passed}/${p.work_due}`}
          label="Assignments"
          tone="text-tone-violet"
        />
      </div>

      {due && <DueCard a={due} />}
      {month && <MonthRow a={month} />}

      <Weeks missions={s.missions} />

      {next && <NextLive m={next} />}

      <PointsCard lines={s.how_points} />
    </div>
  )
}

function Ring({ pct }: { pct: number }) {
  const r = 46
  const c = 2 * Math.PI * r
  return (
    <div className="relative size-[112px] shrink-0">
      <svg viewBox="0 0 112 112" className="size-full -rotate-90" aria-hidden>
        <circle
          cx="56"
          cy="56"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.25}
          strokeWidth="10"
        />
        <circle
          cx="56"
          cy="56"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.min(100, pct) / 100)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[28px] font-bold leading-none">{pct}%</span>
        <span className="text-[13px] text-white/85">success</span>
      </div>
    </div>
  )
}

function Tile({ value, label, tone }: { value: string; label: string; tone: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-2 py-3 text-center shadow-sm">
      <p className={cn('text-[22px] font-bold leading-tight', tone)}>{value}</p>
      <p className="text-[13px] text-muted-foreground">{label}</p>
    </div>
  )
}

const DOT: Record<StStudentMission['state'], string> = {
  done: 'bg-tone-green text-white',
  left: 'bg-tone-amber-soft text-tone-amber',
  missed: 'bg-tone-rose-soft text-tone-rose',
  next: 'border-2 border-dashed border-tone-blue text-tone-blue font-semibold',
  later: 'border border-border text-muted-foreground',
}

function Weeks({ missions }: { missions: StStudentMission[] }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[17px] font-semibold">Your {missions.length} weeks</h2>
        <span className="text-[13px] text-muted-foreground">Tap a week</span>
      </div>
      <ol className="grid grid-cols-6 gap-y-3">
        {missions.map((m) => (
          <li key={m.number} className="flex justify-center">
            <Link
              to="/success/app/missions/$n"
              params={{ n: String(m.number) }}
              className="flex min-h-[44px] flex-col items-center gap-1"
              aria-label={`Week ${m.number}: ${STATE_WORD[m.state]}`}
            >
              <span
                className={cn(
                  'flex size-[40px] items-center justify-center rounded-full text-[14px]',
                  DOT[m.state],
                )}
              >
                {m.state === 'done' ? (
                  <Check className="size-[18px]" />
                ) : m.state === 'left' ? (
                  <Clock3 className="size-[18px]" />
                ) : m.state === 'missed' ? (
                  <X className="size-[18px]" />
                ) : (
                  m.number
                )}
              </span>
              <span className="text-[12px] text-muted-foreground">W{m.number}</span>
            </Link>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex justify-center gap-4 text-[13px]">
        <Legend dot="bg-tone-green" label="Done" tone="text-tone-green" />
        <Legend dot="bg-tone-amber" label="Left early" tone="text-tone-amber" />
        <Legend dot="bg-tone-rose" label="Missed" tone="text-tone-rose" />
      </div>
    </section>
  )
}

export const STATE_WORD: Record<StStudentMission['state'], string> = {
  done: 'Complete',
  left: 'Left early',
  missed: 'Missed',
  next: 'Next live',
  later: 'Coming up',
}

function Legend({ dot, label, tone }: { dot: string; label: string; tone: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', tone)}>
      <span className={cn('size-2.5 rounded-full', dot)} aria-hidden /> {label}
    </span>
  )
}

function NextLive({ m }: { m: StStudentMission }) {
  return (
    <section className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm">
      <span
        className="flex size-[48px] shrink-0 items-center justify-center rounded-xl bg-tone-blue-soft text-tone-blue"
        aria-hidden
      >
        <Video className="size-6" />
      </span>
      <Link
        to="/success/app/missions/$n"
        params={{ n: String(m.number) }}
        className="min-w-0 flex-1"
      >
        <p className="text-[15px] font-semibold">Next live: {istWhen(m.live_at)}</p>
        <p className="text-[14px] leading-snug text-muted-foreground">
          {m.title === `Mission ${m.number}` ? m.title : `Mission ${m.number} · ${m.title}`}
        </p>
      </Link>
      {m.join_url && (
        <a
          href={m.join_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-[44px] shrink-0 items-center rounded-full bg-tone-blue-soft px-4 text-[15px] font-semibold text-tone-blue"
        >
          Join
        </a>
      )}
    </section>
  )
}

/** "This month: a full mock wedding album · Due in 16 days". */
function MonthRow({ a }: { a: StStudentAssignment }) {
  return (
    <Link
      to="/success/app/work/$id"
      params={{ id: a.id }}
      className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm"
    >
      <span
        className="flex size-[44px] shrink-0 items-center justify-center rounded-xl bg-tone-blue-soft text-tone-blue"
        aria-hidden
      >
        <CalendarDays className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">This month: {a.title}</span>
        <span className="block text-[13px] text-muted-foreground">{dueWords(a.due_at)}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}
