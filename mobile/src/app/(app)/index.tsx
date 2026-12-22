import { useMemo } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { myDay } from '@/lib/day'
import { useMyEdits, useMySlots, useMyTasks } from '@/lib/me'
import { useSession } from '@/lib/session'
import { AttendanceCard } from '@/ui/AttendanceCard'
import { DayRow } from '@/ui/DayRow'
import { Button, Card, Wordmark, s } from '@/ui/kit'
import { colors } from '@/ui/theme'
import { can } from '@/lib/can'

/**
 * Home is the person's day (Phase 2): attendance, then Today (late first,
 * each line with its one action), then Coming up (7 days), then their places.
 * Whoever runs the studio also gets the studio's places, opened as the website
 * until Phase 3 brings Leads and Shoots to the phone.
 */
const STUDIO: { label: string; path: string }[] = [
  { label: 'Home (studio)', path: '/dashboard' },
  { label: 'Leads', path: '/follow-ups' },
  { label: 'Projects', path: '/projects' },
  { label: 'Shoots', path: '/team-allocation' },
  { label: 'Post-Production', path: '/production-board' },
  { label: 'Photo sharing', path: '/galleries' },
  { label: 'Tasks', path: '/tasks' },
  { label: 'Money', path: '/billing/payments' },
  { label: 'Team', path: '/employees' },
  { label: 'Settings', path: '/settings/company' },
]

const hour = () => Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()))
const greeting = () => (hour() < 12 ? 'Good morning' : hour() < 17 ? 'Good afternoon' : 'Good evening')

function Places({ items }: { items: { label: string; path?: string; route?: '/leave' | '/payouts' }[] }) {
  return (
    <Card>
      {items.map((p, i) => (
        <Pressable
          key={p.label}
          accessibilityRole="link"
          onPress={() => (p.route ? router.push(p.route) : router.push({ pathname: '/web', params: { next: p.path!, title: p.label } }))}
          style={({ pressed }) => ({
            paddingVertical: 14,
            borderTopWidth: i === 0 ? 0 : 1,
            borderTopColor: colors.border,
            opacity: pressed ? 0.6 : 1,
            flexDirection: 'row',
            justifyContent: 'space-between',
          })}
        >
          <Text style={s.body}>{p.label}</Text>
          <Text style={{ color: colors.muted }}>›</Text>
        </Pressable>
      ))}
    </Card>
  )
}

export default function Home() {
  const { session } = useSession()
  const slots = useMySlots()
  const edits = useMyEdits()
  const tasks = useMyTasks()
  const studio = session?.studios.find((x) => x.company_id === session.company_id)?.company_name
  const runsStudio = !!session && (session.is_owner || ['super_admin', 'admin', 'manager'].includes(session.role))
  const day = useMemo(
    () => myDay({ slots: slots.data ?? [], edits: edits.data ?? [], tasks: tasks.data ?? [] }),
    [slots.data, edits.data, tasks.data],
  )
  const slotOf = (id: string) => slots.data?.find((x) => x.id === id)
  const editOf = (id: string) => edits.data?.find((x) => x.id === id)
  const loading = slots.isLoading || edits.isLoading || tasks.isLoading
  const refreshing = slots.isRefetching || edits.isRefetching || tasks.isRefetching

  if (!session) {
    return (
      <ScrollView style={s.screen} contentContainerStyle={s.pad}>
        <Wordmark size={22} />
        <Text style={s.h1}>Finish setting up your studio</Text>
        <Places items={[{ label: 'Name your studio', path: '/complete-setup' }]} />
      </ScrollView>
    )
  }

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={s.pad}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void slots.refetch()
            void edits.refetch()
            void tasks.refetch()
          }}
        />
      }
    >
      <Wordmark size={22} />
      <View>
        <Text style={s.h1}>
          {greeting()}, {session.display_name.split(' ')[0]}.
        </Text>
        {studio ? <Text style={s.muted}>{studio}</Text> : null}
      </View>
      <AttendanceCard />
      <Text style={s.h2}>Today</Text>
      {loading ? (
        <Text style={s.muted}>Loading your day…</Text>
      ) : day.today.length === 0 ? (
        <Text style={s.muted}>Nothing due today.</Text>
      ) : (
        day.today.map((i) => (
          <DayRow key={i.key} item={i} mapLink={i.kind === 'shoot' ? slotOf(i.id)?.map_link : null} projectId={i.kind === 'edit' ? editOf(i.id)?.project_id : null} />
        ))
      )}
      {day.coming.length ? (
        <>
          <Text style={s.h2}>Coming up</Text>
          {day.coming.map((i) => (
            <DayRow key={i.key} item={i} mapLink={i.kind === 'shoot' ? slotOf(i.id)?.map_link : null} projectId={i.kind === 'edit' ? editOf(i.id)?.project_id : null} />
          ))}
        </>
      ) : null}
      <Text style={s.h2}>Yours</Text>
      <Places
        items={[
          { label: 'Leave', route: '/leave' },
          { label: 'My payouts', route: '/payouts' },
          { label: 'My leads', path: '/my-leads' },
          { label: 'My performance', path: '/team/performance' },
        ]}
      />
      {runsStudio ? (
        <>
          <Text style={s.h2}>The studio</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {can(session, 'crm.create') ? (
              <View style={{ flex: 1 }}>
                <Button label="+ Add lead" tone="navy" onPress={() => router.push('/add-lead')} />
              </View>
            ) : null}
            {can(session, 'billing.create') ? (
              <View style={{ flex: 1 }}>
                <Button label="Payment received" tone="teal" onPress={() => router.push('/payment')} />
              </View>
            ) : null}
          </View>
          <Places items={STUDIO} />
        </>
      ) : null}
    </ScrollView>
  )
}
