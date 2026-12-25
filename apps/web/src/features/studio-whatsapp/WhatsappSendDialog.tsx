import { useState } from 'react'
import { ExternalLink, Send } from 'lucide-react'
import { toast } from 'sonner'
import { waLink, waShare } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Textarea } from '@/shared/ui/input'
import { cn } from '@/shared/ui/cn'
import { ApiError } from '@/shared/api/client'
import { useSendFromNumber } from './api'
import type { WhatsappTarget } from './send-box'

/** One message from the studio's own number, read and changed before it goes. */
export function WhatsappSendDialog({ target, from, onClose }: { target: WhatsappTarget; from: string | null; onClose: () => void }) {
  const [text, setText] = useState(target.text ?? '')
  const send = useSendFromNumber()
  const first = (target.name ?? '').trim().split(/\s+/)[0] || 'them'
  const empty = !text.trim()

  function onSend() {
    send.mutate(
      // A follow-up: the server marks it sent and keeps the words itself. `keep` is off so that a server
      // not yet on that version (the page goes live minutes before it) does not write the line twice.
      { kind: target.kind, id: target.id, text, ...(target.sequenceSend ? { sequence_send: target.sequenceSend, keep: false } : { keep: target.keep ?? true }) },
      {
        onSuccess: (res) => {
          toast.success(`Sent to ${first} from your number`)
          // An older server sent it but did not mark the follow-up: mark it the way a hand-sent one is.
          if (target.sequenceSend && !res.follow_up) (target.onOpened ?? target.onSent)?.()
          else target.onSent?.()
          onClose()
        },
        onError: (e) => {
          toast.error(e.message || 'That did not go. Use Open WhatsApp instead.')
          // Someone else already sent this follow-up: nothing is left to send from here.
          if (target.sequenceSend && e instanceof ApiError && e.status === 410) onClose()
        },
      },
    )
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !send.isPending && onClose()}>
      <DialogContent title={`WhatsApp to ${target.name?.trim() || target.phone}`} className="max-w-lg">
        <p className="text-sm text-muted-foreground">
          {target.phone}
          {from ? ` · from ${from}` : ''}
        </p>
        <Textarea
          autoFocus
          aria-label="Message"
          placeholder={`Hi ${first === 'them' ? '' : first}…`}
          value={text}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
          className={cn('mt-3 min-h-36 text-sm', empty && 'border-dashed border-warning/70 bg-warning/10')}
        />
        <DialogFooter>
          <Button variant="outline" asChild>
            <a
              href={waLink(target.phone, text) ?? waShare(text)}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                ;(target.onOpened ?? target.onSent)?.()
                onClose()
              }}
            >
              <ExternalLink /> Open WhatsApp instead
            </a>
          </Button>
          <Button onClick={onSend} disabled={empty || send.isPending}>
            <Send /> {send.isPending ? 'Sending…' : 'Send'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
