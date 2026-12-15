import { RefreshControl, ScrollView, Text } from 'react-native'
import { useMyPayouts } from '@/lib/me'
import { Card, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/** My payouts (GET /me/payouts): what is owed for shoots done, what is coming, and what was paid. */
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`

export default function Payouts() {
  const q = useMyPayouts()
  const p = q.data
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
      {q.isLoading ? <Text style={s.muted}>Loading…</Text> : null}
      {q.isError ? <Text style={s.error}>{(q.error as Error).message}</Text> : null}
      {p ? (
        <>
          <Card>
            <Text style={s.h1}>{inr(p.owed_now ?? 0)}</Text>
            <Text style={s.body}>owed to you for shoots already done</Text>
            {p.upcoming ? <Text style={s.muted}>{inr(p.upcoming ?? 0)} more for shoots still to come</Text> : null}
            <Text style={s.muted}>{inr(p.paid)} paid to you so far</Text>
            {!p.has_pay_details ? <Text style={{ color: colors.amber, fontWeight: '600' }}>Add your UPI or bank on My profile so the studio can pay you.</Text> : null}
          </Card>
          {p.bookings.length ? <Text style={s.h2}>Shoots</Text> : null}
          {p.bookings.slice(0, 40).map((b) => (
            <Card key={b.slot_id}>
              <Text style={s.body}>
                {b.shoot_name ?? 'Shoot'}
                {b.project_name ? ` · ${b.project_name}` : ''}
              </Text>
              <Text style={s.muted}>
                {b.shoot_date ?? ''} · {inr(b.amount ?? 0)}
                {b.paid ? ` · ${inr(b.paid)} paid` : ''}
                {b.is_final ? '' : ' · not final'}
              </Text>
            </Card>
          ))}
        </>
      ) : null}
    </ScrollView>
  )
}
