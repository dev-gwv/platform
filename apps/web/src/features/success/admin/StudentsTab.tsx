import { useEffect, useMemo, useState } from 'react'
import { FileUp, Pencil, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StMember } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Input, Textarea } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { ErrorState } from '@/shared/ui/states'
import { SkeletonCards } from '@/shared/ui/skeleton'
import { cn } from '@/shared/ui/cn'
import { useAddMember, useEditMember, useImportMembers, useMembers } from '../api'
import { Field } from './MissionsTab'

/** The batch's students with their scores: add one, paste a list, mark paid, edit (0324). */
export function StudentsTab({ batch }: { batch: StBatch }) {
  const q = useMembers(batch.id)
  const edit = useEditMember()
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [editing, setEditing] = useState<StMember | null>(null)
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (q.data ?? []).filter((m) => !s || m.name.toLowerCase().includes(s) || (m.phone ?? '').includes(s.replace(/\D/g, '') || '~'))
  }, [q.data, search])

  if (q.isPending) return <SkeletonCards count={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  const linked = q.data.filter((m) => m.linked_at).length
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a student by name or number" className="pl-9" />
        </div>
        <span className="text-sm text-muted-foreground">
          {q.data.length} students · {linked} linked their phone
        </span>
        <Button variant="outline" onClick={() => setImporting(true)}>
          <FileUp aria-hidden /> Import list
        </Button>
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden /> Add student
        </Button>
      </div>
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="w-12 px-4 py-2.5 font-medium">#</th>
                <th className="py-2.5 font-medium">Student</th>
                <th className="px-3 py-2.5 font-medium">Phone</th>
                <th className="px-3 py-2.5 font-medium">Paid</th>
                <th className="px-3 py-2.5 text-right font-medium">Attended</th>
                <th className="px-3 py-2.5 text-right font-medium">Success</th>
                <th className="px-3 py-2.5 font-medium">App</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="border-b border-border last:border-b-0">
                  <td className="px-4 py-2.5 text-muted-foreground">{m.rank}</td>
                  <td className="py-2.5">
                    <p className="flex flex-wrap items-center gap-1.5 font-semibold">
                      {m.name}
                      {m.source === 'self' && (
                        <span className="rounded-full border border-tone-violet/40 bg-tone-violet-soft px-2 py-0.5 text-[11px] font-medium text-tone-violet">
                          Joined themselves
                        </span>
                      )}
                    </p>
                    {m.email && <p className="text-xs text-muted-foreground">{m.email}</p>}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{m.phone ?? '—'}</td>
                  <td className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => edit.mutate({ id: m.id, paid: !m.paid })}
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-xs font-medium',
                        m.paid ? 'border-tone-green/40 bg-tone-green-soft text-tone-green' : 'border-dashed border-tone-amber bg-tone-amber-soft text-tone-amber',
                      )}
                    >
                      {m.paid ? 'Paid' : 'Mark paid'}
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{m.attended}</td>
                  <td className={cn('px-3 py-2.5 text-right font-semibold tabular-nums', m.at_risk ? 'text-tone-rose' : 'text-tone-blue')}>{m.success_pct}%</td>
                  <td className="px-3 py-2.5">
                    {m.linked_at ? <span className="text-tone-green">Signed in</span> : <span className="text-muted-foreground">Not yet</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button variant="outline" size="sm" onClick={() => setEditing(m)}>
                      <Pencil aria-hidden /> Edit
                    </Button>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted-foreground">
                    {q.data.length ? 'Nobody by that name or number.' : 'No students yet. Add one, import a list, or link the paid-list sheet in Settings.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <StudentDialog open={adding || !!editing} member={editing} batchId={batch.id} onClose={() => (setAdding(false), setEditing(null))} />
      <ImportDialog open={importing} batchId={batch.id} onClose={() => setImporting(false)} />
    </div>
  )
}

function StudentDialog({ open, member, batchId, onClose }: { open: boolean; member: StMember | null; batchId: string; onClose: () => void }) {
  const add = useAddMember()
  const edit = useEditMember()
  const [f, setF] = useState({ name: '', phone: '', email: '', paid: true })
  useEffect(() => {
    if (open) setF({ name: member?.name ?? '', phone: member?.phone ?? '', email: member?.email ?? '', paid: member?.paid ?? true })
  }, [open, member])
  const done = {
    onSuccess: () => {
      toast.success(member ? 'Student saved.' : 'Student added.')
      onClose()
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'We could not save the student.'),
  }
  const ready = f.name.trim() && f.phone.replace(/\D/g, '').length >= 10
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={member ? 'Edit student' : 'Add a student'}>
        <div className="space-y-3">
          <Field label="Name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={!f.name.trim() ? 'border-tone-amber' : ''} />
          </Field>
          <Field label="Mobile number (they sign in with it)">
            <Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98765 43210" className={f.phone.replace(/\D/g, '').length < 10 ? 'border-tone-amber' : ''} />
          </Field>
          <Field label="Email (optional)">
            <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </Field>
          <Switch checked={f.paid} onChange={(paid) => setF({ ...f, paid })} label="Paid" description="With the student list only (Settings → Sign-in), unpaid students cannot sign in before Zoom has seen them." />
        </div>
        <DialogFooter className="mt-4">
          {member && (
            <Button
              variant="ghost"
              className="mr-auto hover:text-destructive"
              onClick={() => window.confirm(`Remove ${member.name} from this batch?`) && edit.mutate({ id: member.id, archived: true }, done)}
            >
              Remove
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ready || add.isPending || edit.isPending}
            onClick={() => {
              const body = { name: f.name.trim(), phone: f.phone, email: f.email.trim() || null, paid: f.paid }
              if (member) edit.mutate({ id: member.id, ...body }, done)
              else add.mutate({ batchId, ...body }, done)
            }}
          >
            {member ? 'Save' : 'Add student'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImportDialog({ open, batchId, onClose }: { open: boolean; batchId: string; onClose: () => void }) {
  const run = useImportMembers()
  const [text, setText] = useState('')
  useEffect(() => {
    if (open) setText('')
  }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Import students" description="One student on each line: name, phone, email. A CSV with a header row works too." className="max-w-xl">
        <Textarea
          rows={10}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Priya Shah, 98765 43210, priya@mail.com\nRohan Verma, 98111 22233'}
          className={cn('font-mono text-sm', !text.trim() && 'border-tone-amber')}
        />
        <label className="mt-2 inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium">
          <FileUp className="size-4" aria-hidden /> Choose a CSV file
          <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? text)} />
        </label>
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!text.trim() || run.isPending}
            onClick={() =>
              run.mutate(
                { batchId, text },
                {
                  onSuccess: (r) => {
                    toast.success(`${r.added} added, ${r.updated} already here${r.skipped ? `, ${r.skipped} lines without a mobile skipped` : ''}.`)
                    onClose()
                  },
                  onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not import that list.'),
                },
              )
            }
          >
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
