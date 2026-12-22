import { useEffect } from 'react'
import { Text, type ColorValue } from 'react-native'
import { Tabs } from 'expo-router/js-tabs'
import { registerForPush, watchPushToken } from '@/lib/push'
import { useAfterCallPrompt } from '@/lib/calls'
import { useSession } from '@/lib/session'
import { colors } from '@/ui/theme'
import { can } from '@/lib/can'

const glyph = (g: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 18 }}>{g}</Text>

/** Signed in: Home (the day), Work, Shoots, Alerts, Account. Push is asked for once the person is in. */
export default function AppTabs() {
  const { session } = useSession()
  // Leads is for whoever runs the studio; a team member's own leads are under Home.
  const runsStudio = can(session, 'crm')
  useAfterCallPrompt()
  useEffect(() => {
    void registerForPush().catch(() => undefined)
    return watchPushToken()
  }, [])
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.navy, headerTitleStyle: { fontWeight: '700' } }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: glyph('⌂') }} />
      <Tabs.Screen name="leads" options={{ title: 'Leads', tabBarIcon: glyph('☎'), href: runsStudio ? undefined : null }} />
      <Tabs.Screen name="work" options={{ title: 'My work', tabBarIcon: glyph('✎') }} />
      <Tabs.Screen name="shoots" options={{ title: 'My shoots', tabBarIcon: glyph('◉') }} />
      <Tabs.Screen name="alerts" options={{ title: 'Alerts', tabBarIcon: glyph('🔔') }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: glyph('☺') }} />
    </Tabs>
  )
}
