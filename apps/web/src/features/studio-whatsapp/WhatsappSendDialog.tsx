import { useState } from 'react'
import { ExternalLink, Send } from 'lucide-react'
import { toast } from 'sonner'
import { waLink } from '@ipc/domain'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/shared/ui/dialog'
import { Textarea } from '@/shared/ui/input'
import { cn } from '@/shared/ui/cn'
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
      { kind: target.kind, id: target.id, text, keep: target.keep ?? true, ...(target.sequenceSend ? { sequence_send: target.sequenceSend } : {}) },
      {
        onSuccess: () => {
          toast.success(`Sent to ${first} from your number`)
          target.onSent?.()
          onClose()
        },
        onError: (e) => toast.error(e.message || 'That did not go. Use Open WhatsApp instead.'),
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
              href={waLink(target.phone, text) ?? undefined}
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
