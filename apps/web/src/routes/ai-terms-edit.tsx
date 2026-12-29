import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { ArrowLeft, Check, ChevronDown, Download, FileText, Loader2, Palette, PencilLine, Send, Smartphone, TriangleAlert } from 'lucide-react'
import type { TermsDesign, TermsDesignDoc, TermsSend } from '@ipc/contracts'
import { AiTwoPane } from '@/features/ai/parts'
import { useSaveTerms, useTermsDesign, useTermsSends } from '@/features/terms-designer/api'
import { ClausesEditor } from '@/features/terms-designer/ClausesEditor'
import { LOOKS, loadTermsFonts, logoColour, lookFor, readable } from '@/features/terms-designer/looks'
import { missingIn, planProblem } from '@/features/terms-designer/plan'
import { PlanEditor } from '@/features/terms-designer/PlanEditor'
import { SendTermsDialog } from '@/features/terms-designer/SendTermsDialog'
import { SentList } from '@/features/terms-designer/SentList'
import { SignHereTerms } from '@/features/terms-designer/SignHereTerms'
import { LangSwitch, TermsPrint, TermsSheet } from '@/features/terms-designer/TermsSheet'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { Input, Label, Textarea } from '@/shared/ui/input'
import { PhotoUpload } from '@/shared/ui/photo-upload'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'

export function AiTermsEditPage() {
  const { id } = useParams({ from: '/authed/ai/terms/$id' })
  const q = useTermsDesign(id)
  useEffect(() => {
    loadTermsFonts()
  }, [])
  return (
    <AuthedPage module="projects" studioWork="/dashboard">
      {q.isPending ? <SkeletonList rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : <Editor key={id} start={q.data} />}
    </AuthedPage>
  )
}

type Draft = Pick<TermsDesign, 'title' | 'doc'>

/** Saves by itself a moment after the last change; `flush` saves now and says whether it is kept. */
function useDraft(start: TermsDesign) {
  const save = useSaveTerms(start.id)
  const [draft, setDraft] = useState<Draft>({ title: start.title, doc: start.doc })
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved')
  const now = useRef(draft)
  const dirty = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const running = useRef<Promise<boolean> | null>(null)
  const mutate = save.mutateAsync

  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current)
    // One save at a time, so an older one can never land after a newer one.
    if (running.current) await running.current
    if (!dirty.current) return true
    dirty.current = false
    const body = { title: now.current.title.trim() || 'Terms', doc: now.current.doc }
    running.current = mutate(body).then(
      () => true,
      () => {
        dirty.current = true
        return false
      },
    )
    const ok = await running.current
    running.current = null
    setState(!ok ? 'failed' : dirty.current ? 'saving' : 'saved')
    return ok
  }, [mutate])

  const update = useCallback(
    (fn: (d: Draft) => Draft) => {
      now.current = fn(now.current)
      dirty.current = true
      setDraft(now.current)
      setState('saving')
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), 900)
    },
    [flush],
  )
  useEffect(() => {
    // Leaving the page keeps the last words typed; closing the tab asks first.
    const ask = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => {
      window.removeEventListener('beforeunload', ask)
      void flush()
    }
  }, [flush])
  return { draft, update, flush, state }
}

