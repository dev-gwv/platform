import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ModuleKey } from '@ipc/permissions'
import { NAV, filterNav, navDestinations, type NavGroup, type NavLeaf } from './nav'
import { hubFor, MY_TIME, tabAllowed, TEAM_PAY, TEAM_TIME } from './hubs'

const access = (mods: ModuleKey[], writes: string[] = ['projects.edit']) =>
  ({
    hasModule: (m: ModuleKey) => mods.includes(m),
    hasAction: (m: ModuleKey, a: string) => (a === 'view' ? mods.includes(m) : writes.includes(`${m}.${a}`)),
  }) as unknown as Parameters<typeof filterNav>[2]

const ALL: ModuleKey[] = [
  'team_directory',
  'team_work_preview',
  'attendance',
  'team_salaries',
  'team_payouts',
  'team_roles',
  'team_terms',
]

const team = (mods: ModuleKey[]) =>
  (filterNav(NAV, 'admin', access(mods), false).find((e) => e.kind === 'group' && e.label === 'Team') as
    | NavGroup
    | undefined)

describe('the Team menu', () => {
  it('is four hubs, not nine links', () => {
    expect(team(ALL)?.children.map((c) => c.label)).toEqual(['People', 'Attendance & leave', 'Pay', 'Roles & terms'])
  })

  it('links a hub to the first page this person can open, and hides it when none', () => {
    const pay = team(['team_payouts'])?.children.find((c) => c.label === 'Pay')
    expect(pay?.to).toBe('/team-payouts')
    expect(pay?.hub?.map((t) => t.to)).toEqual(['/team-payouts'])
    expect(team(['attendance'])?.children.map((c) => c.label)).toEqual(['Attendance & leave'])
  })

  it('still lets search find every page by its own name', () => {
    const labels = navDestinations('admin', access(ALL), false).map((l) => l.label)
    for (const l of ['Directory', 'Performance', 'Leave & holidays', 'Payroll', 'Team payouts', 'Team terms'])
      expect(labels).toContain(l)
  })

  it('draws a tab row only on the exact pages of a hub', () => {
    expect(hubFor('/payroll')).toBe(TEAM_PAY)
    expect(hubFor('/team-payouts/')).toBe(TEAM_PAY)
    expect(hubFor('/employees/abc')).toBeNull()
    expect(hubFor('/settings/roles')).toBeNull()
  })
})

describe('the staff menu', () => {
  const labels = (entries: ReturnType<typeof filterNav>) =>
    entries.flatMap((e) => (e.kind === 'leaf' ? [e.label] : e.children.map((c) => c.label)))

  it('is their own day and their own work, never the studio\'s', () => {
    const staff = labels(filterNav(NAV, 'employee', access(['dashboard', 'projects', 'personal_expenses'], []), false))
    // My leads (0282): the leads given to them, without the CRM.
    expect(staff.slice(0, 7)).toEqual(['Home', 'My Work', 'My Shoots', 'Attendance & leave', 'My leads', 'My payouts', 'My performance'])
    // My Tasks folded into My work: the same tasks, one place.
    for (const hidden of ['My Tasks', 'Projects', 'Post-Production', 'Shoots', 'Data & Backup', 'Money', 'Activity'])
      expect(staff).not.toContain(hidden)
  })

  it('keeps the studio\'s work for those who run projects', () => {
    const admin = labels(filterNav(NAV, 'admin', access(['dashboard', 'projects']), false))
    expect(admin).toContain('Home')
    expect(admin).toContain('Projects')
    expect(admin).toContain('Shoots')
    expect(admin).toContain('Post-Production')
  })

  it('puts a person\'s attendance and leave under one tab row', () => {
    const staffCan = (m: ModuleKey) => m === 'dashboard'
    expect(hubFor('/leave', staffCan)).toBe(MY_TIME)
    expect(hubFor('/attendance/my', staffCan)).toBe(MY_TIME)
    expect(hubFor('/leave', (m) => m === 'attendance' || m === 'dashboard')).toBe(TEAM_TIME)
  })
})

