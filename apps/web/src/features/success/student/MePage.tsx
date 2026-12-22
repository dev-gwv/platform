import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Award, ChevronRight, LogOut } from 'lucide-react'
import type { StStudentState } from '@ipc/contracts'
import { studentKeys, studentSignOut } from '../student-api'
import { journeyOf, meCertificateLine, ownName, serverIsOld } from './journey'
import { Initials } from './StudentShell'
import { Ask, CARD, CoachButton, OUTLINE, Tile } from './ui'
import { W } from './words'

/**
 * Who is signed in: their name, their number (masked) and their batch. A
 * student whose name the app does not have yet is shown by their number
 * alone: the list's "Student 2210" is never printed as who they are.
 */
export function WhoCard({ s }: { s: Pick<StStudentState, 'me' | 'program_name' | 'batch_name'> }) {
  const name = ownName(s.me)
  return (
    <section className={`${CARD} flex flex-col items-center p-6 text-center`}>
      <Initials text={name ? s.me.initials : ''} tone="blue" size={80} />
      {name && <p className="mt-3 max-w-full break-words text-[20px] font-bold leading-tight">{name}</p>}
      <p className={name ? 'text-[15px] text-muted-foreground' : 'mt-3 text-[17px] font-semibold'}>+91 {s.me.phone_masked}</p>
      <p className="mt-2 max-w-full rounded-full bg-tone-blue-soft px-3 py-1 text-[14px] font-medium text-tone-blue">
        {s.program_name} · {s.batch_name}
      </p>
    </section>
  )
}

/** Me: who is signed in, their certificate (or how far it is), a way to a person, and sign out. */
export function StudentMe({ s }: { s: StStudentState }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const j = journeyOf(s)
  const line = meCertificateLine(s)

  async function signOut() {
    setAsking(false)
    setBusy(true)
    await studentSignOut()
    qc.removeQueries({ queryKey: studentKeys.all })
    void navigate({ to: '/success', replace: true })
  }

  return (
    <div className="space-y-4">
      <h1 className="flex h-[48px] items-center text-[24px] font-bold tracking-tight">{W.me.title}</h1>
      <WhoCard s={s} />

      {!serverIsOld(s) && j.kind !== 'plain' && (
        <Link to="/success/app/certificate" className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-sm">
          <Tile icon={Award} tone={j.kind === 'graduated' ? 'green' : 'muted'} />
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{W.certificate.meRow}</span>
            <span className="block text-[14px] leading-snug text-muted-foreground">{line}</span>
          </span>
          {j.kind === 'graduated' && <span className="shrink-0 text-[15px] font-semibold text-tone-blue">{W.certificate.meView}</span>}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
      )}

      <CoachButton s={s} about={W.toCoach.help} className={OUTLINE} />

      <button type="button" className={OUTLINE} disabled={busy} onClick={() => setAsking(true)}>
        <LogOut className="size-5" aria-hidden /> {W.me.signOut}
      </button>
      <Ask open={asking} title={W.me.signOutAsk} note={W.me.signOutNote} yes={W.me.signOut} onYes={() => void signOut()} onNo={() => setAsking(false)} />
    </div>
  )
}
