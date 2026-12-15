import { useState } from 'react'
import { Alert, Pressable, ScrollView, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import {
  AFTER_CALL_LABEL,
  AFTER_CALL_OUTCOMES,
  afterCallPlan,
  afterCallProblem,
  callLength,
  nextStepAt,
  notNowDay,
  pickedAt,
  type AfterCallOutcome,
  type NextStepKey,
} from '@ipc/domain'
import { useAfterCall } from '@/lib/leads'
import { Button, Card, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'
import { DateField } from '@/ui/DateField'

/**
 * "How did the call go?" -- the website's after-call sheet, by the same rules
 * (@ipc/domain after-call.ts): what happened, the next step, why it was lost,
 * a note. One tap for the common cases; Save says what it will do.
 */
const NEXT: { key: NextStepKey; label: string }[] = [
  { key: 'none', label: 'No next step' },
  { key: 'hour', label: 'In an hour' },
  { key: 'evening', label: 'This evening' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'three_days', label: 'In 3 days' },
  { key: 'pick', label: 'Pick a day' },
]

function Chip({ on, label, onPress, tone = colors.teal }: { on: boolean; label: string; onPress: () => void; tone?: string }) {
  return (
    <Pressable
      onPress={onPress}
      style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: on ? tone : colors.border, backgroundColor: on ? tone : colors.card }}
    >
      <Text style={{ color: on ? '#fff' : colors.text, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  )
}

export default function AfterCall() {
  const { id, name, dialedAt, seconds } = useLocalSearchParams<{ id: string; name?: string; dialedAt?: string; seconds?: string }>()
  const save = useAfterCall()
  const [outcome, setOutcome] = useState<AfterCallOutcome | null>(null)
  const [next, setNext] = useState<NextStepKey>('none')
  const [day, setDay] = useState(notNowDay())
  const [lost, setLost] = useState('')
  const [note, setNote] = useState('')
  const secs = seconds ? Number(seconds) : null
  const plan = outcome ? afterCallPlan(outcome) : null
  const nextAt = next === 'pick' ? pickedAt(day) : nextStepAt(next)
  const problem = afterCallProblem({ outcome, nextAt, lostReason: lost })

  function pick(o: AfterCallOutcome) {
    setOutcome(o)
    setNext(afterCallPlan(o).next)
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>How did the call go?</Text>
      <Text style={s.muted}>
        {name || 'This lead'}
        {secs !== null && !Number.isNaN(secs) ? ` · ${callLength(secs)}` : ''}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {AFTER_CALL_OUTCOMES.map((o) => (
          <Chip key={o} on={outcome === o} label={AFTER_CALL_LABEL[o]} onPress={() => pick(o)} tone={o === 'not_interested' ? colors.rose : o === 'booked' ? colors.green : colors.teal} />
        ))}
      </View>
      {plan ? <Text style={[s.body, { color: colors.navy }]}>{plan.says}</Text> : null}
      {plan?.loses ? <Field label="Why was it lost?" value={lost} onChangeText={setLost} placeholder="e.g. Budget, picked another studio" /> : null}
      {plan && !plan.books && !plan.loses ? (
        <Card>
          <Text style={s.label}>Next step</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {NEXT.filter((n) => !(plan.needsNext && n.key === 'none')).map((n) => (
              <Chip key={n.key} on={next === n.key} label={n.label} onPress={() => setNext(n.key)} />
            ))}
          </View>
          {next === 'pick' ? <DateField label="Which day? (at 11 am)" value={day} onChange={setDay} required /> : null}
        </Card>
      ) : null}
      <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={8000} style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 12 }} />
      {problem && outcome ? <Text style={{ color: colors.amber, fontWeight: '600' }}>{problem}</Text> : null}
      <Button
        label="Save"
        tone="navy"
        disabled={!!problem}
        busy={save.isPending}
        onPress={() =>
          outcome &&
          save.mutate(
            {
              leadId: id,
              outcome,
              durationS: secs !== null && !Number.isNaN(secs) ? secs : null,
              dialedAt: dialedAt ?? null,
              note,
              nextAt: plan?.books || plan?.loses ? undefined : nextAt,
              lostReason: lost,
            },
            {
              onSuccess: (r) => {
                if (r.project_id) Alert.alert('Booked', 'The project is made. Open it on the website to set the quotation.')
                router.back()
              },
              onError: (e) => Alert.alert('Not saved', (e as Error).message),
            },
          )
        }
      />
    </ScrollView>
  )
}
