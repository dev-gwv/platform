import { useState } from 'react'
import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '@/lib/session'
import { Button, Wordmark, s } from '@/ui/kit'

/** Signed in, but the server could not be reached on start: say so and offer Retry. Never the sign-in screen. */
export default function Offline() {
  const { reload } = useSession()
  const [busy, setBusy] = useState(false)
  return (
    <SafeAreaView style={s.screen}>
      <View style={[s.pad, { flex: 1, justifyContent: 'center' }]}>
        <Wordmark />
        <Text style={s.h1}>Can't reach Studio AutoPilot</Text>
        <Text style={s.body}>Check your internet and try again. You are still signed in.</Text>
        <Button
          label="Try again"
          tone="teal"
          busy={busy}
          onPress={() => {
            setBusy(true)
            void reload().finally(() => setBusy(false))
          }}
        />
      </View>
    </SafeAreaView>
  )
}
