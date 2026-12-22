import { useEffect, useState } from 'react'
import { Award, Download, FileText, Image as ImageIcon, Link2, PenLine, RotateCcw, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StCertificateBrief, StMember } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Textarea } from '@/shared/ui/input'
import { Skeleton } from '@/shared/ui/skeleton'
import { useCertificateDoc, useCertificates, useIssueCertificate, usePatchCertificate } from '../api-graduation'
import { certDate } from '../certificate/draw'
import { callName } from '../format'
import { indiaDay, saveFile } from '../certificate/render'
import { useCertificateFiles } from '../certificate/useCertificateFiles'
import { firstCertificateName, takenBackWords, typedCertificateName } from './certificate-logic'
import { copyText, Field, MoreMenu, need, sayError } from './settings/kit'
import { waitingWords } from './students-logic'

/** A student's certificate in their drawer: give it, see it, download it, fix the name, take it back or give it back. */
export function StudentCertificate({ member: m, batch }: { member: StMember; batch: StBatch }) {
  const [asking, setAsking] = useState<'give' | 'name' | 'back' | null>(null)
  const patch = usePatchCertificate()
  const first = callName(m.name)
  const cert = m.certificate

  return (
    <>
      {!cert ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 basis-56 text-sm">{waitingWords(m, batch.settings.graduation.work)}</p>
          <Button variant="outline" size="sm" onClick={() => setAsking('give')}>
            <Award aria-hidden /> Give certificate
          </Button>
        </div>
      ) : cert.revoked_at ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <TakenBack cert={cert} batchId={batch.id} />
          <Button
            variant="outline"
            size="sm"
            disabled={patch.isPending}
            onClick={() =>
              patch.mutate(
                { id: cert.id, revoked: false },
                {
                  onSuccess: () => toast.success(`${first} has the certificate back.`),
                  onError: (e) => toast.error(sayError(e, 'We could not give it back.')),
                },
              )
            }
          >
            <Undo2 aria-hidden /> Give back
          </Button>
        </div>
      ) : (
        <Held cert={cert} batchId={batch.id} onFixName={() => setAsking('name')} onTakeBack={() => setAsking('back')} />
      )}
      <NameDialog
        open={asking === 'give' || asking === 'name'}
        mode={asking === 'name' ? 'fix' : 'give'}
        member={m}
        cert={cert}
        onClose={() => setAsking(null)}
      />
      {cert && <TakeBackDialog open={asking === 'back'} cert={cert} first={first} onClose={() => setAsking(null)} />}
    </>
  )
}

/** When it was taken back, by whom and why: read before anyone presses Give back. */
function TakenBack({ cert, batchId }: { cert: StCertificateBrief; batchId: string }) {
  const row = useCertificates(batchId).data?.find((c) => c.id === cert.id)
  const said = takenBackWords(cert, row)
  return (
    <p className="min-w-0 flex-1 basis-56 text-sm">
      {said.line}
      {said.why && <span className="mt-1 block break-words text-muted-foreground">Why: “{said.why}”</span>}
    </p>
  )
}

