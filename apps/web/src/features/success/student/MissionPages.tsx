import { Link } from '@tanstack/react-router'
import { Award, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, PlayCircle, Upload, Video, type LucideIcon } from 'lucide-react'
import type { StStudentAssignment, StStudentMission, StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { coachLink } from './coach'
import { isToSend, monthlyGroups, ownName, tileOf, workByMission } from './journey'
import { earnedParts, missionRow, pointRules, workWords, type EarnedPart, type RowIcon } from './missions'
import { MissionCover, MissionHero, MissionPath } from './MissionVisuals'
import { studentVideo } from './videos'
import { AssignmentCard } from './WorkCards'
import { CARD, CoachButton, EYEBROW, OUTLINE, PRIMARY, Tile, useNow, ZoomNameLine, type TileTone } from './ui'
import { dayGap, isOver, joinableNow, minutesWords, monthName, whenWords } from './when'
import { W, num } from './words'

const ROW_ICON: Record<RowIcon, { icon: LucideIcon; tone: TileTone }> = {
  done: { icon: Check, tone: 'green' },
  ok: { icon: Check, tone: 'muted' },
  send: { icon: Upload, tone: 'blue' },
  live: { icon: Video, tone: 'solid' },
  next: { icon: Video, tone: 'blue' },
  later: { icon: Video, tone: 'muted' },
  wait: { icon: Clock3, tone: 'muted' },
}

const ROW = 'flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm'

/** Every mission, in order: an icon for its state, its day, its title and one line. */
export function StudentMissions({ s }: { s: StStudentState }) {
  const now = useNow()
  const monthly = monthlyGroups(s.assignments, now)
  const work = workByMission(s.assignments)
  return (
    <div className="space-y-4">
      <h1 className="flex h-[48px] items-center text-[24px] font-bold tracking-tight">{W.missions.title}</h1>
      {monthly.now.length > 0 && (
        <section className="space-y-2.5">
          <h2 className={EYEBROW}>{W.missions.thisMonth}</h2>
          {monthly.now.map((a) => (
            <MonthlyRow key={a.id} a={a} now={now} />
          ))}
        </section>
      )}
      <section className="space-y-2.5">
        {(monthly.now.length > 0 || monthly.other.length > 0) && <h2 className={EYEBROW}>{W.missions.weekly}</h2>}
        <ol className="grid grid-cols-2 gap-3">
          {s.missions.map((m) => {
            const row = missionRow(m, work.get(m.number), now)
            // The mission's own tick: its work is in, whatever became of the live class.
            const look = ROW_ICON[tileOf(m, work.get(m.number)) === 'done' ? 'done' : row.icon]
            return (
              <li key={m.number}>
                <Link to="/success/app/missions/$n" params={{ n: String(m.number) }} className="block h-full overflow-hidden rounded-2xl border border-border bg-card shadow-sm active:opacity-90">
                  <span className="relative block">
                    <MissionCover n={m.number} title={m.title} dim={row.icon === 'later'} className="h-[104px] w-full" />
                    <Tile icon={look.icon} tone={look.tone} className="absolute right-2 top-2 size-[34px] rounded-full shadow" />
                  </span>
                  <span className="block px-3 pb-3 pt-2">
                    <span className="block text-[13px] text-muted-foreground">{W.missions.rowDate(m.number, m.live_at)}</span>
                    <span className="line-clamp-2 text-[15px] font-semibold leading-tight">{m.title}</span>
                    <span className="sr-only">{row.line}</span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      </section>
      {monthly.other.length > 0 && (
        <section className="space-y-2.5">
          <h2 className={EYEBROW}>{W.missions.otherMonths}</h2>
          {monthly.other.map((a) => (
            <MonthlyRow key={a.id} a={a} now={now} month />
          ))}
        </section>
      )}
    </div>
  )
}

function MonthlyRow({ a, now, month }: { a: StStudentAssignment; now: number; month?: boolean }) {
  const send = isToSend(a)
  const words = workWords(a)
  const line =
    send && a.submission
      ? W.home.rowAgain
      : a.submission && words
        ? words[0]!.toUpperCase() + words.slice(1)
        : !a.open
          ? a.opens_at && !isOver(a.opens_at, now)
            ? W.work.opensOn(a.opens_at, now)
            : W.work.notOpen
          : !a.due_at
            ? W.home.rowNoDue
            : isOver(a.due_at, now)
              ? W.home.rowWasDue(a.due_at)
              : W.next.due(a.due_at, now)
  return (
    <Link to="/success/app/work/$id" params={{ id: a.id }} className={ROW}>
      <Tile icon={send ? Upload : a.submission ? Check : CalendarDays} tone={send ? 'blue' : a.submission ? 'green' : 'muted'} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-muted-foreground">{month && a.due_at ? W.missions.monthlyOf(a.due_at) : W.missions.monthly}</span>
        <span className="block truncate text-[16px] font-semibold">{a.title}</span>
        <span className="block truncate text-[14px] text-muted-foreground">{line}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}

/** One mission: its live class, its assignment with the check inside, what it earned, and its links. */
export function StudentMission({ s, n }: { s: StStudentState; n: number }) {
  const now = useNow()
  const m = s.missions.find((x) => x.number === n)
  if (!m) {
    return (
      <div className="space-y-4">
        <BackLink />
        <p className="text-[16px]">{W.missions.none(n)}</p>
      </div>
    )
  }
  const work = s.assignments.find((x) => x.mission_number === m.number)
  const parts = earnedParts(m, work, pointRules(s.how_points))
  return (
    <div className="space-y-4">
      <BackLink />
      <div>
        <p className="text-[14px] font-medium text-muted-foreground">
          {W.missions.pageDate(m.number, m.live_at)}
        </p>
        <h1 className="mt-0.5 break-words text-[26px] font-bold leading-tight tracking-tight">{m.title}</h1>
      </div>
      <MissionHero m={m} fallback={studentVideo('st-mission')} />
      <MissionPath s={s} m={m} a={work} />

      <LiveCard s={s} m={m} now={now} />
      {work && <AssignmentCard a={work} s={s} now={now} />}
      {parts.length > 0 && <EarnedLine parts={parts} />}

      {m.recording_url && <LinkRow href={m.recording_url} icon={PlayCircle} label={W.live.recording} />}
    </div>
  )
}

/** The live class: one sentence for its state, Join while it is on or coming, and "Were you there?" when not counted. */
export function LiveCard({ s, m, now }: { s: StStudentState; m: StStudentMission; now: number }) {
  const a = m.attendance
  const coming = m.state === 'next' || m.state === 'later'
  const today = !!m.live_at && dayGap(m.live_at, now) === 0
  // Still on by the clock: Join stays for someone already counted in it, who may have dropped off.
  const on = joinableNow(m, now)
  const about = W.toCoach.iWasThere(m.number, m.live_at)
  return (
    <section className={CARD}>
      <h2 className={cn(EYEBROW, 'mb-2')}>{W.live.heading}</h2>
      {m.state === 'live' ? (
        <p className="flex items-center gap-2 text-[19px] font-bold tracking-tight">
          <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-tone-blue" aria-hidden /> {W.live.now}
        </p>
      ) : coming ? (
        <>
          <p className="text-[18px] font-semibold leading-snug">{m.live_at ? (isOver(m.live_at, now) ? whenWords(m.live_at, now) : W.live.when(m.live_at, now)) : W.live.noDateLong}</p>
          {m.live_at && <p className="mt-0.5 text-[15px] text-muted-foreground">{W.live.length(minutesWords(m.duration_min))}</p>}
        </>
      ) : (
        <>
          <p className="flex items-start gap-2.5 text-[17px] font-semibold leading-snug">
            {(m.state === 'done' || m.state === 'left') && <Check className="mt-0.5 size-5 shrink-0 text-tone-green" strokeWidth={3} aria-hidden />}
            {m.state === 'pending' && <Clock3 className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />}
            <span className="min-w-0">
              {m.state === 'done'
                ? W.live.cameLong
                : m.state === 'left'
                  ? W.live.leftLong
                  : m.state === 'pending'
                    ? W.live.countingLong
                    : m.state === 'before'
                      ? W.live.beforeLong
                      : W.live.notCountedLong}
            </span>
          </p>
          {a && (m.state === 'done' || m.state === 'left') && (
            <p className="mt-1.5 text-[14.5px] text-muted-foreground">{W.live.times(a.joined_at, a.left_at, minutesWords(a.minutes))}</p>
          )}
        </>
      )}

      {(m.state === 'live' || coming || on) && (
        <>
          {(m.state === 'live' || today || on) && (
            <ZoomNameLine name={ownName(s.me)} className="mt-2.5 text-[14.5px] leading-snug" />
          )}
          {m.join_url ? (
            <a href={m.join_url} target="_blank" rel="noreferrer" className={cn(m.state === 'live' || today || on ? PRIMARY : OUTLINE, 'mt-3')}>
              <Video className="size-5" aria-hidden /> {W.next.join}
            </a>
          ) : (
            m.live_at && <p className="mt-3 rounded-xl bg-muted px-3.5 py-3 text-[15px]">{W.next.noLink}</p>
          )}
        </>
      )}

      {/* Only with somewhere to send the answer: a batch with no help number or email gets no question it cannot answer. */}
      {m.state === 'missed' && coachLink(s, about) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted px-3.5 py-2.5">
          <p className="text-[15px] font-medium">{W.live.wereYouThere}</p>
          <CoachButton s={s} about={about} label={W.live.tellCoach} />
        </div>
      )}
    </section>
  )
}

/** "Live class 300 ✓ · Till the end 100 ✓ · Assignment 500 waiting". */
function EarnedLine({ parts }: { parts: EarnedPart[] }) {
  const E = W.points.earned
  return (
    <section className="flex items-start gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-sm">
      <Award className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
      <ul className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1 text-[14.5px]">
        {parts.map((p) => (
          <li key={p.label} className="inline-flex items-center gap-1.5">
            <span className={p.state === 'got' ? 'font-medium' : 'text-muted-foreground'}>{p.label}</span>
            {p.points !== null && <span className={cn('font-semibold', p.state !== 'got' && 'text-muted-foreground')}>{num(p.points)}</span>}
            {p.state === 'got' ? (
              <Check className="size-4 text-tone-green" strokeWidth={3} aria-label="✓" />
            ) : (
              <span className="text-muted-foreground">{p.state === 'waiting' ? E.waiting : p.state === 'toEarn' ? E.toEarn : p.note}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function BackLink() {
  return (
    <Link to="/success/app/missions" className="-ml-1 inline-flex h-[44px] items-center gap-0.5 pr-3 text-[16px] font-medium text-muted-foreground">
      <ChevronLeft className="size-5" aria-hidden /> {W.missions.back}
    </Link>
  )
}

function LinkRow({ href, icon: Icon, label }: { href: string; icon: LucideIcon; label: string }) {
  let host = ''
  try {
    host = new URL(href).hostname.replace(/^www\./, '')
  } catch {
    host = ''
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" className="flex min-h-[60px] items-center gap-3 rounded-2xl border border-border bg-card px-4 shadow-sm">
      <Icon className="size-6 shrink-0 text-tone-blue" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-medium">{label}</span>
        {host && <span className="block truncate text-[13px] text-muted-foreground">{host}</span>}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </a>
  )
}

/** A monthly assignment's own page (a weekly one lives on its mission). */
export function StudentWork({ s, id }: { s: StStudentState; id: string }) {
  const now = useNow()
  const a = s.assignments.find((x) => x.id === id)
  return (
    <div className="space-y-4">
      <BackLink />
      {!a ? (
        <p className="text-[16px]">{W.work.notHere}</p>
      ) : (
        <>
          <div>
            <p className="text-[14px] font-medium text-muted-foreground">{a.due_at ? `${W.missions.monthly} · ${monthName(a.due_at)}` : W.missions.monthly}</p>
            <h1 className="mt-0.5 break-words text-[26px] font-bold leading-tight tracking-tight">{a.title}</h1>
          </div>
          <AssignmentCard a={a} s={s} now={now} />
        </>
      )}
    </div>
  )
}

