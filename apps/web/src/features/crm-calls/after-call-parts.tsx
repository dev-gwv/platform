import { useState } from 'react'
import { Check, Pencil, Phone, Plus } from 'lucide-react'
import { AFTER_CALL_LABEL, AFTER_CALL_OUTCOMES, afterCallPlan, callLength, type AfterCallOutcome, type NextStepKey } from '@ipc/domain'
import type { TagColor } from '@ipc/contracts'
import { cn } from '@/shared/ui/cn'
import { Input } from '@/shared/ui/input'
import { TONE_CHIP, type ToneName } from '@/shared/ui/tones'
import { useCreateLostReason, useCreateTag, useLostReasons, useTags } from '@/features/crm/api'

/** The pieces of the after-call sheet (CRM step 2); the sheet itself is AfterCallSheet. */

const chip = 'inline-flex min-h-[40px] items-center gap-1 rounded-full border px-3 text-sm font-medium transition-colors sm:min-h-[34px]'
const calm = 'border-border bg-muted text-muted-foreground hover:text-foreground'

/** The green "Call ended" chip, or an amber "How long?" with quick picks when it could not be measured. */
export function CallLengthChip({ seconds, onChange }: { seconds: number | null; onChange: (s: number) => void }) {
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState('')
  const open = editing || seconds === null
  return (
    <div className="flex flex-col gap-2">
      {seconds !== null ? (
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className={cn(chip, 'self-start', TONE_CHIP.green)}
          aria-label={`Call ended, ${callLength(seconds)}. Change how long`}
        >
          <Phone className="size-3.5" aria-hidden /> Call ended · {callLength(seconds)}
          <Pencil className="size-3 opacity-60" aria-hidden />
        </button>
      ) : (
        <p className={cn(chip, 'self-start border-dashed', TONE_CHIP.amber)}>
          <Phone className="size-3.5" aria-hidden /> How long?
        </p>
      )}
      {open && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="How long was the call">
          {[1, 3, 5, 10].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                onChange(m * 60)
                setEditing(false)
              }}
              className={cn(chip, seconds === m * 60 ? TONE_CHIP.blue : calm)}
            >
              {m} min
            </button>
          ))}
          <Input
            inputMode="numeric"
            value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
            onBlur={() => {
              const m = Number(typed)
              if (m > 0) onChange(m * 60)
            }}
            placeholder="min"
            aria-label="Minutes on the call"
            className="h-[40px] w-16 rounded-full text-sm sm:h-[34px]"
          />
        </div>
      )}
    </div>
  )
}

/** "What happened?": eight plain outcomes, two columns, 44px each. */
export function OutcomeGrid({ value, onPick }: { value: AfterCallOutcome | null; onPick: (o: AfterCallOutcome) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="What happened?">
      {AFTER_CALL_OUTCOMES.map((o) => {
        const on = value === o
        const tone = afterCallPlan(o).tone
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(o)}
            className={cn(
              'h-[44px] rounded-xl border text-[0.95rem] font-medium transition-colors',
              on ? cn('border-2', TONE_CHIP[tone === 'slate' ? 'blue' : tone]) : 'border-border bg-card hover:bg-muted',
            )}
          >
            {AFTER_CALL_LABEL[o]}
          </button>
        )
      })}
    </div>
  )
}

/** The tinted box under the grid: what Save will do, and what that outcome asks. */
export function OutcomeBox({ tone, says, children }: { tone: ToneName; says: string; children?: React.ReactNode }) {
  return (
    <div className={cn('flex flex-col gap-2.5 rounded-xl border p-3', TONE_CHIP[tone])}>
      <p className="text-sm font-semibold">{says}</p>
      {children && <div className="text-foreground">{children}</div>}
    </div>
  )
}

/** A rupee box that is amber until it holds an amount, then green. */
export function AmountBox({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const filled = Number(value) > 0
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <span
        className={cn(
          'flex h-[40px] w-40 items-center gap-1 rounded-lg border bg-card px-3',
          filled ? 'border-tone-green/50' : 'border-dashed border-tone-amber/70 bg-tone-amber-soft',
        )}
      >
        <span className="text-muted-foreground">₹</span>
        <input
          inputMode="numeric"
          value={value ? Number(value).toLocaleString('en-IN') : ''}
          onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, '').slice(0, 10))}
          placeholder="0"
          aria-label={label}
          className="w-full bg-transparent text-right font-semibold tabular-nums outline-none"
        />
      </span>
    </label>
  )
}

