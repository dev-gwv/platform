import { useState } from 'react'
import { Alert, ScrollView } from 'react-native'
import { router } from 'expo-router'
import { useAddLead } from '@/lib/leads'
import { Button, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'
import { DateField } from '@/ui/DateField'

/** Add lead: a name or a phone is enough (CLAUDE.md "A lead can start with just a name"). The same number finds the existing lead. */
export default function AddLead() {
  const add = useAddLead()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [event, setEvent] = useState('')
  const [date, setDate] = useState('')
  const [city, setCity] = useState('')
  const [notes, setNotes] = useState('')
  const ok = !!name.trim() || phone.replace(/\D/g, '').length >= 10
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Field label="Name" value={name} onChangeText={setName} placeholder="Priya & Rahul" style={{ borderColor: ok ? colors.green : colors.amber }} />
      <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="98765 43210" />
      <Field label="Event" value={event} onChangeText={setEvent} placeholder="Wedding" />
      <DateField label="Event date" value={date || null} onChange={setDate} placeholder="Not decided yet" />
      <Field label="City" value={city} onChangeText={setCity} />
      <Field label="Notes" value={notes} onChangeText={setNotes} multiline style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 12 }} />
      <Button
        label="Add lead"
        tone="navy"
        disabled={!ok}
        busy={add.isPending}
        onPress={() =>
          add.mutate(
            { name, phone, event_type: event, event_date: date, city, notes },
            {
              onSuccess: (r) => {
                if (!r.created) Alert.alert('Already a lead', 'That number is already a lead, so it opens that one.')
                router.replace({ pathname: '/lead/[id]', params: { id: r.lead.id } })
              },
              onError: (e) => Alert.alert('Not added', (e as Error).message),
            },
          )
        }
      />
    </ScrollView>
  )
}
