import { useEffect, useRef } from 'react'
import { Stack, router } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as Notifications from 'expo-notifications'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '@/lib/query'
import { SessionProvider, useSession } from '@/lib/session'
import { pathOfResponse } from '@/lib/push'
import { startCrashReports, wrapRoot } from '@/lib/crash'

startCrashReports()


/**
 * The app's root: who is signed in decides which screens exist. Too old an
 * app sees only the update screen; signed out, only sign-in.
 */
function Root() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <StatusBar style="dark" />
        <Screens />
      </SessionProvider>
    </QueryClientProvider>
  )
}

function Screens() {
  const { status, update } = useSession()
  const signedIn = status === 'signedIn'

  // A tapped alert opens what the bell would open, as the website inside the app.
  const lastResponse = Notifications.useLastNotificationResponse()
  // Once per tap: the same response comes back on every render and after a
  // sign-out and sign-in, and must not open the last person's alert for the
  // next one (audit, 22 Dec).
  const handled = useRef<string | null>(null)
  useEffect(() => {
    const id = lastResponse?.notification.request.identifier ?? null
    if (!id || handled.current === id) return
    if (!signedIn) {
      // Tapped while signed out: it is not kept for whoever signs in next.
      if (status === 'signedOut') handled.current = id
      return
    }
    handled.current = id
    const path = pathOfResponse(lastResponse ?? null)
    if (path) router.push({ pathname: '/web', params: { next: path } })
  }, [lastResponse, signedIn, status])

  if (status === 'loading') return null
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={!!update}>
        <Stack.Screen name="update-required" />
      </Stack.Protected>
      <Stack.Protected guard={!update && signedIn}>
        <Stack.Screen name="(app)" />
        <Stack.Screen name="web" options={{ headerShown: true, title: '' }} />
        <Stack.Screen name="delete-account" options={{ headerShown: true, title: 'Delete my account' }} />
        <Stack.Screen name="hand-in" options={{ headerShown: true, title: 'Hand in work', presentation: 'modal' }} />
        <Stack.Screen name="decline" options={{ headerShown: true, title: "Can't make it", presentation: 'modal' }} />
        <Stack.Screen name="leave" options={{ headerShown: true, title: 'Leave' }} />
        <Stack.Screen name="payouts" options={{ headerShown: true, title: 'My payouts' }} />
        <Stack.Screen name="lead/[id]" options={{ headerShown: true, title: 'Lead' }} />
        <Stack.Screen name="after-call" options={{ headerShown: true, title: 'After the call', presentation: 'modal' }} />
        <Stack.Screen name="add-lead" options={{ headerShown: true, title: 'Add lead', presentation: 'modal' }} />
        <Stack.Screen name="payment" options={{ headerShown: true, title: 'Payment received', presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={!update && status === 'offline'}>
        <Stack.Screen name="offline" />
      </Stack.Protected>
      <Stack.Protected guard={!update && status === 'signedOut'}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
    </Stack>
  )
}

export default wrapRoot(Root)
