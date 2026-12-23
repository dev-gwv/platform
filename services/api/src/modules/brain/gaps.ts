import type { BrainGap } from '@ipc/contracts'
import { todayInIndia } from '../../lib/dates'
import type { Caller } from './caller'
import { row, rows, type Row } from './tool-kit'

/**
 * Where the studio has a gap, worked out by us and not by an AI: the numbers
 * are the app's own, it costs nothing to look, and the same list opens the
 * brain's page and answers "what is wrong?".
 */
const LOW_MARGIN = 20
const HIGH_COST = 60
/** More open edits than this on one person, or any three late ones, is too much. */
const FULL_HANDS = 8
const SHOWN = 5

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const rupees = (n: number): string => `₹${Math.round(n).toLocaleString('en-IN')}`
const s = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export interface GapInput {
  today: string
  profit: Row[] | null
  tracking: Row[] | null
  board: Row[] | null
  people: Row[] | null
  workload: Row[] | null
  freeEditors: Row[] | null
  noInvoice: Row[] | null
  lateFollowUps: number | null
}

/** Pure, so every rule is tested without a database. */
export function gapsFrom(g: GapInput): BrainGap[] {
  const out: BrainGap[] = []
  const add = (kind: BrainGap['kind'], title: string, items: BrainGap['items'], ask: string) =>
    out.push({ kind, title, items: items.slice(0, SHOWN), more: Math.max(0, items.length - SHOWN), ask })
  const project = (p: Row, detail: string, key = 'project_id', name = 'project_name') => ({
    label: String(p[name] ?? 'A project'), detail, project_id: (p[key] as string | undefined) ?? null,
  })

  const live = (g.profit ?? []).filter((p) => p['project_status'] !== 'cancelled' && num(p['project_total_value']) > 0)
  const losing = live.filter((p) => num(p['expected_project_profit']) < 0).sort((a, b) => num(a['expected_project_profit']) - num(b['expected_project_profit']))
  if (losing.length) {
    add('losing', `${s(losing.length, 'project')} costing more than ${losing.length === 1 ? 'it earns' : 'they earn'}`,
      losing.map((p) => project(p, `${rupees(-num(p['expected_project_profit']))} loss`)), 'Which projects are making a loss, and what is each one spending on?')
  }
  const thin = live.filter((p) => num(p['expected_project_profit']) >= 0 && num(p['company_expense_total']) > 0 && num(p['expected_margin']) < LOW_MARGIN)
    .sort((a, b) => num(a['expected_margin']) - num(b['expected_margin']))
  if (thin.length) {
    add('low_margin', `${s(thin.length, 'project')} keeping less than ${LOW_MARGIN}%`,
      thin.map((p) => project(p, `${Math.round(num(p['expected_margin']))}% left after costs`)), 'Which projects have a thin profit, and what could I change?')
  }
  const said = new Set([...losing, ...thin])
  const costly = live.filter((p) => !said.has(p) && num(p['company_expense_total']) / num(p['project_total_value']) * 100 >= HIGH_COST)
  if (costly.length) {
    add('high_cost', `${s(costly.length, 'project')} spending over ${HIGH_COST}% of ${costly.length === 1 ? 'its' : 'their'} value`,
      costly.map((p) => project(p, `${rupees(num(p['company_expense_total']))} of ${rupees(num(p['project_total_value']))}`)), 'Which projects are taking a lot of cost?')
  }

  const owing = (g.tracking ?? []).filter((p) => num(p['overdue_amount']) > 0).sort((a, b) => num(b['overdue_amount']) - num(a['overdue_amount']))
  if (owing.length) {
    add('not_collected', `${rupees(owing.reduce((n, p) => n + num(p['overdue_amount']), 0))} past its due date`,
      owing.map((p) => project(p, rupees(num(p['overdue_amount'])), 'id', 'name')), 'Who owes us money and is late, and who should I call first?')
  }
  if (g.noInvoice?.length) {
    add('no_invoice', `${rupees(g.noInvoice.reduce((n, x) => n + num(x['amount']), 0))} of work with no invoice yet`,
      g.noInvoice.map((x) => project(x, rupees(num(x['amount'])))), 'Which work have we not invoiced yet?')
  }

  const open = (g.board ?? []).filter((d) => d['status'] !== 'completed' && d['status'] !== 'cancelled')
  const late = open.filter((d) => d['estimated_date'] && String(d['estimated_date']) < g.today)
  if (late.length) {
    add('late_work', `${s(late.length, 'delivery', 'deliveries')} past the due date`,
      late.map((d) => project(d, `${String(d['title'])} · ${d['assignee_name'] ? String(d['assignee_name']) : 'nobody on it'}`)), 'What is late, who is on it, and what should we do about it?')
  }
  const nobody = open.filter((d) => !d['assignee_id'])
  if (nobody.length) {
    add('unassigned_work', `${s(nobody.length, 'delivery', 'deliveries')} with nobody on ${nobody.length === 1 ? 'it' : 'them'}`,
      nobody.map((d) => project(d, String(d['title']))), 'Which work has nobody on it, and who is free to take it?')
  }

  const names = new Map((g.people ?? []).map((p) => [p['user_id'], String(p['name'] ?? '')]))
  const full = (g.workload ?? []).filter((w) => names.has(w['user_id']) && (num(w['open']) > FULL_HANDS || num(w['late']) >= 3))
  if (full.length) {
    add('overloaded', `${s(full.length, 'person', 'people')} with too much on ${full.length === 1 ? 'their' : 'their'} hands`,
      full.map((w) => ({ label: names.get(w['user_id'])!, detail: `${num(w['open'])} open, ${num(w['late'])} late`, project_id: null })), 'Who has too much work, and what could move to someone else?')
  }
  if (g.freeEditors?.length) {
    add('free_editors', `${s(g.freeEditors.length, 'editor')} with no work right now`,
      g.freeEditors.map((e) => ({ label: String(e['name'] ?? ''), detail: 'free', project_id: null })), 'Which editors are free, and what should I give them?')
  }

  const short = (g.tracking ?? []).filter((p) => num(p['shoots_short']) > 0)
  if (short.length) {
    add('short_crew', `${s(short.reduce((n, p) => n + num(p['shoots_short']), 0), 'shoot')} still short of crew`,
      short.map((p) => project(p, p['next_shoot_date'] ? `next on ${String(p['next_shoot_date'])}` : s(num(p['shoots_short']), 'shoot'), 'id', 'name')), 'Which shoots do not have their full crew yet?')
  }
  if (g.lateFollowUps) {
    add('late_follow_ups', `${s(g.lateFollowUps, 'lead follow-up')} late`, [], 'Which leads are waiting for a call, and who should I call first?')
  }
  return out
}

