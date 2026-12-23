import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowUp, MessagesSquare, Plug, Plus, Sparkles, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { AI_PROVIDER_LABEL, BRAIN_QUESTION_MAX, type BrainAction, type BrainThread } from '@ipc/contracts'
import { askBrain, brainKeys, LINE_LOST, useBrainState, useDecide, useDeleteThread, useThread, useThreads, type ThreadDetail } from '@/features/brain/api'
import { Answer, Said } from '@/features/brain/Chat'
import { Gaps } from '@/features/brain/Gaps'
import { maskRupees } from '@/features/brain/mask'
import { ApiError } from '@/shared/api/client'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { AuthedPage } from '@/shared/layout/AuthedPage'
import { useAmountsHidden } from '@/shared/money/MoneyMask'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/ui/cn'
import { useConfirm } from '@/shared/ui/confirm'
import { Sheet, SheetContent } from '@/shared/ui/sheet'
import { SkeletonList } from '@/shared/ui/skeleton'
import { ErrorState } from '@/shared/ui/states'

export function AiBrainPage() {
  return (
    <AuthedPage module="projects" studioWork="/dashboard">
      <Brain />
    </AuthedPage>
  )
}

const STARTERS = ['What should I do first today?', 'Which project is losing money, and why?', 'Which editors are free, and what can I give them?', 'Who owes us money and is late?'] as const

interface Live {
  threadId: string | null
  question: string
  steps: string[]
  text: string
  actions: BrainAction[]
}

