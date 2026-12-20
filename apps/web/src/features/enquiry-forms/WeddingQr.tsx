import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Copy, ExternalLink, Heading, Heart, ListChecks, Pencil, Plus, QrCode, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { EnquiryHub, EnquiryPartner, EnquiryQuestion, QrFields } from '@ipc/contracts'
import { partnerCounts, slugify } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label } from '@/shared/ui/input'
import { Skeleton } from '@/shared/ui/skeleton'
import { EmptyState, ErrorState } from '@/shared/ui/states'
import { useConfirm } from '@/shared/ui/confirm'
import { useAccess } from '@/shared/auth/useAccess'
import { useAuth } from '@/shared/auth/AuthProvider'
import { downloadQrPng } from '@/shared/ui/qr-download'
import { SectionTabs } from '@/shared/layout/section-tabs'
import { useCreateWeddingQr, useEnquiryHub, usePartners, useUpdatePartner } from './api'
import { DownloadButtons, PrintCardPreview, QrImage } from './parts'
import { PartnerAfterSendCard, WeddingAfterSendCard, afterSendWords } from './AfterSendCard'
import { PartnerQuestions, questionsProblem } from './PartnerQuestions'
import { QrFormLookDialog } from './QrFormLook'
import { QrFieldsEditor, WEDDING_BASE_FIELDS } from './QrFieldsEditor'
import { copyText } from './parts'

/**
 * Wedding QR codes (owner, 10 Nov; 0299). A partner is a shop or vendor that
 * keeps the studio's QR at its counter; a wedding QR is one the studio prints
 * and places at a client's wedding, so guests who liked the work can enquire.
 * Same counts underneath (enquiry_partners, kind 'wedding'), kept in a place
 * of its own. Made like the studio's own QR, with just the couple's names
 * (owner, 19 Nov; 0313): no project to pick. Its guests' form asks only name,
 * mobile, email and whether they have a wedding coming up, and wedding QRs
 * have their own "After they send".
 */

/** The words under the code on the printed card. */
export const WEDDING_QR_LINE = 'Loved our work? Scan to book us for your wedding'

/** Who may make and print them: whoever runs the studio's leads (as for partners). */
export function useCanManageWeddingQrs(): boolean {
  const { session } = useAuth()
  const access = useAccess()
  const role = session?.role
  const runs = (session?.is_owner ?? false) || role === 'super_admin' || role === 'admin' || role === 'manager' || role === 'platform_admin'
  return runs && access.hasModule('crm')
}

async function downloadWeddingQr(qr: EnquiryPartner, studio: string) {
  try {
    await downloadQrPng(qr.form_url, `${slugify(studio)}-wedding-${slugify(qr.name)}-qr`, studio, WEDDING_QR_LINE)
    toast.success(`${qr.name}'s QR downloaded, ready to print`)
  } catch {
    toast.error('Could not download the QR. Please try again.')
  }
}

type WeddingTab = 'codes' | 'after'

/** The hub's "Wedding QR codes" tab: the codes with Add wedding QR, and their own "After they send". */
export function WeddingQrSection({ hub }: { hub: EnquiryHub }) {
  const [tab, setTab] = useState<WeddingTab>('codes')
  return (
    <section className="flex flex-col gap-3">
      <SectionTabs<WeddingTab>
        variant="chips"
        label="Wedding QR codes"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'codes', label: 'Wedding QRs', icon: Heart },
          { value: 'after', label: 'After they send', icon: Send },
        ]}
      />
      {tab === 'codes' ? (
        <WeddingQrList hub={hub} />
      ) : (
        <WeddingAfterSendCard
          key={`w-${hub.form.wedding_after_submit}-${hub.form.wedding_whatsapp_phone}-${hub.form.wedding_redirect_url}`}
          form={hub.form}
          studio={hub.studio}
          defaultPhone={hub.default_whatsapp_phone}
        />
      )}
    </section>
  )
}

