import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { defaultDueAt } from '@ipc/domain'
import type { StAssignment, StBatch, StMission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Textarea } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { cn } from '@/shared/ui/cn'
import { useDeleteAssignment, useSaveAssignment } from '../api-work'
import { istInstant, istParts, istWhen } from '../format'
import { Field } from './MissionsTab'

/**
 * Add or edit an assignment (0326): a mission's weekly one, or a monthly one
 * for the batch. What to send, the proof asked for, the checks the AI makes
 * (plain sentences, any number up to twelve), and the deadline -- the
 * batch's default unless it is given its own. Always editable again.
 */

type Rule = 'none' | 'optional' | 'required'

interface Form {
  title: string
  instructions: string
  photos_min: string
  photos_max: string
  link_rule: Rule
  text_rule: Rule
  criteria: string[]
  ownDue: boolean
  due_date: string
  opens_date: string
  how_to_url: string
  help_email: string
}

function formOf(a: StAssignment | null, kind: 'weekly' | 'monthly'): Form {
  return {
    title: a?.title ?? '',
    instructions: a?.instructions ?? '',
    photos_min: String(a?.photos_min ?? 3),
    photos_max: String(a?.photos_max ?? 5),
    link_rule: a?.link_rule ?? 'optional',
    text_rule: a?.text_rule ?? 'optional',
    criteria: a?.criteria.length ? a.criteria : [''],
    ownDue: kind === 'monthly' || !!a?.due_custom,
    due_date: istParts(a?.due_at).date,
    opens_date: istParts(a?.opens_at).date,
    how_to_url: a?.how_to_url ?? '',
    help_email: a?.help_email ?? '',
  }
}

const RULES: { value: Rule; label: string }[] = [
  { value: 'none', label: 'No' },
  { value: 'optional', label: 'If they have one' },
  { value: 'required', label: 'Must' },
]

