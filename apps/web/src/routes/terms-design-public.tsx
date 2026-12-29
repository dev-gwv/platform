import { useEffect, useRef, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, Download } from 'lucide-react'
import type { PublicTermsDesign, TermsLang } from '@ipc/contracts'
import { signTerms, usePublicTerms } from '@/features/terms-designer/api'
import { loadTermsFonts, lookFor } from '@/features/terms-designer/looks'
import { SignCard } from '@/features/terms-designer/SignCard'
import { LangSwitch, Seal, TermsPrint, TermsSheet } from '@/features/terms-designer/TermsSheet'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { SkeletonList } from '@/shared/ui/skeleton'

const WORDS = {
  en: { pdf: 'Download PDF', done: 'Signed. Thank you!', sign: 'Read and sign' },
  hi: { pdf: 'PDF डाउनलोड करें', done: 'साइन हो गया। धन्यवाद!', sign: 'पढ़ें और साइन करें' },
} as const

/** What the client opens from WhatsApp or email (0354): read in either language, sign, keep a PDF. */
export function TermsDesignPublicPage() {
  const { token } = useParams({ from: '/t/$token' })
  const q = usePublicTerms(token)
  useEffect(() => {
    loadTermsFonts()
  }, [])
  useEffect(() => {
    if (q.data) document.title = `${q.data.title}${q.data.doc.studio.name ? ` · ${q.data.doc.studio.name}` : ''}`
  }, [q.data])
  if (q.isPending) return <div className="mx-auto max-w-3xl p-4"><SkeletonList rows={4} /></div>
  if (q.isError) {
    const gone = q.error instanceof ApiError && [404, 410].includes(q.error.status)
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold">{gone ? 'This link is not available' : 'This page did not load'}</h1>
        {gone ? <p className="text-sm text-muted-foreground">Please ask the studio to send it again.</p> : <Button onClick={() => void q.refetch()}>Try again</Button>}
      </div>
    )
  }
  return <Copy token={token} data={q.data} />
}

function Copy({ token, data }: { token: string; data: PublicTermsDesign }) {
  const [lang, setLang] = useState<TermsLang>(data.doc.lang)
  const w = WORDS[lang]
  const signed = data.signed_at ? { name: data.signed_name ?? data.client_name, at: data.signed_at, signature: data.signature, here: data.signed_here, hash: data.signed_hash } : null
  const signAt = useRef<HTMLDivElement>(null)
  const qc = useQueryClient()
  const look = lookFor(data.doc)
  const again = () => qc.invalidateQueries({ queryKey: ['public-terms', token] })
  const sheet = <TermsSheet doc={data.doc} lang={lang} client={data.client_name} date={data.sent_at} signed={signed} number={data.number} />
  return (
    <div className="min-h-screen pb-10" style={{ background: look.soft }}>
      <div className="sticky top-0 z-10 border-b border-border bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-3 py-2">
          <LangSwitch value={lang} onChange={setLang} label="Language" />
          <span className="flex gap-2">
            <Button variant="outline" onClick={() => window.print()} aria-label={w.pdf} title={w.pdf}><Download /> PDF</Button>
            {!signed && data.doc.sign && <Button style={{ background: look.accent, color: '#fff' }} onClick={() => signAt.current?.scrollIntoView({ behavior: 'smooth' })}><ArrowDown /> <span className="hidden sm:inline">{w.sign}</span><span className="sm:hidden">{lang === 'hi' ? 'साइन' : 'Sign'}</span></Button>}
          </span>
        </div>
      </div>
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-2 pt-4 sm:px-4">
        {signed && (
          <div className="terms-pop flex items-center justify-center gap-4 rounded-2xl bg-white p-4 shadow-lg" role="status">
            <Seal colour="#047857" />
            <p className="text-xl font-bold text-emerald-800">{w.done}</p>
          </div>
        )}
        <div className="rounded-xl shadow-lg">{sheet}</div>
        {!signed && data.doc.sign && (
          <div ref={signAt} className="scroll-mt-20">
            <SignCard
              name={data.client_name}
              lang={lang}
              onSign={async (body) => {
                try {
                  await signTerms(token, body)
                } catch (e) {
                  // Signed on another phone meanwhile: show that copy.
                  if (e instanceof ApiError && e.status === 409) void again()
                  throw e
                }
                await again()
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }}
            />
          </div>
        )}
      </main>
      <TermsPrint>{sheet}</TermsPrint>
    </div>
  )
}
