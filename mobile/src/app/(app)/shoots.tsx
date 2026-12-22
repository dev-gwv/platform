import { useMemo } from 'react'
import { RefreshControl, ScrollView, Text } from 'react-native'
import { daysFrom, indiaDate, indiaTime, type DayItem } from '@/lib/day'
import { useMySlots } from '@/lib/me'
import { DayRow } from '@/ui/DayRow'
import { s } from '@/ui/kit'

/** My shoots: what is coming (confirm, I've reached on the day) and the last week's. */
const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso))

export default function Shoots() {
  const slots = useMySlots()
  const today = indiaDate(Date.now())
  const { coming, past } = useMemo(() => {
    const rows = (slots.data ?? []).filter((x) => x.status === 'booked' && x.start_at)
    const item = (x: (typeof rows)[number]): DayItem => {
      const n = daysFrom(today, indiaDate(x.start_at!))
      const answered = x.response === 'confirmed' || x.response === 'declined'
      return {
        key: x.id,
        kind: 'shoot',
        id: x.id,
        title: `${x.shoot_name ?? 'Shoot'}${x.service_name ? ` · ${x.service_name}` : ''}`,
        line: [
          `${n === 0 ? 'Today' : when(x.start_at!)}, ${indiaTime(x.start_at!)}${x.end_at ? `–${indiaTime(x.end_at)}` : ''}`,
          x.project_name,
          x.location,
          x.response === 'declined' ? "You said you can't make it" : x.arrived_at ? 'Reached' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        late: false,
        at: Date.parse(x.start_at!),
        action:
          n < 0 || x.response === 'declined'
            ? null
            : !answered
              ? 'confirm'
              : n === 0 && !x.arrived_at && !(x.end_at && Date.parse(x.end_at) < Date.now())
                ? 'reached'
                : null,
      }
    }
    const all = rows.map((x) => ({ x, i: item(x) }))
    return {
      coming: all.filter(({ x }) => daysFrom(today, indiaDate(x.start_at!)) >= 0).sort((a, b) => a.i.at - b.i.at),
      past: all.filter(({ x }) => { const n = daysFrom(today, indiaDate(x.start_at!)); return n < 0 && n >= -7 }).sort((a, b) => b.i.at - a.i.at),
    }
  }, [slots.data, today])

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={slots.isRefetching} onRefresh={() => void slots.refetch()} />}>
      <Text style={s.muted}>{slots.isLoading ? 'Loading…' : coming.length ? `${coming.length} coming up` : 'No shoots booked for you yet.'}</Text>
      {coming.map(({ x, i }) => (
        <DayRow key={i.key} item={i} mapLink={x.map_link} />
      ))}
      {past.length ? <Text style={s.h2}>Last week</Text> : null}
      {past.map(({ x, i }) => (
        <DayRow key={i.key} item={i} mapLink={x.map_link} />
      ))}
    </ScrollView>
  )
}
