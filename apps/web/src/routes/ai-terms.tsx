import { useEffect } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Copy, FileText, Languages, Loader2, MessageCircle, PencilLine, PenLine, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { TermsDesign, TermsDesignDoc } from '@ipc/contracts'
import { useCompanyProfile } from '@/features/settings/api'
import { useCreateTerms, useDeleteTerms, useTermsDesigns } from '@/features/terms-designer/api'
import { loadTermsFonts, lookFor } from '@/features/terms-designer/looks'
import { STARTERS, clausesFromText, starterDoc } from '@/features/terms-designer/ready'
import { SentList } from '@/features/terms-designer/SentList'
import { MiniSheet, Seal } from '@/features/terms-designer/TermsSheet'
import { useTermsTemplates } from '@/features/terms/api'
import { fillPlaceholders } from '@/features/terms/templates'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { useConfirm } from '@/shared/ui/confirm'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'

/** The Terms Designer (0354): the studio's own terms, in English and हिन्दी, on its letterhead. */
export function AiTermsPage() {
  return (
    <AuthedPage module="projects" studioWork="/dashboard">
      <TermsHome />
    </AuthedPage>
  )
}

function TermsHome() {
  const [tab, setTab] = useUrlParam('tab')
  const q = useTermsDesigns()
  useEffect(() => {
    loadTermsFonts()
  }, [])
  return (
    <>
      <Hero />
      <div className="mb-4 inline-flex rounded-lg border border-border bg-muted/50 p-1" role="tablist">
        {([['', 'Your terms'], ['sent', 'Sent']] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('rounded-md px-4 py-1.5 text-sm font-medium', tab === k ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'sent' ? (
        <SentList />
      ) : (
        <div className="flex flex-col gap-6">
          {q.isPending ? <SkeletonList rows={2} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
            <>
              {q.data.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                  {q.data.map((d) => <TermsCard key={d.id} d={d} />)}
                </div>
              )}
              <StartNew />
            </>
          )}
        </div>
      )}
    </>
  )
}

const SHOW: TermsDesignDoc['studio'] = { name: 'Your Studio', logo: null, phone: '', email: '', address: '', website: '', gstin: '' }
const show = (i: number, total: number) => ({ ...starterDoc(STARTERS[i]!, SHOW, ''), total })

/** The tool in one picture: real sheets, both languages, signed. */
function Hero() {
  return (
    <header className="relative mb-5 overflow-hidden rounded-3xl bg-gradient-to-br from-[#2a0f3d] via-[#4a1639] to-[#7a2b1f] text-white shadow-lg">
      <div className="pointer-events-none absolute -left-20 -top-24 size-72 rounded-full bg-fuchsia-500/25 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-24 right-10 size-80 rounded-full bg-amber-400/25 blur-3xl" aria-hidden />
      <div className="relative grid items-center gap-6 p-6 sm:p-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          <h1 className="text-3xl font-bold leading-tight sm:text-[42px]">Terms Designer</h1>
          <p className="mt-2 text-lg text-white/85">Your logo. Your payment plan. Signed on their phone.</p>
          <ul className="mt-5 flex flex-wrap gap-2 text-sm font-medium">
            {([[Languages, 'English · हिन्दी'], [MessageCircle, 'WhatsApp and email'], [PenLine, 'Finger signature']] as const).map(([Icon, t]) => (
              <li key={t} className="flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1.5"><Icon className="size-4" aria-hidden /> {t}</li>
            ))}
          </ul>
        </div>
        <div className="relative hidden h-72 sm:block" aria-hidden>
          <MiniSheet doc={show(1, 60000)} lang="en" className="terms-float-a absolute left-[2%] top-6 h-64 w-52 -rotate-6 rounded-xl bg-white shadow-2xl" />
          <MiniSheet doc={show(2, 90000)} lang="hi" className="terms-float-b absolute right-[2%] top-6 h-64 w-52 rotate-6 rounded-xl bg-white shadow-2xl" />
          <div className="absolute left-1/2 top-0 -translate-x-1/2">
            <MiniSheet doc={show(0, 210000)} lang="hi" className="h-72 w-60 rounded-xl bg-white shadow-2xl ring-1 ring-black/10" />
            <span className="absolute -bottom-3 -right-8 rounded-full bg-white p-1.5 shadow-xl"><Seal colour="#047857" /></span>
          </div>
        </div>
      </div>
    </header>
  )
}