export function AssignmentDialog({
  batch,
  mission,
  assignment,
  kind,
  open,
  onOpenChange,
}: {
  batch: StBatch
  /** The mission a weekly one belongs to. */
  mission: Pick<StMission, 'id' | 'number' | 'title' | 'live_at'> | null
  assignment: StAssignment | null
  kind: 'weekly' | 'monthly'
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [f, setF] = useState<Form>(() => formOf(assignment, kind))
  const save = useSaveAssignment()
  const remove = useDeleteAssignment()
  useEffect(() => {
    if (open) setF(formOf(assignment, kind))
    // Only when the dialog opens; typing must not reset it.
  }, [open, assignment, kind])
  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }))
  const fallback =
    kind === 'weekly' ? defaultDueAt(mission?.live_at ?? null, batch.settings.deadline_days) : null
  const min = Math.max(0, Math.min(10, Number(f.photos_min) || 0))
  const max = Math.max(0, Math.min(10, Number(f.photos_max) || 0))
  const criteria = f.criteria.map((c) => c.trim()).filter(Boolean)
  const missing =
    !f.title.trim() ||
    (f.ownDue && !f.due_date) ||
    max < min ||
    (max === 0 && f.link_rule === 'none' && f.text_rule === 'none')

  function submit() {
    const body = {
      kind,
      mission_id: kind === 'weekly' ? (mission?.id ?? null) : null,
      title: f.title.trim(),
      instructions: f.instructions.trim(),
      photos_min: min,
      photos_max: max,
      link_rule: f.link_rule,
      text_rule: f.text_rule,
      criteria,
      opens_at: f.opens_date ? istInstant(f.opens_date, '00:00') : null,
      due_at: f.ownDue && f.due_date ? istInstant(f.due_date, '23:59') : null,
      how_to_url: f.how_to_url.trim() || null,
      help_email: f.help_email.trim() || null,
    }
    save.mutate(
      { batchId: batch.id, id: assignment?.id ?? null, body },
      {
        onSuccess: () => {
          toast.success(assignment ? 'Assignment saved.' : 'Assignment added.')
          onOpenChange(false)
        },
        onError: (e) =>
          toast.error(e instanceof ApiError ? e.message : 'We could not save the assignment.'),
      },
    )
  }

  const heading = assignment
    ? 'Edit assignment'
    : kind === 'monthly'
      ? 'New monthly assignment'
      : `Assignment for mission ${mission?.number ?? ''}`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={heading} className="max-w-2xl">
        <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
          {kind === 'weekly' && mission && (
            <p className="text-sm text-muted-foreground">
              Mission {mission.number} · {mission.title}
            </p>
          )}
          <Field label="Title">
            <Input
              value={f.title}
              onChange={set('title')}
              placeholder="Post 3 one-flash portraits and a 30-sec behind-the-scenes video"
              className={cn(!f.title.trim() && 'border-tone-amber')}
            />
          </Field>
          <Field label="What to send">
            <Textarea
              rows={3}
              value={f.instructions}
              onChange={set('instructions')}
              placeholder="Shoot indoors with one flash. Send your 3 best portraits and a short BTS clip."
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[110px_110px_1fr]">
            <Field label="Photos, fewest">
              <Input inputMode="numeric" value={f.photos_min} onChange={set('photos_min')} />
            </Field>
            <Field label="Photos, most">
              <Input
                inputMode="numeric"
                value={f.photos_max}
                onChange={set('photos_max')}
                aria-invalid={max < min}
              />
            </Field>
            <p className="self-end pb-2 text-sm text-muted-foreground">
              {max === 0 ? 'No photos asked for.' : 'Photos or screenshots, 0 = none, 10 at most.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="space-y-1">
              <p className="text-sm font-medium">YouTube or Drive video link</p>
              <Segmented
                label="Video link"
                value={f.link_rule}
                onChange={(v) => setF({ ...f, link_rule: v })}
                options={RULES}
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium">Written answer</p>
              <Segmented
                label="Written answer"
                value={f.text_rule}
                onChange={(v) => setF({ ...f, text_rule: v })}
                options={RULES}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">What the AI checks</p>
            {f.criteria.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  value={c}
                  onChange={(e) =>
                    setF((p) => ({
                      ...p,
                      criteria: p.criteria.map((x, j) => (j === i ? e.target.value : x)),
                    }))
                  }
                  placeholder={
                    [
                      '3 portraits, all indoors',
                      'One light source, shadow side visible',
                      'Video link opens',
                    ][i] ?? 'Another check, in plain words'
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove this check"
                  className="hover:text-destructive"
                  onClick={() =>
                    setF((p) => ({
                      ...p,
                      criteria: p.criteria.length > 1 ? p.criteria.filter((_, j) => j !== i) : [''],
                    }))
                  }
                >
                  <X aria-hidden />
                </Button>
              </div>
            ))}
            {f.criteria.length < 12 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setF((p) => ({ ...p, criteria: [...p.criteria, ''] }))}
              >
                <Plus aria-hidden /> Add a check
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              The AI sees the photos. For a video it sees only whether the link opens and its title.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-sm font-medium">Deadline</p>
              {kind === 'weekly' && (
                <Segmented
                  label="Deadline"
                  value={f.ownDue ? 'own' : 'batch'}
                  onChange={(v) =>
                    setF({
                      ...f,
                      ownDue: v === 'own',
                      due_date: f.due_date || istParts(fallback).date,
                    })
                  }
                  options={[
                    {
                      value: 'batch',
                      label: `${batch.settings.deadline_days} days after the live`,
                    },
                    { value: 'own', label: 'Its own date' },
                  ]}
                />
              )}
              {f.ownDue ? (
                <Input
                  type="date"
                  value={f.due_date}
                  onChange={set('due_date')}
                  className={cn('mt-1', !f.due_date && 'border-tone-amber')}
                  aria-label="Due date (11:59 pm India time)"
                />
              ) : (
                <p className="pt-1 text-sm text-muted-foreground">
                  {fallback ? `${istWhen(fallback)}` : 'Set when the live has a date'}
                </p>
              )}
              {f.ownDue && (
                <p className="text-xs text-muted-foreground">Due at 11:59 pm India time.</p>
              )}
            </div>
            <Field label="Opens on (optional)">
              <Input type="date" value={f.opens_date} onChange={set('opens_date')} />
              <p className="text-xs text-muted-foreground">
                {kind === 'weekly' ? 'Blank: it opens when the live has run.' : 'Blank: open now.'}
              </p>
            </Field>
            <Field label="How-to link">
              <Input
                value={f.how_to_url}
                onChange={set('how_to_url')}
                placeholder="https://youtu.be/…"
              />
            </Field>
            <Field label="Help email">
              <Input
                value={f.help_email}
                onChange={set('help_email')}
                placeholder={batch.settings.help_email ?? 'help@…'}
              />
            </Field>
          </div>
        </div>
        <DialogFooter className="mt-4">
          {assignment && (
            <Button
              variant="ghost"
              className="mr-auto hover:text-destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (
                  !window.confirm(
                    `Remove “${assignment.title}” and the ${assignment.submitted} sends on it?`,
                  )
                )
                  return
                remove.mutate(assignment.id, { onSuccess: () => onOpenChange(false) })
              }}
            >
              Remove
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={save.isPending || missing} onClick={submit}>
            {assignment ? 'Save' : 'Add assignment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
