import { Link } from '@tanstack/react-router'
import { Award, Clock3, ShieldAlert } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { certificateName, countingMission, figuresOf, isRealName, journeyOf, type Figures } from './journey'
import { CARD, CoachButton, MiniCertificate, Ring, Tile } from './ui'
import { W, num } from './words'

/**
 * The journey to graduating: a ring (assignments done of those needed), one
 * headline, and two figures. Once everything is sent it says what the
 * certificate waits for; with a certificate it turns gold. The same card is
 * Home's hero and the Certificate page's "not yet". Points and Live classes
 * are on it in every state (owner, 15 Dec: points must stay on Home).
 */
export function JourneyCard({ s, now, greet = true, certificateLink = true }: { s: StStudentState; now: number; greet?: boolean; certificateLink?: boolean }) {
  const j = journeyOf(s)
  const f = figuresOf(s)
  const about = j.coach === 'attendance' ? W.toCoach.attendance : j.coach === 'takenBack' ? W.toCoach.takenBack : W.toCoach.confirm
  // A student still called "Student 2210" is greeted without it, and it is never drawn as the name on a certificate.
  const named = isRealName(s.me.name)
  const hi = W.home.hi(named ? s.me.first_name : null)

  if (j.kind === 'taken_back') {
    return (
      <section className={cn(CARD, 'space-y-3')}>
        <div className="flex items-start gap-3">
          <Tile icon={ShieldAlert} tone="muted" />
          <p className="min-w-0 flex-1 pt-0.5 text-[17px] font-semibold leading-snug">{j.line}</p>
        </div>
        <FiguresRow f={f} now={now} tone="plain" />
        <CoachButton s={s} about={about} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-tone-blue px-4 text-[16px] font-semibold text-white" />
      </section>
    )
  }

  if (j.kind === 'graduated') {
    return (
      <section className="rounded-3xl bg-gradient-to-br from-[#fbd772] via-[#f5bd3c] to-[#e39c14] p-4 text-[#1b2a4a] shadow-md">
        <div className="flex items-center gap-4">
          <MiniCertificate name={certificateName(s)} />
          <div className="min-w-0 flex-1">
            {greet && <p className="text-[14px] font-medium text-[#1b2a4a]/75">{hi}</p>}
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
          {greet && <p className="text-[14px] font-medium text-white/80">{hi}</p>}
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

const FIGURES = {
  blue: { rule: 'mt-4 border-white/20', soft: 'text-white/80' },
  gold: { rule: 'mt-4 border-[#1b2a4a]/15', soft: 'text-[#1b2a4a]/75' },
  // On a plain card (the certificate was taken back): the card's own spacing, and its own greys.
  plain: { rule: 'border-border', soft: 'text-muted-foreground' },
} as const

function FiguresRow({ f, now, tone }: { f: Figures; now: number; tone: keyof typeof FIGURES }) {
  const { rule, soft } = FIGURES[tone]
  if (!f.lives && f.points === null && !f.nextLive) return null
  return (
    <div className={cn('border-t pt-3', rule)}>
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

