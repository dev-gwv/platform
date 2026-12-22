import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Link2, Loader2, MessageCircle, RefreshCw, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { z } from '@ipc/contracts'
import { waShare } from '@ipc/domain'
import { ApiError, callApi } from '@/shared/api/client'
import { Button } from '@/shared/ui/button'
import { useConfirm } from '@/shared/ui/confirm'
import { useAddMember } from './api'

/**
 * One join link for the whole team (0335; owner, 21 Dec: "an invitation link
 * ... just one link, and it can be sent into the group. All the details will
 * be shared by the team member only"). Copy it or send it to a WhatsApp group;
 * whoever opens it fills in their own name, mobile and what they do, and waits
 * here until the studio presses Add.
 */
const joinLink = z.object({ url: z.string(), is_on: z.boolean(), waiting: z.number().int().optional() })
const joinRequest = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  city: z.string().nullable(),
  role_ids: z.array(z.string()),
  role_names: z.array(z.string()),
  other_roles: z.string().nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
})
type JoinRequest = z.infer<typeof joinRequest>
const KEY = ['team', 'join'] as const

export function useJoinLink(enabled = true) {
  return useQuery({ queryKey: [...KEY, 'link'], enabled, queryFn: () => callApi('/team/join-link', { responseSchema: joinLink }) })
}
export function useJoinRequests(enabled = true) {
  return useQuery({ queryKey: [...KEY, 'waiting'], enabled, queryFn: () => callApi('/team/join-requests', { responseSchema: z.array(joinRequest) }) })
}

const shareText = (url: string) =>
  `Please add yourself to our team on Studio AutoPilot. Open this link and fill in your name, mobile number and what you do:\n${url}`

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(done)
  } catch {
    toast.error('Your browser did not let us copy. Long-press the link and copy it.')
  }
}

/** The link, with Copy, Send on WhatsApp, and Make a new link. */
export function JoinLinkCard() {
  const q = useJoinLink()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const change = useMutation({
    mutationFn: (body: { is_on?: boolean; new_link?: boolean }) => callApi('/team/join-link', { method: 'PATCH', body, responseSchema: joinLink }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'We could not change the link.'),
  })
  const l = q.data
  return (
    <div className="rounded-xl border-2 border-primary/40 bg-primary/5 p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Link2 className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Send one link to your team</p>
          <p className="text-sm text-muted-foreground">Post it in your WhatsApp group. Each person fills in their own details, and you press Add.</p>
        </div>
      </div>
      {q.isPending ? (
        <Loader2 className="mt-3 size-5 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : !l ? (
        <p className="mt-3 text-sm text-destructive">We could not load the link.</p>
      ) : (
        <>
          <p className={`mt-3 break-all rounded-lg bg-card px-3 py-2 text-sm font-semibold ring-1 ring-border ${l.is_on ? '' : 'opacity-50 line-through'}`}>{l.url}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => void copy(l.url, 'Join link copied')} disabled={!l.is_on}>
              <Copy /> Copy link
            </Button>
            {/* An <a> ignores `disabled`: a link that is off has no share button at all (audit, 22 Dec). */}
            {l.is_on && (
              <Button size="sm" variant="outline" asChild>
                <a href={waShare(shareText(l.url))} target="_blank" rel="noreferrer">
                  <MessageCircle /> Send on WhatsApp
                </a>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={change.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: 'Make a new join link?',
                  description: 'The old link stops working at once. Anyone still waiting stays on your list.',
                  confirmLabel: 'Make a new link',
                })
                if (ok) change.mutate({ new_link: true }, { onSuccess: () => toast.success('New link made. Send it again.') })
              }}
            >
              <RefreshCw /> New link
            </Button>
            <Button size="sm" variant="ghost" disabled={change.isPending} onClick={() => change.mutate({ is_on: !l.is_on })}>
              {l.is_on ? 'Turn off' : 'Turn on'}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/** Who sent the join form, each with Add and Decline; nothing when nobody is waiting. */
export function WaitingToJoin() {
  const q = useJoinRequests()
  const rows = q.data ?? []
  if (!rows.length) return null
  return (
    <section className="mb-4 rounded-xl border-2 border-amber-400/60 bg-amber-50/60 p-3 dark:bg-amber-950/20">
      <p className="px-1 font-semibold">
        Waiting to join <span className="text-muted-foreground">· {rows.length}</span>
      </p>
      <ul className="mt-2 divide-y divide-border rounded-lg bg-card ring-1 ring-border">
        {rows.map((r) => (
          <WaitingRow key={r.id} r={r} />
        ))}
      </ul>
    </section>
  )
}

function WaitingRow({ r }: { r: JoinRequest }) {
  const qc = useQueryClient()
  const add = useAddMember()
  const done = useMutation({
    mutationFn: (v: { kind: 'added' | 'decline'; user?: string }) =>
      callApi(`/team/join-requests/${r.id}/${v.kind}`, { method: 'POST', body: v.user ? { member_user_id: v.user } : {}, responseSchema: z.object({ ok: z.boolean() }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
    // The person is already on the team by now: say so, so Add is not pressed
    // again and a second copy of them made (audit, 22 Dec).
    onError: (_e, v) => {
      if (v.kind === 'added') toast.error(`${r.name} is on your team now, but this line could not be cleared. Press Decline to take it off the list.`)
      else toast.error('We could not take that off the list. Please try again.')
    },
  })
  const busy = add.isPending || done.isPending
  const roles = [...r.role_names, ...(r.other_roles ? [r.other_roles] : [])].join(', ')
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{r.name}</span>
        <span className="block text-sm text-muted-foreground">{[r.phone, roles, r.city].filter(Boolean).join(' · ')}</span>
        {r.note && <span className="block text-sm italic text-muted-foreground">“{r.note}”</span>}
      </span>
      <Button
        size="sm"
        disabled={busy}
        onClick={() =>
          add.mutate(
            {
              engagement_type: 'freelancer',
              create_login: false,
              name: r.name,
              phone: r.phone,
              // What they typed on the form comes along (audit, 22 Dec: it was dropped).
              ...(r.email ? { email: r.email } : {}),
              role: 'employee',
              role_ids: r.role_ids,
              pay_components: [],
              payment_status: 'active',
            },
            { onSuccess: (out) => done.mutate({ kind: 'added', user: out.user_id }) },
          )
        }
      >
        {busy ? <Loader2 className="animate-spin" /> : <UserPlus />} Add
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="hover:border-destructive/50 hover:text-destructive"
        disabled={busy}
        onClick={() => done.mutate({ kind: 'decline' }, { onSuccess: () => toast.success(`${r.name} declined`) })}
        aria-label={`Decline ${r.name}`}
      >
        <X /> Decline
      </Button>
    </li>
  )
}

