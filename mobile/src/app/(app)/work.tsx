import { useMemo } from 'react'
import { RefreshControl, ScrollView, Text } from 'react-native'
import { dueWords, indiaDate, taskAction, type DayItem } from '@/lib/day'
import { useMyEdits, useMyTasks } from '@/lib/me'
import { DayRow } from '@/ui/DayRow'
import { s } from '@/ui/kit'

/**
 * My work on the phone: every open edit and task given to me, late first,
 * then by due date, each with its one action. What is done stays on the website.
 */
const DONE = new Set(['completed', 'cancelled'])

export default function Work() {
  const edits = useMyEdits()
  const tasks = useMyTasks()
  const today = indiaDate(Date.now())
  const items = useMemo(() => {
    const at = (d: string | null | undefined) => (d ? Date.parse(`${d.slice(0, 10)}T12:00:00+05:30`) : Number.MAX_SAFE_INTEGER)
    const late = (d: string | null | undefined) => !!d && d.slice(0, 10) < today
    const list: (DayItem & { projectId: string | null })[] = [
      ...(edits.data ?? [])
        .filter((e) => !e.done_at && !DONE.has(e.status))
        .map((e) => ({
          key: `edit:${e.id}`,
          kind: 'edit' as const,
          id: e.id,
          title: e.title,
          line: [e.changes_requested ? 'Sent back for changes' : e.status === 'review' ? 'Waiting for review' : null, e.project_name, dueWords(today, e.estimated_date)].filter(Boolean).join(' · '),
          late: late(e.estimated_date),
          at: at(e.estimated_date),
          action: e.status === 'review' && !e.changes_requested ? null : e.started_at || e.status === 'in_progress' || e.changes_requested ? ('hand_in' as const) : ('started' as const),
          projectId: e.project_id,
        })),
      ...(tasks.data ?? [])
        .filter((t) => !DONE.has(t.status))
        .map((t) => ({
          key: `task:${t.id}`,
          kind: 'task' as const,
          id: t.id,
          title: t.title,
          line: [t.status === 'review' ? 'Waiting for review' : t.status === 'blocked' ? 'Blocked' : null, t.project_name, dueWords(today, t.due_date)].filter(Boolean).join(' · '),
          late: late(t.due_date),
          at: at(t.due_date),
          action: taskAction(t),
          projectId: t.project_id,
        })),
    ]
    return list.sort((a, b) => Number(b.late) - Number(a.late) || a.at - b.at)
  }, [edits.data, tasks.data, today])

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={s.pad}
      refreshControl={
        <RefreshControl
          refreshing={edits.isRefetching || tasks.isRefetching}
          onRefresh={() => {
            void edits.refetch()
            void tasks.refetch()
          }}
        />
      }
    >
      <Text style={s.muted}>{edits.isLoading || tasks.isLoading ? 'Loading…' : items.length ? `${items.length} open` : 'Nothing open. Well done.'}</Text>
      {items.map((i) => (
        <DayRow key={i.key} item={i} projectId={i.projectId} />
      ))}
    </ScrollView>
  )
}
