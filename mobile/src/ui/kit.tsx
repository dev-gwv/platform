import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native'
import { colors } from './theme'

/**
 * The few building blocks every screen uses. Every control looks like a
 * control (CLAUDE.md): a visible border or fill, never white on near-white.
 */
export function Button({ label, onPress, tone = 'navy', busy, disabled }: { label: string; onPress: () => void; tone?: 'navy' | 'teal' | 'outline' | 'danger'; busy?: boolean; disabled?: boolean }) {
  const filled = tone !== 'outline'
  const bg = tone === 'navy' ? colors.navy : tone === 'teal' ? colors.teal : tone === 'danger' ? colors.rose : colors.card
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [s.button, { backgroundColor: bg, borderColor: filled ? bg : colors.border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      {busy ? <ActivityIndicator color={filled ? '#fff' : colors.navy} /> : <Text style={[s.buttonText, { color: filled ? '#fff' : colors.navy }]}>{label}</Text>}
    </Pressable>
  )
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, style, ...rest } = props
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} style={[s.input, style]} {...rest} />
    </View>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={s.card}>{children}</View>
}

export function Wordmark({ size = 28 }: { size?: number }) {
  return (
    <Text style={{ fontSize: size, fontWeight: '800' }}>
      <Text style={{ color: colors.navy }}>Studio</Text>
      <Text style={{ color: colors.gold }}>AutoPilot</Text>
    </Text>
  )
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pad: { padding: 16, gap: 16 },
  button: { minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  input: { minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, paddingHorizontal: 14, fontSize: 16, color: colors.text },
  card: { backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 10 },
  h1: { fontSize: 24, fontWeight: '700', color: colors.text },
  h2: { fontSize: 17, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, color: colors.text },
  muted: { fontSize: 14, color: colors.muted },
  error: { fontSize: 14, color: colors.rose },
})