function WeddingQrList({ hub }: { hub: EnquiryHub }) {
  const studio = hub.studio
  const weddings = usePartners(false, true, 'wedding')
  const [adding, setAdding] = useState(false)
  const rows = weddings.data ?? []
  if (weddings.isPending) return <Skeleton className="h-32" />
  if (weddings.isError) return <ErrorState message="We could not load your wedding QR codes." onRetry={() => void weddings.refetch()} />
  return (
    <>
      {rows.length === 0 ? (
        <Card>
          <CardContent className="p-6">
            <EmptyState
              title="No wedding QR codes yet"
              description="Make one with the couple's names, print it and place it at their wedding. Guests who liked your work scan it to enquire."
              action={
                <Button onClick={() => setAdding(true)}>
                  <Plus /> Add wedding QR
                </Button>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex justify-end">
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add wedding QR
            </Button>
          </div>
          <Card>
            <ul className="divide-y divide-border">
              {rows.map((w) => (
                <WeddingQrRow key={w.id} qr={w} hub={hub} />
              ))}
            </ul>
          </Card>
        </>
      )}
      {adding && <AddWeddingQrDialog studio={studio} onClose={() => setAdding(false)} />}
    </>
  )
}

/** One wedding: its code, whose it is, how it is doing in a sentence, then Download, Edit and Delete. */
function WeddingQrRow({ qr, hub }: { qr: EnquiryPartner; hub: EnquiryHub }) {
  const studio = hub.studio
  const update = useUpdatePartner(qr.id)
  const [asking, setAsking] = useState(false)
  const [after, setAfter] = useState(false)
  const [look, setLook] = useState(false)
  const [showing, setShowing] = useState(false)
  const own = qr.questions?.length ?? 0
  const confirm = useConfirm()
  const canExport = useAccess().hasModule('crm_export')
  const [editing, setEditing] = useState(false)
  const remove = async () => {
    const yes = await confirm({
      title: `Delete ${qr.name}'s wedding QR?`,
      description: 'A printed copy stops marking enquiries as from this wedding. Leads it already brought stay as they are.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (yes) update.mutate({ archived: true }, { onSuccess: () => toast.success('Wedding QR deleted') })
  }
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-3 sm:px-4">
      {/* Tap the code to see it big, ready to scan or download (owner, 20 Dec). */}
      <button
        type="button"
        onClick={() => setShowing(true)}
        aria-label={`Show ${qr.name}'s QR code`}
        title="Show the QR code"
        className="size-14 shrink-0 rounded-xl border border-border bg-white p-1 transition hover:ring-2 hover:ring-primary/40"
      >
        <QrImage url={qr.form_url} label="" />
      </button>
      <span className="min-w-[10rem] flex-1">
        <span className="flex items-center gap-1.5 font-semibold">
          <Heart className="size-4 shrink-0 text-tone-rose" aria-hidden />
          <span className="truncate">{qr.name}</span>
        </span>
        {/* Wraps rather than truncates: on a phone the project link at the end
            was cut off (audit, 17 Nov). */}
        <span className="block text-sm text-muted-foreground">
          {partnerCounts(qr.scans, qr.enquiries, qr.booked)}
          {qr.project_id && qr.project_name && (
            <>
              {' · '}
              <Link to="/projects/$id" params={{ id: qr.project_id }} className="text-primary hover:underline">
                {qr.project_name}
              </Link>
            </>
          )}
        </span>
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" onClick={() => setShowing(true)}>
          <QrCode /> Show QR
        </Button>
        <Button size="sm" onClick={() => void downloadWeddingQr(qr, studio)}>
          <QrCode /> Download for print (HD)
        </Button>
        {/* The form this QR opens, to see it or send it (owner, 20 Dec). */}
        <Button size="sm" variant="outline" asChild>
          <a href={qr.form_url} target="_blank" rel="noreferrer">
            <ExternalLink /> Open form
          </a>
        </Button>
        <Button size="sm" variant="outline" onClick={() => void copyText(qr.form_url)}>
          <Copy /> Copy link
        </Button>
        {/* Every wedding QR's own questions and After they send (owner, 20 Dec; 0330). */}
        <Button size="sm" variant="outline" onClick={() => setLook(true)}>
          <Heading /> Form heading{qr.form_title || qr.brand_name || qr.form_intro ? ' · own' : ''}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          <ListChecks /> Questions{own ? ` · ${own} added` : ''}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAfter(true)}>
          <Send /> After they send{qr.after_submit ? ` · ${afterSendWords(qr.after_submit)}` : ''}
        </Button>
        {canExport && qr.enquiries > 0 && <DownloadButtons query={{ partner_id: qr.id }} />}
        <Button size="icon" variant="outline" aria-label={`Edit ${qr.name}`} title="Edit" onClick={() => setEditing(true)}>
          <Pencil />
        </Button>
        <Button
          size="icon"
          variant="outline"
          className="hover:border-destructive/50 hover:text-destructive"
          aria-label={`Delete ${qr.name}`}
          title="Delete"
          disabled={update.isPending}
          onClick={() => void remove()}
        >
          <Trash2 />
        </Button>
      </div>
      {editing && <EditWeddingQrDialog qr={qr} onClose={() => setEditing(false)} />}
      {look && <QrFormLookDialog qr={qr} onClose={() => setLook(false)} />}
      {showing && (
        <Dialog open onOpenChange={(v) => !v && setShowing(false)}>
          <DialogContent title={`${qr.name}'s QR code`} className="max-w-md">
            <div className="flex flex-col items-center gap-3">
              <div className="w-full max-w-[18rem] rounded-2xl border border-border bg-white p-3">
                <QrImage url={qr.form_url} label={`${qr.name}'s QR code`} />
              </div>
              <p className="text-center text-sm text-muted-foreground">{WEDDING_QR_LINE}</p>
              <p className="w-full break-all rounded-xl bg-muted/60 px-3 py-2 text-center text-xs font-semibold">{qr.form_url}</p>
              <div className="flex flex-wrap justify-center gap-1.5">
                <Button size="sm" onClick={() => void downloadWeddingQr(qr, studio)}>
                  <QrCode /> Download for print (HD)
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={qr.form_url} target="_blank" rel="noreferrer">
                    <ExternalLink /> Open form
                  </a>
                </Button>
                <Button size="sm" variant="outline" onClick={() => void copyText(qr.form_url)}>
                  <Copy /> Copy link
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {asking && <WeddingQuestionsDialog qr={qr} onClose={() => setAsking(false)} />}
      {after && (
        <Dialog open onOpenChange={(v) => !v && setAfter(false)}>
          <DialogContent title={`After guests send · ${qr.name}`} className="max-w-2xl">
            <PartnerAfterSendCard
              partner={qr}
              form={hub.form}
              studio={studio}
              defaultPhone={hub.default_whatsapp_phone}
              sameTitle="Same as all wedding QRs"
              sameLine={`Like your other wedding QRs: ${afterSendWords(hub.form.wedding_after_submit ?? hub.form.after_submit)}.`}
            />
          </DialogContent>
        </Dialog>
      )}
    </li>
  )
}

/**
 * Add wedding QR: the couple's names, then Make wedding QR -- one box, one
 * button (owner, 19 Nov: "a first-timer ... should be able to create their
 * wedding QR code"). From a project's page the project's name is filled in.
 */
export function AddWeddingQrDialog({
  studio,
  projectId,
  projectName,
  onClose,
}: {
  studio: string
  projectId?: string | undefined
  projectName?: string | null | undefined
  onClose: () => void
}) {
  const make = useCreateWeddingQr()
  const [name, setName] = useState(projectName ?? '')
  const [made, setMade] = useState<EnquiryPartner | null>(null)
  const ready = name.trim().length >= 2
  const submit = () => {
    if (!ready || make.isPending) return
    make.mutate({ name: name.trim(), ...(projectId ? { project_id: projectId } : {}) }, { onSuccess: (qr) => setMade(qr) })
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={made ? 'Wedding QR ready' : 'Add wedding QR'} className="max-w-md">
        {made ? (
          <div className="flex flex-col items-center gap-3">
            <PrintCardPreview url={made.form_url} studio={studio} line={WEDDING_QR_LINE} />
            <p className="text-center text-sm text-muted-foreground">Guests who scan it are marked as from {made.name}.</p>
          </div>
        ) : (
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <Label htmlFor="wedding-name">Couple&apos;s names</Label>
            <Input
              id="wedding-name"
              autoFocus
              maxLength={70}
              placeholder="Priya & Rahul's wedding"
              className={ready ? 'border-success/60 bg-success/5' : 'border-warning/60 bg-warning/5'}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Shown on the form guests open.</p>
          </form>
        )}
        <DialogFooter>
          {made ? (
            <>
              <Button variant="outline" onClick={onClose}>
                Done
              </Button>
              <Button onClick={() => void downloadWeddingQr(made, studio)}>
                <QrCode /> Download for print (HD)
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={!ready || make.isPending} onClick={submit}>
                {make.isPending ? 'Making…' : 'Make wedding QR'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Rename it: the couple's names on the form. */
function EditWeddingQrDialog({ qr, onClose }: { qr: EnquiryPartner; onClose: () => void }) {
  const update = useUpdatePartner(qr.id)
  const [name, setName] = useState(qr.name)
  const save = () =>
    update.mutate(
      { name: name.trim(), occasion: name.trim() },
      {
        onSuccess: () => {
          toast.success('Wedding QR saved')
          onClose()
        },
        onError: (e) => toast.error(e instanceof Error && e.message ? e.message : 'We could not save it.'),
      },
    )
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title="Edit wedding QR" className="max-w-md">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="wedding-edit-name">Couple&apos;s names</Label>
          <Input id="wedding-edit-name" value={name} maxLength={70} onChange={(e) => setName(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={name.trim().length < 2 || update.isPending} onClick={save}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * One wedding QR's own questions (owner, 20 Dec: "for every QR code ... set
 * the questions, add customized questions, and change questions"; 0330).
 * Asked after the fixed few; each answer is kept on the lead in the words it
 * was asked, so changing them never touches answers already given.
 */
function WeddingQuestionsDialog({ qr, onClose }: { qr: EnquiryPartner; onClose: () => void }) {
  const update = useUpdatePartner(qr.id)
  const [qs, setQs] = useState<EnquiryQuestion[]>(qr.questions ?? [])
  const [fields, setFields] = useState<QrFields>(qr.fields ?? {})
  const problem = questionsProblem(qs)
  const save = () =>
    update.mutate(
      { questions: qs.map((q) => ({ ...q, label: q.label.trim() })), fields: Object.keys(fields).length ? fields : null },
      {
        onSuccess: () => {
          toast.success(qs.length ? `Saved. ${qr.name}'s QR now asks ${qs.length} more question${qs.length === 1 ? '' : 's'}.` : 'Saved')
          onClose()
        },
        onError: (e) => toast.error(e instanceof Error && e.message ? e.message : 'We could not save the questions.'),
      },
    )
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={`Questions on ${qr.name}'s QR`} className="max-w-2xl">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold">What it asks</p>
            <QrFieldsEditor value={fields} onChange={setFields} base={WEDDING_BASE_FIELDS} wedding />
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold">Your own questions</p>
            <PartnerQuestions value={qs} onChange={setQs} />
          </div>
          {problem && <p className="text-sm text-tone-amber">{problem}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!!problem || update.isPending} onClick={save}>
            {update.isPending ? 'Saving…' : 'Save questions'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * One line on a project's Referrals & wishes: "Wedding QR: 42 scans · 6
 * enquiries" with Download, or "Make wedding QR" when it has none. Only for
 * those who run leads; nothing for anyone else.
 */
export function ProjectWeddingQrLine({ projectId, projectName }: { projectId: string; projectName: string }) {
  const can = useCanManageWeddingQrs()
  const weddings = usePartners(false, can, 'wedding')
  const hub = useEnquiryHub()
  const [adding, setAdding] = useState(false)
  if (!can || weddings.isPending) return null
  const studio = hub.data?.studio ?? ''
  const mine = (weddings.data ?? []).find((w) => w.project_id === projectId)
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
      <Heart className="size-4 shrink-0 text-tone-rose" aria-hidden />
      {mine ? (
        <>
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Wedding QR:</span> {partnerCounts(mine.scans, mine.enquiries, mine.booked)}
          </span>
          <Button size="sm" variant="outline" onClick={() => void downloadWeddingQr(mine, studio)}>
            <QrCode /> Download for print (HD)
          </Button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 text-muted-foreground">Place a QR at the wedding so guests can enquire.</span>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus /> Make wedding QR
          </Button>
        </>
      )}
      {adding && <AddWeddingQrDialog studio={studio} projectId={projectId} projectName={projectName} onClose={() => setAdding(false)} />}
    </div>
  )
}
