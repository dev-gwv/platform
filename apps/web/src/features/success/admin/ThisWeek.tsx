import { useRef, useState } from 'react'
import {
  CalendarClock,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  GraduationCap,
  Link2,
  Palette,
  UserPlus,
  Users,
  Video,
  type LucideIcon,
} from 'lucide-react'
import type { StBatch } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { IconTile } from '@/shared/ui/icon-tile'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { cn } from '@/shared/ui/cn'
import { useOverview } from '../api'
import { useAssignments } from '../api-work'
import { useReminders } from './api-reminders'
import { readZoomFile } from './AttendanceDialog'
import { Panel, TONE_BOX, TONE_TILE, copyWords, useGo } from './parts'
import { offersRemindEveryone, remindCounts, rowMarks } from './remind-logic'
import { chipOf, studentLink } from './sends'
import { finishSave } from './settings/careful'
import { useCarefulSave } from './settings/frame'
import { TrackerDialogs, type Opened } from './TrackerDialogs'
import {
  classToday,
  currentMission,
  endedWords,
  graduationLine,
  missionTitle,
  needRows,
  nextLine,
  remindEveryoneWords,
  settingUp,
  setupSteps,
  weekSteps,
  type NeedGo,
  type NextAction,
  type Ov,
  type OvMission,
  type SetupKey,
  type Step,
  type StepButton,
} from './week'
import { useZoomRead } from './zoom-read'

const AMBER_BUTTON = 'bg-tone-amber text-white hover:bg-tone-amber/90'

const STEP_ICON: Record<Step['key'], LucideIcon> = {
  live: Video,
  attendance: Users,
  assignment: ClipboardList,
  checked: CheckCheck,
}
const SETUP_ICON: Record<SetupKey, LucideIcon> = {
  students: UserPlus,
  zoom: Video,
  certificate: Palette,
  join: Link2,
}

/**
 * This week (0344): the current mission as one card of four steps, the line
 * about the next one, what needs the admin, and where the batch stands on
 * graduating. A new batch shows its four set-up steps instead, and a course
 * that has run shows how it ended.
 */
