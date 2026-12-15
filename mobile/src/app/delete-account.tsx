import { useState } from 'react'
import { Alert, ScrollView, Text } from 'react-native'
import { api } from '@/lib/api'
import { useSession } from '@/lib/session'
import { Button, Card, Field, s } from '@/ui/kit'

/**
 * Delete my account, from inside the app (App Store 5.1.1(v), Google Play's
 * account deletion rule). The login stops working at once; the data is removed
 * within 30 days, as the Data Deletion page says. A studio owner's request
 * covers the studio's data too, and the screen says so.
 */
export default function DeleteAccount() {
  const { session, signOut } = useSession()
  const [confirm, setConfirm] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const owner = !!session?.is_owner

  async function go() {
    setBusy(true)
    try {
      await api.request('/auth/delete-account', { method: 'POST', body: { confirm: 'DELETE', reason: reason.trim() || undefined } })
      Alert.alert('Your account is being deleted', 'You have been signed out. Your data will be removed within 30 days.')
      await signOut()
    } catch (e) {
      Alert.alert('That did not work', e instanceof Error ? e.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={s.h2}>What happens</Text>
        <Text style={s.body}>Your login stops working straight away, on every phone and computer.</Text>
        <Text style={s.body}>Your data is removed within 30 days, apart from what the law requires us to keep, such as payment records.</Text>
        {owner ? <Text style={[s.body, { fontWeight: '700' }]}>You own this studio, so its projects, clients, leads and team data are deleted too.</Text> : null}
      </Card>
      <Field label="Why are you leaving? (optional)" value={reason} onChangeText={setReason} multiline maxLength={500} style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: 12 }} />
      <Field label="Type DELETE to confirm" value={confirm} onChangeText={setConfirm} autoCapitalize="characters" />
      <Button label="Delete my account" tone="danger" disabled={confirm.trim() !== 'DELETE'} busy={busy} onPress={() => void go()} />
    </ScrollView>
  )
}
