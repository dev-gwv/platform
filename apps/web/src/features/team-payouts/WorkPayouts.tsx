import { useState } from 'react'
import { Check, IndianRupee, Plus } from 'lucide-react'
import type { TeamPayout } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label } from '@/shared/ui/input'
import { Select } from '@/shared/ui/select'
import { IconTile } from '@/shared/ui/icon-tile'
import { cn } from '@/shared/ui/cn'
import { todayInIndia } from '@/shared/ui/days-left'
import { parseAmount } from '@/shared/money/parse-amount'
import { useINR } from '@/shared/money/MoneyMask'
import { useDirectory } from '@/features/team/api'
import { ProjectPicker } from '@/features/projects/ProjectPicker'
import { useCreateTeamPayout, useTeamPayouts, useUpdatePayoutStatus } from './api'

const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

/** "Editing: Teaser · Sharma wedding", or the note alone. */
export function payoutWhatFor(p: Pick<TeamPayout, 'notes' | 'deliverable_title' | 'project_name'>, showProject: boolean): string {
  const parts = [p.deliverable_title ? `Editing: ${p.deliverable_title}` : p.notes, showProject ? p.project_name : null]
  return parts.filter(Boolean).join(' · ') || 'Payout'
}

/**
 * Payouts that are not a shoot seat -- an editor's fee, an extra helper, a
 * travel top-up -- each with who, what it was for and one tap to mark it paid.
 */
export function WorkPayoutRows({ items, showProject }: { items: readonly TeamPayout[]; showProject: boolean }) {
  const inr = useINR()
  const status = useUpdatePayoutStatus()
  return (
    <Card>
      <CardContent className="flex flex-col divide-y divide-border p-0">
        {items.map((p) => {
          const paid = p.status === 'completed'
          return (
            <div key={p.id} className={cn('flex flex-wrap items-center gap-3 px-4 py-3', paid && 'bg-success/[0.06]')}>
              <IconTile icon={IndianRupee} tone={paid ? 'green' : 'muted'} size="sm" />
              <div className="min-w-[10rem] flex-1">
                <p className="text-sm font-medium">{p.user_name ?? 'Someone'}</p>
                <p className="text-xs text-muted-foreground">{payoutWhatFor(p, showProject)}</p>
              </div>
              <p className="min-w-[6rem] text-right text-sm font-semibold tabular-nums">{inr(p.amount)}</p>
              {paid ? (
                <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-medium text-success">Paid</span>
              ) : (
                <>
                  <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning">
                    To pay{p.period_end ? ` · by ${day(p.period_end)}` : ''}
                  </span>
                  <Button size="sm" variant="outline" disabled={status.isPending} onClick={() => status.mutate({ id: p.id, status: 'completed' })}>
                    <Check className="size-4" aria-hidden /> Mark paid
                  </Button>
                </>
              )}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

/**
 * Add a crew payout that is not a shoot seat. Opened from a project (the
 * project is fixed) or from Money → Crew payouts (pick one, or none).
 */
export function AddPayoutDialog({
  projectId,
  projectName,
  deliverableId,
  whatFor,
  onClose,
}: {
  projectId?: string | undefined
  projectName?: string | null | undefined
  deliverableId?: string | undefined
  whatFor?: string | undefined
  onClose: () => void
}) {
  const people = useDirectory()
  const create = useCreateTeamPayout()
  const [who, setWho] = useState('')
  const [amountText, setAmountText] = useState('')
  const [note, setNote] = useState(whatFor ?? '')
  const [payBy, setPayBy] = useState(todayInIndia())
  const [project, setProject] = useState<{ id: string; name: string | null }>({ id: projectId ?? '', name: projectName ?? null })
  const amount = parseAmount(amountText)
  const ready = !!who && amount > 0 && !!payBy

  function save() {
    if (!ready) return
    const today = todayInIndia()
    create.mutate(
      {
        user_id: who,
        amount,
        period_start: payBy < today ? payBy : today,
        period_end: payBy,
        payment_mode: null,
        reference: null,
        notes: note.trim() || null,
        project_id: project.id || null,
        deliverable_id: deliverableId ?? null,
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Add a crew payout" className="max-w-md">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pay-who">Who</Label>
            <Select id="pay-who" value={who} onChange={(e) => setWho(e.target.value)} className={cn(!who && 'border-dashed border-warning/70 bg-warning/10')}>
              <option value="">Choose a person</option>
              {(people.data ?? []).map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.name ?? m.email}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pay-amount">Amount (₹)</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                placeholder="5000"
                className={cn(amount > 0 ? 'border-success/60' : 'border-dashed border-warning/70 bg-warning/10')}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pay-by">Pay by</Label>
              <Input id="pay-by" type="date" value={payBy} onChange={(e) => setPayBy(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pay-for">What for</Label>
            <Input id="pay-for" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reel edit, extra helper, travel…" />
          </div>
          {!projectId && (
            <div className="flex flex-col gap-1.5">
              <Label>Project (optional)</Label>
              <ProjectPicker
                value={project.id}
                label={project.name}
                noneLabel="No project"
                onChange={(id, name) => setProject({ id, name })}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!ready || create.isPending}>
            {create.isPending ? 'Saving…' : 'Add payout'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A project's editing and other payouts, under its shoot payouts. */
export function ProjectWorkPayouts({ projectId, projectName }: { projectId: string; projectName?: string | null }) {
  const q = useTeamPayouts({ project_id: projectId })
  const [adding, setAdding] = useState(false)
  const items = q.data?.items ?? []
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Editing and other payouts</h3>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden /> Add a payout
        </Button>
      </div>
      {items.length > 0 && <WorkPayoutRows items={items} showProject={false} />}
      {adding && <AddPayoutDialog projectId={projectId} projectName={projectName} onClose={() => setAdding(false)} />}
    </div>
  )
}
