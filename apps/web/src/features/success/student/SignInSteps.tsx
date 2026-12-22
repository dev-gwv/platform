import type { ReactElement } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { validPrintedName } from '@ipc/domain'
import { cn } from '@/shared/ui/cn'
import { mobileHint, mobileShown, mobileState, signInStep, tidyName, type SignInScreen } from './sign-in'
import { OUTLINE, PRIMARY } from './ui'
import { W } from './words'

/**
 * The three steps of the sign-in, one at a time: the number, which batch
 * (when more than one knows it), and the name -- of a new student who is
 * joining, or of one the batch's list had no name for. A join link that is
 * no batch's any more has no step at all: one sentence, and the way to the
 * plain address for someone who is a student already.
 *
 * Each step has its own `key`, so going from one to another builds a new form
 * and removes the old one. Without it the name form was turned into the
 * number form in place, and the "Use another number" being tapped became
 * that form's Continue: the tap sent the same number again.
 */
export function SignInSteps({
  form,
  busy,
  batch,
  oldLink,
  onNumber,
  onName,
  onGo,
  onAnother,
  onPlain,
}: {
  form: SignInScreen
  /** What is being sent: 'go', or the id of the batch that was picked. */
  busy: string | null
  /** The batch a join link (or the code this phone remembers) names. */
  batch: { program_name: string; batch_name: string } | null
  /** The link that was opened is not a batch's any more. */
  oldLink: boolean
  onNumber: (raw: string) => void
  onName: (raw: string) => void
  onGo: (batchId?: string, name?: string) => void
  onAnother: () => void
  /** From a link that no longer works, on to the plain address. */
  onPlain: () => void
}): ReactElement {
  // Whatever step was on: nothing is typed or sent under a link that is nobody's.
  if (oldLink) {
    return (
      <div key="old-link" className="mt-8 space-y-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">{W.signIn.oldLink}</h1>
          <p className="mt-1 text-[16px] text-muted-foreground">{W.signIn.oldLinkAsk}</p>
        </div>
        <button type="button" className={OUTLINE} onClick={onPlain}>
          {W.signIn.alreadyStudent}
        </button>
      </div>
    )
  }

  const alert = form.error && (
    <p role="alert" className="rounded-xl border border-border bg-muted px-4 py-3 text-[15px] font-medium">
      {form.error}
    </p>
  )
  const another = (
    <button type="button" className="min-h-[48px] w-full rounded-xl border border-border bg-card px-4 text-[15px] font-medium" onClick={onAnother}>
      {W.common.otherNumber}
    </button>
  )
  const step = signInStep(form)

  if (step === 'name' && form.joining) {
    const joining = form.joining
    const cleanName = tidyName(form.name)
    const nameReady = validPrintedName(cleanName)
    return (
      <form
        key="name"
        className="mt-8 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (nameReady && !busy) onGo(joining.batch_id, cleanName)
        }}
      >
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">{W.signIn.nameTitle}</h1>
          {/* A student already on the list is not joining anything: they are only asked who they are. */}
          <p className="mt-1 text-[16px] text-muted-foreground">{form.known ? W.signIn.knownWhy : W.signIn.joining(joining.batch_name)}</p>
        </div>
        <label htmlFor="st-name" className="sr-only">
          {W.signIn.nameLabel}
        </label>
        <input
          id="st-name"
          autoComplete="name"
          autoCapitalize="words"
          autoFocus
          placeholder={W.signIn.namePlaceholder}
          value={form.name}
          maxLength={60}
          onChange={(e) => onName(e.target.value)}
          className={cn(
            'h-[64px] w-full rounded-2xl border-2 bg-card px-4 text-[20px] font-semibold shadow-sm outline-none placeholder:font-normal placeholder:text-muted-foreground/60',
            nameReady ? 'border-tone-green/50 focus:border-tone-green' : 'border-dashed border-tone-amber focus:border-tone-amber',
          )}
        />
        <p className="text-[14.5px] text-muted-foreground">{cleanName.length >= 2 && !nameReady ? W.signIn.nameBad : W.signIn.nameNote}</p>
        {alert}
        <button type="submit" disabled={!nameReady || !!busy} className={cn(PRIMARY, 'min-h-[56px] text-[17px]')}>
          {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {form.known ? W.signIn.go : W.signIn.join}
        </button>
        {another}
      </form>
    )
  }

  if (step === 'batch' && form.batches) {
    return (
      <div key="batch" className="mt-8 space-y-3">
        <h1 className="text-[28px] font-bold leading-tight tracking-tight">{W.signIn.batchTitle}</h1>
        {form.batches.map((b) => (
          <button
            key={b.batch_id}
            type="button"
            disabled={!!busy}
            onClick={() => onGo(b.batch_id)}
            className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 text-left shadow-sm disabled:opacity-60"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[17px] font-semibold">{b.batch_name}</span>
              <span className="block truncate text-[14px] text-muted-foreground">{b.program_name}</span>
            </span>
            {busy === b.batch_id ? <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
          </button>
        ))}
        {alert}
        {another}
      </div>
    )
  }

  const phone = mobileState(form.digits)
  return (
    <form
      key="number"
      className="mt-8 space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (phone === 'ready' && !busy) onGo()
      }}
    >
      {batch && (
        <p className="rounded-xl border border-tone-blue/30 bg-tone-blue-soft px-4 py-3 text-[16px] font-semibold leading-snug text-tone-blue">
          {batch.program_name} · {batch.batch_name}
        </p>
      )}
      <h1 className="text-[28px] font-bold leading-tight tracking-tight">
        <label htmlFor="st-phone">{W.signIn.phoneTitle}</label>
      </h1>
      <div className="flex h-[64px] items-center rounded-2xl border-2 border-tone-blue/40 bg-card shadow-sm focus-within:border-tone-blue">
        <span className="pl-4 pr-2 text-[22px] font-semibold text-muted-foreground">+91</span>
        <input
          id="st-phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          autoFocus
          placeholder="98765 43210"
          value={mobileShown(form.digits)}
          onChange={(e) => onNumber(e.target.value)}
          className="h-full min-w-0 flex-1 rounded-r-2xl bg-transparent pr-4 text-[22px] font-semibold tracking-wide outline-none placeholder:font-normal placeholder:text-muted-foreground/60"
        />
      </div>
      {mobileHint(form.digits) && <p className="text-[14.5px] text-muted-foreground">{W.signIn.phoneHint}</p>}
      {alert}
      <button type="submit" disabled={phone !== 'ready' || !!busy} className={cn(PRIMARY, 'min-h-[56px] text-[17px]')}>
        {busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {W.signIn.go}
      </button>
    </form>
  )
}