/** Why it was lost: the studio's list as chips, with + Add (the drawer's rule: 3+ characters). */
export function LostReasonChips({ value, onChange, canAdd }: { value: string; onChange: (v: string) => void; canAdd: boolean }) {
  const reasons = (useLostReasons().data ?? []).filter((r) => r.is_active)
  const create = useCreateLostReason()
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const add = async () => {
    const label = typed.trim().slice(0, 80)
    if (label.length < 3) return
    if (!reasons.some((r) => r.label.toLowerCase() === label.toLowerCase())) await create.mutateAsync({ label }).catch(() => undefined)
    onChange(label)
    setTyped('')
    setAdding(false)
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Why it was lost">
      {reasons.map((r) => (
        <button
          key={r.id}
          type="button"
          role="radio"
          aria-checked={value === r.label}
          onClick={() => onChange(r.label)}
          className={cn(chip, value === r.label ? 'border-tone-rose bg-card text-tone-rose' : 'border-border bg-card text-foreground')}
        >
          {value === r.label && <Check className="size-3.5" aria-hidden />}
          {r.label}
        </button>
      ))}
      {value && !reasons.some((r) => r.label === value) && <span className={cn(chip, 'border-tone-rose bg-card text-tone-rose')}>{value}</span>}
      {canAdd &&
        (adding ? (
          <Input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void add()
              }
            }}
            onBlur={() => void add()}
            placeholder="Type a reason"
            aria-label="New reason"
            className="h-[40px] w-40 rounded-full text-sm sm:h-[34px]"
          />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className={cn(chip, 'border-tone-blue/40 bg-card text-tone-blue')}>
            <Plus className="size-3.5" aria-hidden /> Add
          </button>
        ))}
    </div>
  )
}

const TAG_TONE: Record<TagColor, ToneName> = { blue: 'blue', green: 'green', violet: 'violet', amber: 'amber', rose: 'rose', teal: 'teal' }

/** Quick tags: the studio's labels, pick many, + Add makes a new one for everyone. */
export function QuickTags({ value, onChange, canAdd }: { value: readonly string[]; onChange: (ids: string[]) => void; canAdd: boolean }) {
  const tags = useTags().data ?? []
  const create = useCreateTag()
  const [adding, setAdding] = useState(false)
  const [typed, setTyped] = useState('')
  const on = new Set(value)
  const shown = tags.filter((t) => t.is_active || on.has(t.id))
  const add = async () => {
    const name = typed.trim().slice(0, 40)
    setAdding(false)
    setTyped('')
    if (!name) return
    const known = tags.find((t) => t.name.trim().toLowerCase() === name.toLowerCase())
    const made = known ?? (await create.mutateAsync({ name, color: 'violet' }).catch(() => null))
    if (made && !on.has(made.id)) onChange([...value, made.id])
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick tags">
      {shown.map((t) => {
        const picked = on.has(t.id)
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={picked}
            onClick={() => onChange(picked ? value.filter((x) => x !== t.id) : [...value, t.id])}
            className={cn(chip, picked ? TONE_CHIP[TAG_TONE[t.color]] : calm)}
          >
            {picked && <Check className="size-3.5" aria-hidden />}
            {t.name}
          </button>
        )
      })}
      {canAdd &&
        (adding ? (
          <Input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void add()
              }
            }}
            onBlur={() => void add()}
            placeholder="New tag"
            aria-label="New tag"
            className="h-[40px] w-36 rounded-full text-sm sm:h-[34px]"
          />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className={cn(chip, 'border-tone-blue/40 bg-card text-tone-blue')}>
            <Plus className="size-3.5" aria-hidden /> Add
          </button>
        ))}
    </div>
  )
}

const NEXT_CHIPS: { key: Exclude<NextStepKey, 'none'>; label: string }[] = [
  { key: 'hour', label: 'In 1 hour' },
  { key: 'evening', label: 'This evening' },
  { key: 'tomorrow', label: 'Tomorrow 11 am' },
  { key: 'three_days', label: 'In 3 days' },
  { key: 'pick', label: 'Pick a date' },
]

/** Next step: one-tap times, or a date and time. Tapping the chosen one again clears it. */
export function NextStepPicker({
  value,
  onChange,
  day,
  time,
  onDay,
  onTime,
  required,
}: {
  value: NextStepKey
  onChange: (k: NextStepKey) => void
  day: string
  time: string
  onDay: (d: string) => void
  onTime: (t: string) => void
  required: boolean
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Next step">
        {NEXT_CHIPS.map((c) => {
          const on = value === c.key
          return (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(on && !required ? 'none' : c.key)}
              className={cn(
                chip,
                on ? 'border-tone-blue bg-tone-blue text-white dark:bg-tone-blue-soft dark:text-tone-blue' : required && value === 'none' ? cn('border-dashed', TONE_CHIP.amber) : calm,
              )}
            >
              {c.label}
            </button>
          )
        })}
      </div>
      {value === 'pick' && <DayAndTime day={day} time={time} onDay={onDay} onTime={onTime} />}
    </div>
  )
}

export function DayAndTime({ day, time, onDay, onTime }: { day: string; time: string; onDay: (d: string) => void; onTime: (t: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Input type="date" value={day} onChange={(e) => onDay(e.target.value)} aria-label="Day" className={cn('h-[40px] w-48', !day && 'border-dashed border-tone-amber/70')} />
      <Input type="time" value={time} onChange={(e) => onTime(e.target.value)} aria-label="Time" className="h-[40px] w-28" />
    </div>
  )
}
