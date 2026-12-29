import { useState } from 'react'
import { ArrowDown, ArrowUp, Languages, Loader2, PencilLine, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { TermsClause, TermsDesignDoc, TermsLang } from '@ipc/contracts'
import { aiChip } from '@/features/ai/parts'
import { Button } from '@/shared/ui/button'
import { Input, Textarea } from '@/shared/ui/input'
import { cn } from '@/shared/ui/cn'
import { translateTerms } from './api'
import { say } from './plan'
import { clausesToAdd, newId } from './ready'
import { clauseIcon } from './TermsSheet'

/** Each term with its picture and a tick; the pencil opens its words in both languages. */
export function ClausesEditor({ doc, lang, update }: { doc: TermsDesignDoc; lang: TermsLang; update: (fn: (d: TermsDesignDoc) => TermsDesignDoc) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  // Always on the newest document: a translation lands seconds later, over whatever was typed meanwhile.
  const list = (fn: (all: TermsClause[]) => TermsClause[]) => update((d) => ({ ...d, clauses: fn(d.clauses) }))
  const move = (i: number, by: number) =>
    list((all) => {
      const next = [...all]
      const [x] = next.splice(i, 1)
      if (x) next.splice(i + by, 0, x)
      return next
    })
  const full = doc.clauses.length >= 40
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {doc.clauses.map((x, i) => {
          const Icon = clauseIcon(x.id)
          const name = say(x.title, lang) || 'New term'
          return (
            <li key={x.id} className={cn('rounded-lg border bg-background', open === x.id ? 'border-violet-500' : 'border-border')}>
              <div className="flex items-center gap-2.5 p-2.5">
                <input type="checkbox" className="size-5 shrink-0 accent-violet-600" checked={x.on} aria-label={`Show ${name}`} onChange={() => list((all) => all.map((c) => (c.id === x.id ? { ...c, on: !c.on } : c)))} />
                <Icon className={cn('size-5 shrink-0', x.on ? 'text-violet-600' : 'text-muted-foreground')} aria-hidden />
                <span className={cn('min-w-0 flex-1 truncate text-sm font-medium', !x.on && 'text-muted-foreground line-through')}>{name}</span>
                <Button size="sm" variant="outline" aria-expanded={open === x.id} aria-label={`Edit ${name}`} onClick={() => setOpen(open === x.id ? null : x.id)}>
                  <PencilLine /> {open === x.id ? 'Done' : 'Edit'}
                </Button>
              </div>
              {open === x.id && (
                <ClauseForm
                  key={x.id}
                  x={x}
                  onChange={(fn) => list((all) => all.map((c) => (c.id === x.id ? fn(c) : c)))}
                  onUp={i > 0 ? () => move(i, -1) : undefined}
                  onDown={i < doc.clauses.length - 1 ? () => move(i, 1) : undefined}
                  onRemove={() => {
                    setOpen(null)
                    list((all) => all.filter((c) => c.id !== x.id))
                    toast('Term removed', { action: { label: 'Undo', onClick: () => list((all) => [...all.slice(0, i), x, ...all.slice(i)]) } })
                  }}
                />
              )}
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          disabled={full}
          onClick={() => {
            const id = newId()
            list((all) => [...all, { id, on: true, title: { en: '', hi: '' }, body: { en: '', hi: '' } }])
            setOpen(id)
          }}
        >
          <Plus /> Add your own
        </Button>
        {!full &&
          clausesToAdd(doc.clauses).map((x) => (
            <button key={x.id} type="button" className={aiChip(false)} onClick={() => list((all) => [...all, structuredClone(x)])}>
              + {say(x.title, lang)}
            </button>
          ))}
      </div>
    </div>
  )
}

const NAMES = { en: 'English', hi: 'हिन्दी' } as const

function ClauseForm({
  x,
  onChange,
  onUp,
  onDown,
  onRemove,
}: {
  x: TermsClause
  onChange: (fn: (c: TermsClause) => TermsClause) => void
  onUp?: (() => void) | undefined
  onDown?: (() => void) | undefined
  onRemove: () => void
}) {
  // The language typed in last: the other one no longer says the same thing.
  const [typed, setTyped] = useState<TermsLang | null>(null)
  const [busy, setBusy] = useState<TermsLang | null>(null)

  async function translate(from: TermsLang) {
    const to = from === 'en' ? 'hi' : 'en'
    const title = x.title[from].trim()
    const body = x.body[from].trim()
    const texts = [title, body].filter(Boolean)
    if (!texts.length) return
    setBusy(from)
    try {
      const out = await translateTerms(texts, to)
      onChange((c) => ({
        ...c,
        title: { ...c.title, [to]: title ? out[0]!.slice(0, 120) : c.title[to] },
        body: { ...c.body, [to]: body ? out[out.length - 1]! : c.body[to] },
      }))
      setTyped(null)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not translate it.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-3 border-t border-border p-3">
      {(['en', 'hi'] as const).map((l) => {
        const other = l === 'en' ? 'hi' : 'en'
        const has = !!(x.title[l].trim() || x.body[l].trim())
        const stale = typed === l && has
        return (
          <div key={l} className="flex flex-col gap-1.5">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted-foreground">{NAMES[l]}</p>
              <Button size="sm" variant="outline" disabled={!has || !!busy} className={cn(stale && 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200')} onClick={() => void translate(l)}>
                {busy === l ? <Loader2 className="animate-spin" /> : <Languages />} Write it in {NAMES[other]}
              </Button>
            </div>
            <Input
              lang={l}
              aria-label={`Heading in ${NAMES[l]}`}
              placeholder={l === 'en' ? 'Heading' : 'शीर्षक'}
              maxLength={120}
              value={x.title[l]}
              onChange={(e) => {
                const v = e.target.value
                setTyped(l)
                onChange((c) => ({ ...c, title: { ...c.title, [l]: v } }))
              }}
            />
            <Textarea
              lang={l}
              rows={3}
              aria-label={`Words in ${NAMES[l]}`}
              placeholder={l === 'en' ? 'What you want to say' : 'आप क्या कहना चाहते हैं'}
              maxLength={3000}
              value={x.body[l]}
              onChange={(e) => {
                const v = e.target.value
                setTyped(l)
                onChange((c) => ({ ...c, body: { ...c.body, [l]: v } }))
              }}
            />
          </div>
        )
      })}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" shape="square" aria-label="Move up" title="Move up" disabled={!onUp} onClick={onUp}><ArrowUp /></Button>
        <Button size="sm" variant="outline" shape="square" aria-label="Move down" title="Move down" disabled={!onDown} onClick={onDown}><ArrowDown /></Button>
        <span className="flex-1" />
        <Button size="sm" variant="outline" className="hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive" onClick={onRemove}><Trash2 /> Remove</Button>
      </div>
    </div>
  )
}
