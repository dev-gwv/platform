import { useEffect, useMemo, useState } from 'react'
import { FileUp } from 'lucide-react'
import { toast } from 'sonner'
import type { StMember } from '@ipc/contracts'
import { phoneNorm } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Textarea } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'
import { useAddStudent, useEditStudent, useImportStudents, type StudentBody } from '../api-graduation'
import { Field, need, sayError } from './settings/kit'
import { importWords, previewRoster, previewWords } from './students-logic'

/** Add a student, or edit one's name, number and email. Paid and Remove are in the student's drawer. */
export function StudentDialog({ open, member, batchId, onClose }: { open: boolean; member: StMember | null; batchId: string; onClose: () => void }) {
  const add = useAddStudent()
  const edit = useEditStudent()
  const [f, setF] = useState({ name: '', phone: '', email: '', paid: true })
  useEffect(() => {
    if (open) setF({ name: member?.name ?? '', phone: member?.phone ?? '', email: member?.email ?? '', paid: member?.paid ?? true })
  }, [open, member])

  const phone = phoneNorm(f.phone)
  const emailOk = !f.email.trim() || /^\S+@\S+\.\S+$/.test(f.email.trim())
  const ready = f.name.trim().length > 0 && !!phone && emailOk
  const newNumber = !!member && !!phone && phone !== (member.phone ?? '')
  const after = (what: string) => ({
    onSuccess: () => {
      toast.success(what)
      onClose()
    },
    onError: (e: unknown) => toast.error(sayError(e, 'We could not save the student.')),
  })

  function save() {
    const name = f.name.trim()
    const email = f.email.trim().toLowerCase() || null
    if (!member) return add.mutate({ batchId, name, phone: f.phone, email, paid: f.paid }, after(`${name} added.`))
    // Only what changed goes: a number left alone keeps their sign-in, an email left alone is not cleared.
    const body: StudentBody = {}
    if (name !== member.name) body.name = name
    if (newNumber) body.phone = f.phone
    if (email !== (member.email ?? null)) body.email = email
    if (!Object.keys(body).length) return onClose()
    edit.mutate({ id: member.id, ...body }, after(`${name} saved.`))
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={member ? 'Edit student' : 'Add a student'}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) save()
          }}
        >
          <Field label="Name">
            <Input value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} className={need(!!f.name.trim())} />
          </Field>
          <Field label="Mobile number" hint={newNumber ? 'A new number signs them out. They sign in again with it.' : 'They sign in with it.'}>
            <Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98765 43210" className={need(!!phone)} />
          </Field>
          <Field label="Email (optional)">
            <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} aria-invalid={!emailOk} />
          </Field>
          {!member && <Switch checked={f.paid} onChange={(paid) => setF({ ...f, paid })} label="Paid" />}
          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || add.isPending || edit.isPending}>
              {member ? 'Save' : 'Add student'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A file as text. Excel's "Unicode text" is UTF-16, which read as UTF-8 is a list of nothing. */
async function readList(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error('xlsx')
  return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes)
}

/** Paste a list or pick a CSV; what will be read shows as it is typed, before anything is saved. */
export function ImportDialog({ open, batchId, onClose }: { open: boolean; batchId: string; onClose: () => void }) {
  const run = useImportStudents()
  const [text, setText] = useState('')
  useEffect(() => {
    if (open) setText('')
  }, [open])
  const found = useMemo(() => previewRoster(text), [text])
  const n = found.rows.length
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Import students" description="One student on each line: name, phone, email. A CSV with a header row works too." className="max-w-xl">
        <Textarea
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Priya Shah, 98765 43210, priya@mail.com\nRohan Verma, 98111 22233'}
          aria-label="The list of students"
          className={cn('font-mono text-sm', need(n > 0))}
        />
        <label className="mt-2 inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium hover:bg-accent">
          <FileUp className="size-4" aria-hidden /> Choose a CSV file
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void readList(file).then(setText, (e: unknown) => toast.error(e instanceof Error && e.message === 'xlsx' ? 'That is an Excel file. In Excel, choose Save as → CSV, then pick that one.' : 'We could not read that file.'))
            }}
          />
        </label>
        {found.lines > 0 && (
          <div className="mt-3" aria-live="polite">
            <p className={cn('text-sm font-medium', n ? 'text-foreground' : 'text-tone-rose')}>{previewWords(found)}</p>
            {n > 0 && (
              <ul className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border text-sm">
                {found.rows.slice(0, 5).map((r) => (
                  <li key={r.phone} className="flex flex-wrap gap-x-3 px-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                    <span className="tabular-nums text-muted-foreground">{r.phone}</span>
                    {r.email && <span className="w-full truncate text-xs text-muted-foreground sm:w-auto">{r.email}</span>}
                  </li>
                ))}
                {n > 5 && <li className="px-3 py-1.5 text-muted-foreground">and {n - 5} more</li>}
              </ul>
            )}
          </div>
        )}
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!n || run.isPending}
            onClick={() =>
              run.mutate(
                { batchId, text },
                {
                  onSuccess: (r) => {
                    toast.success(`${importWords(r)}.`)
                    onClose()
                  },
                  onError: (e) => toast.error(sayError(e, 'We could not import that list.')),
                },
              )
            }
          >
            {n ? `Import ${n} student${n === 1 ? '' : 's'}` : 'Import'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
