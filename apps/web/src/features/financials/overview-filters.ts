import type { MoneyOverviewFilters } from '@ipc/contracts'

/**
 * Money → Overview's filters (phase 2) as they ride in the address: each a
 * `|`-joined list (`?client=a|b&event=Haldi&gst=with`), so a link to the
 * page opens on the same picture.
 */
export const NO_FILTERS: MoneyOverviewFilters = { clients: [], events: [], sources: [], gst: null }

const split = (s: string) =>
  s
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)

export function filtersFromParams(p: {
  client: string
  event: string
  source: string
  gst: string
}): MoneyOverviewFilters {
  return {
    clients: split(p.client),
    events: split(p.event),
    sources: split(p.source),
    gst: p.gst === 'with' || p.gst === 'without' ? p.gst : null,
  }
}

export const joinParam = (xs: readonly string[]) => xs.join('|')

/** How many filters are on: what the Filter button says. */
export const activeFilters = (f: MoneyOverviewFilters): number =>
  f.clients.length + f.events.length + f.sources.length + (f.gst ? 1 : 0)

/** The filters as the API reads them: a key repeated for each value. */
export function filterQuery(f: MoneyOverviewFilters): string {
  const parts = [
    ...f.clients.map((v) => `client=${encodeURIComponent(v)}`),
    ...f.events.map((v) => `event=${encodeURIComponent(v)}`),
    ...f.sources.map((v) => `source=${encodeURIComponent(v)}`),
    ...(f.gst ? [`gst=${f.gst}`] : []),
  ]
  return parts.length ? `&${parts.join('&')}` : ''
}

/** GST is one choice: ticking the other one moves to it; nothing ticked is everything. */
export function gstPick(
  picked: readonly string[],
  current: MoneyOverviewFilters['gst'],
): MoneyOverviewFilters['gst'] {
  const next = picked.find((p) => p !== current) ?? picked[0]
  return next === 'with' || next === 'without' ? next : null
}
