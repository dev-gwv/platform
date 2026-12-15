import { useState } from 'react'
import { Alert, Pressable, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { indiaDate } from '@/lib/day'
import { useProjectSearch, useRecordPayment } from '@/lib/leads'
import { parseAmount } from '@/lib/numbers'
import { Button, Card, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * Payment received, on the phone: which project (searched as you type, twenty
 * at a time, CLAUDE.md "Picking a project searches as you type"), how much,
 * how it came, and the UTR or cheque number. Money access is checked by the
 * server, as on the website.
 */
const MODES = ['UPI', 'Cash', 'Bank transfer', 'Cheque', 'Card']

export default function Payment() {
  const [q, setQ] = useState('')
  const [project, setProject] = useState<{ id: string; name: string } | null>(null)
  const [amount, setAmount] = useState('')
  const [mode, setMode] = useState('UPI')
  const [ref, setRef] = useState('')
  const found = useProjectSearch(q)
  const save = useRecordPayment()
  const value = parseAmount(amount)

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {project ? (
        <Card>
          <Text style={s.label}>Project</Text>
          <Text style={s.h2}>{project.name}</Text>
          <Text style={{ color: colors.teal, fontWeight: '600' }} onPress={() => setProject(null)}>
            Change
          </Text>
        </Card>
      ) : (
        <>
          <Field label="Which project?" value={q} onChangeText={setQ} placeholder="Name, client or phone" style={{ borderColor: colors.amber, borderStyle: 'dashed' }} />
          {(found.data?.items ?? []).map((p) => (
            <Pressable key={p.id} onPress={() => setProject({ id: p.id, name: p.name })} style={({ pressed }) => [s.card, { opacity: pressed ? 0.7 : 1 }]}>
              <Text style={s.body}>{p.name}</Text>
              {p.client_name ? <Text style={s.muted}>{p.client_name}</Text> : null}
            </Pressable>
          ))}
        </>
      )}
      <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="25,000" style={{ borderColor: value ? colors.green : colors.amber }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {MODES.map((m) => (
          <Pressable
            key={m}
            onPress={() => setMode(m)}
            style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: mode === m ? colors.teal : colors.border, backgroundColor: mode === m ? colors.teal : colors.card }}
          >
            <Text style={{ color: mode === m ? '#fff' : colors.text, fontWeight: '600' }}>{m}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="UTR / cheque number (optional)" value={ref} onChangeText={setRef} autoCapitalize="characters" />
      <Button
        label={value ? `Record ₹${value.toLocaleString('en-IN')} received today` : 'Record payment'}
        tone="navy"
        disabled={!project || !value}
        busy={save.isPending}
        onPress={() =>
          project &&
          value &&
          save.mutate(
            { projectId: project.id, amount: value, date: indiaDate(Date.now()), mode, reference: ref },
            {
              onSuccess: () => {
                Alert.alert('Recorded', `₹${value.toLocaleString('en-IN')} on ${project.name}.`)
                router.back()
              },
              onError: (e) => Alert.alert('Not recorded', (e as Error).message),
            },
          )
        }
      />
    </ScrollView>
  )
}
