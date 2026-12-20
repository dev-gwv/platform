import { useState } from 'react'
import { Alert, Linking, ScrollView, Text, View } from 'react-native'
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { callLead } from '@/lib/calls'
import { useAddNote, useLead, useTimeline } from '@/lib/leads'
import { waNumber } from '@/lib/numbers'
import { Button, Card, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * One lead on the phone: who, what event, where it stands; Call, WhatsApp,
 * After the call, a note; the last calls and notes. Everything else (Book it,
 * labels, quotes, events) is on the full lead, opened as the website.
 */
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

export default function Lead() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const lead = useLead(id)
  const timeline = useTimeline(id)
  const note = useAddNote()
  const [text, setText] = useState('')
  const l = lead.data
  const wa = waNumber(l?.phone)

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ headerShown: true, title: l?.name ?? 'Lead' }} />
      {lead.isLoading ? <Text style={s.muted}>Loading…</Text> : null}
      {lead.isError ? <Text style={s.error}>{(lead.error as Error).message}</Text> : null}
      {l ? (
        <>
          <Card>
            <Text style={s.h1}>{l.name ?? l.phone ?? 'Lead'}</Text>
            <Text style={s.body}>{[l.stage_name ?? l.status, l.quality, l.source_label].filter(Boolean).join(' · ')}</Text>
            {l.assignee_name ? <Text style={s.muted}>Given to {l.assignee_name}</Text> : <Text style={{ color: colors.amber }}>Not given to anyone yet</Text>}
            {l.follow_up_at ? <Text style={s.muted}>Follow up {when(l.follow_up_at)}</Text> : <Text style={{ color: colors.amber }}>No follow-up yet</Text>}
            {l.converted_project_name ? <Text style={{ color: colors.green, fontWeight: '600' }}>Booked — {l.converted_project_name}</Text> : null}
            {l.phone ? <Text style={s.muted}>{l.phone}</Text> : null}
          </Card>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {l.phone ? (
              <View style={{ flex: 1 }}>
                <Button label="Call" tone="teal" onPress={() => callLead({ id: l.id, name: l.name, phone: l.phone })} />
              </View>
            ) : null}
            {wa ? (
              <View style={{ flex: 1 }}>
                <Button label="WhatsApp" tone="outline" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} />
              </View>
            ) : null}
          </View>
          <Button label="After the call" tone="navy" onPress={() => router.push({ pathname: '/after-call', params: { id: l.id, name: l.name ?? '' } })} />
          <Card>
            <Field label="Add a note" value={text} onChangeText={setText} multiline maxLength={8000} style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 12 }} />
            <Button
              label="Save note"
              tone="outline"
              disabled={!text.trim()}
              busy={note.isPending}
              onPress={() => note.mutate({ leadId: l.id, body: text }, { onSuccess: () => setText(''), onError: (e) => Alert.alert('Not saved', (e as Error).message) })}
            />
          </Card>
          <Button label="Open the full lead" tone="outline" onPress={() => router.push({ pathname: '/web', params: { next: `/follow-ups?lead=${l.id}`, title: l.name ?? 'Lead' } })} />
          <Text style={s.h2}>What happened</Text>
          {(timeline.data?.items ?? [])
            .filter((t) => t.kind === 'activity')
            .slice(0, 20)
            .map((t) =>
              t.kind === 'activity' ? (
                <Card key={t.activity.id}>
                  <Text style={s.body}>{[t.activity.subject ?? t.activity.type, t.activity.outcome].filter(Boolean).join(' · ')}</Text>
                  {t.activity.body ? <Text style={s.muted}>{t.activity.body}</Text> : null}
                  <Text style={s.muted}>{when(t.at)}</Text>
                </Card>
              ) : null,
            )}
        </>
      ) : null}
    </ScrollView>
  )
}
