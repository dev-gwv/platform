import type { stSyncResult, z } from '@ipc/contracts'
import { toast } from 'sonner'
import { ApiError } from '@/shared/api/client'
import { useConfirm } from '@/shared/ui/confirm'
import { useZoomSync, type ZoomSyncVars } from '../api'
import { moveAsk } from './attendance'
import type { Ask } from './settings/logic'

type SyncResult = z.infer<typeof stSyncResult>

export interface ZoomReadDeps {
  sync: (v: ZoomSyncVars) => Promise<SyncResult>
  confirm: (ask: Ask) => Promise<boolean>
  ok: (message: string) => void
  bad: (message: string) => void
}

/**
 * Read a mission's attendance from Zoom and say what came of it. When Zoom
 * shows the class ran at another time that day, the attendance is already
 * saved on its real time; moving the mission there is the admin's call, so it
 * is asked, and only a yes reads again with the move.
 */
export async function readFromZoom(d: ZoomReadDeps, m: { id: string; number: number }): Promise<void> {
  let first: SyncResult
  try {
    first = await d.sync({ id: m.id })
  } catch (e) {
    return d.bad(e instanceof ApiError ? e.message : 'Zoom could not be reached. Upload the Zoom file instead.')
  }
  if (!first.ok) return d.bad(first.message)
  if (!first.moved || !(await d.confirm(moveAsk(m.number, first.moved)))) return d.ok(first.message)
  // Whatever goes wrong now, the attendance itself is in: only the move is in question.
  const notMoved = `The attendance is in, but Mission ${m.number} could not be moved. Change its time on Missions.`
  try {
    const second = await d.sync({ id: m.id, move: true })
    return second.ok ? d.ok(second.message) : d.bad(notMoved)
  } catch {
    return d.bad(notMoved)
  }
}

/** "Get from Zoom" in the attendance dialog and "Get it now" on This week: one read, one way of asking. */
export function useZoomRead(): { read: (m: { id: string; number: number }) => void; busy: boolean } {
  const zoom = useZoomSync()
  const confirm = useConfirm()
  return {
    read: (m) => void readFromZoom({ sync: zoom.mutateAsync, confirm, ok: toast.success, bad: toast.error }, m),
    busy: zoom.isPending,
  }
}
