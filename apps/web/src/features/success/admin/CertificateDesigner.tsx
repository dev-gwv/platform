import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { Check, Download, ImageUp, Pipette, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { StCertificateDesign } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Input, Textarea } from '@/shared/ui/input'
import { Segmented } from '@/shared/ui/segmented'
import { Switch } from '@/shared/ui/switch'
import { todayInIndia } from '@/shared/ui/days-left'
import { cn } from '@/shared/ui/cn'
import { CertificateCanvas } from '../certificate/CertificateCanvas'
import { CERT_ACCENTS, CERT_LOOKS, type CertLook } from '../certificate/draw'
import { certificateFiles, saveFile } from '../certificate/render'
import { accentOf, BODY_WORDS, insertWord, LOGO_RULE, sampleDoc, SIGNATURE_RULE, type PictureRule } from './certificate-logic'
import { Group } from './settings/frame'
import { Field } from './settings/kit'
import { shrinkPicture } from './shrink-picture'

const LOOKS = Object.keys(CERT_LOOKS) as CertLook[]

/**
 * The certificate's design, with the certificate itself beside it: every
 * change shows at once on a sample (Priya Nair, number 42, today). It only
 * edits the design it is given; saving is the section's.
 */
export function CertificateDesigner({
  design,
  onChange,
  sample,
  live,
}: {
  design: StCertificateDesign
  onChange: (next: (prev: StCertificateDesign) => StCertificateDesign) => void
  /** Whose certificate the sample pretends to be. */
  sample: { program: string; batch: string; studio: string }
  /** False while the section is not on screen: nothing is drawn. */
  live: boolean
}) {
  // From what the design is when the change lands: a picture made small a moment later must not undo what was typed meanwhile.
  const put = <K extends keyof StCertificateDesign>(k: K, v: StCertificateDesign[K]) => onChange((prev) => ({ ...prev, [k]: v }))
  const body = useRef<HTMLTextAreaElement>(null)
  const [saving, setSaving] = useState(false)
  const today = todayInIndia()
  const doc = useMemo(() => sampleDoc({ design, ...sample, origin: window.location.origin, today }), [design, sample, today])
  // The three small ones may lag a keystroke behind; the big one never does.
  const later = useDeferredValue(doc)
  const accent = accentOf(design)
  const ownColour = !(CERT_ACCENTS as readonly string[]).includes(accent)

  // Where the cursor last was in the body; until it has been there, a word goes at the end.
  const caret = useRef<{ start: number; end: number } | null>(null)
  const keepCaret = (e: { currentTarget: HTMLTextAreaElement }) => {
    caret.current = { start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd }
  }

  function addWord(token: string) {
    const el = body.current
    const at = caret.current ?? { start: design.body.length, end: design.body.length }
    const next = insertWord(design.body, token, at.start, at.end, 300)
    if (next.text === design.body) {
      toast.info('The body is full. Shorten it to add that.')
      return
    }
    put('body', next.text)
    caret.current = { start: next.caret, end: next.caret }
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(next.caret, next.caret)
    })
  }

  async function downloadSample() {
    setSaving(true)
    try {
      saveFile((await certificateFiles(doc)).pdf)
    } catch {
      toast.error('Could not draw the sample. Check your internet and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div className="order-first flex w-full flex-col gap-2 self-start xl:sticky xl:top-4 xl:order-last">
        {live ? <CertificateCanvas doc={doc} label="The certificate, with a sample name" /> : <div className="aspect-[2000/1414] w-full rounded-lg bg-muted" />}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            A sample: {doc.certificate.name}, {doc.certificate.number}
          </p>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => void downloadSample()}>
            <Download aria-hidden /> {saving ? 'Drawing…' : 'Download sample'}
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-7">
        <Group title="Look">
          <div className="grid grid-cols-3 gap-2">
            {LOOKS.map((look) => {
              const on = design.look === look
              return (
                <button
                  key={look}
                  type="button"
                  aria-pressed={on}
                  onClick={() => put('look', look)}
                  className={cn('flex flex-col gap-1 rounded-xl border-2 p-1.5 text-left transition-colors', on ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/50')}
                >
                  {live ? (
                    <CertificateCanvas doc={{ ...later, design: { ...later.design, look } }} label={`The ${CERT_LOOKS[look].label} look`} className="rounded-md shadow-none" />
                  ) : (
                    <span className="block aspect-[2000/1414] w-full rounded-md" style={{ background: CERT_LOOKS[look].ground }} />
                  )}
                  <span className="flex items-center gap-1 px-0.5 text-xs font-medium">
                    {on && <Check className="size-3 text-primary" aria-hidden />}
                    {CERT_LOOKS[look].label}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Colour">
            {CERT_ACCENTS.map((hex) => (
              <Swatch key={hex} hex={hex} on={accent === hex} onClick={() => put('accent', hex)} />
            ))}
            <label
              title="Your own colour"
              className={cn(
                'relative flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-accent',
                ownColour && 'ring-2 ring-primary ring-offset-2 ring-offset-card',
              )}
              style={ownColour ? { background: accent, color: '#fff' } : undefined}
            >
              <Pipette className="size-4" aria-hidden />
              <span className="sr-only">Your own colour</span>
              <input type="color" value={accent} onChange={(e) => put('accent', e.target.value.toLowerCase())} className="absolute inset-0 size-full cursor-pointer opacity-0" />
            </label>
          </div>
        </Group>

        <Group title="Words">
          <Field label="Title">
            <Input value={design.title} maxLength={60} onChange={(e) => put('title', e.target.value)} />
          </Field>
          <Field label="Line above the name">
            <Input value={design.intro} maxLength={80} onChange={(e) => put('intro', e.target.value)} />
          </Field>
          <Field label="Line under the name">
            <Textarea
              ref={body}
              rows={3}
              value={design.body}
              maxLength={300}
              onChange={(e) => {
                keepCaret(e)
                put('body', e.target.value)
              }}
              onSelect={keepCaret}
              onBlur={keepCaret}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Add a word that is filled in for each student">
            {BODY_WORDS.map((w) => (
              <button
                key={w.token}
                type="button"
                onClick={() => addWord(w.token)}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-tone-blue/30 bg-tone-blue-soft px-2.5 text-xs font-medium text-tone-blue hover:border-tone-blue"
              >
                <Plus className="size-3" aria-hidden /> {w.label}
              </button>
            ))}
          </div>
        </Group>

        <Group title="Signed by">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <Field label="Name">
              <Input value={design.signer_name} maxLength={60} placeholder="Asha Rao" onChange={(e) => put('signer_name', e.target.value)} />
            </Field>
            <Field label="Title">
              <Input value={design.signer_title} maxLength={80} placeholder="Founder and lead coach" onChange={(e) => put('signer_title', e.target.value)} />
            </Field>
          </div>
          <PictureBox label="Signature" what="signature" value={design.signature} rule={SIGNATURE_RULE} onChange={(v) => put('signature', v)} />
        </Group>

        <Group title="Extras">
          <PictureBox label="Logo" what="logo" value={design.logo} rule={LOGO_RULE} onChange={(v) => put('logo', v)} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-sm font-medium">The student’s name in</span>
            <Segmented
              label="The student’s name in"
              value={design.name_font}
              onChange={(v) => put('name_font', v)}
              options={[
                { value: 'script', label: 'Handwriting' },
                { value: 'serif', label: 'Print' },
              ]}
            />
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-3 py-3">
            <Switch checked={design.show_seal} onChange={(v) => put('show_seal', v)} label="Seal" />
            {design.show_seal && (
              <Field label="Word on the seal" className="sm:max-w-xs">
                <Input value={design.seal_word} maxLength={12} onChange={(e) => put('seal_word', e.target.value)} />
              </Field>
            )}
            <Switch checked={design.show_qr} onChange={(v) => put('show_qr', v)} label="QR code that checks it is real" />
          </div>
        </Group>
      </div>
    </div>
  )
}

function Swatch({ hex, on, onClick }: { hex: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      title={hex}
      className={cn('flex size-8 items-center justify-center rounded-full border border-black/10 text-white transition-shadow', on && 'ring-2 ring-primary ring-offset-2 ring-offset-card')}
      style={{ background: hex }}
    >
      {on && <Check className="size-4" aria-hidden />}
      <span className="sr-only">Colour {hex}</span>
    </button>
  )
}

/** A logo or a signature: shown on white as it will print, made small before it is kept. */
function PictureBox({ label, what, value, rule, onChange }: { label: string; what: string; value: string | null; rule: PictureRule; onChange: (v: string | null) => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        {value && <img src={value} alt={`The ${what}`} className="h-12 max-w-[9rem] rounded-md border border-border bg-white object-contain p-1" />}
        <label className={cn('inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border bg-card px-4 text-sm font-medium hover:bg-accent', value ? 'border-border' : 'border-dashed border-muted-foreground/50', busy && 'pointer-events-none opacity-60')}>
          <ImageUp className="size-4" aria-hidden /> {busy ? 'Making it small…' : value ? 'Replace' : `Upload a ${what}`}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              setBusy(true)
              shrinkPicture(file, rule)
                .then(onChange, (err: unknown) => toast.error(err instanceof Error ? err.message : 'We could not read that picture.'))
                .finally(() => setBusy(false))
            }}
          />
        </label>
        {value && (
          <Button variant="outline" size="sm" className="hover:border-destructive hover:text-destructive" onClick={() => onChange(null)}>
            <Trash2 aria-hidden /> Remove
          </Button>
        )}
      </div>
    </div>
  )
}
