import { useEffect, useState } from 'react'
import { Check, RefreshCw, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { StAttendanceRow, StBatch, StMission } from '@ipc/contracts'
import { ApiError } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Select } from '@/shared/ui/select'
import { cn } from '@/shared/ui/cn'
import { useAttendance, useAttendanceCsv, useLinkAttendance, useMembers, useZoomSync } from '../api'
import { istTime, minutesText } from '../format'

const IGNORE = '__ignore__'

const ZONES = [
  { label: 'India time (IST)', offset: 330 },
  { label: 'UTC / GMT', offset: 0 },
  { label: 'UK summer (BST)', offset: 60 },
  { label: 'Dubai (GST)', offset: 240 },
  { label: 'Singapore (SGT)', offset: 480 },
  { label: 'US Eastern (EST)', offset: -300 },
  { label: 'US Pacific (PST)', offset: -480 },
]

/**
 * A mission's attendance (0324): what is stored, with a picker on every Zoom
 * name nobody could match; and Zoom's participants CSV in, previewed first.
 */
export function AttendanceDialog({ batch, mission, onClose }: { batch: StBatch; mission: StMission | null; onClose: () => void }) {
  const open = !!mission
  const saved = useAttendance(mission?.id ?? null)
  const members = useMembers(open ? batch.id : null).data ?? []
  const link = useLinkAttendance()
  const zoom = useZoomSync()
  const csv = useAttendanceCsv()
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [offset, setOffset] = useState(330)
  const [links, setLinks] = useState<Record<string, string | null>>({})
  const preview = csv.data && !csv.data.saved ? csv.data : null

  useEffect(() => {
    if (!open) {
      setFile(null)
      setLinks({})
      csv.reset()
    }
  }, [open])

  function run(save: boolean, nextLinks = links, text = file?.text, off = offset) {
    if (!mission || !text) return
    csv.mutate(
      { missionId: mission.id, csv: text, offset_min: off, links: nextLinks, save },
      {
        onSuccess: (r) => {
          if (r.saved) {
            toast.success(`Saved: ${r.rows.filter((x) => x.member_id).length} students came.`)
            setFile(null)
            setLinks({})
          }
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not read that file.'),
      },
    )
  }

  async function choose(f: File | undefined) {
    if (!f) return
    if (f.size > 3_000_000) return void toast.error('That file is too big. Export just this meeting’s participants.')
    const text = await f.text()
    setFile({ name: f.name, text })
    setLinks({})
    run(false, {}, text)
  }

  const rows: StAttendanceRow[] = preview?.rows ?? saved.data?.rows ?? []
  const editable = !preview
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={mission ? `Mission ${mission.number} · attendance` : ''} className="max-w-3xl">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-tone-blue/40 bg-tone-blue-soft/50 p-3">
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-tone-blue px-4 text-sm font-medium text-white">
            <Upload className="size-4" aria-hidden /> {file ? 'Another CSV' : 'Upload Zoom CSV'}
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void choose(e.target.files?.[0])} />
          </label>
          <Select
            value={String(offset)}
            aria-label="The Zoom account’s time zone"
            className="h-9 w-52"
            onChange={(e) => {
              const v = Number(e.target.value)
              setOffset(v)
              if (file) run(false, links, file.text, v)
            }}
          >
            {ZONES.map((z) => (
              <option key={z.offset} value={z.offset}>
                Times in {z.label}
              </option>
            ))}
          </Select>
          {mission?.zoom_meeting_id && (
            <Button
              variant="outline"
              size="sm"
              disabled={zoom.isPending}
              onClick={() =>
                zoom.mutate(mission.id, {
                  onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
                  onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Zoom could not be reached.'),
                })
              }
            >
              <RefreshCw className={cn(zoom.isPending && 'animate-spin')} aria-hidden /> Sync from Zoom
            </Button>
          )}
          <p className="w-full text-xs text-muted-foreground">Zoom → Reports → Usage → Participants → Export. A rejoin counts once.</p>
        </div>

        {preview && (
          <p className="mt-3 rounded-lg bg-tone-amber-soft px-3 py-2 text-sm text-tone-amber">
            Preview of {file?.name}: {preview.rows.filter((r) => r.member_id).length} matched, {preview.rows.filter((r) => !r.member_id && r.matched_by !== 'ignored').length} to link
            {preview.session_minutes ? ` · the live ran ${minutesText(preview.session_minutes)}` : ''}. Pick a student for anyone you know, then Save.
          </p>
        )}

        <div className="mt-3 max-h-[52dvh] overflow-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">In Zoom</th>
                <th className="px-3 py-2 font-medium">Student</th>
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 text-right font-medium">Till end</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={cn('border-b border-border last:border-b-0', !r.member_id && r.matched_by !== 'ignored' && 'bg-tone-violet-soft/40')}>
                  <td className="px-3 py-2">
                    <p className="font-medium">{r.zoom_name}</p>
                    {r.zoom_email && <p className="text-xs text-muted-foreground">{r.zoom_email}</p>}
                  </td>
                  <td className="px-3 py-2">
                    <Select
                      value={r.member_id ?? (r.matched_by === 'ignored' ? IGNORE : '')}
                      aria-label={`Student for ${r.zoom_name}`}
                      className={cn('h-9 w-56', r.member_id ? 'border-tone-green/50' : r.matched_by === 'ignored' ? '' : 'border-dashed border-tone-amber')}
                      onChange={(e) => {
                        const v = e.target.value
                        const to = v && v !== IGNORE ? v : null
                        if (editable) {
                          link.mutate(
                            { id: r.key, member_id: to, ignore: v === IGNORE },
                            { onError: (err) => toast.error(err instanceof ApiError ? err.message : 'We could not link that row.') },
                          )
                        } else {
                          const next = { ...links, [r.key]: v === IGNORE ? 'ignore' : to }
                          setLinks(next)
                          run(false, next)
                        }
                      }}
                    >
                      <option value="">Pick a student…</option>
                      <option value={IGNORE}>Not a student</option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                    {r.matched_by && r.matched_by !== 'ignored' && <p className="mt-0.5 text-xs text-muted-foreground">by {r.matched_by === 'manual' ? 'your link' : r.matched_by}</p>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {istTime(r.joined_at)}–{istTime(r.left_at)} · {minutesText(r.minutes)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {r.stayed_to_end ? <Check className="ml-auto size-4 text-tone-green" aria-label="Stayed till the end" /> : <span className="text-tone-amber">Left early</span>}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={4} className="px-3 py-10 text-center text-muted-foreground">
                    {saved.isPending ? 'Loading…' : 'No attendance yet. Upload Zoom’s participants CSV after the live.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!preview && saved.data && saved.data.absent.length > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            Did not come ({saved.data.absent.length}): {saved.data.absent.map((a) => a.name).join(', ')}
          </p>
        )}

        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={onClose}>
            {preview ? 'Cancel' : 'Close'}
          </Button>
          {preview && (
            <Button disabled={csv.isPending} onClick={() => run(true)}>
              Save attendance
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
