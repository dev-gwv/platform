import { useMemo } from 'react'
import { Award } from 'lucide-react'
import { stCertificateDesign, type StBatch, type StOverview } from '@ipc/contracts'
import { IconTile } from '@/shared/ui/icon-tile'
import { CertificateDesigner } from '../CertificateDesigner'
import { SectionFrame, useCarefulSave, useDraft } from './frame'
import { useStudioName } from './kit'
import { draftKey, type Ask } from './logic'

const TOLD = 'success-certificate-told'
const told = (): boolean => {
  try {
    return localStorage.getItem(TOLD) === '1'
  } catch {
    return false
  }
}
const remember = () => {
  try {
    localStorage.setItem(TOLD, '1')
  } catch {
    // Private mode: it is said again next time, which is harmless.
  }
}

const EVERY = 'Changes show on every certificate of this batch, including ones already given.'

/** The batch's certificate: designed here, saved once before any is given, and changed at any time after. */
export function CertificateSection({ batch, overview, active }: { batch: StBatch; overview: StOverview | null; active: boolean }) {
  const careful = useCarefulSave(batch, true)
  const studio = useStudioName()
  // The uploaded logo and signature are boxes of the design like any other: they are kept with it.
  const { value: design, set, dirty, reset, kept } = useDraft(batch.certificate, draftKey(batch.id, 'certificate'))
  const sample = useMemo(() => ({ program: batch.program_name, batch: batch.name, studio }), [batch.program_name, batch.name, studio])
  const first = !batch.certificate_saved
  const given = overview?.graduation.graduated ?? 0

  async function save() {
    // What the server will keep: spaces trimmed, the colour in small letters.
    const tidy = stCertificateDesign.safeParse(design)
    if (!tidy.success) return
    const once = !told()
    // Said once, where it matters most: before a change reaches certificates already in students' hands.
    const ask: Ask | null = once && given > 0 ? { title: 'Save the certificate?', description: EVERY, confirmLabel: 'Save' } : null
    const saved = await careful.save(
      { certificate: tidy.data },
      { asks: [ask], done: first ? 'Certificate saved. Certificates can be given now.' : once && !ask ? `Certificate saved. ${EVERY}` : 'Certificate saved.' },
    )
    if (!saved) return
    if (!first) remember()
    reset()
  }

  return (
    // Save is offered before anything is typed (the first look), but only a change is work that could be lost.
    <SectionFrame title="Certificate" dirty={dirty || first} unsaved={dirty} kept={kept} busy={careful.busy} onSave={() => void save()} saveLabel={first && !dirty ? 'Save the certificate' : 'Save'}>
      {first && (
        <div className="flex items-center gap-3 rounded-xl border border-tone-amber/40 bg-tone-amber-soft px-4 py-3">
          <IconTile icon={Award} tone="amber" />
          <p className="min-w-0 text-sm font-medium">Look at the certificate once and save it. Certificates are given only after that.</p>
        </div>
      )}
      <CertificateDesigner design={design} onChange={set} sample={sample} live={active} />
    </SectionFrame>
  )
}
