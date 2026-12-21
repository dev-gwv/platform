import { useMemo, useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { shootListItem, type LeaveRequest, type ShootListItem, type TeamMember, type TeamSlot } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { todayInIndia } from '@/shared/ui/days-left'
import { useBookSlots } from '@/features/allocation/api'
import { copyResultLine, isLive, localDay, sameCrewPlan, shootHours, suggestedPayout } from './assign'

const list = shootListItem.array()

/** "Mehendi and Wedding", "Haldi, Mehendi and Wedding". */
function names(xs: readonly string[]): string {
  if (xs.length <= 1) return xs[0] ?? ''
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}

/**
 * "Book the same people for Mehendi and Wedding?" -- once a day has its crew,
 * one tap books them on the project's other coming days in the same roles,
 * at each day's own hours and usual rates. Busy, on-leave and unneeded seats
 * are skipped and the toast names who and why. Hidden when there is nothing
 * to copy.
 */
export function CopyTeamBar({
  shoot,
  slots,
  members,
  leaves,
}: {
  shoot: ShootListItem
  slots: readonly TeamSlot[]
  members: readonly TeamMember[]
  leaves: readonly Pick<LeaveRequest, 'user_id' | 'start_date' | 'end_date' | 'half_day' | 'status'>[]
}) {
  const { session } = useAuth()
  const book = useBookSlots()
  const shoots = useQuery({
    queryKey: ['shoots', 'project', shoot.project_id],
    queryFn: () => callApi(`/shoots?project_id=${shoot.project_id}`, { responseSchema: list }),
    enabled: !!session && !!shoot.project_id,
    staleTime: 15_000,
  })
  const today = todayInIndia()
  const byId = useMemo(() => new Map(members.map((m) => [m.user_id, m])), [members])
  // The functions to copy to: every coming one, until the studio unticks some.
  const [off, setOff] = useState<Set<string>>(new Set())

  const plan = useMemo(() => {
    const crew = slots
      .filter((s) => s.shoot_id === shoot.id && isLive(s) && s.service_name)
      .map((s) => ({ user_id: s.user_id, name: byId.get(s.user_id)?.name ?? s.user_name ?? 'Someone', role: s.service_name! }))
    // Any other coming function, whatever roles it lists (owner, 21 Dec: "the
    // same team has to go to the second function").
    const coming = (shoots.data ?? []).filter((t) => t.id !== shoot.id && t.status !== 'cancelled' && (!t.start_at || localDay(t.start_at) >= today))
    const targets = coming.filter((t) => !off.has(t.id))
    return { crew, coming, targets, ...sameCrewPlan({ crew, targets, slots, leaves, addMissing: true }) }
  }, [slots, shoot.id, shoots.data, byId, leaves, today, off])

  if (plan.crew.length === 0 || plan.coming.length === 0) return null
  const days = [...new Set(plan.book.map((b) => b.shoot_name))]
  const people = new Set(plan.crew.map((c) => c.user_id)).size

  async function copy() {
    const items = plan.book.map((b) => {
      const m = byId.get(b.user_id)
      const t = plan.targets.find((x) => x.id === b.shoot_id)
      const rate = m ? suggestedPayout(m, { shootName: b.shoot_name, hours: t ? shootHours(t) : null }) : null
      return {
        user_id: b.user_id,
        shoot_id: b.shoot_id,
        service_name: b.service_name,
        start_at: b.start_at,
        end_at: b.end_at,
        ...(rate != null ? { estimated_cost: rate } : {}),
        cost_status: 'tentative' as const,
      }
    })
    try {
      const { results } = await book.mutateAsync(items)
      const ok = results.filter((r) => r.id).length
      const refused = results
        .filter((r) => !r.id)
        .map((r) => ({ ...plan.book[r.index]!, name: byId.get(plan.book[r.index]!.user_id)?.name ?? 'Someone', why: 'busy' as const }))
      toast.success(copyResultLine(ok, [...plan.skipped, ...refused]))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not book them.')
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border-2 border-primary/40 bg-primary/5 px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Copy className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 font-semibold">
          Copy this team ({people} {people === 1 ? 'person' : 'people'}) to other functions
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Functions to copy to">
        {plan.coming.map((t) => {
          const on = !off.has(t.id)
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={on}
              onClick={() => setOff((x) => { const n = new Set(x); if (on) n.add(t.id); else n.delete(t.id); return n })}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium',
                on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground',
              )}
            >
              {on && <Check className="size-3" aria-hidden />} {t.name}
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {plan.book.length
            ? `Books them on ${names(days)} at each function's own time. Anyone busy then is skipped.`
            : 'Everyone is already on those functions, or busy then.'}
        </span>
        <Button size="sm" onClick={() => void copy()} disabled={book.isPending || plan.book.length === 0}>
          {book.isPending ? <Loader2 className="animate-spin" /> : <Copy />} Copy to {plan.targets.length} {plan.targets.length === 1 ? 'function' : 'functions'}
        </Button>
      </div>
    </div>
  )
}
