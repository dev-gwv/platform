import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Copy, FileSpreadsheet, History, Send } from 'lucide-react'
import { toast } from 'sonner'
import { sheetSyncStatus, z, type SheetSyncSettings, type SheetSyncStatus } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { StatusBadge } from '@/shared/ui/status-badge'
import { Switch } from '@/shared/ui/switch'
import { cn } from '@/shared/ui/cn'

/**
 * The owner's Google Sheet (0319): sales and access given from the tracked
 * accounts, and every support ticket, written by an Apps Script he pasted into
 * the sheet. The script carries this server's secret, so the query key says
 * "token" and the device cache never keeps it (persist-cache rule).
 */
const KEY = ['platform', 'sheet-sync', 'token']

export function SheetCard() {
  const { session } = useAuth()
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => callApi('/platform/support-calls/sheet', { responseSchema: sheetSyncStatus }),
    enabled: !!session?.is_platform_admin,
    refetchInterval: 60_000,
  })
  if (!q.data) return null
  return <Loaded s={q.data} />
}

function Loaded({ s }: { s: SheetSyncStatus }) {
  const qc = useQueryClient()
  const [url, setUrl] = useState(s.url ?? '')
  const [emails, setEmails] = useState(s.track_emails.join(', '))
  useEffect(() => {
    setUrl(s.url ?? '')
    setEmails(s.track_emails.join(', '))
  }, [s.url, s.track_emails])

  const put = (data: unknown) => qc.setQueryData(KEY, sheetSyncStatus.parse(data))
  const save = useMutation({
    mutationFn: (body: SheetSyncSettings) => callApi('/platform/support-calls/sheet', { method: 'PUT', body, responseSchema: sheetSyncStatus }),
    onSuccess: (d) => {
      put(d)
      toast.success(d.on ? 'Saved. Rows go to the sheet every five minutes.' : 'Saved.')
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const test = useMutation({
    mutationFn: () => callApi('/platform/support-calls/sheet/test', { method: 'POST', body: {}, responseSchema: sheetSyncStatus }),
    onSuccess: (d) => {
      put(d)
      toast.success('The sheet answered. It is linked.')
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const backfill = useMutation({
    mutationFn: (days: number) =>
      callApi('/platform/support-calls/sheet/backfill', {
        method: 'POST',
        body: { days },
        responseSchema: z.object({ sales: z.number(), support: z.number(), status: sheetSyncStatus }),
      }),
    onSuccess: (d) => {
      put(d.status)
      toast.success(`${d.sales} sales and ${d.support} support rows are on their way to the sheet.`)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const list = emails.split(/[\s,]+/).map((e) => e.trim()).filter(Boolean)
  const body = (on: boolean): SheetSyncSettings => ({ on, url: url.trim() || null, track_emails: list })
  const linked = !!s.url && !!s.checked_at && !s.error
  const waiting = s.sales.queued + s.support.queued
  const failed = s.sales.failed + s.support.failed

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="size-5 text-tone-green" aria-hidden />
            <h2 className="font-semibold">Google Sheet: sales, access and support calls</h2>
            {s.on && linked && <StatusBadge tone="success">Linked</StatusBadge>}
            {s.error && <StatusBadge tone="danger">Not reaching the sheet</StatusBadge>}
          </div>
          <Switch
            checked={s.on}
            disabled={save.isPending || (!s.on && !s.url)}
            onChange={(on) => save.mutate(body(on))}
            label={s.on ? 'Sending to the sheet' : 'Off'}
          />
        </div>

        <p className="text-sm">
          {s.sales.sent} sales and {s.support.sent} support rows written
          {waiting ? ` · ${waiting} waiting` : ''}
          {failed ? ` · ${failed} could not be written` : ''}.
          {s.error && <span className="block text-destructive">{s.error}</span>}
        </p>

        {!linked && (
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>
              In your sheet: <b>Extensions → Apps Script</b>. Delete what is there, paste the script, press <b>Save</b>.
            </li>
            <li>
              <b>Deploy → New deployment</b> → type <b>Web app</b>, Execute as <b>Me</b>, Who has access <b>Anyone</b> → <b>Deploy</b>, and allow it.
            </li>
            <li>Copy the <b>Web app URL</b>, paste it below, <b>Save</b>, then <b>Send a test</b>.</li>
          </ol>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(s.script).then(
                () => toast.success('Script copied. Paste it into Apps Script.'),
                () => toast.error('Could not copy. Select the script and copy it by hand.'),
              )
            }}
          >
            <Copy /> Copy the script
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Web app URL
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/…/exec"
              className={cn(url.trim() ? 'border-tone-green/60' : 'border-dashed border-tone-amber')}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Sales and access given by
            <Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="you@example.com" />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={save.isPending} onClick={() => save.mutate(body(s.on))}>
            <CheckCircle2 /> Save
          </Button>
          <Button type="button" variant="outline" disabled={!s.url || test.isPending} onClick={() => test.mutate()}>
            <Send /> Send a test
          </Button>
          <Button type="button" variant="outline" disabled={!s.on || backfill.isPending} onClick={() => backfill.mutate(30)}>
            <History /> Fill in the last 30 days
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
