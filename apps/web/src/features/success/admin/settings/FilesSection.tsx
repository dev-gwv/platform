import { useMemo } from 'react'
import type { StBatch, StOverview } from '@ipc/contracts'
import { Input } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { Group, SectionFrame, useCarefulSave, useDraft } from './frame'
import { clampNumber, deadlineWords, draftKey, indiaWeekday, keepOptions, storedWords } from './logic'

interface Form {
  days: string
  keep: number
}

/** When an assignment is due, and how long the photos students send are kept (0344). */
export function FilesSection({ batch, overview, fresh }: { batch: StBatch; overview: StOverview | null; fresh: boolean }) {
  const careful = useCarefulSave(batch, fresh)
  const s = batch.settings
  const server = useMemo<Form>(() => ({ days: String(s.deadline_days), keep: s.keep_files_days }), [s.deadline_days, s.keep_files_days])
  const { value: f, set, dirty, reset, kept } = useDraft(server, draftKey(batch.id, 'files'))

  const days = clampNumber(f.days, 0, 60, 4)
  const preset = ['3', '4', '5'].includes(f.days) ? (f.days as '3' | '4' | '5') : 'other'
  // The day this batch really meets, so the sentence names the real deadline day.
  const live = overview?.missions.find((m) => m.number === overview.mission_now)?.live_at ?? overview?.missions.find((m) => m.live_at)?.live_at ?? null
  const weekday = live ? indiaWeekday(live) : 0

  return (
    <SectionFrame
      title={fresh ? 'Assignments and files' : 'Assignments'}
      dirty={dirty}
      kept={kept}
      busy={careful.busy}
      onSave={() => void careful.save({ settings: { ...s, deadline_days: days, keep_files_days: f.keep } }, { done: 'Saved.' }).then((saved) => saved && reset())}
    >
      <Group title="Deadline">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Days after the live class"
            value={preset}
            onChange={(v) => set({ ...f, days: v === 'other' ? (preset === 'other' ? f.days : '7') : v })}
            options={[
              { value: '3', label: '3 days' },
              { value: '4', label: '4 days' },
              { value: '5', label: '5 days' },
              { value: 'other', label: 'Other' },
            ]}
          />
          {preset === 'other' && <Input inputMode="numeric" value={f.days} onChange={(e) => set({ ...f, days: e.target.value })} className="w-20" aria-label="Days after the live class" />}
        </div>
        <p className="text-sm">{deadlineWords(days, weekday)}</p>
      </Group>

      {fresh && (
        <Group title="Photos and files">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
            <span>Remove photos and files</span>
            <Segmented label="Remove photos and files after" value={String(f.keep)} onChange={(v) => set({ ...f, keep: Number(v) })} options={keepOptions(f.keep).map((o) => ({ value: String(o.value), label: o.label }))} />
            {f.keep > 0 && <span>after a send passes.</span>}
          </div>
          <p className="text-sm text-muted-foreground">
            {f.keep > 0 ? 'Work waiting for your check is kept until you check it, 30 days at most.' : 'Every photo and file is kept. Your plan’s storage fills up over time.'}
          </p>
          {overview && <p className="text-sm font-medium">{storedWords(overview.files_bytes, overview.files_waiting_bytes)}</p>}
        </Group>
      )}
    </SectionFrame>
  )
}

