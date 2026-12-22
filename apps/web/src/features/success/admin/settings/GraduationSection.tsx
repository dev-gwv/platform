import { useMemo, useState } from 'react'
import { GraduationCap } from 'lucide-react'
import type { StBatch, StOverview, StSettings } from '@ipc/contracts'
import { IconTile } from '@/shared/ui/icon-tile'
import { Input } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { Switch } from '@/shared/ui/switch'
import { Group, More, SectionFrame, useCarefulSave, useDraft } from './frame'
import { Field } from './kit'
import { attendanceOptions, clampNumber, draftKey, paidOnlyLabel, pointsWords, ruleSentence, stayedWords, whoSentence } from './logic'

interface Form {
  live: string
  till_end: string
  assignment: string
  late_pct: string
  bonus: string
  streak: string
  min_pct: string
  last_min: string
  work: 'sent' | 'passed'
  paid_only: boolean
  auto_issue: boolean
  may_miss: number
  attendance: number
}

const formOf = (s: StSettings): Form => ({
  live: String(s.points.live),
  till_end: String(s.points.till_end),
  assignment: String(s.points.assignment),
  late_pct: String(s.points.assignment_late_pct),
  bonus: String(s.points.ai_bonus_max),
  streak: String(s.points.streak_bonus),
  min_pct: String(s.stayed.min_pct),
  last_min: String(s.stayed.last_min),
  work: s.graduation.work,
  paid_only: s.graduation.paid_only,
  auto_issue: s.graduation.auto_issue,
  may_miss: s.graduation.may_miss,
  attendance: s.graduation.min_attendance_pct,
})

/** The form as settings: every number kept inside what a batch accepts. */
function settingsOf(f: Form, s: StSettings): StSettings {
  return {
    ...s,
    points: {
      live: clampNumber(f.live, 0, 10_000, s.points.live),
      till_end: clampNumber(f.till_end, 0, 10_000, s.points.till_end),
      assignment: clampNumber(f.assignment, 0, 10_000, s.points.assignment),
      assignment_late_pct: clampNumber(f.late_pct, 0, 100, s.points.assignment_late_pct),
      ai_bonus_max: clampNumber(f.bonus, 0, 10_000, s.points.ai_bonus_max),
      streak_bonus: clampNumber(f.streak, 0, 10_000, s.points.streak_bonus),
    },
    stayed: { min_pct: clampNumber(f.min_pct, 1, 100, s.stayed.min_pct), last_min: clampNumber(f.last_min, 0, 120, s.stayed.last_min) },
    graduation: { work: f.work, may_miss: f.may_miss, min_attendance_pct: f.attendance, paid_only: f.paid_only, auto_issue: f.auto_issue },
  }
}

/** What earns points, and who graduates (0344): the rule is the batch's own and reads back as two sentences while it is changed. */
export function GraduationSection({ batch, overview, fresh }: { batch: StBatch; overview: StOverview | null; fresh: boolean }) {
  const careful = useCarefulSave(batch, fresh)
  const server = useMemo(() => formOf(batch.settings), [batch.settings])
  const { value: f, set, dirty, reset, kept } = useDraft(server, draftKey(batch.id, 'points'))
  const [morePoints, setMorePoints] = useState(false)
  const [moreRule, setMoreRule] = useState(false)
  const box = (k: keyof Form) => ({ inputMode: 'numeric' as const, value: String(f[k]), onChange: (e: { target: { value: string } }) => set((p) => ({ ...p, [k]: e.target.value })) })

  const next = settingsOf(f, batch.settings)
  const p = next.points
  const total = p.live + p.till_end + p.assignment + p.ai_bonus_max
  const count = { missions: overview?.missions.filter((m) => m.work).length ?? 0, monthly: overview?.monthly.length ?? 0 }

  return (
    <SectionFrame title={fresh ? 'Points and graduation' : 'Points'} dirty={dirty} kept={kept} busy={careful.busy} onSave={() => void careful.save({ settings: next }, { done: 'Saved.' }).then((saved) => saved && reset())}>
      <Group title="Points for a mission">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Came to the live class">
            <Input {...box('live')} />
          </Field>
          <Field label="Stayed till the end">
            <Input {...box('till_end')} />
          </Field>
          <Field label="Assignment on time">
            <Input {...box('assignment')} />
          </Field>
        </div>
        <p className="text-sm">
          A mission is worth up to {total.toLocaleString('en-IN')} points. Assignment: {pointsWords(p).replace(/^On time/, 'on time')}.
        </p>
        <More open={morePoints} onToggle={() => setMorePoints((o) => !o)}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="A late assignment earns (%)">
              <Input {...box('late_pct')} />
            </Field>
            <Field label="Quality bonus, up to">
              <Input {...box('bonus')} />
            </Field>
            <Field label="Streak bonus a week (0 = off)">
              <Input {...box('streak')} />
            </Field>
            <Field label="Stayed: % of the live class">
              <Input {...box('min_pct')} />
            </Field>
            <Field label="…and there for the last (minutes)">
              <Input {...box('last_min')} />
            </Field>
          </div>
          <p className="text-sm text-muted-foreground">{stayedWords(next.stayed.min_pct, next.stayed.last_min)}</p>
        </More>
      </Group>

      {fresh && (
        <Group title="Graduation">
          <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
            <IconTile icon={GraduationCap} tone="green" />
            <p className="min-w-0 text-sm" aria-live="polite">
              <span className="block font-semibold">{ruleSentence(next.graduation, count)}</span>
              <span className="block text-muted-foreground">{whoSentence(next.graduation, overview?.course.done ?? false)}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-sm font-medium">An assignment counts once it is</span>
            <Segmented
              label="An assignment counts once it is"
              value={f.work}
              onChange={(work) => set((prev) => ({ ...prev, work }))}
              options={[
                { value: 'sent', label: 'Sent' },
                { value: 'passed', label: 'Passed' },
              ]}
            />
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-3 py-3">
            <Switch checked={f.paid_only} onChange={(paid_only) => set((prev) => ({ ...prev, paid_only }))} label={paidOnlyLabel(overview?.paid.matched ?? 0, overview?.students ?? batch.members)} />
            <Switch checked={f.auto_issue} onChange={(auto_issue) => set((prev) => ({ ...prev, auto_issue }))} label="Give certificates by themselves" />
          </div>
          <More open={moreRule} onToggle={() => setMoreRule((o) => !o)}>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-sm font-medium">Assignments a student may miss</span>
                <Segmented
                  label="Assignments a student may miss"
                  value={String(Math.min(5, f.may_miss))}
                  onChange={(v) => set((prev) => ({ ...prev, may_miss: Number(v) }))}
                  options={[0, 1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 0 ? 'None' : String(n) }))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-sm font-medium">Live classes they must come to</span>
                <Segmented
                  label="Live classes they must come to"
                  value={String(f.attendance)}
                  onChange={(v) => set((prev) => ({ ...prev, attendance: Number(v) }))}
                  options={attendanceOptions(f.attendance).map((o) => ({ value: String(o.value), label: o.label }))}
                />
              </div>
            </div>
          </More>
        </Group>
      )}
    </SectionFrame>
  )
}