describe('the studio menu', () => {
  it('is fourteen lines, one for each thing', () => {
    const every = [
      ...ALL, 'dashboard', 'crm', 'clients', 'projects', 'tasks', 'billing', 'company_expenses', 'financials',
      'reports', 'settings',
    ] as ModuleKey[]
    const lines = filterNav(NAV, 'admin', access(every), false).map((e) => e.label)
    expect(lines).toEqual([
      'Home', 'Leads', 'Clients', 'Projects', 'Shoots', 'Post-Production', 'Photo sharing', 'Tasks', 'Data & Backup', 'Money',
      'Team', 'Reports', 'AI', 'Settings',
    ])
    // Owner, 11 Nov: the Photo sharing app is its own line, right under Post-Production.
    const photos = filterNav(NAV, 'admin', access(every), false).find((e) => e.label === 'Photo sharing') as NavLeaf
    expect(photos.to).toBe('/galleries')
  })

  it('gives the owner a Plan & billing line just above Settings', () => {
    const every = ['dashboard', 'crm', 'settings', 'settings_subscription'] as ModuleKey[]
    const lines = filterNav(NAV, 'admin', access(every), false).map((e) => e.label)
    expect(lines.slice(-2)).toEqual(['Plan & billing', 'Settings'])
    const plan = filterNav(NAV, 'admin', access(every), false).find((e) => e.label === 'Plan & billing') as NavLeaf
    expect(plan.to).toBe('/settings/subscription')
    expect(plan.hub?.map((t) => t.to)).toEqual(['/settings/subscription', '/settings/refer-a-studio'])
    // Only one line lights on the plan page.
    const settings = filterNav(NAV, 'admin', access(every), false).find((e) => e.label === 'Settings') as NavLeaf
    expect(settings.hub?.some((t) => t.to === '/settings/subscription')).toBe(false)
  })

  it('opens Money on its Overview (owner, 21 Dec), and Projects with its Needs attention tab', () => {
    expect(hubFor('/billing/invoices')?.map((t) => t.label)).toEqual(['Overview', 'Payments', 'Invoices', 'Expenses', 'Crew payouts', 'Profit & Loss'])
    const withBilling = filterNav(NAV, 'admin', access(['billing']), false).find((e) => e.label === 'Money') as NavLeaf
    expect(withBilling.to).toBe('/money')
    expect(hubFor('/project-tracking')?.map((t) => t.to)).toEqual(['/projects', '/project-tracking'])
    const money = filterNav(NAV, 'admin', access(['company_expenses']), false).find((e) => e.label === 'Money') as NavLeaf
    expect(money.to).toBe('/company-expenses')
  })

  it('shows the Photo sharing app only to people who can edit projects, as its API asks', () => {
    const photos = (writes: string[]) =>
      filterNav(NAV, 'admin', access(['projects', 'billing'], writes), false).find((e) => e.label === 'Photo sharing') as NavLeaf | undefined
    expect(photos(['projects.edit'])?.hub?.map((t) => t.to)).toEqual(['/galleries', '/galleries/app'])
    expect(photos([])).toBeUndefined()
    expect(hubFor('/galleries/app')?.map((t) => t.label)).toEqual(['Galleries', 'Studio app'])
    const viewer = (m: ModuleKey, a: string) => m === 'projects' && a === 'view'
    expect(hubFor('/projects', viewer)?.filter((t) => tabAllowed(t, viewer)).map((t) => t.to)).toEqual(['/projects', '/project-tracking'])
  })
})

describe('money icons', () => {
  it('never use a dollar sign', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f)
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : []
      })
    const root = join(__dirname, '..', '..')
    const hits = walk(root).filter((p) => !p.endsWith('hubs.test.ts') && /\bDollarSign\b/.test(readFileSync(p, 'utf8')))
    expect(hits).toEqual([])
  })
})

describe('the Settings entry', () => {
  const settings = (mods: ModuleKey[]) =>
    filterNav(NAV, 'admin', access(mods), false).find(
      (e): e is NavLeaf => e.kind === 'leaf' && e.label === 'Settings',
    )

  it('still needs the settings permission, whatever else is open', () => {
    expect(settings(['projects', 'billing'])).toBeUndefined()
    expect(settings(['settings'])?.to).toBe('/settings/company')
  })

  it('does not also claim the pages the Team menu lights', () => {
    const s = settings(['settings', 'team_roles', 'team_terms'])
    expect(s?.hub?.some((t) => t.to === '/settings/roles')).toBe(false)
  })
})
