import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'
import { router } from 'expo-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { notification, z } from '@ipc/contracts'
import { api } from '@/lib/api'
import { Button, s } from '@/ui/kit'
import { colors } from '@/ui/theme'

/**
 * The bell, on the phone: the same alerts as the website, newest first. A tap
 * marks it read and opens what it is about (its deep link) as the website.
 */
const KEY = ['notifications']

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso))

export default function Alerts() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: KEY, queryFn: async () => z.array(notification).parse(await api.request('/notifications?limit=50')) })
  const read = useMutation({
    mutationFn: (id: string) => api.request(`/notifications/${id}/read`, { method: 'POST', body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  })
  const readAll = useMutation({
    mutationFn: () => api.request('/notifications/read-all', { method: 'POST', body: {} }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  })
  const unread = (q.data ?? []).filter((n) => !n.read_at).length

  return (
    <FlatList
      style={s.screen}
      contentContainerStyle={[s.pad, { paddingBottom: 32 }]}
      data={q.data ?? []}
      keyExtractor={(n) => n.id}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          <Text style={s.muted}>{q.isLoading ? 'Loading…' : unread ? `${unread} unread` : 'All read.'}</Text>
          {unread ? <Button label="Mark all read" tone="outline" onPress={() => readAll.mutate()} busy={readAll.isPending} /> : null}
          {q.isError ? <Text style={s.error}>{(q.error as Error).message}</Text> : null}
        </View>
      }
      ListEmptyComponent={q.isLoading ? undefined : <Text style={s.muted}>Nothing yet. New leads, work handed in and money received show here.</Text>}
      renderItem={({ item: n }) => (
        <Pressable
          onPress={() => {
            if (!n.read_at) read.mutate(n.id)
            const link = n.deep_link
            if (link && link.startsWith('/') && !link.startsWith('//')) router.push({ pathname: '/web', params: { next: link } })
          }}
          style={({ pressed }) => [
            s.card,
            { opacity: pressed ? 0.7 : 1, borderLeftWidth: 4, borderLeftColor: n.read_at ? colors.border : n.severity === 'critical' ? colors.rose : colors.amber },
          ]}
        >
          <Text style={[s.h2, { fontWeight: n.read_at ? '500' : '700' }]}>{n.title}</Text>
          {n.body ? <Text style={s.body}>{n.body}</Text> : null}
          <Text style={s.muted}>{when(n.created_at)}</Text>
        </Pressable>
      )}
    />
  )
}
