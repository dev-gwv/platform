import { Link } from '@tanstack/react-router'
import { Award, Clock3, ShieldAlert } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { countingMission, figuresOf, journeyOf, type Figures } from './journey'
import { CARD, CoachButton, MiniCertificate, Ring, Tile } from './ui'
import { W, num } from './words'

/**
 * The journey to graduating: a ring (assignments done of those needed), one
 * headline, and two figures. Once everything is sent it says what the
 * certificate waits for; with a certificate it turns gold. The same card is
 * Home's hero and the Certificate page's "not yet".
 */
export function JourneyCard({ s, now, greet = true, certificateLink = true }: { s: StStudentState; now: number; greet?: boolean; certificateLink?: boolean }) {
  const j = journeyOf(s)
  const f = figuresOf(s)
  const about = j.coach === 'attendance' ? W.toCoach.attendance : j.coach === 'takenBack' ? W.toCoach.takenBack : W.toCoach.confirm

  if (j.kind === 'taken_back') {
    return (
      <section className={cn(CARD, 'space-y-3')}>
        <div className="flex items-start gap-3">
          <Tile icon={ShieldAlert} tone="muted" />
          <p className="min-w-0 flex-1 pt-0.5 text-[17px] font-semibold leading-snug">{j.line}</p>
        </div>
        <CoachButton s={s} about={about} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-tone-blue px-4 text-[16px] font-semibold text-white" />
      </section>
    )
  }

  if (j.kind === 'graduated') {
    return (
      <section className="rounded-3xl bg-gradient-to-br from-[#fbd772] via-[#f5bd3c] to-[#e39c14] p-4 text-[#1b2a4a] shadow-md">
        <div className="flex items-center gap-4">
          <MiniCertificate name={s.graduation.certificate?.name ?? s.me.name} />
          <div className="min-w-0 flex-1">
            {greet && <p className="text-[14px] font-medium text-[#1b2a4a]/75">{W.home.hi(s.me.first_name)}</p>}
            <p className="flex items-center gap-1.5 text-[22px] font-bold leading-tight tracking-tight">
              <Award className="size-6 shrink-0" aria-hidden /> {j.headline}
            </p>
          </div>
        </div>
        <FiguresRow f={f} now={now} tone="gold" />
        {certificateLink && (
          <Link to="/success/app/certificate" className="mt-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#1b2a4a] px-4 text-[16px] font-semibold text-white">
            {W.home.viewCertificate}
          </Link>
        )}
      </section>
    )
  }

  return (
    <section className="rounded-3xl bg-gradient-to-br from-tone-blue to-tone-violet p-4 text-white shadow-md">
      <div className="flex items-center gap-4">
        {j.ring && <Ring pct={j.ring.pct} label={W.home.ring(j.ring.done, j.ring.needed)} sub={W.home.ringLabel(j.ring.done, j.ring.needed)} />}
        <div className="min-w-0 flex-1 space-y-1">
          {greet && <p className="text-[14px] font-medium text-white/80">{W.home.hi(s.me.first_name)}</p>}
          {j.headline ? (
            <p className="text-[20px] font-bold leading-tight tracking-tight">{j.headline}</p>
          ) : (
            !j.line && (
              <p className="text-[15px] leading-snug text-white/90">
                {s.program_name} · {s.batch_name}
              </p>
            )
          )}
          {j.line && <p className={j.headline ? 'text-[14.5px] leading-snug text-white/90' : 'text-[16.5px] font-semibold leading-snug'}>{j.line}</p>}
        </div>
      </div>
      <FiguresRow f={f} now={now} tone="blue" />
      {j.coach && <CoachButton s={s} about={about} className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-white/50 bg-white/15 px-4 text-[15px] font-semibold text-white" />}
    </section>
  )
}

function FiguresRow({ f, now, tone }: { f: Figures; now: number; tone: 'blue' | 'gold' }) {
  const rule = tone === 'gold' ? 'border-[#1b2a4a]/15' : 'border-white/20'
  const soft = tone === 'gold' ? 'text-[#1b2a4a]/75' : 'text-white/80'
  if (!f.lives && f.points === null && !f.nextLive) return null
  return (
    <div className={cn('mt-4 border-t pt-3', rule)}>
      {(f.lives || f.points !== null) && (
        <dl className="grid grid-cols-2 gap-3">
          {f.points !== null && (
            <div>
              <dd className="text-[24px] font-bold leading-none tracking-tight">{num(f.points)}</dd>
              <dt className={cn('mt-1 text-[13px]', soft)}>{W.home.points}</dt>
            </div>
          )}
          {f.lives && (
            <div>
              <dd className="text-[24px] font-bold leading-none tracking-tight">{W.home.livesValue(f.lives.came, f.lives.of)}</dd>
              <dt className={cn('mt-1 text-[13px]', soft)}>{W.home.lives}</dt>
            </div>
          )}
        </dl>
      )}
      {f.nextLive && <p className={cn('text-[15px] font-medium', f.points !== null && 'mt-2.5')}>{f.nextLive.first ? W.home.firstLive(f.nextLive.at, now) : W.home.nextLive(f.nextLive.at, now)}</p>}
    </div>
  )
}

/** "Attendance for Mission 9 is being counted." -- one quiet line under the hero, on the day of the live class. */
export function CountingLine({ s, now }: { s: StStudentState; now: number }) {
  const m = countingMission(s.missions, now)
  if (!m) return null
  return (
    <p className="flex items-center gap-2 px-1 text-[14px] text-muted-foreground">
      <Clock3 className="size-4 shrink-0" aria-hidden /> {W.home.counting(m.number)}
    </p>
  )
}

