import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { LogOut } from 'lucide-react'
import type { StLeaders, StStudentState } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { Skeleton } from '@/shared/ui/skeleton'
import { Button } from '@/shared/ui/button'
import { useQueryClient } from '@tanstack/react-query'
import { studentSignOut, useStudentLeaders } from '../student-api'
import { Initials, toneFor } from './StudentShell'

type Row = StLeaders['rows'][number]

/** Leaders (0324): the top three on a podium, everyone else below, you highlighted. */
export function StudentLeaders({ s }: { s: StStudentState }) {
  const [scope, setScope] = useState<'batch' | 'all'>('batch')
  const q = useStudentLeaders(scope)
  const rows = q.data?.rows ?? []
  const [all, setAll] = useState(false)
  const top = rows.slice(0, 3)
  const rest = top.length === 3 ? rows.slice(3) : rows
  // The top ten and you; everyone on a tap.
  const shown = all ? rest : rest.filter((r, i) => i < 7 || r.you)
  return (
    <div className="space-y-4">
      <header className="flex h-[48px] items-center justify-between gap-2">
        <h1 className="text-[24px] font-bold tracking-tight">Leaders</h1>
        <div role="group" aria-label="Which leaderboard" className="inline-flex rounded-full border border-border bg-card p-1 shadow-sm">
          {(['batch', 'all'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setScope(k)}
              aria-pressed={scope === k}
              className={cn(
                'h-[40px] rounded-full px-4 text-[14px] font-medium',
                scope === k ? 'bg-tone-blue text-white' : 'text-muted-foreground',
              )}
            >
              {k === 'batch' ? s.batch_name : 'All time'}
            </button>
          ))}
        </div>
      </header>

      {q.isPending ? (
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      ) : (
        <>
          {top.length === 3 && <Podium rows={top} />}
          <ol className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            {shown.map((r) => (
              <li
                key={`${r.rank}-${r.name}-${r.points}`}
                className={cn('flex min-h-[64px] items-center gap-3 border-b border-border px-4 last:border-b-0', r.you && 'bg-tone-blue-soft')}
              >
                <span className="w-6 text-[16px] font-semibold text-muted-foreground">{r.rank}</span>
                <Initials text={r.initials} tone={r.you ? 'blue' : toneFor(r.name)} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold">
                    {r.name}
                    {r.you ? ' (you)' : ''}
                  </span>
                  <span className="block text-[13px] text-muted-foreground">
                    {r.attended}/{r.past} attended
                  </span>
                </span>
                <span className="text-[18px] font-bold text-tone-blue">{r.points.toLocaleString('en-IN')}</span>
              </li>
            ))}
          </ol>
          {shown.length < rest.length && (
            <Button variant="outline" className="h-[48px] w-full text-[15px]" onClick={() => setAll(true)}>
              Show all {rows.length}
            </Button>
          )}
        </>
      )}

      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <h2 className="text-[16px] font-semibold">How points work</h2>
        <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">{s.how_points.join(' · ')}</p>
      </section>
    </div>
  )
}

function Podium({ rows }: { rows: Row[] }) {
  const [first, second, third] = rows as [Row, Row, Row]
  const place = (r: Row, step: number, h: string, tone: string, big = false) => (
    <div className="flex min-w-0 flex-1 flex-col items-center">
      <Initials text={r.initials} tone={r.you ? 'blue' : toneFor(r.name)} size={big ? 72 : 60} ring={big} />
      <p className="mt-1.5 max-w-full truncate text-[15px] font-semibold">
        {r.name.split(' ')[0]}
        {r.you ? ' (you)' : ''}
      </p>
      <p className="text-[13px] text-muted-foreground">{r.points.toLocaleString('en-IN')} pts</p>
      <div className={cn('mt-2 flex w-full items-start justify-center rounded-t-xl pt-2 text-[18px] font-bold', h, tone)}>{step}</div>
    </div>
  )
  return (
    <div className="flex items-end gap-2 px-1">
      {place(second, second.rank, 'h-[72px]', 'bg-muted text-muted-foreground')}
      {place(first, first.rank, 'h-[104px]', 'bg-tone-amber-soft text-tone-amber', true)}
      {place(third, third.rank, 'h-[56px]', 'bg-muted text-muted-foreground')}
    </div>
  )
}

/** Me: who is signed in, and sign out. */
export function StudentMe({ s }: { s: StStudentState }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-4">
      <h1 className="flex h-[48px] items-center text-[24px] font-bold tracking-tight">Me</h1>
      <section className="flex flex-col items-center rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
        <Initials text={s.me.initials} tone="blue" size={80} />
        <p className="mt-3 text-[20px] font-bold">{s.me.name}</p>
        <p className="text-[15px] text-muted-foreground">+91 {s.me.phone_masked}</p>
        <p className="mt-2 rounded-full bg-tone-blue-soft px-3 py-1 text-[14px] font-medium text-tone-blue">
          {s.program_name} · {s.batch_name}
        </p>
      </section>
      <Button
        variant="outline"
        className="h-[52px] w-full text-[16px]"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          await studentSignOut()
          qc.removeQueries({ queryKey: ['session', 'success-student'] })
          void navigate({ to: '/success', replace: true })
        }}
      >
        <LogOut aria-hidden /> Sign out
      </Button>
    </div>
  )
}
