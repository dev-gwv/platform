import { Alert, Text, View } from 'react-native'
import { indiaTime } from '@/lib/day'
import { useCheckIn, useCheckOut, useMyAttendance } from '@/lib/me'
import { Button, Card, s } from './kit'
import { colors } from './theme'

/**
 * Today's attendance (0224): only while the studio has it switched on. Check
 * in sends where the phone is (and a selfie when the studio asks for one); the
 * server decides on time, late or too far, and says so in words.
 */
export function AttendanceCard() {
  const q = useMyAttendance()
  const checkIn = useCheckIn()
  const checkOut = useCheckOut()
  const a = q.data
  if (!a || !a.enabled || a.mode === 'off') return null
  const t = a.today
  const fail = (e: unknown) => Alert.alert('Not marked', e instanceof Error ? e.message : 'Please try again.')

  return (
    <Card>
      <Text style={s.h2}>Attendance</Text>
      {!t?.check_in_at ? (
        <>
          <Text style={s.body}>
            {a.day_start ? `Starts at ${a.day_start}` : 'Not checked in yet'}
            {a.place_name ? ` · at ${a.place_name}` : ''}.
          </Text>
          <Button
            label={a.selfie_required ? 'Check in with a selfie' : 'Check in'}
            tone="teal"
            busy={checkIn.isPending}
            onPress={() =>
              checkIn.mutate(
                { selfie: !!a.selfie_required },
                {
                  onSuccess: (r) =>
                    Alert.alert(
                      r.status === 'late' ? `Checked in, ${r.late_minutes} min late` : 'Checked in',
                      r.place_name ? `At ${r.place_name}${r.distance_m != null ? `, ${r.distance_m} m from its centre` : ''}.` : undefined,
                    ),
                  onError: fail,
                },
              )
            }
          />
        </>
      ) : !t.check_out_at ? (
        <>
          <Text style={s.body}>
            In at {indiaTime(t.check_in_at)}
            {t.status === 'late' ? <Text style={{ color: colors.amber }}> · {t.late_minutes} min late</Text> : null}
            {t.place_name ? ` · ${t.place_name}` : ''}
          </Text>
          <Button label="Check out" tone="outline" busy={checkOut.isPending} onPress={() => checkOut.mutate(undefined, { onError: fail })} />
        </>
      ) : (
        <View>
          <Text style={[s.body, { color: colors.green, fontWeight: '600' }]}>
            Done for today · {indiaTime(t.check_in_at)}–{indiaTime(t.check_out_at)}
          </Text>
        </View>
      )}
    </Card>
  )
}
