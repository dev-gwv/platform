import type { SessionState } from '@ipc/contracts'

/**
 * What this person may do, from the session's permissions (the server's own
 * list: a module key, or "module.action"). The owner may do everything. The
 * server checks again; this only decides which buttons are worth showing, so
 * a manager without billing never meets a refusal on Save (audit, 22 Dec).
 */
export function can(session: SessionState | null, permission: string): boolean {
  if (!session) return false
  return session.is_owner || session.permissions.includes(permission)
}
