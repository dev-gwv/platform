import { useState } from 'react'
import { ExternalLink, KeyRound, Loader2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { AI_PROVIDER_KEY_PAGE, AI_PROVIDER_LABEL, aiProvider, type AiProvider, type StudioAi } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { cn } from '@/shared/ui/cn'
import { useConfirm } from '@/shared/ui/confirm'
import { CreatableSelect } from '@/shared/ui/creatable-select'
import { Input } from '@/shared/ui/input'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { Switch } from '@/shared/ui/switch'
import { useModels, useRemoveAi, useSaveAi, useStudioAi, useSwitchAi } from './api'

const said = (e: unknown, or: string) => (e instanceof ApiError ? e.message : or)

/** A studio's own Claude, ChatGPT or other AI answers the brain, on its own account. */
export function OwnAiCard() {
  const q = useStudioAi()
  const [editing, setEditing] = useState(false)
  if (q.isLoading) return <SkeletonList rows={2} />
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const { ai, can_store } = q.data
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-200">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Your own AI</h2>
            <p className="text-sm text-muted-foreground">Your Claude, ChatGPT or other AI account answers the brain. They bill you directly.</p>
          </div>
        </div>
        {!can_store ? (
          <p className="rounded-lg border border-warning/50 bg-amber-50/70 px-3 py-2 text-sm dark:bg-amber-950/20">Keys cannot be saved on the server yet. Please tell support.</p>
        ) : ai && !editing ? (
          <Connected ai={ai} onChange={() => setEditing(true)} />
        ) : (
          <Connect ai={ai} onDone={() => setEditing(false)} />
        )}
      </CardContent>
    </Card>
  )
}

function Connected({ ai, onChange }: { ai: StudioAi; onChange: () => void }) {
  const flip = useSwitchAi()
  const remove = useRemoveAi()
  const confirm = useConfirm()
  const label = AI_PROVIDER_LABEL[ai.provider]
  async function drop() {
    if (!(await confirm({ title: `Remove your ${label} key?`, description: 'It is deleted from Studio AutoPilot. Your account with them is not touched.', confirmLabel: 'Remove', destructive: true }))) return
    remove.mutate(undefined, { onSuccess: () => toast.success('Removed'), onError: (e) => toast.error(said(e, 'We could not remove it.')) })
  }
  return (
    <div className="flex flex-col gap-3">
      <div className={cn('flex flex-wrap items-center gap-3 rounded-xl border p-3.5', ai.last_error ? 'border-destructive/40' : ai.is_on ? 'border-success/40 bg-success/5' : 'border-border')}>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{label}</p>
          <p className="break-all text-sm text-muted-foreground">
            {ai.model} · key ending {ai.key_hint}
          </p>
        </div>
        <Switch checked={ai.is_on} disabled={flip.isPending} onChange={(v) => flip.mutate(v, { onError: (e) => toast.error(said(e, 'We could not change that.')) })} label={ai.is_on ? 'On' : 'Off'} />
      </div>
      {ai.last_error && (
        <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {ai.last_error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onChange}>
          Change
        </Button>
        <Button variant="outline" onClick={() => void drop()} disabled={remove.isPending} className="hover:border-destructive hover:text-destructive">
          Remove
        </Button>
      </div>
    </div>
  )
}

function Connect({ ai, onDone }: { ai: StudioAi | null; onDone: () => void }) {
  const [provider, setProvider] = useState<AiProvider>(ai?.provider ?? 'claude')
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const models = useModels()
  const save = useSaveAi()
  const label = AI_PROVIDER_LABEL[provider]
  const kept = ai?.provider === provider
  const typed = key.trim()
  const reset = () => {
    setModel('')
    models.reset()
  }

  function check() {
    models.mutate(
      { provider, ...(typed ? { key: typed } : {}) },
      { onSuccess: (r) => setModel(kept && ai && r.models.includes(ai.model) ? ai.model : (r.suggested ?? '')), onError: (e) => toast.error(said(e, 'We could not check that key.')) },
    )
  }
  function keep() {
    save.mutate(
      { provider, model, ...(typed ? { key: typed } : {}) },
      {
        onSuccess: () => {
          toast.success(`${label} answers your brain now`)
          onDone()
        },
        onError: (e) => toast.error(said(e, 'We could not save that key.')),
      },
    )
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Which AI">
        {aiProvider.options.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={p === provider}
            onClick={() => {
              setProvider(p)
              setKey('')
              reset()
            }}
            className={cn('min-h-10 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors', p === provider ? 'border-violet-600 bg-violet-600 text-white' : 'border-border bg-card hover:border-violet-400')}
          >
            {AI_PROVIDER_LABEL[p]}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="ai-key" className="text-sm font-medium">
            {label} API key
          </label>
          <a href={AI_PROVIDER_KEY_PAGE[provider]} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Get a key <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            id="ai-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => {
              setKey(e.target.value)
              reset()
            }}
            placeholder={kept ? `Leave empty to keep the one ending ${ai!.key_hint}` : 'Paste it here'}
            className={cn('min-w-0 flex-1 basis-60', !kept && !typed && 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/20', typed && 'border-success/60')}
          />
          <Button variant={models.data ? 'outline' : 'default'} onClick={check} disabled={models.isPending || (!typed && !kept)}>
            {models.isPending && <Loader2 className="animate-spin" aria-hidden />} Check key
          </Button>
        </div>
      </div>

      {models.data && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ai-model" className="text-sm font-medium">
            Model
          </label>
          <CreatableSelect id="ai-model" value={model} onChange={setModel} options={models.data.models.map((m) => ({ value: m, label: m }))} placeholder="Pick a model" addLabel="Type another model…" inputPlaceholder="Model name" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {models.data && (
          <Button variant="success" onClick={keep} disabled={!model || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden />} {save.isPending ? 'Trying it out…' : 'Save and use it'}
          </Button>
        )}
        {ai && (
          <Button variant="outline" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  )
}
