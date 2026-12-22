import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarHeart, Megaphone, Receipt, User } from 'lucide-react'
import { moneyOverviewClients, type MoneyOverviewFilters } from '@ipc/contracts'
import { callApi } from '@/shared/api/client'
import { useAuth } from '@/shared/auth/AuthProvider'
import { useUrlParam } from '@/shared/hooks/use-url-param'
import { MultiSelectFilter, type FilterOption } from '@/shared/ui/multi-select-filter'
import { toneVar, type ToneName } from '@/shared/ui/tones'
import { useCreateCustomLookup } from '@/features/settings/api'
import { useCanAddLookup } from '@/features/settings/useCanAddLookup'
import { useAddLookupWord } from '@/features/settings/quick-words'
import { EVENT_TYPE_DEFAULTS } from '@/features/crm/event-types'
import { prettyWord, useLookupOptions } from '@/features/crm/fields'
import { activeFilters, filtersFromParams, gstPick, joinParam } from './overview-filters'

const EVENT_NAMES = EVENT_TYPE_DEFAULTS.map((e) => e.value)
const SPREAD: readonly ToneName[] = ['violet', 'teal', 'amber', 'rose', 'green', 'blue']
const spread = (n: number): ToneName => SPREAD[n % SPREAD.length]!
const GST_OPTIONS: FilterOption[] = [
  { value: 'with', label: 'With GST' },
  { value: 'without', label: 'Without GST' },
]

/** The overview's filters, kept in the address so a shared link opens on the same picture. */
export function useOverviewFilters() {
  const [client, setClient] = useUrlParam('client')
  const [event, setEvent] = useUrlParam('event')
  const [source, setSource] = useUrlParam('source')
  const [gst, setGst] = useUrlParam('gst')
  const [open, setOpen] = useUrlParam('filter')
  const value = useMemo(
    () => filtersFromParams({ client, event, source, gst }),
    [client, event, source, gst],
  )
  // Shown once Filter is pressed, and while a filter is on unless pressed again to hide.
  const shown = open === 'on' || (open !== 'off' && activeFilters(value) > 0)
  return {
    value,
    count: activeFilters(value),
    open: shown,
    toggle: () => setOpen(shown ? 'off' : 'on'),
    set: (next: MoneyOverviewFilters) => {
      setClient(joinParam(next.clients))
      setEvent(joinParam(next.events))
      setSource(joinParam(next.sources))
      setGst(next.gst ?? '')
    },
    clear: () => {
      setClient('')
      setEvent('')
      setSource('')
      setGst('')
      setOpen('')
    },
  }
}

function useFilterClients(enabled: boolean) {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['billing', 'money-overview', 'clients'],
    queryFn: () =>
      callApi('/billing/money-overview/clients', { responseSchema: moneyOverviewClients }),
    enabled: enabled && !!session,
    staleTime: 60_000,
  })
}

/**
 * Client, event type, source and GST (owner, 21 Dec, phase 2). Shown only once
 * Filter is pressed. Event type and source are the studio's own lists with
 * "+ Add", as on the leads board.
 */
export function OverviewFilterBar({
  value,
  onChange,
  onClear,
}: {
  value: MoneyOverviewFilters
  onChange: (next: MoneyOverviewFilters) => void
  onClear: () => void
}) {
  const clients = useFilterClients(true)
  const events = useLookupOptions('project_type', EVENT_NAMES)
  const sources = useLookupOptions('lead_source')
  const createLookup = useCreateCustomLookup()
  const canAddEvent = useCanAddLookup('project_type')
  const canAddSource = useCanAddLookup('lead_source')
  const mine = {
    project_type: useAddLookupWord('project_type'),
    lead_source: useAddLookupWord('lead_source'),
  }
  const addLookup = (category: string, count: number) => async (label: string) => {
    await createLookup.mutateAsync({ category, value: label, color: spread(count) })
    return label
  }

  const options = useMemo(() => {
    // A value already picked stays in the list even if the list no longer has it.
    const keep = (list: FilterOption[], picked: readonly string[]) => [
      ...list,
      ...picked
        .filter((v) => !list.some((o) => o.value.toLowerCase() === v.toLowerCase()))
        .map((v) => ({ value: v, label: prettyWord(v) })),
    ]
    return {
      client: keep(
        (clients.data ?? []).map((c) => ({ value: c.id, label: c.name, count: c.projects })),
        value.clients,
      ),
      event: keep(
        events.map((e) => ({ value: e.value, label: e.label })),
        value.events,
      ),
      source: keep(
        sources.map((s) => ({
          value: s.value,
          label: s.label,
          color: s.color ? toneVar(s.color) : undefined,
        })),
        value.sources,
      ),
    }
  }, [clients.data, events, sources, value.clients, value.events, value.sources])

  return (
    <div className="flex flex-wrap items-center gap-2">
      <MultiSelectFilter
        label="clients"
        icon={User}
        options={options.client}
        selected={value.clients}
        onChange={(clients) => onChange({ ...value, clients })}
      />
      <MultiSelectFilter
        label="event types"
        icon={CalendarHeart}
        options={options.event}
        selected={value.events}
        onChange={(events) => onChange({ ...value, events })}
        onCreate={canAddEvent ? addLookup('project_type', events.length) : mine.project_type}
        noun="event type"
      />
      <MultiSelectFilter
        label="sources"
        icon={Megaphone}
        options={options.source}
        selected={value.sources}
        onChange={(sources) => onChange({ ...value, sources })}
        onCreate={canAddSource ? addLookup('lead_source', sources.length) : mine.lead_source}
        noun="source"
      />
      <MultiSelectFilter
        label="GST"
        placeholder="With or without GST"
        icon={Receipt}
        options={GST_OPTIONS}
        selected={value.gst ? [value.gst] : []}
        onChange={(picked) => onChange({ ...value, gst: gstPick(picked, value.gst) })}
        searchable={false}
        width={200}
      />
      {activeFilters(value) > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="text-xs font-medium text-primary hover:underline"
        >
          Clear filters
        </button>
      )}
    </div>
  )
}
