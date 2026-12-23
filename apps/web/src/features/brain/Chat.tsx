import { Check, Loader2, TriangleAlert } from 'lucide-react'
import type { BrainAction, BrainMessage } from '@ipc/contracts'
import { RichText } from '@/features/assistant/rich-text'
import { ActionCard } from './ActionCard'

/** What it is looking at, one line a look-up; folded into one line once it has answered. */
function Steps({ steps, working }: { steps: readonly string[]; working: boolean }) {
  if (!steps.length) return working ? <Working text="Thinking" /> : null
  if (!working) return <p className="text-xs text-muted-foreground">Looked at {steps.join(' · ')}</p>
  return (
    <ul className="flex flex-col gap-1">
      {steps.map((s, i) =>
        i < steps.length - 1 ? (
          <li key={s} className="flex items-center gap-2 text-sm text-muted-foreground">
            <Check className="size-4 text-success" aria-hidden /> Looked at {s}
          </li>
        ) : (
          <li key={s}>
            <Working text={`Looking at ${s}`} />
          </li>
        ),
      )}
    </ul>
  )
}
const Working = ({ text }: { text: string }) => (
  <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
    <Loader2 className="size-4 animate-spin text-violet-600" aria-hidden /> {text}…
  </p>
)

export function Said({ text }: { text: string }) {
  return <p className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-primary-foreground">{text}</p>
}

export function Answer({
  m,
  busy,
  onDecide,
  mask,
}: {
  m: Pick<BrainMessage, 'text' | 'steps' | 'status' | 'error'> & { actions: readonly BrainAction[] }
  /** The card being confirmed or cancelled. */
  busy: string | null
  onDecide: (id: string, yes: boolean) => void
  mask: (t: string) => string
}) {
  const working = m.status === 'working'
  return (
    <div className="flex max-w-full flex-col gap-3 rounded-2xl rounded-bl-md border border-border bg-card p-4 text-sm leading-relaxed shadow-sm">
      {working && !m.text && <Steps steps={m.steps} working />}
      {m.text && <RichText text={mask(m.text)} outside={false} />}
      {m.actions.map((a) => (
        <ActionCard key={a.id} action={a} busy={busy === a.id} onDecide={(yes) => onDecide(a.id, yes)} mask={mask} />
      ))}
      {m.status === 'failed' && (
        <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {m.error ?? 'Something went wrong. Please ask again.'}
        </p>
      )}
      {!working && m.status !== 'failed' && <Steps steps={m.steps} working={false} />}
    </div>
  )
}