export function ThisWeek({ batch }: { batch: StBatch }) {
  const q = useOverview(batch.id)
  const assignments = useAssignments(batch.id)
  // Null on an older server (the website is updated first): then Remind everyone is not drawn.
  const reminders = useReminders(batch.id).data ?? null
  const [opened, setOpened] = useState<Opened>(null)
  const [allNeeds, setAllNeeds] = useState(false)
  const go = useGo()
  const zoom = useZoomRead()
  const filePicker = useRef<HTMLInputElement>(null)
  const fileFor = useRef<string | null>(null)

  if (q.isPending) return <SkeletonCards count={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const o = q.data
  const now = Date.now()
  const current = currentMission(o, now)
  const setup = settingUp(o, now)
  // Today's class that has not started: its line carries Remind everyone, reading how far a press has got.
  const today = classToday(o, current, now)
  const reminded = remindCounts(rowMarks(reminders, { kind: 'class', missionId: today?.mission.id ?? '' }, now))
  const remind =
    today && offersRemindEveryone(reminders, reminded)
      ? { missionId: today.mission.id, on: today.on, label: remindEveryoneWords(reminded.sent + reminded.waiting + reminded.failed, reminded.sent, o.students) }
      : null
  const steps = current && !setup && !o.course.done ? weekSteps(o, current, now, remind?.on === 'live' ? remind.label : null) : []
  const next = !o.course.done ? nextLine(o, current, assignments.data, now) : null
  const needs = needRows(o.needs, allNeeds, steps.length ? current : o.course.done && !setup ? 'ended' : null)
  const grad = graduationLine(o)
  // Amber is the one next thing on the page: a step of the card, else what the next class is missing.
  const stepAmber = steps.some((s) => s.tone === 'amber')
  const nextAmber = !stepAmber && !setup && !!next?.missing

  function act(m: OvMission, b: StepButton) {
    switch (b.action) {
      case 'attendance':
        return setOpened({ kind: 'attendance', missionId: m.id })
      case 'attendance_file':
        // The file is picked first; the attendance then opens on its preview.
        fileFor.current = m.id
        return filePicker.current?.click()
      case 'zoom_now':
        // A class that ran at another time that day is offered to be moved there.
        return zoom.read(m)
      case 'who_has_not':
        return m.work ? setOpened({ kind: 'who', assignmentId: m.work.id }) : undefined
      case 'assignment':
        return setOpened({ kind: 'assignment', missionId: m.id, assignmentId: m.work?.id ?? null, monthly: false })
      case 'check':
        return go({ tab: 'check', m: chipOf(m.number) })
      case 'mission':
        return setOpened({ kind: 'mission', missionId: m.id })
      case 'remind':
        return setOpened({ kind: 'remind', missionId: m.id })
    }
  }

  function actNext(a: NextAction, m: OvMission | null) {
    if (a === 'zoom') return go({ tab: 'settings', section: 'batch' })
    if (a === 'new_mission' || !m) return setOpened({ kind: 'mission', missionId: null })
    if (a === 'mission') return setOpened({ kind: 'mission', missionId: m.id })
    return setOpened({ kind: 'assignment', missionId: m.id, assignmentId: m.work?.id ?? null, monthly: false })
  }

  function goNeed(g: NeedGo) {
    switch (g.to) {
      case 'settings':
        return go({ tab: 'settings', section: g.section })
      case 'attendance': {
        const m = o.missions.find((x) => x.number === g.mission)
        return m ? setOpened({ kind: 'attendance', missionId: m.id }) : go({ tab: 'missions' })
      }
      case 'check':
        return go({ tab: 'check', m: null })
      case 'students':
        return go({ tab: 'students', show: g.show })
      case 'at_risk':
        return setOpened({ kind: 'at_risk' })
    }
  }

  function actSetup(key: SetupKey) {
    if (key === 'students') return go({ tab: 'students' })
    if (key === 'zoom') return go({ tab: 'settings', section: 'batch' })
    if (key === 'certificate') return go({ tab: 'settings', section: 'certificate' })
    return void copyWords(studentLink(window.location.origin, o.batch.join_code), 'Join link copied. Send it to your students.')
  }

  return (
    <div className="flex flex-col gap-5">
      <input
        ref={filePicker}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          const missionId = fileFor.current
          e.target.value = ''
          if (!missionId) return
          void readZoomFile(f).then((file) => file && setOpened({ kind: 'attendance', missionId, file }))
        }}
      />

      {setup ? (
        <SetupCard o={o} first={current} onAct={actSetup} onPlan={() => setOpened({ kind: 'plan' })} />
      ) : o.course.done ? (
        <EndedCard o={o} batch={batch} onGive={() => goNeed(designFirst(o) ? { to: 'settings', section: 'certificate' } : { to: 'students', show: 'ready' })} />
      ) : current ? (
        <Panel className="p-4 sm:p-5">
          <h2 className="text-lg font-semibold leading-snug">{missionTitle(current)}</h2>
          <ol className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            {steps.map((s) => (
              <StepBox key={s.key} step={s} busy={zoom.busy} onAct={(b) => act(current, b)} />
            ))}
          </ol>
          {next && (
            <div
              className={cn(
                'mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2 text-sm',
                nextAmber ? TONE_BOX.amber : 'border-border bg-muted/40',
              )}
            >
              <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <p className="min-w-0 flex-1">
                <span className="text-muted-foreground">{next.text}</span>
                {next.missing && next.mission && <span className={cn('font-medium', nextAmber && 'text-tone-amber')}> · {next.missing.text}</span>}
              </p>
              {next.missing && (
                <Button size="sm" variant={nextAmber ? 'default' : 'outline'} className={cn(nextAmber && AMBER_BUTTON)} onClick={() => actNext(next.missing!.action, next.mission)}>
                  {next.missing.label}
                </Button>
              )}
              {/* Today's class is the next one: an outline button, never amber, beside the line's own. */}
              {remind?.on === 'next' && (
                <Button size="sm" variant="outline" onClick={() => setOpened({ kind: 'remind', missionId: remind.missionId })}>
                  {remind.label}
                </Button>
              )}
            </div>
          )}
        </Panel>
      ) : (
        <Panel className="flex flex-wrap items-center gap-3 p-5">
          <IconTile icon={CalendarClock} tone="amber" size="lg" />
          <p className="min-w-0 flex-1 font-medium">This batch has no missions yet.</p>
          <Button className={AMBER_BUTTON} onClick={() => setOpened({ kind: 'plan' })}>
            Plan the missions
          </Button>
        </Panel>
      )}

      {needs.rows.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">Needs you</h2>
          <ul className="flex flex-col gap-2">
            {needs.rows.map((n) => (
              <li key={n.key} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5', n.tone === 'red' ? TONE_BOX.red : 'border-border bg-card')}>
                <p className={cn('min-w-0 flex-1 text-sm font-medium', n.tone === 'red' && 'text-tone-rose')}>{n.text}</p>
                <Button size="sm" variant="outline" onClick={() => goNeed(n.go)}>
                  {n.label}
                </Button>
              </li>
            ))}
          </ul>
          {needs.total > 4 && (
            <Button variant="outline" size="sm" className="self-start text-muted-foreground" onClick={() => setAllNeeds(!allNeeds)}>
              {allNeeds ? 'Show fewer' : `${needs.more} more`}
            </Button>
          )}
        </section>
      )}

      {grad && (
        <button
          type="button"
          onClick={() => go({ tab: 'students', show: null })}
          className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left shadow-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <IconTile icon={GraduationCap} tone="muted" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Graduation · {grad.counts}</span>
            <span className="block text-sm text-muted-foreground">
              {grad.rule}
              {grad.starts ? ` ${grad.starts}.` : ''}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      )}

      <TrackerDialogs
        batch={batch}
        overview={o}
        assignments={assignments}
        opened={opened}
        onClose={() => setOpened(null)}
      />
    </div>
  )
}

