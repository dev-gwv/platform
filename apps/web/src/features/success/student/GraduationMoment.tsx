import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Award } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { validPrintedName } from '@ipc/domain'
import { Sheet, SheetContent } from '@/shared/ui/sheet'
import { useCertificateFiles } from '../certificate/useCertificateFiles'
import { useStudentCertificate } from '../student-api'
import { certificateName, heldCertificate, serverIsOld } from './journey'
import { markMomentSeen, momentSeen, shouldCelebrate } from './moment'
import { CLOSE_44, MiniCertificate, OUTLINE, PRIMARY } from './ui'
import { W } from './words'

/**
 * The graduation moment (0344): opens once, by itself, the first time this
 * phone sees a certificate that stands and was given in the last 14 days.
 * The words are there at once; the certificate's picture joins when drawn.
 * Confetti is CSS only, and stays away for anyone who asked for less motion.
 */
export function GraduationMoment({ s }: { s: StStudentState }) {
  const navigate = useNavigate()
  const cert = serverIsOld(s) ? null : heldCertificate(s)
  const [open, setOpen] = useState(false)
  const code = cert?.code ?? null
  const due = shouldCelebrate(cert, Date.now(), momentSeen)
  useEffect(() => {
    if (!due || !code) return
    // Once: marked the moment it opens, so a closed app does not bring it back.
    markMomentSeen(code)
    setOpen(true)
  }, [due, code])

  // A certificate still printed "Student 2210" is not drawn here: its own page asks for the name first.
  const named = !!cert && validPrintedName(cert.name)
  const q = useStudentCertificate(open && named)
  const made = useCertificateFiles(open && named ? q.data : null)
  if (!open || !cert) return null
  return (
    <Sheet open onOpenChange={setOpen}>
      <SheetContent title={W.moment.title} className="border-l-0 sm:max-w-none" closeClassName={CLOSE_44}>
        <Confetti />
        <div className="relative mx-auto flex w-full max-w-[440px] flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-5 py-10 text-center">
          <span className="flex size-[72px] items-center justify-center rounded-full bg-gradient-to-br from-[#fbd772] to-[#e39c14] text-[#1b2a4a] shadow-md" aria-hidden>
            <Award className="size-9" />
          </span>
          <div>
            <h2 className="text-[32px] font-extrabold leading-tight tracking-tight">{W.moment.title}</h2>
            <p className="mt-1.5 text-[17px] leading-snug text-muted-foreground">{W.moment.line(s.program_name)}</p>
          </div>
          {made.pictureUrl ? (
            <img src={made.pictureUrl} alt={W.certificate.alt(cert.name)} className="block h-auto w-full rounded-lg border border-border bg-white shadow-lg" />
          ) : (
            <MiniCertificate name={certificateName(s)} className="w-[200px] border-4" />
          )}
          <div className="w-full space-y-2.5 pt-2">
            <button
              type="button"
              className={PRIMARY}
              onClick={() => {
                setOpen(false)
                void navigate({ to: '/success/app/certificate' })
              }}
            >
              {W.moment.view}
            </button>
            <button type="button" className={OUTLINE} onClick={() => setOpen(false)}>
              {W.common.later}
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

const COLOURS = ['var(--tone-blue)', 'var(--tone-green)', 'var(--tone-violet)', 'var(--tone-teal)', '#f2a618', 'var(--tone-rose)']

/** Thirty-six falling pieces, placed by arithmetic (no randomness, so every draw is the same). */
function Confetti() {
  return (
    <div className="st-confetti pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <style>{`
        @keyframes st-confetti-fall {
          0% { transform: translate3d(0, -12vh, 0) rotate(0deg); opacity: 1; }
          85% { opacity: 1; }
          100% { transform: translate3d(var(--st-drift), 105vh, 0) rotate(720deg); opacity: 0; }
        }
        .st-confetti > i { position: absolute; top: 0; display: block; animation: st-confetti-fall linear both; }
        @media (prefers-reduced-motion: reduce) { .st-confetti { display: none; } }
      `}</style>
      {Array.from({ length: 36 }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            width: 6 + (i % 3) * 3,
            height: 10 + (i % 4) * 3,
            borderRadius: i % 5 === 0 ? '50%' : 2,
            background: COLOURS[i % COLOURS.length],
            animationDuration: `${2.6 + (i % 7) * 0.35}s`,
            animationDelay: `${(i % 9) * 0.18}s`,
            ['--st-drift' as string]: `${((i % 5) - 2) * 18}px`,
          }}
        />
      ))}
    </div>
  )
}