/** What this person may look at decides what is checked; `checked` says it, so "no gaps" is never a guess. */
export async function findGaps(c: Caller): Promise<{ gaps: BrainGap[]; checked: string[] }> {
  const today = todayInIndia()
  const from = new Date(Date.parse(today) - 365 * 86_400_000).toISOString().slice(0, 10)
  const money = c.seesMoney
  const none = Promise.resolve(null)
  const [profit, tracking, board, members, workload, insights, noInvoice, late] = await Promise.all([
    money ? c.get('/financials/profitability', { sort_by: 'gross_margin', sort_direction: 'asc', page_size: 200 }) : none,
    c.get('/projects/tracking', { open: 1 }),
    c.get('/projects/board'),
    c.get('/team/members'),
    c.get('/projects/deliverables/workload'),
    money ? c.get('/billing/money-overview/insights', { from, to: today }) : none,
    money ? c.get('/billing/money-overview/owed', { group: 'no_invoice' }) : none,
    c.get('/crm/activities/late'),
  ])
  const list = (r: Awaited<ReturnType<Caller['get']>> | null, key?: string): Row[] | null => (r?.ok ? rows(key ? row(r.data)[key] : r.data) : null)
  const gaps = gapsFrom({
    today,
    profit: list(profit, 'items'),
    tracking: list(tracking),
    board: list(board, 'items'),
    people: list(members),
    workload: list(workload),
    freeEditors: list(insights, 'free_editors'),
    noInvoice: list(noInvoice, 'items'),
    lateFollowUps: late.ok ? num(row(late.data)['late']) : null,
  })
  const checked = [
    ...(profit?.ok ? ['profit and costs'] : []),
    ...(noInvoice?.ok ? ['payments and invoices'] : []),
    ...(board.ok ? ['editing work'] : []),
    ...(tracking.ok ? ['shoots'] : []),
    ...(members.ok && workload.ok ? ['the team'] : []),
    ...(late.ok ? ['lead follow-ups'] : []),
  ]
  return { gaps, checked }
}
