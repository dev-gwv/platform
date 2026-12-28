import { Link } from '@tanstack/react-router'
import { Check, CheckCircle2, ChevronRight, RotateCcw, Upload, Video } from 'lucide-react'
import type { StStudentAssignment, StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { ownName, sendQueue, tileOf, workByMission, type SendItem, type TileState } from './journey'
import { CountingLine, JourneyCard } from './JourneyCard'
import { nextStep, type NextStep } from './next-step'
import { VideoRow } from './MissionVisuals'
import { PointsRow } from './PointsSheet'
import { Initials, TrackerTitle } from './StudentShell'
import { CARD, OUTLINE, PRIMARY, QUIET, Tile, useNow, ZoomNameLine } from './ui'
import { STUDENT_VIDEOS } from './videos'
import { W, missionName, missionShort } from './words'

/**
 * Home, in this order and nothing else: the journey to graduating, the one
 * next step (the only amber thing), what else is still to send, and the
 * missions as a strip. One quiet row opens how points are earned.
 */
export function StudentHome({ s }: { s: StStudentState }) {
  const now = useNow()
  const step = nextStep(s, now)
  const queue = sendQueue(s, now)
  // The next step already shows one of them.
  const rest = queue.filter((i) => !(step && 'a' in step && step.a.id === i.a.id))
  return (
    <div className="space-y-4">
      <header className="flex h-[48px] items-center justify-between gap-3">
        <TrackerTitle title={s.app_title} className="min-w-0 flex-1 text-[20px]" />
        <Link to="/success/app/me" aria-label={W.home.me} className="shrink-0 rounded-full">
          <Initials text={ownName(s.me) ? s.me.initials : ''} tone="blue" size={44} />
        </Link>
      </header>

      <JourneyCard s={s} now={now} />
      <CountingLine s={s} now={now} />
      {step && <NextStepCard s={s} step={step} now={now} />}
      {rest.length > 0 && <StillToSend items={rest} />}
      <MissionStrip s={s} />
      <VideoRow title={W.home.videos} videos={STUDENT_VIDEOS} />
      <PointsRow lines={s.how_points} />
    </div>
  )
}

const sendTo = (a: StStudentAssignment) => ({ to: '/success/app/work/$id/send', params: { id: a.id } }) as const

/** A weekly assignment's own title, when the coach wrote one (not the automatic "Mission 9 assignment"). */
const ownTitle = (a: StStudentAssignment): string | null =>
  a.mission_number !== null && a.title.trim() && !/^mission \d+( assignment)?$/i.test(a.title.trim()) ? a.title.trim() : null

export function NextStepCard({ s, step, now }: { s: StStudentState; step: NextStep; now: number }) {
  if (step.kind === 'done') {
    return (
      <section className="flex items-center gap-3 rounded-2xl border border-tone-green/40 bg-tone-green-soft/60 p-4">
        <CheckCircle2 className="size-7 shrink-0 text-tone-green" aria-hidden />
        <p className="min-w-0 flex-1 text-[16px] font-semibold leading-snug">{step.mission.live_at ? W.next.allDone(step.mission.live_at, now) : ''}</p>
      </section>
    )
  }

  // After graduating, a send-again is a favour to the coach: said calmly, and the certificate stays.
  if (step.kind === 'again' && step.graduated) {
    return (
      <section className={cn(CARD, 'space-y-3')}>
        <div className="flex items-start gap-3">
          <Tile icon={RotateCcw} tone="muted" />
          <p className="min-w-0 flex-1 text-[16px] font-medium leading-snug">{W.next.better(step.a)}</p>
        </div>
        <Link {...sendTo(step.a)} className={OUTLINE}>
          <Upload className="size-5" aria-hidden /> {W.next.againButton}
        </Link>
      </section>
    )
  }

  const amber = 'rounded-2xl border-2 border-tone-amber/50 bg-tone-amber-soft/60 p-4'
  if (step.kind === 'join') {
    const m = step.mission
    return (
      <section className={amber}>
        <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-tone-amber">{W.home.nextStep}</p>
        <div className="mt-2 flex items-start gap-3">
          <Tile icon={Video} tone="amber" className="bg-card" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-[19px] font-bold leading-tight tracking-tight">
              {step.live && <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-tone-amber" aria-hidden />}
              {step.live || !m.live_at ? W.next.liveNow : W.next.liveToday(m.live_at, now)}
            </p>
            <p className="mt-0.5 truncate text-[14px] text-muted-foreground">{missionName(m.number, m.title)}</p>
          </div>
        </div>
        <ZoomNameLine name={ownName(s.me)} className="mt-3 text-[14.5px] leading-snug" />
        {m.join_url ? (
          <a href={m.join_url} target="_blank" rel="noreferrer" className={cn(PRIMARY, 'mt-3')}>
            <Video className="size-5" aria-hidden /> {W.next.join}
          </a>
        ) : (
          <p className="mt-3 rounded-xl border border-tone-amber/30 bg-card px-3.5 py-3 text-[15px] font-medium">{W.next.noLink}</p>
        )}
      </section>
    )
  }

  const a = step.a
  const again = step.kind === 'again'
  const title = again ? W.next.again(a) : step.catchUp ? W.next.catchUp(a) : W.next.send(a)
  const line = again
    ? (step.note ?? W.next.againNoNote)
    : step.catchUp
      ? W.next.fromBefore
      : step.kind === 'late' && a.due_at
        ? W.next.wasDue(a.due_at)
        : a.due_at
          ? W.next.due(a.due_at, now)
          : W.next.noDue
  const own = ownTitle(a)
  return (
    <section className={amber}>
      <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-tone-amber">{W.home.nextStep}</p>
      <div className="mt-2 flex items-start gap-3">
        <Tile icon={again ? RotateCcw : Upload} tone="amber" className="bg-card" />
        <div className="min-w-0 flex-1">
          <p className="text-[19px] font-bold leading-tight tracking-tight">{title}</p>
          {own && !again && <p className="mt-0.5 truncate text-[14px] text-muted-foreground">{own}</p>}
          <p className={cn('mt-1 text-[15px] leading-snug', again && 'line-clamp-2')}>{again && step.note ? `“${line}”` : line}</p>
        </div>
      </div>
      <Link {...sendTo(a)} className={cn(PRIMARY, 'mt-3')}>
        <Upload className="size-5" aria-hidden /> {again ? W.next.againButton : W.next.sendButton}
      </Link>
    </section>
  )
}

function StillToSend({ items }: { items: SendItem[] }) {
  const now = useNow()
  const shown = items.slice(0, 3)
  const more = items.length - shown.length
  return (
    <section>
      <h2 className="mb-2 px-1 text-[17px] font-semibold">{W.home.stillToSend}</h2>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        {shown.map((i) => {
          const a = i.a
          const own = ownTitle(a)
          const name = a.mission_number !== null ? (own ? missionName(a.mission_number, own) : missionShort(a.mission_number)) : a.title
          const line =
            i.kind === 'again' ? W.home.rowAgain : i.catchUp ? W.home.rowBefore : !a.due_at ? W.home.rowNoDue : i.kind === 'late' ? W.home.rowWasDue(a.due_at) : W.next.due(a.due_at, now)
          return (
            <li key={a.id}>
              <Link {...sendTo(a)} className="flex min-h-[64px] items-center gap-3 px-3.5 py-2.5">
                <Tile icon={i.kind === 'again' ? RotateCcw : Upload} tone="blue" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold">{name}</span>
                  <span className="block truncate text-[14px] text-muted-foreground">{line}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
      {more > 0 && (
        <Link to="/success/app/missions" className={cn(QUIET, 'mt-2')}>
          {W.home.andMore(more)} <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
    </section>
  )
}

const TILE_BOX: Record<TileState, string> = {
  done: 'bg-tone-green text-white',
  send: 'border-2 border-tone-blue bg-card font-bold text-tone-blue',
  later: 'border border-border bg-muted/60 text-muted-foreground',
}

/** The missions as small tiles, one state each: done, something to send, not yet. Tap opens the mission. */
function MissionStrip({ s }: { s: StStudentState }) {
  if (!s.missions.length) return null
  const work = workByMission(s.assignments)
  return (
    <section className={CARD}>
      <h2 className="mb-3 text-[17px] font-semibold">{W.home.missions}</h2>
      <ol className="grid grid-cols-6 gap-y-2.5">
        {s.missions.map((m) => {
          const t = tileOf(m, work.get(m.number))
          return (
            <li key={m.number} className="flex justify-center">
              <Link
                to="/success/app/missions/$n"
                params={{ n: String(m.number) }}
                aria-label={W.home.tile[t](m.number)}
                className="flex size-[48px] items-center justify-center"
              >
                <span className={cn('flex size-[42px] items-center justify-center rounded-full text-[15px]', TILE_BOX[t])}>
                  {t === 'done' ? <Check className="size-[18px]" strokeWidth={3} aria-hidden /> : m.number}
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
