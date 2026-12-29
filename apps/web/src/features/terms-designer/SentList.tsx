import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { CheckCircle2, Clock, Copy, ExternalLink, Eye, FilePlus2, PenLine, Send, UserPlus, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { TermsSend } from '@ipc/contracts'
import { aiChip } from '@/features/ai/parts'
import { useAccess } from '@/shared/auth/useAccess'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { useConfirm } from '@/shared/ui/confirm'
import { RowMenu, type RowMenuItem } from '@/shared/ui/row-menu'
import { SkeletonList } from '@/shared/ui/skeleton'
import { EmptyState, ErrorState } from '@/shared/ui/states'
import { termsLinkUrl, useStopTerms, useTermsSends } from './api'
import { termsNumber } from './plan'
import { SendTermsDialog, type SendJob } from './SendTermsDialog'
import { groupSends, inFilter, sendState, type SentFilter } from './sent'
import { SignHereTerms } from './SignHereTerms'

const ICON = { signed: CheckCircle2, opened: Eye, waiting: Send, lapsed: Clock, stopped: XCircle }

/**
 * Everyone these terms went to: opened, signed, and what to do next. On a
 * project's Terms tab `quiet` draws nothing at all until something was sent.
 */
export function SentList({ design, project, quiet }: { design?: string; project?: string; quiet?: string }) {
  const q = useTermsSends({ design, project })
  const [filter, setFilter] = useState<SentFilter>('all')
  const [job, setJob] = useState<SendJob | null>(null)
  const [signing, setSigning] = useState<TermsSend | null>(null)
  if (quiet && !q.data?.length) return null
  if (q.isPending) return <SkeletonList rows={3} />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data.length) return <EmptyState title="Nothing sent yet" />
  const all = q.data
  const count = (f: SentFilter) => all.filter((s) => inFilter(s, f)).length
  const groups = groupSends(all).filter((g) => [g.first, ...g.others].some((s) => inFilter(s, filter)))
  return (
    <section className="flex flex-col gap-3">
      {quiet && <h2 className="text-sm font-semibold">{quiet}</h2>}
      {all.length > 3 && (
        <div className="flex flex-wrap gap-1.5">
          {([['all', 'All'], ['waiting', 'To sign'], ['signed', 'Signed']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} className={aiChip(filter === k)} onClick={() => setFilter(k)}>{label} {count(k)}</button>
          ))}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {groups.map(({ first, others }) => {
          const people = [first, ...others].filter((s) => !s.stopped_at)
          return (
            <li key={first.id} className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <Row s={first} showTitle={!design} onJob={setJob} onSign={setSigning} />
              {others.length > 0 && (
                <div className="border-t border-border bg-muted/30">
                  <p className="px-3 pt-2 text-xs font-semibold text-muted-foreground">{people.filter((s) => s.signed_at).length} of {people.length} signed</p>
                  {others.map((s) => <Row key={s.id} s={s} onJob={setJob} onSign={setSigning} />)}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {job && <SendTermsDialog job={job} onClose={() => setJob(null)} onSignHere={(s) => { setJob(null); setSigning(s) }} />}
      {signing && <SignHereTerms send={signing} onClose={() => setSigning(null)} />}
    </section>
  )
}

function Row({ s, showTitle, onJob, onSign }: { s: TermsSend; showTitle?: boolean; onJob: (j: SendJob) => void; onSign: (s: TermsSend) => void }) {
  const st = sendState(s)
  const Icon = ICON[st.stage]
  const stop = useStopTerms()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const canEdit = useAccess().hasAction('projects', 'edit')
  const live = st.stage !== 'stopped'
  const waits = live && !s.signed_at
  const copy = () => void navigator.clipboard.writeText(termsLinkUrl(s.token)).then(() => toast.success('Link copied'), () => toast.error('Could not copy the link.'))
  const items: RowMenuItem[] = [{ label: 'Copy link', icon: <Copy />, onSelect: copy }]
  if (canEdit) {
    items.push({ label: 'Another person signs', icon: <UserPlus />, onSelect: () => onJob({ kind: 'signer', of: s }) })
    if (s.design_id) {
      const id = s.design_id
      items.push({ label: 'Send a new version', icon: <FilePlus2 />, onSelect: () => void navigate({ to: '/ai/terms/$id', params: { id }, search: { replace: s.id } as never }) })
    }
    if (waits)
      items.push({
        label: 'Stop the link', icon: <XCircle />, danger: true, divider: true,
        onSelect: () => void (async () => {
          if (await confirm({ title: `Stop ${s.client_name}’s link?`, description: 'It stops opening at once.', destructive: true, confirmLabel: 'Stop link' }))
            stop.mutate(s, { onSuccess: () => toast.success('The link has stopped.'), onError: (e) => toast.error(e instanceof Error ? e.message : 'We could not stop it.') })
        })(),
      })
  }
  return (
    <div className={cn('flex flex-wrap items-center gap-3 p-3', st.stage === 'signed' && 'bg-emerald-50/70 dark:bg-emerald-950/20', !live && 'opacity-60')}>
      <Icon className={cn('size-6 shrink-0', st.stage === 'signed' ? 'text-emerald-600' : st.stage === 'lapsed' || s.email_error ? 'text-amber-600' : 'text-muted-foreground')} aria-hidden />
      <div className="min-w-0 flex-1 basis-52">
        <p className="truncate font-semibold">
          {s.client_name}
          <span className="font-normal text-muted-foreground"> · {[termsNumber(s.number), showTitle && s.title, showTitle && s.project_name].filter(Boolean).join(' · ')}</span>
        </p>
        <p className="text-sm text-muted-foreground">{st.line}</p>
      </div>
      {live && (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" asChild><a href={termsLinkUrl(s.token)} target="_blank" rel="noreferrer"><ExternalLink /> Open</a></Button>
          {waits && canEdit && <Button size="sm" variant="outline" onClick={() => onJob({ kind: 'again', send: s })}><Send /> Send again</Button>}
          {waits && canEdit && s.sign && <Button size="sm" onClick={() => onSign(s)}><PenLine /> Sign here</Button>}
          <RowMenu items={items} label={`More for ${s.client_name}`} variant="outline" />
        </div>
      )}
    </div>
  )
}
