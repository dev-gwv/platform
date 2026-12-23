import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { SkeletonList } from '@/shared/ui/skeleton'
import { StatusBadge } from '@/shared/ui/status-badge'
import { useBrainPlatform, useSaveBrainPlatform } from './api'

const usd = (n: number) => `$${n.toFixed(2)}`

/** Platform → Help: the brain runs on our Claude key, so here is its switch, its model and what it may cost us. */
export function BrainPlatformCard() {
  const q = useBrainPlatform()
  const save = useSaveBrainPlatform()
  const [on, setOn] = useState(true)
  const [model, setModel] = useState('')
  const [questions, setQuestions] = useState('')
  const [cap, setCap] = useState('')
  const d = q.data
  useEffect(() => {
    if (!d) return
    setOn(d.brain_enabled)
    setModel(d.brain_model)
    setQuestions(String(d.brain_daily_questions))
    setCap(String(d.brain_daily_usd))
  }, [d])
  if (q.isLoading) return <SkeletonList rows={3} />
  if (!d) return null
  const n = Number(questions)
  const c = Number(cap)
  const good = questions.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 1000 && cap.trim() !== '' && c >= 0 && c <= 10_000 && /^[A-Za-z0-9._-]{1,80}$/.test(model.trim())
  const changed = on !== d.brain_enabled || model.trim() !== d.brain_model || n !== d.brain_daily_questions || c !== d.brain_daily_usd
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold">Studio brain</p>
          <StatusBadge tone={d.ready ? 'success' : 'warning'}>{d.ready ? 'Claude key is set on the server' : 'No Claude key on the server'}</StatusBadge>
        </div>
        {!d.ready && <p className="text-sm">Add ANTHROPIC_API_KEY to the server’s .env and deploy. Until then only studios with their own AI can ask.</p>}
        <p className="text-sm">
          <b>{usd(d.spent_today_usd)}</b> of {usd(d.brain_daily_usd)} spent today. In 30 days: <b>{usd(d.spent_30_days_usd)}</b> for {d.questions_30_days} questions from {d.studios_30_days} studios
          {d.own_key_studios > 0 ? `; ${d.own_key_studios} use their own AI` : ''}.
        </p>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="size-4" />
          Studios can use the brain
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Questions a studio a day
            <Input inputMode="numeric" value={questions} onChange={(e) => setQuestions(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Most to spend a day, all studios ($)
            <Input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Claude model
            <Input value={model} onChange={(e) => setModel(e.target.value)} />
          </label>
        </div>
        <Button
          className="self-start"
          disabled={!changed || !good || save.isPending}
          onClick={() =>
            save.mutate(
              { brain_enabled: on, brain_model: model.trim(), brain_daily_questions: n, brain_daily_usd: c },
              { onSuccess: () => toast.success('Saved'), onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not save that.') },
            )
          }
        >
          Save
        </Button>
      </CardContent>
    </Card>
  )
}
