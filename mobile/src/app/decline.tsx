import { useState } from 'react'
import { Alert, ScrollView, Text } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useAnswerSlot } from '@/lib/me'
import { Button, Field, s } from '@/ui/kit'

/** "Can't make it": the studio needs a reason to find someone else. */
export default function Decline() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>()
  const [reason, setReason] = useState('')
  const answer = useAnswerSlot()
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.h2}>{title ?? 'This shoot'}</Text>
      <Field label="Why can't you make it?" value={reason} onChangeText={setReason} multiline maxLength={300} style={{ minHeight: 90, textAlignVertical: 'top', paddingTop: 12 }} />
      <Button
        label="Tell the studio"
        tone="danger"
        disabled={reason.trim().length < 3}
        busy={answer.isPending}
        onPress={() =>
          answer.mutate(
            { id, response: 'declined', reason: reason.trim() },
            { onSuccess: () => router.back(), onError: (e) => Alert.alert('Not sent', e instanceof Error ? e.message : 'Please try again.') },
          )
        }
      />
    </ScrollView>
  )
}
