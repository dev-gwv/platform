import { Linking, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSession } from '@/lib/session'
import { Button, Wordmark, s } from '@/ui/kit'

/** The API said this app is older than allowed (426): update to go on. */
export default function UpdateRequired() {
  const { update } = useSession()
  return (
    <SafeAreaView style={s.screen}>
      <View style={[s.pad, { flex: 1, justifyContent: 'center' }]}>
        <Wordmark />
        <Text style={s.h1}>Please update the app</Text>
        <Text style={s.body}>
          This version of Studio AutoPilot is too old{update?.minVersion ? ` (version ${update.minVersion} or newer is needed)` : ''}. Update it to keep going; nothing in your studio is lost.
        </Text>
        {update?.updateUrl ? <Button label="Update now" tone="teal" onPress={() => void Linking.openURL(update.updateUrl!)} /> : null}
      </View>
    </SafeAreaView>
  )
}
