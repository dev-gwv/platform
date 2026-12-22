import { useMemo, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { StBatch, StOverview } from '@ipc/contracts'
import { config } from '@/shared/config'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { Input } from '@/shared/ui/input'
import { RowMenu } from '@/shared/ui/row-menu'
import { Select } from '@/shared/ui/select'
import { cn } from '@/shared/ui/cn'
import { useSheetPreview } from '../../api'
import { useNewKey, useSyncSheet } from '../../api-graduation'
import { ago } from '../../format'
import { Group, SectionFrame, useCarefulSave, useDraft } from './frame'
import { copyText, Field, need, sayError } from './kit'
import { ingestAddress, ingestWords, pickSheetMap, sheetShareWords, type SheetMap } from './logic'

const COLS = [
  { key: 'name', label: 'Name' },
  { key: 'phone', label: 'Mobile' },
  { key: 'email', label: 'Email' },
  { key: 'paid', label: 'Paid' },
] as const

interface Form {
  url: string
  map: SheetMap | null
}

/** Where the students come from: a Google Sheet read every hour, and TagMango through Pabbly. */
export function StudentListSection({ batch, overview, fresh }: { batch: StBatch; overview: StOverview | null; fresh: boolean }) {
  const confirm = useConfirm()
  const careful = useCarefulSave(batch, fresh)
  const preview = useSheetPreview()
  const sync = useSyncSheet()
  const newKey = useNewKey()
  const server = useMemo<Form>(() => ({ url: batch.paid_sheet_url ?? '', map: batch.paid_sheet_map ?? null }), [batch.paid_sheet_url, batch.paid_sheet_map])
  const { value: f, set, dirty, reset } = useDraft(server)
  // The sheet as it was last read here: its column names, for the pickers.
  const [read, setRead] = useState<{ url: string; header: string[]; rows: string[][] } | null>(null)

  const url = f.url.trim()
  const linked = !!batch.paid_sheet_url && !!batch.paid_sheet_map
  const shown = read && read.url === url ? read : null
  const reader = overview?.sheet_reader ?? null

  function readSheet() {
    preview.mutate(
      { batchId: batch.id, url },
      {
        onSuccess: (r) => {
          setRead({ url, header: r.header, rows: r.rows })
          set((prev) => ({ ...prev, map: pickSheetMap(batch.paid_sheet_map, r.guess, r.header.length, url === (batch.paid_sheet_url ?? '')) }))
        },
        onError: (e) => toast.error(sayError(e, 'The sheet could not be read.')),
      },
    )
  }

  const say = (r: { ok: boolean; message: string }) => (r.ok ? toast.success(r.message) : toast.error(r.message))
  async function save() {
    const saved = await careful.save({ paid_sheet_url: url || null, paid_sheet_map: url ? f.map : null })
    if (!saved) return
    reset()
    if (!url) {
      toast.success('The sheet is no longer read.')
      return
    }
    // Saving reads the sheet at once and answers with the sentence; a server that does not is asked for it.
    if (saved.sync) say(saved.sync)
    else sync.mutate(batch.id, { onSuccess: say, onError: (e) => toast.error(sayError(e, 'Saved, but the sheet could not be read just now.')) })
  }

  async function newAddress() {
    const ok = await confirm({ title: 'Make a new address?', description: 'Pabbly stops adding students until you paste the new address there.', confirmLabel: 'Make a new address' })
    if (!ok) return
    newKey.mutate(
      { batchId: batch.id, which: 'ingest' },
      {
        onSuccess: () => toast.success('New address made. Paste it in Pabbly.'),
        onError: (e) => toast.error(sayError(e, 'We could not make a new address.')),
      },
    )
  }

  const address = ingestAddress(config.apiBaseUrl, window.location.origin, batch.ingest_key)
  const pushed = ingestWords(batch, (iso) => ago(iso))

  return (
    <SectionFrame
      title="Student list"
      dirty={dirty}
      busy={careful.busy || sync.isPending}
      canSave={!url || !!f.map}
      onSave={() => void save()}
      idle={overview ? `${overview.students} student${overview.students === 1 ? '' : 's'} · ${overview.paid.matched} marked paid` : 'Saved'}
    >
      <Group title="Google Sheet">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Link to the sheet" className="flex-1 basis-64">
            <Input
              value={f.url}
              inputMode="url"
              placeholder="https://docs.google.com/spreadsheets/d/…"
              onChange={(e) => {
                const next = e.target.value
                // Another sheet has other columns: they are picked again after Read.
                set({ url: next, map: next.trim() === (batch.paid_sheet_url ?? '') ? (batch.paid_sheet_map ?? null) : null })
              }}
            />
          </Field>
          <Button variant={url && !f.map ? 'default' : 'outline'} disabled={!url || preview.isPending} onClick={readSheet}>
            {preview.isPending ? 'Reading…' : f.map && !shown ? 'Change columns' : 'Read'}
          </Button>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {sheetShareWords(reader)}
          {reader && (
            <button type="button" onClick={() => void copyText(reader, 'Address copied.')} className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-foreground hover:bg-accent">
              <Copy className="size-3" aria-hidden /> Copy address
            </button>
          )}
        </p>
        {shown && f.map && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {COLS.map((c) => (
                <Field key={c.key} label={`${c.label} column`}>
                  <Select value={String(f.map![c.key])} onChange={(e) => set((prev) => ({ ...prev, map: prev.map ? { ...prev.map, [c.key]: Number(e.target.value) } : prev.map }))} className={c.key === 'phone' ? need(f.map!.phone >= 0) : undefined}>
                    {c.key !== 'phone' && <option value="-1">{c.key === 'paid' ? 'None: everyone listed is paid' : 'None'}</option>}
                    {shown.header.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    {COLS.map((c) => (
                      <th key={c.key} className="px-3 py-2 font-medium">
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((r, i) => (
                    <tr key={i} className="border-b border-border last:border-b-0">
                      {COLS.map((c) => (
                        <td key={c.key} className="max-w-[12rem] truncate px-3 py-1.5">
                          {f.map![c.key] >= 0 ? (r[f.map![c.key]] ?? '') : '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {linked && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className={cn('min-w-0 flex-1 basis-56 text-sm', batch.paid_sync_error ? 'font-medium text-tone-rose' : 'text-muted-foreground')}>
              {batch.paid_sync_error
                ? `The student list could not be read: ${batch.paid_sync_error}`
                : batch.paid_synced_at
                  ? `Read ${ago(batch.paid_synced_at)}. It is read again every hour.`
                  : 'Not read yet. It is read every hour.'}
            </p>
            <Button variant="outline" size="sm" disabled={sync.isPending || dirty} onClick={() => sync.mutate(batch.id, { onSuccess: say, onError: (e) => toast.error(sayError(e, 'The sheet could not be read.')) })}>
              <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden /> Sync now
            </Button>
          </div>
        )}
      </Group>

      {fresh && (
        <Group title="TagMango / Pabbly">
          {!pushed.started && (
            <ol className="space-y-1 text-sm">
              <li className="font-medium">In Pabbly:</li>
              {['Trigger: TagMango, new order.', 'Action: Webhook, POST.', 'Paste this address; send name, phone and email.'].map((line, i) => (
                <li key={line} className="flex gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">{i + 1}</span>
                  {line}
                </li>
              ))}
            </ol>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Input readOnly value={address} aria-label="The address Pabbly sends new students to" onFocus={(e) => e.target.select()} className="min-w-0 flex-1 basis-56 bg-muted/40 text-sm" />
            <Button variant="outline" onClick={() => void copyText(address, 'Address copied. Paste it in Pabbly.')}>
              <Copy aria-hidden /> Copy
            </Button>
            <RowMenu label="More for this address" variant="outline" className="h-9" items={[{ label: 'New address', icon: <RefreshCw aria-hidden />, disabled: newKey.isPending, onSelect: () => void newAddress() }]} />
          </div>
          <p className="text-sm text-muted-foreground">{pushed.last ?? 'Waiting for the first one'}</p>
          {pushed.error && <p className="text-sm font-medium text-tone-rose">{pushed.error}</p>}
        </Group>
      )}
    </SectionFrame>
  )
}
