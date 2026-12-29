import { useState } from 'react'
import { AlertTriangle, CheckCircle2, PencilLine, Plus, Trash2 } from 'lucide-react'
import type { TermsDesignDoc, TermsPlanRow } from '@ipc/contracts'
import { aiChip } from '@/features/ai/parts'
import { Button } from '@/shared/ui/button'
import { Input, Label, Textarea } from '@/shared/ui/input'

import { cn } from '@/shared/ui/cn'
import { planProblem, say } from './plan'
import { READY_PLANS, newId, planKey, planRows } from './ready'

type Change = (patch: Partial<TermsDesignDoc>) => void
const num = (v: string) => Math.max(0, Number(v.replace(/[^\d.]/g, '')) || 0)

/** The payment plan: a ready one in a tap, then every payment is the studio's to change. */
export function PlanEditor({ doc, change }: { doc: TermsDesignDoc; change: Change }) {
  const [open, setOpen] = useState<string | null>(null)
  const picked = planKey(doc.plan)
  const problem = planProblem(doc.plan, doc.total)
  const set = (id: string, patch: Partial<TermsPlanRow>) => change({ plan: doc.plan.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ready plans">
        {READY_PLANS.map((p) => (
          <button key={p.key} type="button" aria-pressed={picked === p.key} className={aiChip(picked === p.key)} onClick={() => change({ plan: planRows(p) })}>
            {p.name}
          </button>
        ))}
      </div>

      <ul className="flex flex-col gap-2">
        {doc.plan.map((r, i) => (
          <li key={r.id} className="rounded-lg border border-border bg-background p-2">
            <div className="flex items-center gap-2">
              <div className="flex shrink-0 items-center overflow-hidden rounded-md border border-input">
                <input
                  inputMode="decimal"
                  aria-label={`Payment ${i + 1}: how much`}
                  className={cn('h-9 w-14 bg-transparent px-2 text-right text-sm font-semibold tabular-nums outline-none', !r.value && 'bg-amber-50 dark:bg-amber-950/30')}
                  value={r.value || ''}
                  onChange={(e) => set(r.id, { value: r.mode === 'percent' ? Math.min(100, num(e.target.value)) : Math.min(100_000_000, num(e.target.value)) })}
                />
                {(['percent', 'amount'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={r.mode === m}
                    aria-label={m === 'percent' ? 'Percent of the total' : 'Rupees'}
                    onClick={() => r.mode !== m && set(r.id, { mode: m, value: 0 })}
                    className={cn('h-9 w-8 border-l border-input text-sm font-semibold', r.mode === m ? 'bg-violet-600 text-white' : 'hover:bg-muted')}
                  >
                    {m === 'percent' ? '%' : '₹'}
                  </button>
                ))}
              </div>
              <span className={cn('line-clamp-2 min-w-0 flex-1 text-sm leading-snug', !say(r.label, doc.lang) && 'text-amber-700 dark:text-amber-300')}>{say(r.label, doc.lang) || 'What is it for?'}</span>
              <Button size="sm" variant="outline" shape="square" aria-expanded={open === r.id} aria-label={`Edit the words of payment ${i + 1}`} title="Edit the words" onClick={() => setOpen(open === r.id ? null : r.id)}><PencilLine /></Button>
              <Button size="sm" variant="outline" shape="square" aria-label={`Remove payment ${i + 1}`} title="Remove" className="hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive" onClick={() => change({ plan: doc.plan.filter((x) => x.id !== r.id) })}>
                <Trash2 />
              </Button>
            </div>
            {open === r.id && <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Input aria-label={`Payment ${i + 1}: name in English`} placeholder="What it is for" maxLength={80} value={r.label.en} onChange={(e) => set(r.id, { label: { ...r.label, en: e.target.value } })} />
              <Input aria-label={`Payment ${i + 1}: name in Hindi`} lang="hi" placeholder="किस लिए" maxLength={80} value={r.label.hi} onChange={(e) => set(r.id, { label: { ...r.label, hi: e.target.value } })} />
              <Input aria-label={`Payment ${i + 1}: when, in English`} placeholder="When (optional)" maxLength={120} value={r.when.en} onChange={(e) => set(r.id, { when: { ...r.when, en: e.target.value } })} />
              <Input aria-label={`Payment ${i + 1}: when, in Hindi`} lang="hi" placeholder="कब (ज़रूरी नहीं)" maxLength={120} value={r.when.hi} onChange={(e) => set(r.id, { when: { ...r.when, hi: e.target.value } })} />
            </div>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" disabled={doc.plan.length >= 12} onClick={() => {
          const id = newId()
          change({ plan: [...doc.plan, { id, label: { en: '', hi: '' }, mode: 'percent', value: 0, when: { en: '', hi: '' } }] })
          setOpen(id)
        }}>
          <Plus /> Add a payment
        </Button>
        {doc.plan.length > 0 &&
          (problem ? (
            <p className="flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-300"><AlertTriangle className="size-4" aria-hidden /> {problem}</p>
          ) : (
            <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-4" aria-hidden /> Adds up</p>
          ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="terms-total">Total ₹ (optional)</Label>
          <Input id="terms-total" inputMode="numeric" value={doc.total ? doc.total.toLocaleString('en-IN') : ''} onChange={(e) => change({ total: Math.min(1_000_000_000, num(e.target.value)) || null })} placeholder="2,10,000" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="terms-pay">How to pay</Label>
          <Textarea id="terms-pay" rows={2} maxLength={600} value={doc.pay_to} onChange={(e) => change({ pay_to: e.target.value })} placeholder="UPI or bank account" />
        </div>
      </div>
    </div>
  )
}
