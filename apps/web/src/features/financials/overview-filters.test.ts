import { describe, expect, it } from 'vitest'
import {
  activeFilters,
  filterQuery,
  filtersFromParams,
  gstPick,
  NO_FILTERS,
} from './overview-filters'

describe('Money overview filters', () => {
  it('reads the address, and ignores a GST word it does not know', () => {
    expect(
      filtersFromParams({ client: 'a|b', event: 'Haldi| Sangeet ', source: '', gst: 'with' }),
    ).toEqual({
      clients: ['a', 'b'],
      events: ['Haldi', 'Sangeet'],
      sources: [],
      gst: 'with',
    })
    expect(filtersFromParams({ client: '', event: '', source: '', gst: 'maybe' })).toEqual(
      NO_FILTERS,
    )
  })

  it('asks the API with one key per value, escaped', () => {
    expect(filterQuery(NO_FILTERS)).toBe('')
    expect(
      filterQuery({
        clients: ['c1'],
        events: ['Haldi & Mehendi'],
        sources: ['Wedding Yantra'],
        gst: 'without',
      }),
    ).toBe('&client=c1&event=Haldi%20%26%20Mehendi&source=Wedding%20Yantra&gst=without')
  })

  it('counts what is on, and keeps GST to one choice', () => {
    expect(activeFilters({ clients: ['a'], events: ['x', 'y'], sources: [], gst: 'with' })).toBe(4)
    expect(gstPick(['with'], null)).toBe('with')
    expect(gstPick(['with', 'without'], 'with')).toBe('without')
    expect(gstPick(['with'], 'with')).toBe('with')
    expect(gstPick([], 'without')).toBeNull()
  })
})
