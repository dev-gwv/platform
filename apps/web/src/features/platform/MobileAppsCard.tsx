import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { appStatus, z, type AppSettings } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'

/**
 * Native phone apps (0328): how push is doing, and the oldest app version that
 * may still use the API. An app older than that gets "please update" with the
 * link here. Blank means no check. docs/mobile-api.md is the app's guide.
 */
const KEY = ['platform', 'apps']

export function MobileAppsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: KEY, queryFn: () => callApi('/platform/apps', { responseSchema: appStatus }) })
  const [f, setF] = useState<Record<keyof AppSettings, string>>({ min_android: '', min_ios: '', update_url_android: '', update_url_ios: '' })
  useEffect(() => {
    if (q.data)
      setF({
        min_android: q.data.min_android ?? '',
        min_ios: q.data.min_ios ?? '',
        update_url_android: q.data.update_url_android ?? '',
        update_url_ios: q.data.update_url_ios ?? '',
      })
  }, [q.data])
  const save = useMutation({
    mutationFn: () => {
      const body: AppSettings = {
        min_android: f.min_android.trim() || null,
        min_ios: f.min_ios.trim() || null,
        update_url_android: f.update_url_android.trim() || null,
        update_url_ios: f.update_url_ios.trim() || null,
      }
      return callApi('/platform/apps', { method: 'PUT', body, responseSchema: z.object({ ok: z.boolean() }) })
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY })
      toast.success('Saved. Older apps are asked to update within a minute.')
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const s = q.data
  if (!s) return null
  const field = (k: keyof AppSettings, label: string, placeholder: string) => (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <Input value={f[k]} placeholder={placeholder} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  )

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2">
          <Smartphone className="size-5 text-tone-teal" aria-hidden />
          <h2 className="font-semibold">Phone apps</h2>
        </div>
        <p className="text-sm">
          {s.phones.android + s.phones.ios === 0
            ? 'No phone has registered for alerts yet.'
            : `${s.phones.android} Android and ${s.phones.ios} iPhone registered for alerts · ${s.sent_24h} sent in 24 h${s.failed_24h ? ` · ${s.failed_24h} could not be sent` : ''}.`}
        </p>
        <ul className="flex flex-col gap-1 text-sm">
          <li>{s.push_ready ? '✓ Firebase is set up: alerts go to phones.' : '✗ Firebase is not set up on the server yet (FCM_*), so alerts stay in the bell.'}</li>
          <li>{s.google_mobile_ready ? '✓ The apps can sign in with Google.' : '✗ The apps cannot sign in with Google yet (GOOGLE_MOBILE_CLIENT_IDS).'}</li>
        </ul>
        <div className="grid gap-3 sm:grid-cols-2">
          {field('min_android', 'Oldest Android app allowed', 'e.g. 1.2.0 (blank = any)')}
          {field('update_url_android', 'Android update link', 'https://…')}
          {field('min_ios', 'Oldest iPhone app allowed', 'e.g. 1.2.0 (blank = any)')}
          {field('update_url_ios', 'iPhone update link', 'https://…')}
        </div>
        <div>
          <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