function Brain() {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const hidden = useAmountsHidden()
  const mask = useCallback((t: string) => (hidden ? maskRupees(t) : t), [hidden])
  const [chat, setChat] = useUrlParam('chat')
  const [live, setLive] = useState<Live | null>(null)
  const [draft, setDraft] = useState('')
  const [chatsOpen, setChatsOpen] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  // Where the person is now, for an answer that starts after they have moved on.
  const at = useRef<string | null>(chat)
  useEffect(() => {
    at.current = chat
    return () => {
      at.current = null
    }
  }, [chat])

  const state = useBrainState()
  const threads = useThreads()
  // This chat is being answered here, now: the server's copy would only show half of it.
  const here = !!live && (live.threadId ?? '') === chat
  const thread = useThread(chat, here)
  const decide = useDecide()
  const remove = useDeleteThread()
  const blocked = state.data?.blocked ?? null
  const messages = thread.data?.messages ?? []
  const waiting = !!live || messages.some((m) => m.status === 'working')

  const down = (smooth: boolean) => end.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' })
  const n = messages.length
  useEffect(() => {
    if (chat && n) down(false)
  }, [chat, n])
  const growing = live ? live.text.length + live.steps.length + live.actions.length : 0
  useEffect(() => {
    if (growing || here) down(true)
  }, [growing, here])

  async function ask(text: string) {
    const question = text.trim()
    if (!question || waiting || blocked) return
    setDraft('')
    let id = chat || null
    const from = chat
    setLive({ threadId: id, question, steps: [], text: '', actions: [] })
    try {
      await askBrain({ text: question, thread_id: id }, (e) => {
        if (e.type === 'start') {
          id = e.thread.id
          setLive((l) => l && { ...l, threadId: e.thread.id })
          if (at.current === from) setChat(e.thread.id)
          qc.setQueryData<BrainThread[]>(brainKeys.threads, (t) => [e.thread, ...(t ?? []).filter((x) => x.id !== e.thread.id)])
        } else if (e.type === 'step') setLive((l) => l && { ...l, steps: [...l.steps, e.text] })
        else if (e.type === 'text') setLive((l) => l && { ...l, text: l.text + e.text })
        else if (e.type === 'action') setLive((l) => l && { ...l, actions: [...l.actions, e.action] })
        else if (e.type === 'done') {
          const now = new Date().toISOString()
          qc.setQueryData<ThreadDetail>(brainKeys.thread(id!), (t) => ({
            ...(t ?? { id: id!, title: question, updated_at: now, messages: [] }),
            messages: [...(t?.messages ?? []), { id: `${e.message.id}-q`, role: 'user', text: question, steps: [], status: 'done', error: null, actions: [], created_at: now }, e.message],
          }))
        }
      })
    } catch (e) {
      const said = e instanceof ApiError ? e.message : 'Something went wrong. Please ask again.'
      toast.error(said)
      // Never lost: what they typed goes back in the box, unless it did arrive.
      if (said !== LINE_LOST) setDraft((d) => (d.trim() ? `${question}\n\n${d}` : question))
    }
    setLive(null)
    if (id) void qc.invalidateQueries({ queryKey: brainKeys.thread(id) })
    void qc.invalidateQueries({ queryKey: brainKeys.state })
  }

  function onDecide(id: string, yes: boolean) {
    decide.mutate(
      { id, yes, threadId: chat },
      {
        onSuccess: (a) => (a.status === 'done' ? toast.success('Done') : a.status === 'failed' ? toast.error(a.result ?? 'That did not work.') : undefined),
        onError: (e) => toast.error(e instanceof ApiError ? e.message : 'That did not work. Please try again.'),
      },
    )
  }
  const open = (id: string) => {
    setChat(id)
    setChatsOpen(false)
  }
  async function drop(t: BrainThread) {
    if (!(await confirm({ title: 'Delete this chat?', description: `“${t.title}” goes for good. Anything it did in your studio stays.`, confirmLabel: 'Delete', destructive: true }))) return
    remove.mutate(t.id, { onSuccess: () => { if (t.id === chat) setChat('') }, onError: () => toast.error('We could not delete that chat.') })
  }

  const chats = (
    <ul className="flex flex-col gap-1">
      {(threads.data ?? []).map((t) => (
        <li key={t.id} className={cn('group flex items-center rounded-lg border', t.id === chat ? 'border-violet-300 bg-violet-50 dark:border-violet-800 dark:bg-violet-950/40' : 'border-transparent hover:bg-accent')}>
          <button type="button" onClick={() => open(t.id)} className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm" aria-current={t.id === chat ? 'true' : undefined}>
            {t.title}
          </button>
          <button
            type="button"
            onClick={() => void drop(t)}
            aria-label={`Delete the chat ${t.title}`}
            className="mr-1 flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </li>
      ))}
      {threads.data?.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Your chats will be here.</li>}
    </ul>
  )

  const empty = !chat && !live
  const left = state.data && !blocked ? state.data.daily_limit - state.data.asked_today : null

  return (
    <div className="flex min-h-[calc(100dvh-10rem)] gap-6 lg:min-h-[calc(100dvh-6rem)]">
      <aside className="hidden w-60 shrink-0 flex-col gap-3 lg:flex" aria-label="Your chats">
        <Button variant="outline" onClick={() => open('')} disabled={empty}>
          <Plus aria-hidden /> New chat
        </Button>
        {chats}
      </aside>

      <div className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-4">
        <header className="flex flex-wrap items-center gap-2">
          <span className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-sm">
            <Sparkles className="size-5" aria-hidden />
          </span>
          <h1 className="mr-auto text-xl font-semibold tracking-tight">Studio brain</h1>
          <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setChatsOpen(true)}>
            <MessagesSquare aria-hidden /> Chats
          </Button>
          {!empty && (
            <Button variant="outline" size="sm" className="lg:hidden" onClick={() => open('')}>
              <Plus aria-hidden /> New
            </Button>
          )}
          {state.data?.can_set_up && (
            <Button asChild variant="outline" size="sm">
              <Link to="/settings/ai">
                <Plug aria-hidden /> {state.data.own_key ? AI_PROVIDER_LABEL[state.data.provider] : 'Connect your AI'}
              </Link>
            </Button>
          )}
        </header>

        <div className="flex flex-1 flex-col gap-4">
          {empty ? (
            <>
              {!blocked && state.data && (
                <div className="flex flex-wrap gap-2">
                  {STARTERS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void ask(q)}
                      className="rounded-full border border-violet-300 bg-violet-50 px-3.5 py-2 text-left text-sm font-medium text-violet-900 transition-colors hover:border-violet-500 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
              <Gaps onAsk={(q) => void ask(q)} canAsk={!blocked && !!state.data} mask={mask} />
            </>
          ) : thread.isLoading && !here ? (
            <SkeletonList rows={3} />
          ) : thread.isError && !here ? (
            <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />
          ) : (
            <>
              {messages.map((m) =>
                m.role === 'user' ? <Said key={m.id} text={m.text} /> : <Answer key={m.id} m={m} busy={decide.isPending ? decide.variables.id : null} onDecide={onDecide} mask={mask} />,
              )}
              {here && (
                <>
                  <Said text={live.question} />
                  {/* The cards wait for the end of the answer: nothing is confirmed while it is still being thought about. */}
                  <Answer m={{ text: live.text, steps: live.steps, status: 'working', error: null, actions: [] }} busy={null} onDecide={onDecide} mask={mask} />
                </>
              )}
            </>
          )}
          <div ref={end} className="scroll-mb-40" />
        </div>

        {/* From 1400 px the help bubble has the margin to itself, so the lane kept for it is given back. */}
        <div className="sticky -bottom-3 z-10 -mx-3 mt-auto bg-background/95 px-3 pb-3 pt-2 backdrop-blur md:-bottom-4 md:mx-0 md:px-0 md:pb-4 min-[1400px]:-mr-[5.5rem]" data-sticky-actions>
          {blocked ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-warning/50 bg-amber-50/70 px-4 py-3 text-sm dark:bg-amber-950/20" role="status">
              <span className="min-w-0 flex-1">{blocked}</span>
              {state.data?.can_set_up && !state.data.own_key && (
                <Button asChild size="sm">
                  <Link to="/settings/ai">Connect your AI</Link>
                </Button>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void ask(draft)
              }}
              className="flex items-end gap-2 rounded-2xl border-2 border-violet-300 bg-card p-2 shadow-sm focus-within:border-violet-600 dark:border-violet-800"
            >
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void ask(draft)
                  }
                }}
                maxLength={BRAIN_QUESTION_MAX}
                rows={1}
                aria-label="Ask about your studio"
                placeholder="Ask about your studio"
                className="field-sizing-content max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none placeholder:text-muted-foreground md:text-sm"
              />
              <Button type="submit" size="icon" className="size-11 md:size-10" disabled={!draft.trim() || waiting || !state.data} aria-label="Ask">
                <ArrowUp aria-hidden />
              </Button>
            </form>
          )}
          {left !== null && left <= 5 && !state.data?.own_key && (
            <p className="mt-1.5 px-2 text-xs text-muted-foreground">{left === 1 ? '1 question left today' : `${left} questions left today`}</p>
          )}
        </div>
      </div>

      <Sheet open={chatsOpen} onOpenChange={setChatsOpen}>
        <SheetContent title="Your chats">
          <div className="overflow-y-auto p-3">{chats}</div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
