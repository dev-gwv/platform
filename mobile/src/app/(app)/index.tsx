import { Pressable, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { useSession } from '@/lib/session'
import { Card, Wordmark, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * Home for Phase 1: who you are and the studio's places, each opened as the
 * website inside the app, signed in. Phase 2 and 3 replace these one by one
 * with real phone screens (the team's day, Leads, Shoots...).
 */
const STUDIO: { label: string; path: string }[] = [
  { label: 'Home', path: '/dashboard' },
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
const MINE: { label: string; path: string }[] = [
  { label: 'My day', path: '/dashboard' },
  { label: 'My work', path: '/my-work' },
  { label: 'My shoots', path: '/shoots/my' },
  { label: 'Attendance & leave', path: '/attendance' },
  { label: 'My leads', path: '/my-leads' },
  { label: 'My payouts', path: '/payouts/my' },
]

const hour = () => Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()))
const greeting = () => (hour() < 12 ? 'Good morning' : hour() < 17 ? 'Good afternoon' : 'Good evening')

export default function Home() {
  const { session } = useSession()
  const studio = session?.studios.find((x) => x.company_id === session.company_id)?.company_name
  const staff = session ? !session.is_owner && (session.role === 'employee' || session.role === 'none') : false
  const places = !session ? [{ label: 'Finish setting up your studio', path: '/complete-setup' }] : staff ? MINE : STUDIO
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <Wordmark size={22} />
      <Text style={s.h1}>
        {greeting()}
        {session?.display_name ? `, ${session.display_name.split(' ')[0]}` : ''}.
      </Text>
      {studio ? <Text style={s.muted}>{studio}</Text> : null}
      <Card>
        {places.map((p, i) => (
          <Pressable
            key={p.path + p.label}
            accessibilityRole="link"
            onPress={() => router.push({ pathname: '/web', params: { next: p.path, title: p.label } })}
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
      <View style={{ height: 8 }} />
    </ScrollView>
  )
}
