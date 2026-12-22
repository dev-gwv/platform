import { CalendarHeart, Megaphone, X } from 'lucide-react'
import { MultiSelectFilter } from '@/shared/ui/multi-select-filter'
import { toneVar } from '@/shared/ui/tones'
import { Button } from '@/shared/ui/button'
import { ClientPicker } from '@/features/clients/ClientPicker'
import { useLookupOptions } from '@/features/crm/fields'
import { EVENT_TYPE_DEFAULTS } from '@/features/crm/event-types'
import { useAddLookupWord } from '@/features/settings/quick-words'

export interface MoneyFilterValue {
  client: string
  events: string[]
  sources: string[]
}
export const NO_MONEY_FILTER: MoneyFilterValue = { client: '', events: [], sources: [] }
export const moneyFilterCount = (f: MoneyFilterValue) => (f.client ? 1 : 0) + (f.events.length ? 1 : 0) + (f.sources.length ? 1 : 0)

/** The filter as the API reads it ("|" between words: one may hold a comma). */
export function moneyFilterQuery(f: MoneyFilterValue): string {
  const p = new URLSearchParams()
  if (f.client) p.set('clients', f.client)
  if (f.events.length) p.set('events', f.events.join('|'))
  if (f.sources.length) p.set('sources', f.sources.join('|'))
  const s = p.toString()
  return s ? `&${s}` : ''
}

/** What the Filter holds, in words, for the Excel file's first sheet. */
export function moneyFilterWords(f: MoneyFilterValue): string | null {
  return [f.client && 'One client', f.events.join(', '), f.sources.length ? `Leads from ${f.sources.join(', ')}` : ''].filter(Boolean).join(' · ') || null
}

const EVENT_NAMES = EVENT_TYPE_DEFAULTS.map((e) => e.value)

/** Money → Overview's Filter: one client, event types, lead sources. */
export function MoneyFilterBar({ value, onChange }: { value: MoneyFilterValue; onChange: (next: MoneyFilterValue) => void }) {
  const events = useLookupOptions('project_type', EVENT_NAMES)
  const sources = useLookupOptions('lead_source')
  const addEvent = useAddLookupWord('project_type')
  const addSource = useAddLookupWord('lead_source')
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-64">
          <ClientPicker value={value.client} onChange={(client) => onChange({ ...value, client })} noneLabel="Any client" placeholder="Any client" aria-label="Client" />
        </div>
        <MultiSelectFilter
          label="event types"
          icon={CalendarHeart}
          options={events.map((e) => ({ value: e.value, label: e.label }))}
          selected={value.events}
          onChange={(next) => onChange({ ...value, events: next })}
          onCreate={(word: string) => addEvent(word)}
        />
        <MultiSelectFilter
          label="lead sources"
          icon={Megaphone}
          options={sources.map((s) => ({ value: s.value, label: s.label, ...(s.color ? { color: toneVar(s.color) } : {}) }))}
          selected={value.sources}
          onChange={(next) => onChange({ ...value, sources: next })}
          onCreate={(word: string) => addSource(word)}
        />
        {moneyFilterCount(value) > 0 && (
          <Button size="sm" variant="outline" onClick={() => onChange(NO_MONEY_FILTER)}>
            <X /> Clear
          </Button>
        )}
      </div>
      {(value.events.length > 0 || value.sources.length > 0) && (
        <p className="text-xs text-muted-foreground">Event type and source come from the lead, so projects made without a lead are left out.</p>
      )}
    </div>
  )
}
