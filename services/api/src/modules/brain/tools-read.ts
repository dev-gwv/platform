import { todayInIndia } from '../../lib/dates'
import { day, fields, good, id, only, opt, pick, row, rows, text, type ReadTool, type Row } from './tool-kit'
import { findGaps } from './gaps'

/**
 * What the brain can look at. Each is one or two of the app's own reads, cut
 * down to what a question needs. Clients' phone numbers, emails and addresses
 * are left out of every one: the answer comes from an outside AI, and no
 * question about running the studio needs them.
 */
const PROJECT_MONEY = ['total_cost', 'received', 'outstanding', 'overdue_amount']

/** 1 April of the financial year `today` is in. */
export function yearStart(today: string): string {
  const y = Number(today.slice(0, 4))
  return Number(today.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`
}
const period = (a: Row) => {
  const today = todayInIndia()
  return { from: (a['from'] as string | undefined) ?? yearStart(today), to: (a['to'] as string | undefined) ?? today }
}
const PERIOD = { from: opt(day('First day; leave out for the start of this financial year (1 April)')), to: opt(day('Last day; leave out for today')) }

export const READ_TOOLS: readonly ReadTool[] = [
  {
    kind: 'read',
    name: 'find_gaps',
    step: 'gaps across the studio',
    description:
      "Everything in the studio that needs attention right now, already worked out: projects making a loss or a thin profit, projects eating a lot of cost, money not collected or not invoiced, late and unassigned work, overloaded and free editors, shoots short of crew, late lead follow-ups. Call this first for 'what is wrong', 'where are the gaps', 'what should I do today' or a general health check.",
    ...fields({}),
    run: async (c) => good(await findGaps(c)),
  },
  {
    kind: 'read',
    name: 'list_projects',
    step: 'the projects',
    description:
      'Projects with their client, status, next shoot and due date, how many deliverables are done, late or with nobody on them, tasks, shoots short of crew and (for people who see money) value, received and outstanding. Use it to find a project by name before asking for its details.',
    ...fields({
      search: opt(text('Part of the project or client name', 80)),
      show: opt(pick('open = still running (the default), all = also completed and cancelled', ['open', 'all'])),
    }),
    async run(c, a) {
      const r = await c.get('/projects/tracking', { open: a['show'] === 'all' ? undefined : 1 })
      if (!r.ok) return r
      const q = String(a['search'] ?? '').toLowerCase()
      const keys = [
        'id', 'name', 'client_name', 'status', 'next_shoot_date', 'next_due_date', 'deliverables_total', 'deliverables_done', 'deliverables_late',
        'tasks_overdue', 'shoots_total', 'shoots_done', 'shoots_short', 'pending_reviews', 'data_missing', 'invoices_overdue', 'last_activity_at',
        ...(c.seesMoney ? PROJECT_MONEY : []),
      ]
      const list = rows(r.data).filter((p) => !q || `${String(p['name'])} ${String(p['client_name'] ?? '')}`.toLowerCase().includes(q))
      return good({ total: list.length, projects: list.map((p) => only(p, keys)) })
    },
  },
  {
    kind: 'read',
    name: 'project_details',
    step: 'one project in full',
    description: 'One project in full: every deliverable with its editor, stage and due date, its shoots, and (for people who see money) payments and what the crew and expenses cost.',
    ...fields({ project_id: id('The project') }),
    async run(c, a) {
      const pid = String(a['project_id'])
      const [p, shoots, costs] = await Promise.all([
        c.get(`/projects/${pid}`),
        c.get('/shoots', { project_id: pid }),
        c.seesMoney ? c.get(`/projects/${pid}/costs`) : Promise.resolve(null),
      ])
      if (!p.ok) return p
      const d = row(p.data)
      return good({
        project: only(d, ['id', 'name', 'status', 'client_name', 'created_at', 'quotation_accepted_at', ...(c.seesMoney ? ['total_cost', 'outstanding'] : [])]),
        deliverables: rows(d['deliverables']).map((x) =>
          only(x, ['id', 'title', 'status', 'custom_status_code', 'estimated_date', 'delivered_at', 'assignee_name', 'assignee_id', 'internal_notes']),
        ),
        shoots: shoots.ok ? rows(shoots.data).map((x) => only(x, ['id', 'name', 'shoot_date', 'status', 'location', 'requirements'])) : 'not available to you',
        ...(c.seesMoney
          ? {
              payments: rows(d['payments']).map((x) => only(x, ['amount', 'paid_on', 'status', 'mode', 'invoice_number'])),
              costs: costs?.ok
                ? {
                    crew: rows(row(costs.data)['team']).map((x) => only(x, ['user_name', 'role', 'shoot_name', 'shoot_date', 'cost', 'paid'])),
                    expenses: rows(row(costs.data)['expenses']).map((x) => only(x, ['category', 'description', 'amount', 'expense_date'])),
                  }
                : 'not available to you',
            }
          : {}),
      })
    },
  },
  {
    kind: 'read',
    name: 'project_profit',
    step: 'profit by project',
    description:
      'Profit of each project: value, what was received, what it cost (crew and expenses), expected profit in rupees and as a percent of the value, and whether it is a loss, low margin, healthy or strong. Use it for "which project makes or loses money" and "which project costs the most".',
    ...fields({
      sort: opt(pick('Which projects come first', ['least_profit', 'most_profit', 'most_cost', 'most_outstanding', 'newest'])),
      search: opt(text('Part of the project or client name', 80)),
      booked_from: opt(day('Only projects booked on or after')),
      booked_to: opt(day('Only projects booked on or before')),
    }),
    async run(c, a) {
      const order: Record<string, [string, string]> = {
        least_profit: ['gross_margin', 'asc'],
        most_profit: ['gross_profit', 'desc'],
        most_cost: ['company_expense_total', 'desc'],
        most_outstanding: ['receivables', 'desc'],
        newest: ['created_at', 'desc'],
      }
      const [sort_by, sort_direction] = order[String(a['sort'] ?? 'least_profit')]!
      const r = await c.get('/financials/profitability', {
        sort_by, sort_direction, page_size: 60,
        search: a['search'] as string | undefined, date_from: a['booked_from'] as string | undefined, date_to: a['booked_to'] as string | undefined,
      })
      if (!r.ok) return r
      const d = row(r.data)
      return good({
        totals: d['summary'],
        projects_in_all: row(d['pagination'])['total_count'],
        projects: rows(d['items']).map((p) => ({
          ...only(p, ['project_id', 'project_name', 'client_name', 'project_status']),
          value: p['project_total_value'],
          received: p['paid_income'],
          to_collect: p['receivables'],
          cost: p['company_expense_total'],
          expected_profit: p['expected_project_profit'],
          expected_margin_percent: p['expected_margin'],
          verdict: p['profitability_status'],
        })),
      })
    },
  },
  {
    kind: 'read',
    name: 'money_overview',
    step: 'the money overview',
    description:
      'The studio\'s money for a period: booked, invoiced, received, spent (crew, expenses, salaries, overheads), profit, month by month, compared with the period before, top clients, which kinds of event and which lead sources bring money, best and losing projects, and how old the unpaid money is.',
    ...fields(PERIOD),
    async run(c, a) {
      const p = period(a)
      const [o, i] = await Promise.all([c.get('/billing/money-overview', p), c.get('/billing/money-overview/insights', p)])
      if (!o.ok) return o
      return good({ ...row(o.data), ...(i.ok ? { insights: i.data } : {}) })
    },
  },
  {
    kind: 'read',
    name: 'who_owes_us',
    step: 'who still owes money',
    description: 'Clients who still owe the studio: unpaid invoices by how late they are, and work that has not been invoiced yet.',
    ...fields({}),
    async run(c) {
      const groups = ['not_due', '1_15', '16_30', '31_60', '60_plus', 'no_invoice']
      const first = await c.get('/billing/money-overview', { from: yearStart(todayInIndia()), to: todayInIndia() })
      if (!first.ok) return first
      const ages = rows(row(row(first.data)['to_collect'])['ages']).map((x) => String(x['age']))
      const all = await Promise.all([...new Set([...(ages.length ? ages : groups), 'no_invoice'])].map(async (g) => [g, await c.get('/billing/money-overview/owed', { group: g })] as const))
      return good({
        totals: row(first.data)['to_collect'],
        ...Object.fromEntries(
          all.flatMap(([g, r]) =>
            r.ok ? [[g, rows(row(r.data)['items']).map((x) => only(x, ['project_id', 'project_name', 'client_name', 'invoice_number', 'amount', 'due_date', 'days_late']))]] : [],
          ),
        ),
      })
    },
  },
  {
    kind: 'read',
    name: 'crew_money',
    step: 'what the crew is owed',
    description: 'What the studio owes its crew: each person, how much is owed now for shoots already done, and how much is coming.',
    ...fields({}),
    async run(c) {
      const r = await c.get('/team-payouts/owed')
      if (!r.ok) return r
      const d = row(r.data)
      return good({ ...only(d, ['today', 'owed_now', 'upcoming', 'paid']), people: rows(d['people']).map((p) => only(p, ['user_id', 'user_name', 'owed', 'bookings'])) })
    },
  },
  {
    kind: 'read',
    name: 'team_workload',
    step: 'who is busy and who is free',
    description:
      'Everyone in the team: open and late deliverables on them, what is due this week, open tasks and whether they are on a shoot today. `free` means no open edit. Use it for "who is free", "which editor has no project", "who is overloaded" and to get a person\'s id before giving them work.',
    ...fields({}),
    async run(c) {
      const today = todayInIndia()
      const [m, w, b] = await Promise.all([c.get('/team/members'), c.get('/projects/deliverables/workload'), c.get('/projects/board')])
      if (!m.ok) return m
      const work = new Map(rows(w.ok ? w.data : []).map((x) => [x['user_id'], x]))
      const board = new Map(rows(b.ok ? row(b.data)['people'] : []).map((x) => [x['user_id'], x]))
      return good({
        today,
        // Not read is not the same as nothing on them: everybody would look free.
        ...(w.ok ? {} : { work_per_person: 'not available to you: do not say who is free or busy' }),
        people: rows(m.data).map((p) => {
          const x = work.get(p['user_id'])
          const y = board.get(p['user_id'])
          return {
            ...only(p, ['user_id', 'name', 'role', 'role_names', 'engagement_type']),
            ...(w.ok
              ? { open_deliverables: x?.['open'] ?? 0, late_deliverables: x?.['late'] ?? 0, due_in_7_days: x?.['due_week'] ?? 0, free: !x?.['open'] }
              : {}),
            ...(x?.['next_due'] ? { next_due: x['next_due'] } : {}),
            ...(y ? { open_tasks: y['open_tasks'], on_shoot_today: y['on_shoot_today'] } : {}),
          }
        }),
      })
    },
  },
  {
    kind: 'read',
    name: 'production_board',
    step: 'the editing work',
    description: 'Every open deliverable in the studio with its project, editor, stage and due date. Use it for late work, work with nobody on it, and to get a deliverable\'s id.',
    ...fields({
      show: opt(pick('Which ones', ['all', 'late', 'nobody_on_it', 'in_review'])),
      person_id: opt(id('Only what this person is on')),
    }),
    async run(c, a) {
      const r = await c.get('/projects/board')
      if (!r.ok) return r
      const d = row(r.data)
      const today = todayInIndia()
      const late = (x: Row) => !!x['estimated_date'] && String(x['estimated_date']) < today
      const list = rows(d['items'])
        .filter((x) => x['status'] !== 'completed')
        .filter((x) => (a['show'] === 'late' ? late(x) : a['show'] === 'nobody_on_it' ? !x['assignee_id'] : a['show'] === 'in_review' ? x['status'] === 'review' : true))
        .filter((x) => !a['person_id'] || x['assignee_id'] === a['person_id'])
      return good({
        today,
        counts: d['counts'],
        stages: rows(d['stages']).map((s) => only(s, ['code', 'label', 'stage'])),
        deliverables: list.map((x) => ({ ...only(x, ['id', 'title', 'project_id', 'project_name', 'client_name', 'status', 'custom_status_code', 'estimated_date', 'assignee_name', 'assignee_id']), late: late(x) })),
      })
    },
  },
  {
    kind: 'read',
    name: 'list_shoots',
    step: 'the shoot calendar',
    description: 'Shoots between two days, with their project, place and the crew each was planned to need. For shoots still short of crew use find_gaps or list_projects.',
    ...fields({ from: opt(day('First day; leave out for today')), to: opt(day('Last day; leave out for 30 days ahead')) }),
    async run(c, a) {
      const from = (a['from'] as string | undefined) ?? todayInIndia()
      const to = (a['to'] as string | undefined) ?? new Date(Date.parse(from) + 30 * 86_400_000).toISOString().slice(0, 10)
      const r = await c.get('/shoots', { from, to })
      if (!r.ok) return r
      const keys = ['id', 'name', 'project_id', 'project_name', 'client_name', 'shoot_date', 'start_at', 'status', 'location', 'requirements']
      return good({ from, to, shoots: rows(r.data).map((x) => only(x, keys)) })
    },
  },
  {
    kind: 'read',
    name: 'list_tasks',
    step: 'the tasks',
    description: 'Open tasks: title, who is on it, project, due date and priority.',
    ...fields({
      due: opt(pick('Which ones', ['overdue', 'today', 'all'])),
      person_id: opt(id('Only this person\'s')),
      search: opt(text('Words in the title', 80)),
    }),
    async run(c, a) {
      const r = await c.get('/tasks/open', { member: a['person_id'] as string | undefined, q: a['search'] as string | undefined, limit: 200 })
      if (!r.ok) return r
      const today = todayInIndia()
      const list = rows(row(r.data)['items']).filter((t) => {
        const d = t['due_date'] ? String(t['due_date']) : null
        return a['due'] === 'overdue' ? !!d && d < today : a['due'] === 'today' ? d === today : true
      })
      return good({ today, summary: row(r.data)['summary'], tasks: list.map((t) => only(t, ['id', 'title', 'status', 'priority', 'due_date', 'project_name', 'assignee_names', 'blocked_reason'])) })
    },
  },
  {
    kind: 'read',
    name: 'list_leads',
    step: 'the leads',
    description: 'Enquiries: name, stage, source, event and date, deal value, who has them, next follow-up and last contact. Never carries a phone number.',
    ...fields({
      search: opt(text('Part of the name', 80)),
      show: opt(pick('Which leads', ['all_open', 'overdue_follow_up', 'not_contacted', 'no_follow_up', 'hot', 'booked', 'lost'])),
    }),
    async run(c, a) {
      const show = String(a['show'] ?? 'all_open')
      const view = { overdue_follow_up: 'overdue', not_contacted: 'uncontacted', no_follow_up: 'no_follow_up', hot: 'hot' }[show]
      const outcome = show === 'booked' ? 'won' : show === 'lost' ? 'lost' : undefined
      const r = await c.get('/crm/leads/page', { q: a['search'] as string | undefined, view, outcome, limit: 60, order: 'newest' })
      if (!r.ok) return r
      const d = row(r.data)
      const keys = ['id', 'name', 'stage_name', 'status', 'source', 'quality', 'score', ...(c.seesMoney ? ['deal_value'] : []), 'event_type', 'event_date', 'city', 'assignee_name', 'follow_up_at', 'last_contacted_at', 'created_at', 'lost_reason', 'stuck_days']
      return good({ total: d['total'], leads: rows(d['items']).map((l) => only(l, keys)) })
    },
  },
  {
    kind: 'read',
    name: 'studio_reports',
    step: 'the reports',
    description: 'The studio\'s reports for a period: sales (enquiries, bookings, conversion, sources, reasons lost), delivery (on time or late) and team (shoots, deliveries, leave per person).',
    ...fields({ report: pick('Which report', ['sales', 'delivery', 'team']), ...PERIOD }),
    async run(c, a) {
      const r = await c.get(`/reports/${String(a['report'])}`, period(a))
      if (!r.ok || c.seesMoney) return r
      const { booking_value: _money, ...rest } = row(r.data)
      return good(rest)
    },
  },
]
