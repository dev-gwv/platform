import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { defaultDueAt } from '@ipc/domain'
import type { StAssignment, StBatch, StMission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Textarea } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { Skeleton } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { useOverview } from '../api'
import { useDeleteAssignment, useSaveAssignment } from '../api-work'
import { istInstant, istParts, istWhen, plural } from '../format'
import { Field } from './parts'
import { certificatesGoOut, removeAssignmentWords } from './week'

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
  loading = false,
  failed = false,
  onRetry,
  open,
  onOpenChange,
}: {
  batch: StBatch
  /** The mission a weekly one belongs to. */
  mission: Pick<StMission, 'id' | 'number' | 'title' | 'live_at'> | null
  assignment: StAssignment | null
  kind: 'weekly' | 'monthly'
  /** The assignment to edit is still on its way: the form waits for it rather than opening blank. */
  loading?: boolean
  /** It could not be loaded: say so, never a blank form that would overwrite it. */
  failed?: boolean
  onRetry?: () => void
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [f, setF] = useState<Form>(() => formOf(assignment, kind))
  const [more, setMore] = useState(false)
  const save = useSaveAssignment()
  const remove = useDeleteAssignment()
  const confirm = useConfirm()
  // Taking an assignment away can leave students with everything sent: said before it is removed, but only when a certificate would really go out.
  const overview = useOverview(batch.id).data
  const givesNow = !!overview && certificatesGoOut(overview)
  useEffect(() => {
    if (!open) return
    setF(formOf(assignment, kind))
    // The deadline and the links sit behind More unless this assignment already uses them.
    setMore(kind === 'monthly' || !!assignment?.due_custom || !!assignment?.opens_at || !!assignment?.how_to_url || !!assignment?.help_email)
    // Only when the dialog opens, or the assignment it waits for arrives; typing must not reset it.
  }, [open, assignment?.id, kind])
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

  async function removeIt() {
    if (!assignment) return
    const yes = await confirm({
      title: `Remove “${assignment.title}”?`,
      description: removeAssignmentWords(assignment.submitted, givesNow),
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (!yes) return
    remove.mutate(assignment.id, {
      onSuccess: () => {
        toast.success('Assignment removed.')
        onOpenChange(false)
      },
      onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not remove the assignment.'),
    })
  }

  const heading = assignment
    ? 'Edit assignment'
    : kind === 'monthly'
      ? 'New monthly assignment'
      : `Assignment for Mission ${mission?.number ?? ''}`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The form scrolls inside; the title and the buttons at the foot stay where they are. */}
      <DialogContent title={heading} className="flex max-w-2xl flex-col overflow-hidden pb-0">
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 pb-1">
        {failed ? (
          <ErrorState message="The assignment did not load." {...(onRetry ? { onRetry } : {})} />
        ) : loading ? (
          <div className="space-y-3" role="status" aria-label="Loading">
            <Skeleton className="h-9" />
            <Skeleton className="h-20" />
            <Skeleton className="h-9" />
          </div>
        ) : (
        <div className="space-y-3">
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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[110px_110px_1fr]">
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
            <p className="col-span-2 self-end text-sm text-muted-foreground sm:col-span-1 sm:pb-2">
              {max === 0 ? 'No photos asked for.' : max < min ? 'The most cannot be fewer than the fewest.' : `${min === max ? max : `${min} to ${max}`} photos or screenshots, 10 at most.`}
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
                  variant="outline"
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

          {!more && (
            <Button variant="outline" size="sm" onClick={() => setMore(true)}>
              Deadline and links
            </Button>
          )}
          {more && (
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
                      label: `${plural(batch.settings.deadline_days, 'day')} after the live class`,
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
                  {fallback ? `${istWhen(fallback)}` : 'Set once the live class has a date'}
                </p>
              )}
              {f.ownDue && (
                <p className="text-xs text-muted-foreground">Due at 11:59 pm India time.</p>
              )}
            </div>
            <Field label={kind === 'weekly' ? 'Opens on (blank: after the live class)' : 'Opens on (blank: now)'}>
              <Input type="date" value={f.opens_date} onChange={set('opens_date')} />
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
          )}
        </div>
        )}
        </div>
        <DialogFooter className="mb-0 mt-0">
          {assignment && (
            <Button
              variant="outline"
              className="mr-auto hover:border-destructive hover:text-destructive"
              disabled={remove.isPending}
              onClick={() => void removeIt()}
            >
              Remove
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={save.isPending || missing || loading || failed} onClick={submit}>
            {assignment ? 'Save' : 'Add assignment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
