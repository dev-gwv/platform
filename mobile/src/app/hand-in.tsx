import { useState } from 'react'
import { Alert, ScrollView, Text } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useHandIn } from '@/lib/me'
import { Button, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * Hand in work: the link to it (Drive, Dropbox, WeTransfer, a folder) and a
 * line for the manager. The server sends it to review or straight to
 * delivered, by how the studio delivers (0234).
 */
export default function HandIn() {
  const { id, title, project } = useLocalSearchParams<{ id: string; title?: string; project?: string }>()
  const [link, setLink] = useState('')
  const [notes, setNotes] = useState('')
  const hand = useHandIn()
  const ok = /^https?:\/\/\S+\.\S+/i.test(link.trim()) || link.trim().length >= 3
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.h2}>{title ?? 'Hand in work'}</Text>
      <Field
        label="Link to the work"
        value={link}
        onChangeText={setLink}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://drive.google.com/…"
        style={{ borderColor: ok ? colors.green : colors.amber, borderStyle: ok ? 'solid' : 'dashed' }}
      />
      <Field label="A note for the manager (optional)" value={notes} onChangeText={setNotes} multiline maxLength={1000} style={{ minHeight: 90, textAlignVertical: 'top', paddingTop: 12 }} />
      <Button
        label="Hand in"
        tone="navy"
        disabled={!ok}
        busy={hand.isPending}
        onPress={() =>
          hand.mutate(
            { deliverableId: id, projectId: project || null, title: title ?? 'Work', link, notes },
            {
              onSuccess: () => {
                Alert.alert('Handed in', 'Whoever gave you this work has been told.')
                router.back()
              },
              onError: (e) => Alert.alert('Not handed in', e instanceof Error ? e.message : 'Please try again.'),
            },
          )
        }
      />
    </ScrollView>
  )
}
