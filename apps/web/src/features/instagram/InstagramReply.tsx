import { useState } from 'react'
import { ExternalLink, Instagram, Send } from 'lucide-react'
import { INSTAGRAM_MAX_BYTES } from '@ipc/contracts'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/input'
import { useLeadInstagram, useReplyInstagram } from './api'

const until = new Intl.DateTimeFormat('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

/** "You can answer until Wed, 9:10 am", or why the box is closed. */
export function replyWindowLine(lastInAt: string | null, canReply: boolean): string {
  if (!canReply || !lastInAt) return 'Instagram lets you answer within 24 hours of their last message.'
  return `You can answer until ${until.format(new Date(Date.parse(lastInAt) + 24 * 3_600_000))}.`
}

/** Answer a lead who wrote on Instagram, from the lead (0342). Nothing shows for anyone else. */
export function InstagramReply({ leadId, canEdit }: { leadId: string; canEdit: boolean }) {
  const ig = useLeadInstagram(leadId).data?.instagram
  const send = useReplyInstagram(leadId)
  const [text, setText] = useState('')
  if (!ig) return null
  const tooLong = new TextEncoder().encode(text.trim()).length > INSTAGRAM_MAX_BYTES
  return (
    <section aria-label="Answer on Instagram" className="flex flex-col gap-2 rounded-xl border border-tone-rose/40 bg-tone-rose-soft/30 p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Instagram className="size-4 text-tone-rose" aria-hidden />
        <span className="font-semibold">{ig.username ? `@${ig.username}` : 'Instagram'}</span>
        <span className="text-xs text-muted-foreground">{replyWindowLine(ig.last_in_at, ig.can_reply)}</span>
        {ig.username && !ig.can_reply && (
          <a href={`https://ig.me/m/${encodeURIComponent(ig.username)}`} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            Open Instagram <ExternalLink className="size-3" aria-hidden />
          </a>
        )}
      </div>
      {ig.can_reply && canEdit && (
        <>
          <Textarea aria-label="Your answer" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write your answer…" className="bg-card" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-destructive">{tooLong ? 'Too long for one Instagram message.' : ''}</span>
            <Button size="sm" onClick={() => send.mutate(text.trim(), { onSuccess: () => setText('') })} disabled={!text.trim() || tooLong || send.isPending}>
              <Send /> {send.isPending ? 'Sending…' : 'Send on Instagram'}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
