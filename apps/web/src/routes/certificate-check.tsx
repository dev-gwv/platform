import { useEffect } from 'react'
import { useParams } from '@tanstack/react-router'
import { CheckCircle2, Loader2, SearchX, ShieldX } from 'lucide-react'
import { normalCertCode } from '@ipc/domain'
import type { StCertificateDoc } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Skeleton } from '@/shared/ui/skeleton'
import { Wordmark } from '@/shared/ui/wordmark'
import { useVerifyCertificate } from '@/features/success/student-api'
import { Picture } from '@/features/success/student/CertificatePage'
import { printedAs } from '@/features/success/student/journey'
import { PRIMARY } from '@/features/success/student/ui'
import { longDay } from '@/features/success/student/when'
import { W } from '@/features/success/student/words'

/**
 * "Is this certificate real?" (0344): the public page a certificate's QR and
 * printed link open, `/c/<code>`. No sign-in. It shows only what the verify
 * route sends -- the certificate itself, or that it was taken back, or that
 * no certificate has this code -- and nothing about the student beyond the
 * name printed on it. A certificate given before its student's name was
 * known is printed with the list's stand-in ("Student 0005"): it is real,
 * and is said to be, but the stand-in is nobody's name, so it is neither
 * listed as one nor drawn.
 */
export function CertificateCheckPage() {
  const { code: raw } = useParams({ strict: false }) as { code?: string }
  const code = normalCertCode(raw ?? '')
  const q = useVerifyCertificate(code ?? '')
  useEffect(() => {
    const before = document.title
    document.title = W.check_page.pageTitle
    return () => {
      document.title = before
    }
  }, [])

  const status = !code ? 'unknown' : q.data?.status
  const doc = q.data?.status === 'valid' ? q.data.doc : null
  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col px-4 pb-8 pt-8">
        <main className="flex-1 space-y-4">
          {code && q.isPending ? (
            <div className="space-y-4" role="status">
              <p className="flex items-center gap-2 text-[16px] font-medium text-muted-foreground">
                <Loader2 className="size-5 animate-spin" aria-hidden /> {W.check_page.checking}
              </p>
              <Skeleton className="aspect-[2000/1414] w-full rounded-lg" />
            </div>
          ) : code && q.isError ? (
            <div className="mx-auto max-w-[320px] space-y-3 pt-16 text-center" role="alert">
              <p className="text-[18px] font-semibold">{W.common.didNotLoad}</p>
              <p className="text-[15px] text-muted-foreground">{q.error instanceof ApiError ? q.error.message : W.common.wrong}</p>
              <button type="button" className={PRIMARY} onClick={() => void q.refetch()}>
                {W.common.tryAgain}
              </button>
            </div>
          ) : status === 'valid' && doc ? (
            <RealCertificate doc={doc} />
          ) : status === 'revoked' ? (
            <Verdict icon={<ShieldX className="size-8 shrink-0 text-tone-rose" aria-hidden />} title={W.check_page.notValid} note={W.check_page.notValidNote} tone="rose" />
          ) : (
            <Verdict icon={<SearchX className="size-8 shrink-0 text-muted-foreground" aria-hidden />} title={W.check_page.unknown} note={W.check_page.unknownNote} tone="muted" />
          )}
        </main>
        <footer className="pt-10 text-center">
          <Wordmark className="text-[15px]" />
        </footer>
      </div>
    </div>
  )
}

/** A certificate that stands: the verdict, the certificate itself, and what it says as words. */
export function RealCertificate({ doc }: { doc: StCertificateDoc }) {
  return (
    <>
      <div className="flex items-center gap-3 rounded-2xl border border-tone-green/40 bg-tone-green-soft/60 p-4">
        <CheckCircle2 className="size-8 shrink-0 text-tone-green" aria-hidden />
        <h1 className="text-[22px] font-bold leading-tight tracking-tight">{W.check_page.real}</h1>
      </div>
      {/* With only the stand-in on it there is no picture to show or save: the facts below are the whole answer. */}
      {printedAs(doc.certificate.name) !== null && <Picture doc={doc} saveOnly />}
      <Details doc={doc} />
    </>
  )
}

function Verdict({ icon, title, note, tone }: { icon: React.ReactNode; title: string; note: string; tone: 'rose' | 'muted' }) {
  return (
    <div className={`mt-10 flex items-start gap-3 rounded-2xl border p-4 ${tone === 'rose' ? 'border-tone-rose/40 bg-tone-rose-soft' : 'border-border bg-card'}`}>
      {icon}
      <div className="min-w-0">
        <h1 className="text-[20px] font-bold leading-tight tracking-tight">{title}</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">{note}</p>
      </div>
    </div>
  )
}

/** What the certificate says, as words: for a reader the picture is too small for, and for a screen reader. */
function Details({ doc }: { doc: StCertificateDoc }) {
  const rows: [string, string][] = [
    // The row is left out while the name is the stand-in.
    [W.check_page.name, printedAs(doc.certificate.name) ?? ''],
    [W.check_page.program, doc.program_name],
    [W.check_page.batch, doc.batch_name],
    [W.check_page.givenBy, doc.studio],
    [W.check_page.date, longDay(doc.certificate.issued_at)],
    [W.check_page.number, doc.certificate.number],
  ]
  return (
    <dl className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      {rows
        .filter(([, value]) => value.trim() !== '')
        .map(([label, value]) => (
          <div key={label} className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-2.5">
            <dt className="shrink-0 text-[14px] text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-right text-[16px] font-semibold">{value}</dd>
          </div>
        ))}
    </dl>
  )
}