/** The certificate as the student sees it, drawn here from the batch's design. */
function Held({ cert, batchId, onFixName, onTakeBack }: { cert: StCertificateBrief; batchId: string; onFixName: () => void; onTakeBack: () => void }) {
  const doc = useCertificateDoc(cert.id)
  const made = useCertificateFiles(doc.data)
  const [viewing, setViewing] = useState(false)
  const before = useCertificates(batchId).data?.find((c) => c.id === cert.id)?.name_before ?? null
  const failed = doc.isError || made.status === 'failed'
  const files = made.files

  return (
    <div className="space-y-3">
      {made.pictureUrl ? (
        <button type="button" onClick={() => setViewing(true)} className="block w-full overflow-hidden rounded-lg border border-border shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <img src={made.pictureUrl} alt={`The certificate of ${cert.name}. Open it larger.`} className="block h-auto w-full" />
        </button>
      ) : failed ? (
        <div className="flex aspect-[2000/1414] w-full flex-col items-center justify-center gap-2 rounded-lg border border-border bg-muted/40 px-4 text-center">
          <p className="text-sm text-muted-foreground">Could not draw the certificate. Check your internet.</p>
          <Button size="sm" variant="outline" onClick={() => (doc.isError ? void doc.refetch() : made.retry())}>
            <RotateCcw aria-hidden /> Try again
          </Button>
        </div>
      ) : (
        <div className="relative aspect-[2000/1414] w-full" role="status">
          <Skeleton className="absolute inset-0 h-full w-full rounded-lg" />
          <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">Drawing the certificate…</p>
        </div>
      )}
      <p className="text-sm">
        <span className="font-medium">{cert.number}</span>
        <span className="text-muted-foreground"> · given {certDate(indiaDay(cert.issued_at))}</span>
        {before && <span className="block text-muted-foreground">Name changed by the student (was {before})</span>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!files} onClick={() => files && saveFile(files.pdf)}>
          <FileText aria-hidden /> Download PDF
        </Button>
        <MoreMenu
          label="More for this certificate"
          items={[
            { label: 'Download picture', icon: <ImageIcon aria-hidden />, disabled: !files, onSelect: () => files && saveFile(files.picture) },
            { label: 'Copy check link', icon: <Link2 aria-hidden />, disabled: !doc.data, onSelect: () => doc.data && void copyText(doc.data.verify_url, 'Check link copied.') },
            { label: 'Fix name', icon: <PenLine aria-hidden />, onSelect: onFixName },
            { label: 'Take back', icon: <Undo2 aria-hidden />, danger: true, divider: true, onSelect: onTakeBack },
          ]}
        />
      </div>
      <Dialog open={viewing} onOpenChange={setViewing}>
        <DialogContent title={`Certificate ${cert.number}`} className="max-w-4xl">
          {made.pictureUrl && <img src={made.pictureUrl} alt={`The certificate of ${cert.name}`} className="block h-auto w-full rounded-lg border border-border" />}
          <DialogFooter>
            <Button variant="outline" disabled={!files} onClick={() => files && saveFile(files.picture)}>
              <Download aria-hidden /> Picture
            </Button>
            <Button disabled={!files} onClick={() => files && saveFile(files.pdf)}>
              <FileText aria-hidden /> Download PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The name as it is printed: asked before a certificate is given by hand, and to fix a spelling afterwards. */
function NameDialog({ open, mode, member, cert, onClose }: { open: boolean; mode: 'give' | 'fix'; member: StMember; cert: StCertificateBrief | null; onClose: () => void }) {
  const give = useIssueCertificate()
  const patch = usePatchCertificate()
  const [name, setName] = useState('')
  useEffect(() => {
    if (open) setName(mode === 'fix' && cert ? cert.name : firstCertificateName(member.name))
  }, [open, mode, cert, member.name])
  // A printed name is letters only (the rule a student's own correction is held to): said here, before the server has to.
  const { name: clean, ok, why } = typedCertificateName(name)
  const busy = give.isPending || patch.isPending
  const after = (done: string, failed: string) => ({
    onSuccess: () => {
      toast.success(done)
      onClose()
    },
    onError: (e: unknown) => toast.error(sayError(e, failed)),
  })
  const save = () => {
    if (mode === 'fix' && cert) patch.mutate({ id: cert.id, name: clean }, after('Name fixed. The certificate shows it now.', 'We could not save the name.'))
    else give.mutate({ memberId: member.id, name: clean }, after(`Certificate given to ${clean}.`, 'We could not give the certificate.'))
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={mode === 'fix' ? 'Fix the name on the certificate' : `Give ${member.name} the certificate?`}
        description={mode === 'fix' ? undefined : 'It is given now, whatever is still to send, and stays theirs unless you take it back.'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (ok && !busy) save()
          }}
        >
          <Field
            label="Name on the certificate"
            hint={
              why ? (
                <span role="alert" className="font-medium text-tone-amber">
                  {why}
                </span>
              ) : (
                'Printed exactly as you type it.'
              )
            }
          >
            <Input value={name} maxLength={80} autoFocus aria-invalid={!!why} onChange={(e) => setName(e.target.value)} className={need(ok)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ok || busy}>
              {mode === 'fix' ? 'Save name' : 'Give certificate'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TakeBackDialog({ open, cert, first, onClose }: { open: boolean; cert: StCertificateBrief; first: string; onClose: () => void }) {
  const patch = usePatchCertificate()
  const [reason, setReason] = useState('')
  useEffect(() => {
    if (open) setReason('')
  }, [open])
  const why = reason.trim()
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Take back ${first}’s certificate?`} description={`The check page of ${cert.number} will say it is no longer valid. You can give it back later.`}>
        <Field label="Why">
          <Textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={need(!!why)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!why || patch.isPending}
            onClick={() =>
              patch.mutate(
                { id: cert.id, revoked: true, reason: why },
                {
                  onSuccess: () => {
                    toast.success('Certificate taken back.')
                    onClose()
                  },
                  onError: (e) => toast.error(sayError(e, 'We could not take it back.')),
                },
              )
            }
          >
            Take back
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
