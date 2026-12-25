import { describe, expect, it } from 'vitest'
import { resolveAccess } from '@ipc/permissions'
import type { Context } from 'hono'
import type { AppEnv } from '../../context'
import { mayMessage } from './routes-send'

/**
 * Who may write to a person from the studio's own number (0346, tightened
 * after the 25 Dec review). Row security on projects and clients is the whole
 * studio's, so this function is the only thing between a photographer and a
 * message to a client "from the studio".
 */
type Who = Parameters<typeof resolveAccess>[0]
const as = (who: Who, role = who.role) =>
  ({ get: () => ({ isOwner: who.isOwner, role, access: resolveAccess(who) }) }) as unknown as Pick<Context<AppEnv>, 'get'>
const staff = (profileKey: string, overrides: { permission_key: string; enabled: boolean }[] = []): Who =>
  ({ role: 'employee', isOwner: false, profileKey, overrides }) as Who

describe('who may send from the studio’s number', () => {
  it('lets the owner send anything', () => {
    const owner = as({ role: 'super_admin', isOwner: true })
    for (const kind of ['lead', 'invoice', 'project', 'test'] as const) expect(mayMessage(owner, kind)).toBe(true)
  })

  it('keeps a photographer from a project’s client, a lead and an invoice', () => {
    const photographer = as(staff('photographer'))
    // Every team member can VIEW projects; that must never be enough.
    expect(resolveAccess(staff('photographer')).hasAction('projects', 'view')).toBe(true)
    expect(mayMessage(photographer, 'project')).toBe(false)
    expect(mayMessage(photographer, 'lead')).toBe(false)
    expect(mayMessage(photographer, 'invoice')).toBe(false)
    expect(mayMessage(photographer, 'test')).toBe(false)
  })

  it('lets whoever handles the money send the payment reminder they are shown', () => {
    const accounts = as(staff('finance_manager'))
    expect(mayMessage(accounts, 'project')).toBe(true)
    expect(mayMessage(accounts, 'invoice')).toBe(true)
    // Granted billing by the owner, whatever the title.
    expect(mayMessage(as(staff('photographer', [{ permission_key: 'billing', enabled: true }])), 'project')).toBe(true)
  })

  it('lets whoever runs projects write to their clients', () => {
    expect(mayMessage(as(staff('project_manager')), 'project')).toBe(true)
  })

  it('asks for the right to change leads, not only to see them', () => {
    expect(mayMessage(as(staff('crm_executive')), 'lead')).toBe(true)
    expect(mayMessage(as(staff('crm_executive')), 'project')).toBe(false)
    // CRM switched on for someone, with no rights in it: they see leads and cannot send as the studio.
    // CRM switched OFF for a profile that carries crm.edit: the action alone is not enough.
    const off = staff('crm_executive', [{ permission_key: 'crm', enabled: false }])
    expect(resolveAccess(off).hasAction('crm', 'edit')).toBe(true)
    expect(mayMessage(as(off), 'lead')).toBe(false)
    const viewer = staff('photographer', [{ permission_key: 'crm', enabled: true }])
    expect(resolveAccess(viewer).hasAction('crm', 'view')).toBe(true)
    expect(mayMessage(as(viewer), 'lead')).toBe(false)
  })

  it('keeps the test message to the owner and admins', () => {
    expect(mayMessage(as({ role: 'admin', isOwner: false } as Who), 'test')).toBe(true)
    expect(mayMessage(as({ role: 'manager', isOwner: false } as Who), 'test')).toBe(false)
  })
})
