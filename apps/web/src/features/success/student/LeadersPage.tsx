import { useEffect, useState } from 'react'
import type { StLeaders, StStudentState } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { cn } from '@/shared/ui/cn'
import { Skeleton } from '@/shared/ui/skeleton'
import { useStudentLeaders } from '../student-api'
import { knownOther, leadersLine, rememberOther, sameBoard } from './leaders-line'
import { PointsRow } from './PointsSheet'
import { Initials, toneFor } from './StudentShell'
import { OUTLINE, PRIMARY } from './ui'
import { W, num } from './words'

type Row = StLeaders['rows'][number]

/** Leaders (0324): where you stand in one line, the top three on a podium, everyone else below, you highlighted. */
export function StudentLeaders({ s }: { s: StStudentState }) {
  const [scope, setScope] = useState<'batch' | 'all'>('batch')
  const batch = useStudentLeaders('batch')
  // The switch shows only when there is another batch. That is learnt from the All-time board, once a day.
  const [known] = useState(() => knownOther(s.batch_name, Date.now()))
  const all = useStudentLeaders('all', batch.isSuccess && (known === null || scope === 'all'))
  const compared = batch.data && all.data ? !sameBoard(batch.data.rows, all.data.rows) : null
  const other = compared ?? known === true
  useEffect(() => {
    if (compared !== null) rememberOther(s.batch_name, compared, Date.now())
  }, [compared, s.batch_name])
  const q = scope === 'all' && other ? all : batch
  const rows = q.data?.rows ?? []
  const [showAll, setShowAll] = useState(false)
  const line = q.data ? leadersLine(rows) : null
  const started = rows.some((r) => r.points > 0)
  const top = started ? rows.slice(0, 3) : []
  const rest = top.length === 3 ? rows.slice(3) : rows
  // The top ten and you; everyone on a tap.
  const shown = showAll ? rest : rest.filter((r, i) => i < 7 || r.you)
  return (
    <div className="space-y-4">
      <header className="flex min-h-[48px] items-center justify-between gap-2">
        <h1 className="text-[24px] font-bold tracking-tight">{W.leaders.title}</h1>
        {other && (
          <div role="group" aria-label={W.leaders.which} className="inline-flex min-w-0 rounded-full border border-border bg-card p-1 shadow-sm">
            {(['batch', 'all'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setScope(k)}
                aria-pressed={scope === k}
                className={cn('h-[44px] min-w-0 truncate rounded-full px-4 text-[14px] font-medium', scope === k ? 'bg-tone-blue text-white' : 'text-muted-foreground')}
              >
                {k === 'batch' ? s.batch_name : W.leaders.allTime}
              </button>
            ))}
          </div>
        )}
      </header>

      {q.isPending ? (
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      ) : q.isError ? (
        <div className="mx-auto max-w-[320px] space-y-3 py-10 text-center" role="alert">
          <p className="text-[17px] font-semibold">{W.common.didNotLoad}</p>
          <p className="text-[15px] text-muted-foreground">{q.error instanceof ApiError ? q.error.message : W.common.wrong}</p>
          <button type="button" className={PRIMARY} onClick={() => void q.refetch()}>
            {W.common.tryAgain}
          </button>
        </div>
      ) : (
        <>
          {line && <p className="rounded-2xl border border-tone-blue/30 bg-tone-blue-soft px-4 py-3 text-[16px] font-semibold leading-snug text-tone-blue">{line}</p>}
          {top.length === 3 && <Podium rows={top} />}
          {started && shown.length > 0 && (
            <ol className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              {shown.map((r, i) => (
                <li key={`${i}-${r.rank}`} className={cn('flex min-h-[64px] items-center gap-3 border-b border-border px-4 last:border-b-0', r.you && 'bg-tone-blue-soft')}>
                  <span className="w-6 shrink-0 text-[16px] font-semibold text-muted-foreground">{r.rank}</span>
                  <Initials text={r.initials} tone={r.you ? 'blue' : toneFor(r.name)} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold">
                      {r.name}
                      {r.you ? W.leaders.you : ''}
                    </span>
                    {r.past > 0 && <span className="block truncate text-[13px] text-muted-foreground">{W.leaders.came(r.attended, r.past)}</span>}
                  </span>
                  <span className="shrink-0 text-[18px] font-bold text-tone-blue">{num(r.points)}</span>
                </li>
              ))}
            </ol>
          )}
          {started && shown.length < rest.length && (
            <button type="button" className={OUTLINE} onClick={() => setShowAll(true)}>
              {W.leaders.showAll(rows.length)}
            </button>
          )}
        </>
      )}

      <PointsRow lines={s.how_points} />
    </div>
  )
}

function Podium({ rows }: { rows: Row[] }) {
  const [first, second, third] = rows as [Row, Row, Row]
  const place = (r: Row, h: string, tone: string, big = false) => (
    <div className="flex min-w-0 flex-1 flex-col items-center">
      <Initials text={r.initials} tone={r.you ? 'blue' : toneFor(r.name)} size={big ? 72 : 60} ring={big} />
      <p className="mt-1.5 max-w-full truncate text-[15px] font-semibold">
        {r.name.split(' ')[0]}
        {r.you ? W.leaders.you : ''}
      </p>
      <p className="text-[13px] text-muted-foreground">{W.leaders.pts(r.points)}</p>
      <div className={cn('mt-2 flex w-full items-start justify-center rounded-t-xl pt-2 text-[18px] font-bold', h, tone)}>{r.rank}</div>
    </div>
  )
  return (
    <div className="flex items-end gap-2 px-1 pt-1">
      {place(second, 'h-[72px]', 'bg-muted text-muted-foreground')}
      {place(first, 'h-[104px]', 'bg-[#f2a618]/20 text-[#9a6a00] dark:text-[#f2a618]', true)}
      {place(third, 'h-[56px]', 'bg-muted text-muted-foreground')}
    </div>
  )
}
