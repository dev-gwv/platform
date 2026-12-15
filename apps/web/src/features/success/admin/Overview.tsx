import { MessageCircle } from 'lucide-react'
import type { StOverview } from '@ipc/contracts'
import { buildWhatsAppUrl } from '@ipc/contracts'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { Initials, toneFor } from '../student/StudentShell'
import { useOverview } from '../api'
import { istDay, minutesText } from '../format'

/** The batch at a glance (0324): five numbers, the missions, and who is at risk. */
export function Overview({ batchId, onMissions }: { batchId: string; onMissions: () => void }) {
  const q = useOverview(batchId)
  if (q.isPending) return <SkeletonCards count={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const o = q.data
  return (
    <div className="flex flex-col gap-5">
      <Strip o={o} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <MissionsCard o={o} onMissions={onMissions} />
        <AtRisk o={o} />
      </div>
    </div>
  )
}

function Strip({ o }: { o: StOverview }) {
  const cells = [
    { label: 'Students', value: String(o.students), line: `${o.linked} linked their phone`, tone: 'text-foreground' },
    {
      label: 'Came to last live',
      value: o.last_live ? String(o.last_live.came) : '—',
      line: o.last_live ? `${o.last_live.pct}% · ${o.last_live.stayed} stayed till the end` : 'No live has run yet',
      tone: 'text-tone-green',
    },
    { label: 'Average success', value: `${o.average_success}%`, line: 'Points earned of points possible', tone: 'text-tone-blue' },
    { label: 'Unmatched Zoom names', value: String(o.unmatched), line: o.unmatched ? 'To link on Missions' : 'Everyone matched', tone: o.unmatched ? 'text-tone-violet' : 'text-foreground' },
    { label: 'At risk', value: String(o.at_risk.length), line: 'Missed 2 in a row', tone: o.at_risk.length ? 'text-tone-rose' : 'text-foreground' },
  ]
  return (
    <section className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card shadow-sm sm:grid-cols-3 lg:grid-cols-5">
      {cells.map((c, i) => (
        <div key={c.label} className={cn('border-border px-5 py-4', i > 0 && 'lg:border-l', 'border-b lg:border-b-0')}>
          <p className="text-sm text-muted-foreground">{c.label}</p>
          <p className={cn('text-3xl font-bold tracking-tight', c.tone)}>{c.value}</p>
          <p className="text-sm text-muted-foreground">{c.line}</p>
        </div>
      ))}
    </section>
  )
}

function MissionsCard({ o, onMissions }: { o: StOverview; onMissions: () => void }) {
  // The lives that have run, newest first, then the next one.
  const past = o.missions.filter((m) => m.past).reverse()
  const next = o.missions.find((m) => !m.past)
  const shown = [...(next ? [next] : []), ...past].slice(0, 6)
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-baseline justify-between px-5 pb-2 pt-4">
        <h2 className="text-lg font-semibold">Missions</h2>
        <button type="button" onClick={onMissions} className="text-sm text-muted-foreground hover:text-foreground">
          From Zoom, matched to the paid list · All missions
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="w-14 px-5 py-2 font-medium" />
              <th className="py-2 font-medium">Mission</th>
              <th className="px-3 py-2 text-right font-medium">Registered</th>
              <th className="px-3 py-2 text-right font-medium">Came</th>
              <th className="px-5 py-2 text-right font-medium">Till end</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} className="border-b border-border last:border-b-0">
                <td className="px-5 py-3 font-semibold text-tone-blue">M{m.number}</td>
                <td className="py-3">
                  <p className="font-semibold">{m.title}</p>
                  <p className="text-muted-foreground">
                    {m.live_at ? istDay(m.live_at) : 'No date'} · {minutesText(m.duration_min)}
                    {!m.past && <span className="ml-2 rounded-full bg-tone-blue-soft px-2 py-0.5 text-xs font-medium text-tone-blue">Next</span>}
                    {m.unmatched > 0 && <span className="ml-2 rounded-full bg-tone-violet-soft px-2 py-0.5 text-xs font-medium text-tone-violet">{m.unmatched} to link</span>}
                  </p>
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{m.registered}</td>
                <td className="px-3 py-3 text-right tabular-nums">{m.came ?? (m.past ? <span className="text-tone-amber">Not in yet</span> : '—')}</td>
                <td className="px-5 py-3 text-right tabular-nums">{m.till_end ?? '—'}</td>
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                  No missions yet. Press New mission.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** A nudge on WhatsApp, in the studio's own words; WA Sender comes later. */
export function nudgeText(name: string, reason: string, program: string): string {
  const first = name.trim().split(/\s+/)[0] ?? name
  return `Hi ${first}, we missed you at the last lives of ${program} (${reason.toLowerCase()}). The recordings are waiting in your Success Tracker: ${window.location.origin}/success . See you at the next live!`
}

function AtRisk({ o }: { o: StOverview }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center justify-between border-b border-border pb-2">
        <h2 className="text-lg font-semibold">At risk this week</h2>
        <span className="rounded-full bg-tone-rose-soft px-2 py-0.5 text-sm font-semibold text-tone-rose">{o.at_risk.length}</span>
      </div>
      {o.at_risk.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Nobody has missed two lives in a row.</p>
      ) : (
        <ul className="divide-y divide-border">
          {o.at_risk.slice(0, 8).map((r) => {
            const text = nudgeText(r.name, r.reason, o.batch.program_name)
            return (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <Initials text={initials(r.name)} tone={toneFor(r.name)} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{r.name}</p>
                  <p className="text-sm text-tone-rose">{r.reason}</p>
                </div>
                <a
                  href={buildWhatsAppUrl(r.phone, text)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => void navigator.clipboard?.writeText(text).catch(() => undefined)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-muted px-3 text-sm font-medium hover:bg-accent"
                >
                  <MessageCircle className="size-4" aria-hidden /> Nudge
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