/** One step, folded to a line that says what it holds; one is open at a time. */
function Step({ title, says, open, onToggle, children }: { title: string; says: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={cn('rounded-xl border bg-card shadow-sm', open ? 'border-violet-400' : 'border-border')}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-4 py-3 text-left hover:bg-muted/50">
        <span className="font-semibold">{title}</span>
        <span className="flex min-w-0 flex-1 items-center justify-end truncate text-sm text-muted-foreground">{!open && says}</span>
        <ChevronDown className={cn('size-5 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  )
}

function Editor({ start }: { start: TermsDesign }) {
  const { draft, update, flush, state } = useDraft(start)
  const [send, setSend] = useUrlParam('send')
  // "Send a new version" from a client's row: this copy takes the place of theirs.
  const [replace, setReplace] = useUrlParam('replace')
  const sends = useTermsSends({ design: start.id }, !!replace)
  const replaces = sends.data?.find((s) => s.id === replace)
  const [signing, setSigning] = useState<TermsSend | null>(null)
  const [phone, setPhone] = useState(false)
  const [step, setStep] = useState<string | null>(start.doc.studio.logo ? 'plan' : 'logo')
  const [details, setDetails] = useState(false)
  const at = (key: string) => ({ open: step === key, onToggle: () => setStep(step === key ? null : key) })
  const { title, doc } = draft
  const setDoc = useCallback((fn: (d: TermsDesignDoc) => TermsDesignDoc) => update((d) => ({ ...d, doc: fn(d.doc) })), [update])
  const change = (patch: Partial<TermsDesignDoc>) => setDoc((d) => ({ ...d, ...patch }))
  const studio = (patch: Partial<TermsDesignDoc['studio']>) => setDoc((d) => ({ ...d, studio: { ...d.studio, ...patch } }))
  const gaps = missingIn(doc, doc.lang)
  const [logoTone, setLogoTone] = useState<string | null>(null)
  const { logo } = doc.studio
  useEffect(() => {
    let on = true
    setLogoTone(null)
    if (logo) void logoColour(logo).then((c) => on && setLogoTone(c))
    return () => {
      on = false
    }
  }, [logo])

  const words = { lang: doc.lang, studio: doc.studio.name, sign: doc.sign }
  const closeSend = () => {
    setSend('')
    if (replace) setReplace('')
  }

  const left = (
    <>
      <Step title="Logo" {...at('logo')} says={doc.studio.logo ? <img src={doc.studio.logo} alt="" className="h-8 max-w-24 object-contain" /> : <span className="font-medium text-amber-700 dark:text-amber-300">Add your logo</span>}>
        <PhotoUpload src={doc.studio.logo} shape="square" onUploaded={(url) => studio({ logo: url })} onRemove={() => studio({ logo: null })} />
        <Button size="sm" variant="outline" className="mt-3" aria-expanded={details} onClick={() => setDetails(!details)}><PencilLine /> Studio name, phone and address</Button>
        {details && <div className="mt-3 grid grid-cols-2 gap-3">
          {([['name', 'Studio name', 120], ['phone', 'Phone', 40], ['email', 'Email', 200], ['website', 'Website', 200], ['gstin', 'GSTIN', 20], ['address', 'Address', 300]] as const).map(([k, label, max]) => (
            <div key={k} className="flex flex-col gap-1.5">
              <Label htmlFor={`td-${k}`}>{label}</Label>
              <Input id={`td-${k}`} maxLength={max} value={doc.studio[k]} onChange={(e) => studio({ [k]: e.target.value })} />
            </div>
          ))}
        </div>}
      </Step>
      <Step title="Payments" {...at('plan')} says={planProblem(doc.plan, doc.total) ? <span className="font-medium text-amber-700 dark:text-amber-300">Does not add up</span> : doc.plan.map((r) => (r.mode === 'percent' ? `${r.value}%` : 'fixed')).join(' · ')}><PlanEditor doc={doc} change={change} /></Step>
      <Step title="Terms" {...at('terms')} says={`${doc.clauses.filter((x) => x.on).length} points`}><ClausesEditor doc={doc} lang={doc.lang} update={setDoc} /></Step>
      <Step title="Look" {...at('look')} says={<span className="size-6 rounded-full" style={{ background: lookFor(doc).accent }} />}>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {LOOKS.map((l) => (
            <button key={l.key} type="button" aria-pressed={!doc.colour && doc.look === l.key} onClick={() => change({ look: l.key, colour: null })} className={cn('overflow-hidden rounded-lg border-2 text-center', !doc.colour && doc.look === l.key ? 'border-violet-600' : 'border-border hover:border-violet-300')}>
              <span className="flex h-14 items-center justify-center text-2xl font-bold" style={{ background: l.band, color: l.onBand, fontFamily: l.heading }}>Aa</span>
              <span className="block truncate px-1 py-1 text-xs font-medium">{l.name}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {logoTone && (
            <button type="button" aria-pressed={doc.colour === logoTone} onClick={() => change({ colour: logoTone })} className={cn('flex min-h-11 items-center gap-2 rounded-lg border-2 px-3 text-sm font-semibold', doc.colour === logoTone ? 'border-violet-600' : 'border-border hover:border-violet-300')}>
              <span className="size-6 rounded-full" style={{ background: readable(logoTone) }} /> Match my logo
            </button>
          )}
          <label className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border-2 px-3 text-sm font-semibold', doc.colour && doc.colour !== logoTone ? 'border-violet-600' : 'border-border hover:border-violet-300')}>
            <Palette className="size-5" aria-hidden /> Any colour
            <input type="color" className="size-7 cursor-pointer rounded border-0 bg-transparent p-0" value={doc.colour ?? '#7c3aed'} onChange={(e) => change({ colour: e.target.value })} />
          </label>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(['en', 'hi'] as const).map((l) => (
            <Textarea key={l} rows={2} lang={l} maxLength={600} aria-label={`Last line in ${l === 'en' ? 'English' : 'Hindi'}`} placeholder={l === 'en' ? 'Last line, like a thank you' : 'आख़िरी लाइन, जैसे धन्यवाद'} value={doc.note[l]} onChange={(e) => { const v = e.target.value; setDoc((d) => ({ ...d, note: { ...d.note, [l]: v } })) }} />
          ))}
        </div>
        <label className="mt-3 flex items-center gap-2.5 text-sm font-medium">
          <input type="checkbox" className="size-5 accent-violet-600" checked={doc.sign} onChange={(e) => change({ sign: e.target.checked })} />
          Client signs on their phone
        </label>
      </Step>
    </>
  )

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" shape="square" asChild><Link to="/ai/terms" aria-label="Back to your terms"><ArrowLeft /></Link></Button>
        <Input aria-label="Name of these terms" className="min-w-40 max-w-sm flex-1 font-semibold" maxLength={160} value={title} onChange={(e) => { const v = e.target.value; update((d) => ({ ...d, title: v })) }} />
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground" role="status">
          {state === 'saved' ? <><Check className="size-4 text-emerald-600" /> Saved</> : state === 'saving' ? <><Loader2 className="size-4 animate-spin" /> Saving</> : (
            <Button size="sm" variant="outline" className="border-destructive/50 text-destructive" onClick={() => void flush()}><TriangleAlert /> Not saved · Try again</Button>
          )}
        </span>
        <span className="flex-1" />
        <Button variant="outline" onClick={() => window.print()}><Download /> PDF</Button>
        <Button className="ipc-nudge" disabled={!!replace && !replaces && sends.isPending} onClick={() => setSend('1')}><Send /> {replaces ? `Send to ${replaces.client_name}` : 'Send'}</Button>
      </div>

      <AiTwoPane
        ask={left}
        result={
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <LangSwitch value={doc.lang} onChange={(l) => change({ lang: l })} label="Language the client sees first" />
              <div role="group" aria-label="Preview" className="inline-flex rounded-lg border border-border bg-card p-1 shadow-sm">
                {([[false, FileText, 'Paper'], [true, Smartphone, 'Phone']] as const).map(([v, Icon, label]) => (
                  <button key={label} type="button" aria-pressed={phone === v} onClick={() => setPhone(v)} className={cn('flex min-h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold', phone === v ? 'bg-foreground text-background' : 'hover:bg-muted')}><Icon className="size-4" aria-hidden /> {label}</button>
                ))}
              </div>
              {gaps > 0 && <span className="flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-300"><TriangleAlert className="size-4" aria-hidden /> {gaps} not in {doc.lang === 'en' ? 'English' : 'हिन्दी'} yet</span>}
            </div>
            <div className={cn(phone ? 'mx-auto w-full max-w-[390px] rounded-[2.5rem] border-[10px] border-slate-900 bg-slate-900 shadow-2xl' : 'rounded-xl border border-border shadow-xl')}>
              <div className={cn('lg:max-h-[calc(100dvh-11rem)] lg:overflow-y-auto', phone && 'max-h-[70dvh] overflow-y-auto rounded-[1.9rem] bg-white')}>
                <TermsSheet doc={doc} lang={doc.lang} />
              </div>
            </div>
          </div>
        }
      />

      <section className="mt-8">
        <h2 className="mb-2 text-sm font-semibold">Sent to</h2>
        <SentList design={start.id} />
      </section>
      <TermsPrint><TermsSheet doc={doc} lang={doc.lang} /></TermsPrint>
      {send && (
        <SendTermsDialog
          job={{ kind: 'new', design: start.id, words, event: doc.event, total: doc.total, flush, replaces }}
          onClose={closeSend}
          onSignHere={(s) => {
            closeSend()
            setSigning(s)
          }}
        />
      )}
      {signing && <SignHereTerms send={signing} onClose={() => setSigning(null)} />}
    </>
  )
}
