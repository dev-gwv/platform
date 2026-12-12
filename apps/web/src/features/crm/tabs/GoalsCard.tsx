import { useEffect, useState } from 'react'
import { Target } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input, Label } from '@/shared/ui/input'
import { Skeleton } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useCrmSettings, useUpdateCrmSettings } from '../api'

/**
 * The two targets the Leads strip measures against (0322): calls a day for
 * each person ("18 of 40") and the month's booking goal ("Goal ₹20L · 71%").
 * The owner sets them, like the rest of CRM settings.
 */
export function GoalsCard() {
  const { session } = useAuth()
  const isOwner = !!session?.is_owner
  const { data, isLoading } = useCrmSettings()
  const save = useUpdateCrmSettings()
  const [calls, setCalls] = useState('')
  const [goal, setGoal] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    setCalls(String(data.daily_call_target))
    setGoal(data.monthly_booking_goal ? String(Math.round(data.monthly_booking_goal)) : '')
  }, [data])

  const savedGoal = data?.monthly_booking_goal ? String(Math.round(data.monthly_booking_goal)) : ''
  const changed = !!data && (calls !== String(data.daily_call_target) || goal !== savedGoal)

  function onSave() {
    setError(null)
    const n = Number(calls)
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      setError('Calls a day: between 1 and 1000.')
      return
    }
    const g = goal.trim() === '' ? null : Number(goal.replace(/[^\d]/g, ''))
    if (g !== null && (!Number.isFinite(g) || g < 1)) {
      setError('The booking goal is an amount in rupees.')
      return
    }
    save.mutate({ daily_call_target: n, monthly_booking_goal: g })
  }

  return (
    <Card id="crm-goals">
      <CardContent className="flex flex-col gap-3 p-4">
        <p className="flex items-center gap-2 font-medium">
          <Target className="size-4 text-muted-foreground" /> Daily calls and monthly goal
        </p>
        {isLoading ? (
          <Skeleton className="h-9 w-56" />
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="daily-call-target">Daily call target (each person)</Label>
              <Input
                id="daily-call-target"
                type="number"
                min={1}
                max={1000}
                value={calls}
                onChange={(e) => setCalls(e.target.value)}
                disabled={!isOwner}
                className="h-[40px] w-28"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="monthly-booking-goal">Monthly booking goal (₹)</Label>
              <Input
                id="monthly-booking-goal"
                inputMode="numeric"
                placeholder="e.g. 2000000"
                value={goal}
                onChange={(e) => setGoal(e.target.value.replace(/[^\d]/g, ''))}
                disabled={!isOwner}
                className={cn(
                  'h-[40px] w-40',
                  goal ? 'border-tone-green/60' : 'border-tone-amber/60 bg-tone-amber-soft/30',
                )}
              />
            </div>
            <Button className="h-[40px]" disabled={!isOwner || save.isPending || !changed} onClick={onSave}>
              Save
            </Button>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!isOwner && <p className="text-xs text-muted-foreground">Only the studio owner can change these.</p>}
      </CardContent>
    </Card>
  )
}
