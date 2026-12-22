import { Copy, MessageCircle } from 'lucide-react'
import { waLink } from '@ipc/domain'
import type { StBatch, StOverview } from '@ipc/contracts'
import { Avatar } from '@/shared/ui/avatar'
import { Button } from '@/shared/ui/button'
import { Sheet, SheetContent } from '@/shared/ui/sheet'
import { Skeleton } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'
import { useMembers } from '../api'
import { useSendsOf } from '../api-work'
import { dueShort, plural } from '../format'
import { Pill, copyWords } from './parts'
import { aboutWhat, atRiskWords, groupWords, notSent, notSentWords, nudgeWords, studentLink, type NudgeAbout } from './sends'

/** The assignment a "Who has not" sheet is about. */
export interface WhoTarget {
  assignmentId: string
  /** Its mission's number; null for a monthly one. */
  missionNumber: number | null
  title: string
  dueAt: string | null
}

function SheetHead({ title, line }: { title: string; line: string }) {
  return (
    <header className="border-b border-border px-5 py-4 pr-12">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{line}</p>
    </header>
  )
}

/** A WhatsApp button for one person; with no usable number it says so instead of opening nothing. */
function WhatsApp({ phone, text, name }: { phone: string | null; text: string; name: string }) {
  const href = waLink(phone, text)
  if (!href) return <Pill>No number</Pill>
  return (
    <Button asChild variant="outline" size="sm">
      <a href={href} target="_blank" rel="noreferrer" aria-label={`Message ${name} on WhatsApp`}>
        <MessageCircle aria-hidden /> WhatsApp
      </a>
    </Button>
  )
}

/**
 * Who has not sent an assignment (0344): every student still to send it, a
 * WhatsApp reminder for each, and one message for the batch's group.
 */
export function WhoHasNotSheet({ batch, target, onClose }: { batch: StBatch; target: WhoTarget | null; onClose: () => void }) {
  const members = useMembers(target ? batch.id : null)
  const sends = useSendsOf(batch.id, target ? (target.missionNumber !== null ? String(target.missionNumber) : 'monthly') : null)
  const about: NudgeAbout | null = target
    ? { what: aboutWhat(target.missionNumber, target.title), dueAt: target.dueAt, link: studentLink(window.location.origin, batch.join_code) }
    : null
  const rows = target && members.data && sends.data ? notSent(members.data, sends.data, target.assignmentId) : null
  const failed = members.isError ? members : sends.isError ? sends : null
  const due = target ? dueShort(target.dueAt) : ''
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Who has not sent it">
        {target && about && (
          <>
            <SheetHead
              title={target.missionNumber !== null ? `Mission ${target.missionNumber} · who has not sent` : `${target.title} · who has not sent`}
              line={[rows ? notSentWords(rows) : 'Looking…', due].filter(Boolean).join(' · ')}
            />
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
              {failed ? (
                <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
              ) : !rows ? (
                <div className="space-y-2" role="status" aria-label="Loading">
                  <Skeleton className="h-12" />
                  <Skeleton className="h-12" />
                  <Skeleton className="h-12" />
                </div>
              ) : rows.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">Everyone has sent it.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {rows.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-2.5">
                      <Avatar name={r.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{r.name}</span>
                        {(r.state === 'redo' || !r.paid) && (
                          <span className="mt-0.5 flex flex-wrap gap-1.5">
                            {r.state === 'redo' && <Pill>Asked to send again</Pill>}
                            {!r.paid && <Pill>Not paid</Pill>}
                          </span>
                        )}
                      </span>
                      <WhatsApp phone={r.phone} text={nudgeWords(r, about)} name={r.name} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {rows && rows.length > 0 && (
              <footer className="border-t border-border px-5 py-3">
                <Button className="w-full" variant="outline" onClick={() => void copyWords(groupWords(rows, about), 'Copied. Paste it in the batch’s group.')}>
                  <Copy aria-hidden /> Copy for the group
                </Button>
              </footer>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

/** Everyone who missed the last two live classes, each with a WhatsApp nudge (0344: all of them, not the first eight). */
export function AtRiskSheet({ batch, overview, open, onClose }: { batch: StBatch; overview: StOverview; open: boolean; onClose: () => void }) {
  const link = studentLink(window.location.origin, batch.join_code)
  const rows = overview.at_risk
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Missed the last two live classes">
        <SheetHead title="Missed the last two live classes" line={plural(rows.length, 'student')} />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Nobody has missed two live classes in a row.</p>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={r.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.name}</span>
                    <span className="block text-sm text-muted-foreground">{r.reason}</span>
                  </span>
                  <WhatsApp phone={r.phone} text={atRiskWords(r, batch.program_name, link, overview.missions)} name={r.name} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
