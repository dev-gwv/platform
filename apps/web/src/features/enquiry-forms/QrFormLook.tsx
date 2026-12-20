import { useState } from 'react'
import { toast } from 'sonner'
import type { EnquiryPartner } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Label } from '@/shared/ui/input'
import { useEnquiryHub, useUpdatePartner } from './api'

/** What a wedding QR's form says when it has nothing of its own (0313). */
const WEDDING_TITLE = 'Loved our work? Tell us about your wedding'
const WEDDING_INTRO = 'Leave your number and we will get in touch.'

/**
 * One QR's own form look (owner, 20 Dec: "the brand name, the headline,
 * whatever they want to write in the main title"; 0331): the brand name at
 * the top, the heading and the line under it. Empty = the main form's.
 */
export function QrFormLookDialog({ qr, onClose }: { qr: EnquiryPartner; onClose: () => void }) {
  const update = useUpdatePartner(qr.id)
  const hub = useEnquiryHub().data
  const wedding = qr.kind === 'wedding'
  const base = {
    brand: hub?.form.brand_name || hub?.studio || 'Your studio',
    title: wedding ? WEDDING_TITLE : hub?.form.title || 'Tell us about your event',
    intro: wedding ? WEDDING_INTRO : hub?.form.intro || 'We usually reply the same day.',
  }
  const [brand, setBrand] = useState(qr.brand_name ?? '')
  const [title, setTitle] = useState(qr.form_title ?? '')
  const [intro, setIntro] = useState(qr.form_intro ?? '')
  const save = () =>
    update.mutate(
      { brand_name: brand.trim() || null, form_title: title.trim() || null, form_intro: intro.trim() || null },
      {
        onSuccess: () => {
          toast.success(`Saved. ${qr.name}'s QR opens with this.`)
          onClose()
        },
        onError: (e) => toast.error(e instanceof Error && e.message ? e.message : 'We could not save it.'),
      },
    )
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={`Form heading · ${qr.name}`} className="max-w-2xl">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ql-brand">Brand name at the top</Label>
              <Input id="ql-brand" value={brand} maxLength={80} placeholder={base.brand} onChange={(e) => setBrand(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ql-title">Heading</Label>
              <Input id="ql-title" value={title} maxLength={120} placeholder={base.title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ql-intro">A line under it</Label>
              <Input id="ql-intro" value={intro} maxLength={300} placeholder={base.intro} onChange={(e) => setIntro(e.target.value)} />
            </div>
            <p className="text-xs text-muted-foreground">Leave a box empty to use your main form&apos;s.</p>
          </div>
          <div className="rounded-xl border border-border bg-muted/40 p-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">How it opens</p>
            <p className="mt-3 text-xl font-extrabold tracking-tight">{brand.trim() || base.brand}</p>
            <div className="mt-3 rounded-xl border border-border bg-card p-3 text-left">
              <p className="font-extrabold">{title.trim() || base.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{intro.trim() || base.intro}</p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={update.isPending} onClick={save}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
