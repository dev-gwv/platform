import { useState } from 'react'
import { Linking, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { callLead } from '@/lib/calls'
import { useCallQueue, useLeadSearch } from '@/lib/leads'
import { waNumber } from '@/lib/numbers'
import { useSession } from '@/lib/session'
import { Button, Field, s } from '@/ui/kit'
import { colors } from '@/ui/theme'
import { can } from '@/lib/can'

/**
 * Leads on the phone: Today's calls first (the website's one list, CLAUDE.md
 * "Today's calls is one list"), each with Call and WhatsApp; a search over
 * every lead; Add lead. A call that ends brings up "How did it go?".
 */
const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : null

export default function Leads() {
  const { session } = useSession()
  const all = !!session && (session.is_owner || ['super_admin', 'admin', 'manager'].includes(session.role))
  const [scope, setScope] = useState<'mine' | 'all'>(all ? 'all' : 'mine')
  const [q, setQ] = useState('')
  const queue = useCallQueue(scope)
  const found = useLeadSearch(q)
  const searching = q.trim().length >= 2

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={queue.isRefetching} onRefresh={() => void queue.refetch()} />}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {can(session, 'crm.create') ? (
          <View style={{ flex: 1 }}>
            <Button label="+ Add lead" tone="navy" onPress={() => router.push('/add-lead')} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <Button label="Follow-ups" tone="outline" onPress={() => router.push({ pathname: '/web', params: { next: '/follow-ups/board', title: 'Follow-ups' } })} />
        </View>
      </View>
      <Field label="Find a lead" value={q} onChangeText={setQ} placeholder="Name, phone or city" autoCorrect={false} />
      {searching ? (
        <>
          <Text style={s.muted}>{found.isLoading ? 'Searching…' : `${found.data?.length ?? 0} found`}</Text>
          {(found.data ?? []).map((l) => (
            <LeadRow key={l.id} id={l.id} name={l.name} phone={l.phone} line={[l.stage_name, l.source_label].filter(Boolean).join(' · ')} />
          ))}
        </>
      ) : (
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={s.h2}>Today's calls</Text>
            {all ? (
              <Text style={{ color: colors.teal, fontWeight: '600' }} onPress={() => setScope(scope === 'all' ? 'mine' : 'all')}>
                {scope === 'all' ? 'Everyone · show mine' : 'Mine · show everyone'}
              </Text>
            ) : null}
          </View>
          {queue.isLoading ? <Text style={s.muted}>Loading…</Text> : null}
          {queue.isError ? <Text style={s.error}>{(queue.error as Error).message}</Text> : null}
          {queue.data && !queue.data.items.length ? <Text style={s.muted}>No calls due. Well done.</Text> : null}
          {(queue.data?.items ?? []).map((c) => (
            <LeadRow
              key={c.id}
              id={c.id}
              name={c.name}
              phone={c.phone}
              line={[c.reason, c.event_type, c.event_date, c.city, c.follow_up_at ? `Due ${when(c.follow_up_at)}` : null].filter(Boolean).join(' · ')}
            />
          ))}
        </>
      )}
    </ScrollView>
  )
}

function LeadRow({ id, name, phone, line }: { id: string; name: string | null; phone: string | null; line: string }) {
  const wa = waNumber(phone)
  return (
    <Pressable onPress={() => router.push({ pathname: '/lead/[id]', params: { id } })} style={({ pressed }) => [s.card, { opacity: pressed ? 0.75 : 1 }]}>
      <Text style={s.h2}>{name ?? phone ?? 'Lead'}</Text>
      {line ? <Text style={s.muted}>{line}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {phone ? (
          <View style={{ flex: 1 }}>
            <Button label="Call" tone="teal" onPress={() => callLead({ id, name, phone })} />
          </View>
        ) : (
          <Text style={{ color: colors.amber, fontWeight: '600' }}>Add their number on the lead</Text>
        )}
        {wa ? (
          <View style={{ flex: 1 }}>
            <Button label="WhatsApp" tone="outline" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} />
          </View>
        ) : null}
      </View>
    </Pressable>
  )
}
