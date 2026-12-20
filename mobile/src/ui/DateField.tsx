import { useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { s } from './kit'
import { colors } from './theme'

/**
 * A date picked on the phone's own calendar, kept as "2026-12-20" (the day the
 * person tapped, never shifted by time zones: noon on that day). Android opens
 * its date dialog; iPhone shows the calendar under the field. Amber dashed
 * while empty and needed, calm once picked (CLAUDE.md "Every control looks like a control").
 */
const toDate = (v: string | null) => {
  const m = v && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : new Date()
}
const toDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const words = (v: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(toDate(v))

export function DateField({
  label,
  value,
  onChange,
  minimum,
  required = false,
  placeholder = 'Pick a date',
}: {
  label: string
  value: string | null
  onChange: (day: string) => void
  minimum?: string
  required?: boolean
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const min = minimum ? toDate(minimum) : undefined

  function press() {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: toDate(value),
        mode: 'date',
        ...(min ? { minimumDate: min } : {}),
        onChange: (e, d) => {
          if (e.type === 'set' && d) onChange(toDay(d))
        },
      })
    } else setOpen((o) => !o)
  }

  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={press}
        style={[
          s.input,
          { justifyContent: 'center' },
          !value && required ? { borderColor: colors.amber, borderStyle: 'dashed' } : value ? { borderColor: colors.green } : null,
        ]}
      >
        <Text style={{ fontSize: 16, color: value ? colors.text : colors.muted }}>{value ? words(value) : placeholder}</Text>
      </Pressable>
      {open && Platform.OS === 'ios' ? (
        <DateTimePicker
          value={toDate(value)}
          mode="date"
          display="inline"
          {...(min ? { minimumDate: min } : {})}
          onChange={(_e, d) => {
            if (d) {
              onChange(toDay(d))
              setOpen(false)
            }
          }}
        />
      ) : null}
    </View>
  )
}
