import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, Copy, Download, ExternalLink, FileSpreadsheet, MessageCircle, Pencil, QrCode, ScanLine, Sheet } from 'lucide-react'
import { toast } from 'sonner'
import type { EnquiryFormLead, EnquiryPartner } from '@ipc/contracts'
import { partnerLine, partnerPageText, slugify, splitKinds, waLinkOrShare } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { StatusBadge } from '@/shared/ui/status-badge'
import { cn } from '@/shared/ui/cn'
import { useAccess } from '@/shared/auth/useAccess'
import { downloadQrPng, downloadQrSvg, qrSvg } from '@/shared/ui/qr-download'
import { downloadLeads, type LeadsDownload } from './api'
import { PartnerDialog } from './PartnerDialog'

/** Copy a link, or say how to copy it by hand (spec 3.1). */
export async function copyText(text: string, done = 'Link copied') {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(done)
  } catch {
    toast.error("Couldn't copy. Press and hold the link to copy it.")
  }
}

/** Scans · Enquiries · Booked, three equal tiles. */
export function StatTiles({ scans, enquiries, booked, className }: { scans: number; enquiries: number; booked: number; className?: string }) {
  return (
    <div className={cn('grid grid-cols-3 gap-3', className)}>
      {(
        [
          [scans, 'Scans'],
          [enquiries, 'Enquiries'],
          [booked, 'Booked'],
        ] as const
      ).map(([v, l]) => (
        <div key={l} className="rounded-xl border border-border bg-card p-3 sm:p-4">
          <p className="text-2xl font-extrabold tabular-nums leading-tight">{v}</p>
          <p className="text-sm text-muted-foreground">{l}</p>
        </div>
      ))}
    </div>
  )
}

const LEAD_STATUS: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' }> = {
  new: { label: 'New', tone: 'warning' },
  contacted: { label: 'In talks', tone: 'info' },
  qualified: { label: 'In talks', tone: 'info' },
  proposal_sent: { label: 'In talks', tone: 'info' },
  converted: { label: 'Booked', tone: 'success' },
  lost: { label: 'Not booked', tone: 'neutral' },
}

const shortDay = (d: string, year = true) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) })

/** One enquiry: name, when, the event, where it stands. Opens the lead. */
export function LeadLine({ lead }: { lead: EnquiryFormLead }) {
  const s = LEAD_STATUS[lead.status] ?? { label: lead.status, tone: 'neutral' as const }
  const event = [lead.event_type, lead.event_date && shortDay(lead.event_date)].filter(Boolean).join(' · ')
  return (
    <li>
      <Link
        to="/follow-ups"
        search={{ lead: lead.id } as never}
        className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-accent/50"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{lead.name ?? 'No name'}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[lead.phone, lead.email].filter(Boolean).join(' · ')}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {[`Enquired ${shortDay(lead.created_at, false)}`, event].filter(Boolean).join(' · ')}
          </p>
        </div>
        <StatusBadge tone={s.tone}>{s.label}</StatusBadge>
      </Link>
    </li>
  )
}

/** Google's own "new spreadsheet" address: the file is brought in with File → Import. */
const NEW_SHEET_URL = 'https://docs.google.com/spreadsheets/create'

/**
 * "Google Sheets", "Excel" and "CSV", the same buttons everywhere leads can be
 * downloaded (spec 3.12; Google Sheets, owner 25 Oct). We hold no Google
 * sign-in, so Google Sheets saves the Excel file and opens a new sheet beside
 * it, and the toast says the one step left: File → Import → Upload.
 */
export function DownloadButtons({
  query,
  className,
  solid = false,
}: {
  query: Omit<LeadsDownload, 'format'>
  className?: string
  solid?: boolean
}) {
  const [busy, setBusy] = useState<'xlsx' | 'csv' | 'sheet' | null>(null)
  const run = async (format: 'xlsx' | 'csv' | 'sheet') => {
    setBusy(format)
    // Opened at the press, before the wait, so the browser does not block it.
    const tab = format === 'sheet' ? window.open('', '_blank') : null
    try {
      const n = await downloadLeads({ ...query, format: format === 'csv' ? 'csv' : 'xlsx' })
      if (n === 0) {
        tab?.close()
        toast.info('No leads to download yet')
      } else if (format === 'sheet') {
        if (tab) tab.location.href = NEW_SHEET_URL
        else window.open(NEW_SHEET_URL, '_blank')
        toast.success(`${n} ${n === 1 ? 'lead' : 'leads'} saved. In the new Google Sheet: File → Import → Upload, and pick the file.`, {
          duration: 15_000,
        })
      } else toast.success(`${n} ${n === 1 ? 'lead' : 'leads'} downloaded`)
    } catch (e) {
      tab?.close()
      toast.error(e instanceof Error && e.message ? e.message : 'We could not make the file. Please try again.')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      <Button size="sm" variant={solid ? 'default' : 'outline'} disabled={!!busy} onClick={() => void run('sheet')}>
        <Sheet /> {busy === 'sheet' ? 'Making…' : 'Google Sheets'}
      </Button>
      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run('xlsx')}>
        <FileSpreadsheet /> {busy === 'xlsx' ? 'Making…' : 'Excel'}
      </Button>
      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run('csv')}>
        {busy === 'csv' ? 'Making…' : 'CSV'}
      </Button>
    </div>
  )
}