/** Certificates wait for their design before anything else. */
const designFirst = (o: Ov) => o.needs.some((n) => n.kind === 'finished' && n.reason === 'design')

function StepBox({ step: s, busy, onAct }: { step: Step; busy: boolean; onAct: (b: StepButton) => void }) {
  const amber = s.tone === 'amber'
  return (
    <li className={cn('flex gap-3 rounded-xl border p-3 xl:flex-col xl:gap-2', TONE_BOX[s.tone])}>
      <IconTile icon={s.tone === 'green' ? CircleCheck : STEP_ICON[s.key]} tone={TONE_TILE[s.tone]} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{s.title}</p>
          <p className={cn('text-[15px] font-semibold leading-snug', amber && 'text-tone-amber')}>{s.sentence}</p>
        </div>
        {(s.button || s.quiet) && (
          <div className="mt-auto flex flex-wrap gap-2">
            {s.button && (
              <Button
                size="sm"
                variant={amber ? 'default' : 'outline'}
                className={cn(amber && AMBER_BUTTON)}
                disabled={busy && s.button.action === 'zoom_now'}
                onClick={() => onAct(s.button!)}
              >
                {s.button.label}
              </Button>
            )}
            {s.quiet && (
              <Button size="sm" variant="secondary" disabled={busy && s.quiet.action === 'zoom_now'} onClick={() => onAct(s.quiet!)}>
                {s.quiet.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

/** A batch still being set up: four steps, each staying until it is done; the first one left is the next thing. */
function SetupCard({ o, first, onAct, onPlan }: { o: Ov; first: OvMission | null; onAct: (k: SetupKey) => void; onPlan: () => void }) {
  const steps = setupSteps(o)
  const firstLeft = steps.find((s) => !s.done)?.key
  return (
    <Panel className="p-4 sm:p-5">
      <h2 className="text-lg font-semibold">Set up {o.batch.name}</h2>
      <ol className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s) => {
          const tone = s.done ? 'green' : s.key === firstLeft ? 'amber' : 'neutral'
          return (
            <li key={s.key} className={cn('flex gap-3 rounded-xl border p-3 xl:flex-col xl:gap-2', TONE_BOX[tone])}>
              <IconTile icon={s.done ? CircleCheck : SETUP_ICON[s.key]} tone={TONE_TILE[tone]} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div>
                  <p className="text-sm font-semibold">{s.title}</p>
                  <p className="text-sm text-muted-foreground">{s.sentence}</p>
                </div>
                {!s.done && (
                  <Button
                    size="sm"
                    variant={tone === 'amber' ? 'default' : 'outline'}
                    className={cn('mt-auto self-start', tone === 'amber' && AMBER_BUTTON)}
                    onClick={() => onAct(s.key)}
                  >
                    {s.label}
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm">
        <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="min-w-0 flex-1 text-muted-foreground">{first ? `First live class: ${missionTitle(first)}` : 'No missions yet'}</p>
        {(!first || !first.live_at) && (
          <Button size="sm" variant="outline" onClick={onPlan}>
            {first ? 'Set the dates' : 'Plan the missions'}
          </Button>
        )}
      </div>
    </Panel>
  )
}

/** Once the course has run: how it ended, the certificates still to give, and marking the batch finished. */
function EndedCard({ o, batch, onGive }: { o: Ov; batch: StBatch; onGive: () => void }) {
  // Finishing can give certificates at once (a finished batch stops waiting for its last class's attendance): asked first, with the count.
  const careful = useCarefulSave(batch, !!o.graduation.rule)
  const ready = o.graduation.waiting
  const design = designFirst(o)
  const finish = () => void careful.save(...finishSave(batch.name, o.students))
  return (
    <Panel className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
      <IconTile icon={GraduationCap} tone={ready > 0 ? 'amber' : 'green'} size="lg" />
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-lg font-semibold leading-snug">{endedWords(o)}</h2>
        {o.batch.status === 'finished' && <p className="text-sm text-muted-foreground">This batch is marked finished.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {ready > 0 && (
          <Button className={AMBER_BUTTON} onClick={onGive}>
            {design ? 'Look at the certificate' : 'Give certificates'}
          </Button>
        )}
        {o.batch.status === 'active' && (
          <Button variant="outline" disabled={careful.busy} onClick={finish}>
            Mark the batch finished
          </Button>
        )}
      </div>
    </Panel>
  )
}
