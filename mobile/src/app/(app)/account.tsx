import { Alert, Linking, ScrollView, Text } from 'react-native'
import { router } from 'expo-router'
import { useSession } from '@/lib/session'
import { APP_VERSION, SITE_URL } from '@/lib/config'
import { Button, Card, s } from '@/ui/kit'
import { useState } from 'react'

/** Who is signed in, the studio, sign out, and Delete my account (the stores require it in the app). */
export default function Account() {
  const { session, signOut, switchStudio } = useSession()
  const [switching, setSwitching] = useState<string | null>(null)
  const studio = session?.studios.find((x) => x.company_id === session.company_id)?.company_name
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <Card>
        <Text style={s.h2}>{session?.display_name ?? 'Signed in'}</Text>
        {session?.email ? <Text style={s.muted}>{session.email}</Text> : null}
        {studio ? <Text style={s.body}>{studio}</Text> : null}
      </Card>
      <Button label="My profile" tone="outline" onPress={() => router.push({ pathname: '/web', params: { next: '/profile', title: 'My profile' } })} />
      {/* Switching here moves the APP to that studio (new tokens, nothing of the
          old one kept). Doing it on the website only moved the website, and a
          payment or a lead typed in the app went to the old studio (audit, 22 Dec). */}
      {(session?.studios.length ?? 0) > 1 ? (
        <Card>
          <Text style={s.h2}>Switch studio</Text>
          {session!.studios
            .filter((x) => x.company_id !== session!.company_id)
            .map((x) => (
              <Button
                key={x.profile_id}
                label={x.company_name}
                tone="outline"
                busy={switching === x.profile_id}
                disabled={!!switching}
                onPress={() => {
                  setSwitching(x.profile_id)
                  switchStudio(x.profile_id)
                    .then(() => router.replace('/'))
                    .catch((e: unknown) => Alert.alert('Could not switch', e instanceof Error ? e.message : 'Please try again.'))
                    .finally(() => setSwitching(null))
                }}
              />
            ))}
        </Card>
      ) : null}
      <Button label="Help and support" tone="teal" onPress={() => router.push({ pathname: '/web', params: { next: '/help', title: 'Help' } })} />
      <Button
        label="Sign out"
        tone="outline"
        onPress={() =>
          Alert.alert('Sign out?', 'You can sign in again any time.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
          ])
        }
      />
      <Button label="Delete my account" tone="danger" onPress={() => router.push('/delete-account')} />
      <Text style={s.muted} onPress={() => void Linking.openURL(`${SITE_URL}/privacy-policy`)}>
        Privacy Policy · Version {APP_VERSION}
      </Text>
    </ScrollView>
  )
}