function StartNew() {
  const company = useCompanyProfile()
  const saved = useTermsTemplates()
  const make = useCreateTerms()
  const navigate = useNavigate()
  const c = company.data
  const studio: TermsDesignDoc['studio'] = {
    name: (c?.display_name || c?.name || '').slice(0, 120),
    logo: c?.invoice_logo_url || c?.avatar_url || null,
    phone: (c?.invoice_phone ?? '').slice(0, 40),
    email: (c?.invoice_email ?? '').slice(0, 200),
    address: (c?.invoice_address ?? '').slice(0, 300),
    website: (c?.website ?? '').slice(0, 200),
    gstin: (c?.invoice_gst_number ?? '').slice(0, 20),
  }
  const payTo = [c?.invoice_upi_id ? `UPI: ${c.invoice_upi_id}` : '', c?.invoice_bank_details ?? ''].filter(Boolean).join('\n').slice(0, 600)
  const note = (c?.document_footer_note ?? '').slice(0, 600)
  const start = (title: string, doc: TermsDesignDoc) =>
    make.mutate(
      { title, doc },
      {
        onSuccess: (d) => void navigate({ to: '/ai/terms/$id', params: { id: d.id } }),
        onError: (e) => toast.error(e instanceof Error ? e.message : 'We could not start new terms.'),
      },
    )
  const fromSaved = (t: { name: string; body: string }) => {
    const words = fillPlaceholders(t.body, { client_name: 'the client', project_name: 'the event', studio_name: studio.name || 'the studio', total: 'the total above', event_date: 'the agreed dates', advance: 'the first payment', balance: 'the balance' })
    start(t.name.slice(0, 160), { ...starterDoc(STARTERS[0]!, studio, payTo, note), clauses: clausesFromText(words) })
  }
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold">Start new</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {STARTERS.map((s) => {
          const doc = starterDoc(s, studio, payTo, note)
          const busy = make.isPending && make.variables?.title === s.title
          return (
            <button
              key={s.key}
              type="button"
              disabled={make.isPending || company.isPending}
              onClick={() => start(s.title, doc)}
              className="group overflow-hidden rounded-2xl border border-border bg-card text-left shadow-sm transition hover:-translate-y-1 hover:border-violet-400 hover:shadow-xl disabled:opacity-70"
            >
              <MiniSheet doc={doc} lang="en" className="h-64 border-b border-border" />
              <span className="flex items-center justify-between gap-2 p-3">
                <span className="font-semibold">{s.name}</span>
                <span className="flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium text-white">{busy && <Loader2 className="size-4 animate-spin" />} Use this</span>
              </span>
            </button>
          )
        })}
      </div>
      {!!saved.data?.length && (
        <>
          <h2 className="mb-2 mt-5 text-sm font-semibold">Your saved terms from projects</h2>
          <div className="flex flex-wrap gap-2">
            {saved.data.map((t) => (
              <Button key={t.id} variant="outline" disabled={make.isPending || company.isPending} onClick={() => fromSaved(t)}><FileText /> {t.name}</Button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

function TermsCard({ d }: { d: TermsDesign }) {
  const look = lookFor(d.doc)
  const make = useCreateTerms()
  const del = useDeleteTerms()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const remove = async () => {
    if (await confirm({ title: `Delete “${d.title}”?`, description: d.sent > 0 ? 'Links already sent keep working, and signed copies stay under Sent.' : 'It goes for good.', destructive: true, confirmLabel: 'Delete' }))
      del.mutate(d.id, { onSuccess: () => toast.success('Deleted'), onError: (e) => toast.error(e instanceof Error ? e.message : 'We could not delete it.') })
  }
  return (
    <article className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition hover:shadow-md">
      <Link to="/ai/terms/$id" params={{ id: d.id }} aria-label={`Edit ${d.title}`} className="relative block" style={{ background: look.soft }}>
        <MiniSheet doc={d.doc} lang={d.doc.lang} className="h-52 border-b border-border" />
        {d.signed > 0 && <span className="absolute bottom-2 right-2 rounded-full bg-white p-1 shadow-lg"><Seal colour="#047857" className="size-14" /></span>}
      </Link>
      <div className="flex flex-col gap-2 p-3">
        <div className="min-w-0">
          <p className="truncate font-semibold">{d.title}</p>
          <p className="text-xs text-muted-foreground">{d.sent === 0 ? 'Not sent yet' : `Sent to ${d.sent} · ${d.signed} signed`}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" className="flex-1" asChild><Link to="/ai/terms/$id" params={{ id: d.id }}><PencilLine /> Edit</Link></Button>
          <Button size="sm" variant="outline" className="flex-1" asChild><Link to="/ai/terms/$id" params={{ id: d.id }} search={{ send: '1' } as never}><Send /> Send</Link></Button>
          <Button size="sm" variant="outline" shape="square" title="Make a copy" aria-label={`Make a copy of ${d.title}`} disabled={make.isPending} onClick={() => make.mutate({ title: `${d.title} copy`.slice(0, 160), doc: d.doc }, { onSuccess: (n) => void navigate({ to: '/ai/terms/$id', params: { id: n.id } }), onError: () => toast.error('We could not copy it.') })}><Copy /></Button>
          <Button size="sm" variant="outline" shape="square" title="Delete" aria-label={`Delete ${d.title}`} className="hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive" onClick={() => void remove()}><Trash2 /></Button>
        </div>
      </div>
    </article>
  )
}
