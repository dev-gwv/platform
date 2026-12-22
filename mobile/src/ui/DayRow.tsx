import { Alert, Linking, Text, View } from 'react-native'
import { router } from 'expo-router'
import type { DayItem } from '@/lib/day'
import { useAnswerSlot, useDailyDone, useReached, useStartEdit, useTaskStatus } from '@/lib/me'
import { Button, s } from './kit'
import { colors } from './theme'

/**
 * One line of the day with its one action (CLAUDE.md "A team member's Home is
 * their day"): Confirm a booking, I've reached, I've started, Hand in work,
 * Start / Done a task. Amber is the one next thing; red only for late.
 */
export function DayRow({ item, mapLink, projectId }: { item: DayItem; mapLink?: string | null; projectId?: string | null }) {
  const answer = useAnswerSlot()
  const reached = useReached()
  const start = useStartEdit()
  const task = useTaskStatus()
  const daily = useDailyDone()
  const fail = (e: unknown) => Alert.alert('That did not work', e instanceof Error ? e.message : 'Please try again.')

  return (
    <View style={[s.card, { borderLeftWidth: 4, borderLeftColor: item.late ? colors.rose : item.action ? colors.amber : colors.border }]}>
      <Text style={s.h2}>{item.title}</Text>
      {item.line ? <Text style={[s.muted, item.late && { color: colors.rose, fontWeight: '600' }]}>{item.line}</Text> : null}
      {mapLink ? (
        <Text style={{ color: colors.teal, fontWeight: '600' }} onPress={() => void Linking.openURL(mapLink)}>
          Open in Maps
        </Text>
      ) : null}
      {item.action === 'confirm' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button label="Confirm" tone="teal" busy={answer.isPending} onPress={() => answer.mutate({ id: item.id, response: 'confirmed' }, { onError: fail })} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Can't make it" tone="outline" onPress={() => router.push({ pathname: '/decline', params: { id: item.id, title: item.title } })} />
          </View>
        </View>
      ) : item.action === 'reached' ? (
        <Button label="I've reached" tone="teal" busy={reached.isPending} onPress={() => reached.mutate(item.id, { onError: fail })} />
      ) : item.action === 'started' ? (
        <Button label="I've started" tone="navy" busy={start.isPending} onPress={() => start.mutate(item.id, { onError: fail })} />
      ) : item.action === 'hand_in' ? (
        <Button
          label="Hand in work"
          tone="navy"
          onPress={() => router.push({ pathname: '/hand-in', params: { id: item.id, title: item.title, project: projectId ?? '' } })}
        />
      ) : item.action === 'start_task' ? (
        <Button label="Start" tone="outline" busy={task.isPending} onPress={() => task.mutate({ id: item.id, status: 'in_progress' }, { onError: fail })} />
      ) : item.action === 'review_task' ? (
        <Button label="Send for review" tone="teal" busy={task.isPending} onPress={() => task.mutate({ id: item.id, status: 'review' }, { onError: fail })} />
      ) : item.action === 'daily_done' ? (
        <Button label="Done" tone="teal" busy={daily.isPending} onPress={() => daily.mutate(item.id, { onError: fail })} />
      ) : null}
    </View>
  )
}
