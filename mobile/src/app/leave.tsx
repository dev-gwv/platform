import { useState } from 'react'
import { Alert, Pressable, ScrollView, Switch, Text, View } from 'react-native'
import type { LeaveKind } from '@ipc/contracts'
import { indiaDate } from '@/lib/day'
import { useAskLeave, useMyLeave, useMyLeaveBalance } from '@/lib/me'
import { Button, Card, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * Leave on the phone (0228): what is left of each kind, ask for leave, and
 * what was asked. Dates are typed as 2026-12-20 for now; a date picker comes
 * with the next build.
 */
const KINDS: { key: LeaveKind; label: string }[] = [
  { key: 'casual', label: 'Casual' },
  { key: 'sick', label: 'Sick' },
  { key: 'paid', label: 'Paid' },
  { key: 'unpaid', label: 'Unpaid' },
]
const STATUS: Record<string, string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Not approved', cancelled: 'Cancelled' }
const DATE = /^\d{4}-\d{2}-\d{2}$/

export default function Leave() {
  const bal = useMyLeaveBalance()
  const list = useMyLeave()
  const ask = useAskLeave()
  const today = indiaDate(Date.now())
  const [kind, setKind] = useState<LeaveKind>('casual')
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [half, setHalf] = useState(false)
  const [reason, setReason] = useState('')
  const ok = DATE.test(from) && DATE.test(half ? from : to) && (half || to >= from)

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {bal.data?.length ? (
        <Card>
          {bal.data.map((b) => (
            <Text key={b.kind} style={s.body}>
              {b.remaining} of {b.allowance} {b.kind} left{b.pending ? ` · ${b.pending} waiting` : ''}
            </Text>
          ))}
        </Card>
      ) : null}
      <Card>
        <Text style={s.h2}>Ask for leave</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {KINDS.map((k) => (
            <Pressable
              key={k.key}
              onPress={() => setKind(k.key)}
              style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: kind === k.key ? colors.teal : colors.border, backgroundColor: kind === k.key ? colors.teal : colors.card }}
            >
              <Text style={{ color: kind === k.key ? '#fff' : colors.text, fontWeight: '600' }}>{k.label}</Text>
            </Pressable>
          ))}
        </View>
        <Field label="From (YYYY-MM-DD)" value={from} onChangeText={setFrom} autoCapitalize="none" />
        {!half ? <Field label="To (YYYY-MM-DD)" value={to} onChangeText={setTo} autoCapitalize="none" /> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={s.body}>Half a day</Text>
          <Switch value={half} onValueChange={setHalf} />
        </View>
        <Field label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={500} />
        <Button
          label="Ask for leave"
          tone="teal"
          disabled={!ok}
          busy={ask.isPending}
          onPress={() =>
            ask.mutate(
              { kind, start_date: from, end_date: half ? from : to, half_day: half, reason: reason.trim() || null },
              {
                onSuccess: () => {
                  Alert.alert('Asked', 'Your manager has been told.')
                  setReason('')
                },
                onError: (e) => Alert.alert('Not asked', e instanceof Error ? e.message : 'Please try again.'),
              },
            )
          }
        />
      </Card>
      {list.data?.length ? <Text style={s.h2}>Asked before</Text> : null}
      {list.data?.slice(0, 20).map((l) => (
        <Card key={l.id}>
          <Text style={s.body}>
            {l.kind} · {l.start_date}
            {l.end_date !== l.start_date ? ` to ${l.end_date}` : ''}
            {l.half_day ? ' · half day' : ''}
          </Text>
          <Text style={[s.muted, l.status === 'approved' && { color: colors.green }, l.status === 'rejected' && { color: colors.rose }]}>{STATUS[l.status] ?? l.status}</Text>
        </Card>
      ))}
    </ScrollView>
  )
}