/**
 * The leads download, on top where it is seen (owner, 21 Oct: "it has to come
 * in the All Partners section ... shown on top"): one sentence and Google
 * Sheets / Excel / CSV.
 */
export function LeadsDownloadStrip({ title, query, className }: { title: string; query: Omit<LeadsDownload, 'format'>; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-xl border border-success/40 bg-success/10 px-4 py-3', className)}>
      <Download className="size-5 shrink-0 text-success" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{title}</p>
      </div>
      <DownloadButtons query={query} solid />
    </div>
  )
}

/** "Leads" on a partner's row: their leads as Excel in one tap. */
function PartnerLeadsButton({ partner }: { partner: EnquiryPartner }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      aria-label={`Download ${partner.name}'s leads as Excel`}
      title={`Download ${partner.name}'s leads as Excel`}
      onClick={async () => {
        setBusy(true)
        try {
          const n = await downloadLeads({ partner_id: partner.id, format: 'xlsx' })
          if (n === 0) toast.info(`No leads from ${partner.name} yet`)
          else toast.success(`${n} ${n === 1 ? 'lead' : 'leads'} from ${partner.name} downloaded`)
        } catch (e) {
          toast.error(e instanceof Error && e.message ? e.message : 'We could not make the file. Please try again.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <FileSpreadsheet /> <span className="hidden sm:inline">{busy ? 'Making…' : 'Leads'}</span>
    </Button>
  )
}

/** "Download for print (HD)" and "SVG" for one QR (spec 3.13). */
export function QrDownloadButtons({
  url,
  studio,
  partner,
  small = false,
}: {
  url: string
  studio: string
  partner?: string
  small?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const file = partner ? `${slugify(studio)}-x-${slugify(partner)}-qr` : `${slugify(studio)}-enquiry-qr`
  const line = partner ? `Scan to enquire · via ${partner}` : 'Scan to send us your enquiry'
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size={small ? 'sm' : 'default'}
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await downloadQrPng(url, file, studio, line)
            toast.success(partner ? `${partner}'s QR code downloaded, ready to print` : 'QR code downloaded, ready to print')
          } catch {
            toast.error('Could not download the QR. Please try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <Download /> {small ? 'Download (HD)' : 'Download for print (HD)'}
      </Button>
      <Button
        size={small ? 'sm' : 'default'}
        variant="outline"
        onClick={() => {
          downloadQrSvg(url, file)
          toast.success('QR code downloaded as SVG')
        }}
      >
        SVG
      </Button>
    </div>
  )
}

/** The code itself, drawn from our own link. */
export function QrImage({ url, label, className }: { url: string; label: string; className?: string }) {
  const svg = useMemo(() => qrSvg(url, 1), [url])
  // No label: a thumbnail beside the partner's name, so screen readers skip it.
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn('block aspect-square bg-white [&_svg]:size-full', className)}
      // The generator's own SVG of our link, not user input.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

/** What gets printed, as it will look: the code, the studio's name and the line under it. */
export function PrintCardPreview({ url, studio, line }: { url: string; studio: string; line: string }) {
  return (
    <div className="mx-auto w-full max-w-60 rounded-2xl border border-border bg-white p-5 text-center text-[#111827] shadow-sm">
      <QrImage url={url} label={`QR code for ${studio}`} />
      <p className="mt-3 text-lg font-extrabold leading-tight">{studio}</p>
      <p className="mt-1 text-sm text-[#4b5563]">{line}</p>
    </div>
  )
}

/**
 * One partner in a list (spec 3.4): thumbnail, name and how they are doing in
 * one sentence, the best one marked Top, then send-their-page and download.
 */
export function PartnerRow({ partner, studio, top = false }: { partner: EnquiryPartner; studio: string; top?: boolean }) {
  const kinds = splitKinds(partner.label).join(', ')
  const counts = partnerLine(partner)
  const canExport = useAccess().hasModule('crm_export')
  const [editing, setEditing] = useState(false)
  const [showing, setShowing] = useState(false)
  const download = async () => {
    try {
      await downloadQrPng(partner.form_url, `${slugify(studio)}-x-${slugify(partner.name)}-qr`, studio, `Scan to enquire · via ${partner.name}`)
      toast.success(`${partner.name}'s QR code downloaded, ready to print`)
    } catch {
      toast.error('Could not download the QR. Please try again.')
    }
  }
  return (
    <li className="flex items-center gap-3 px-3 py-3 sm:px-4">
      <Link
        to="/follow-ups/partners/$id"
        params={{ id: partner.id }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:opacity-90"
      >
        <span className="size-14 shrink-0 rounded-xl border border-border bg-white p-1">
          <QrImage url={partner.form_url} label="" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-semibold">{partner.name}</span>
            {top && (
              <span className="shrink-0 rounded-full bg-brand/20 px-2 py-0.5 text-[0.7rem] font-bold ring-1 ring-brand/50">Top</span>
            )}
            {partner.after_submit && (
              <span className="shrink-0 rounded-full bg-tone-teal-soft px-2 py-0.5 text-[0.7rem] font-bold text-tone-teal">
                {partner.after_submit === 'link' ? 'Own link' : partner.after_submit === 'whatsapp' ? 'Own chat' : 'Own thank-you'}
              </span>
            )}
          </span>
          <span className="block truncate text-sm text-muted-foreground">{[kinds, counts].filter(Boolean).join(' · ')}</span>
        </span>
        <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
      </Link>
      {/* Edit from the list itself: name, questions, what the QR is for (owner, 25 Oct). */}
      <Button
        size="icon"
        variant="outline"
        aria-label={`Edit ${partner.name}`}
        title={`Edit ${partner.name}: details and questions`}
        onClick={() => setEditing(true)}
      >
        <Pencil />
      </Button>
      {editing && <PartnerDialog partner={partner} onClose={() => setEditing(false)} />}
      {/* This partner's leads as Excel, on the row itself (owner, 21 Oct). */}
      {canExport && partner.enquiries > 0 && <PartnerLeadsButton partner={partner} />}
      {partner.page_url && !partner.archived_at && (
        <Button size="icon" variant="outline" asChild>
          <a
            href={waLinkOrShare(partner.phone, partnerPageText(partner.name, studio, partner.page_url))}
            target="_blank"
            rel="noreferrer"
            aria-label={`Send ${partner.name} their page on WhatsApp`}
            title={`Send ${partner.name} their page on WhatsApp`}
          >
            <MessageCircle />
          </a>
        </Button>
      )}
      {/* An ended partner's QR no longer credits them: nothing to print. */}
      {!partner.archived_at && (
        <>
          <Button size="sm" variant="outline" onClick={() => setShowing(true)} title={`Show ${partner.name}'s QR code`}>
            <ScanLine /> Show QR
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label={`Download ${partner.name}'s QR code`}
            title={`Download ${partner.name}'s QR code`}
            onClick={() => void download()}
          >
            <QrCode />
          </Button>
        </>
      )}
      {showing && (
        <QrViewDialog name={partner.name} url={partner.form_url} line={`Scan to enquire · via ${partner.name}`} onDownload={() => void download()} onClose={() => setShowing(false)} />
      )}
    </li>
  )
}

/**
 * Any QR, big on screen (owner, 20-21 Dec: "if I have to see the QR or preview
 * the QR ... I have to first download it. Please fix this everywhere"): the
 * code to scan straight off the screen, its line and link, then Download,
 * Open form and Copy link.
 */
export function QrViewDialog({
  name,
  url,
  line,
  onDownload,
  onClose,
}: {
  name: string
  url: string
  line: string
  onDownload: () => void
  onClose: () => void
}) {
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={`${name}'s QR code`} className="max-w-md">
        <div className="flex flex-col items-center gap-3">
          <div className="w-full max-w-[18rem] rounded-2xl border border-border bg-white p-3">
            <QrImage url={url} label={`${name}'s QR code`} />
          </div>
          <p className="text-center text-sm text-muted-foreground">{line}</p>
          <p className="w-full break-all rounded-xl bg-muted/60 px-3 py-2 text-center text-xs font-semibold">{url}</p>
          <div className="flex flex-wrap justify-center gap-1.5">
            <Button size="sm" onClick={onDownload}>
              <QrCode /> Download for print (HD)
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={url} target="_blank" rel="noreferrer">
                <ExternalLink /> Open form
              </a>
            </Button>
            <Button size="sm" variant="outline" onClick={() => void copyText(url)}>
              <Copy /> Copy link
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
