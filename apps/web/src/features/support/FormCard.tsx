import { useEffect, useState } from 'react'
import { waLinkOrShare } from '@ipc/domain'
import { MessageCircle } from 'lucide-react'
import { SUPPORT_REQUEST_TOPIC_LABEL, SUPPORT_REQUEST_URGENCY_LABEL, type SupportTicket } from '@ipc/contracts'
import { fetchFileBlob } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { Card, CardContent } from '@/shared/ui/card'
import { StatusBadge } from '@/shared/ui/status-badge'
import { cn } from '@/shared/ui/cn'
import { callWhen } from './tickets'

/**
 * What they said on the Book a support call form (0318), on the ticket page:
 * the topic and urgency as chips, their words, where it happens and the
 * screenshot. Until a booking joins, it says they have not picked a time yet
 * and offers WhatsApp to reach them.
 */
export function FormCard({ t }: { t: SupportTicket }) {
  const urgent = t.topic === 'broken' || t.urgency === 'blocking'
  return (
    <Card className={cn(!t.has_call && 'border-warning/50 bg-warning/5')}>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">What they told us on the form</h2>
          {t.topic && <StatusBadge tone={t.topic === 'broken' ? 'danger' : 'neutral'}>{SUPPORT_REQUEST_TOPIC_LABEL[t.topic]}</StatusBadge>}
          {t.urgency && <StatusBadge tone={urgent ? 'warning' : 'neutral'}>{SUPPORT_REQUEST_URGENCY_LABEL[t.urgency]}</StatusBadge>}
          {t.language === 'hi' && <StatusBadge tone="neutral">Call in Hindi</StatusBadge>}
        </div>
        {t.problem && <p className="whitespace-pre-line text-sm">{t.problem}</p>}
        {t.form_page && <p className="text-sm text-muted-foreground">Where: {t.form_page}</p>}
        {t.has_screenshot && <Screenshot id={t.id} />}
        {!t.has_call && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-sm font-medium text-warning">
              Asked for help{t.asked_at ? ` ${callWhen(t.asked_at)}` : ''}, hasn't booked a time yet.
            </p>
            {t.contact_phone && (
              <Button asChild size="sm" variant="outline">
                <a href={waLinkOrShare(t.contact_phone, `Hi ${t.name.split(' ')[0]}, this is Studio AutoPilot support about your message: `)} target="_blank" rel="noreferrer">
                  <MessageCircle /> Message on WhatsApp
                </a>
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Screenshot({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const ctl = new AbortController()
    let made: string | null = null
    fetchFileBlob(`/platform/support-calls/tickets/${id}/screenshot`, ctl.signal)
      .then((b) => {
        // A picture only: anything else is not shown or opened (audit, 22 Dec).
        if (!/^image\/(png|jpe?g|webp)$/.test(b.type)) {
          setFailed(true)
          return
        }
        made = URL.createObjectURL(b)
        setUrl(made)
      })
      .catch(() => {
        if (!ctl.signal.aborted) setFailed(true)
      })
    return () => {
      ctl.abort()
      if (made) URL.revokeObjectURL(made)
    }
  }, [id])
  if (failed) return <p className="text-sm text-muted-foreground">The screenshot could not be loaded.</p>
  if (!url) return <div className="h-40 w-full animate-pulse rounded-lg bg-muted" />
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block">
      <img src={url} alt="Their screenshot" className="max-h-96 w-auto rounded-lg border" />
    </a>
  )
}
