import type { DesignDoc, ProjectDetail, ProjectListItem, SessionState } from '@ipc/contracts'
import { waLink } from '@ipc/domain'
import type { Client } from '@ipc/contracts'
import { deriveStage } from '@/features/data/stage'

/**
 * DEV-ONLY UI preview mode. Enabled with VITE_MOCK=1. Supplies a fake session
 * and canned API responses so the whole authed UI is viewable without a live
 * Supabase/DB. Loaded only through import() behind MOCK_ENABLED (./mock-flag),
 * so production builds never carry it.
 */
import { NOT_MOCKED } from './mock-flag'
import { todayInIndia } from '@/shared/ui/days-left'
import { fillDesign } from '@/features/designer/fill'


/**
 * DEV knob for previewing the dashboard's setup card, which only
 * shows while a studio is still being set up. Append `?setup=fresh` for a brand
 * new studio (0 of 3) or `?setup=partial` for one on its last step. Without it the
 * fixtures are full, so the card is correctly hidden.
 */
type SetupStage = 'fresh' | 'partial' | 'full'

function setupStage(): SetupStage {
  const v = new URLSearchParams(globalThis.location?.search ?? '').get('setup')
  return v === 'fresh' || v === 'partial' ? v : 'full'
}

/** Empty a fixture when the requested stage has not reached it yet. */
function atStage<T>(rows: T[], presentFrom: 'partial' | 'full'): T[] {
  const stage = setupStage()
  if (stage === 'full') return rows
  return stage === 'partial' && presentFrom === 'partial' ? rows : []
}

/** Deterministic uuid from a short seed so fixtures satisfy uuid contracts. */
const uid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`

const CLIENT = { sharma: uid(0xc1), verma: uid(0xc2), nova: uid(0xc3) }
const PROJ = { p1: uid(0x91), p2: uid(0x92), p3: uid(0x93), p4: uid(0x94) }

export const mockSession: SessionState = {
  user_id: uid(1),
  company_id: uid(0xaa),
  role: 'super_admin',
  is_owner: true,
  is_platform_admin: true,
  display_name: 'Demo Owner',
  email: 'owner@demostudio.in',
  plan_gate: 'active',
  plan_expiry: '2027-01-01T00:00:00Z',
  permissions: [],
  // `?setup=fresh|partial` previews a studio still being set up.
  setup_done: setupStage() === 'full',
  setup_step: setupStage() === 'fresh' ? 1 : setupStage() === 'partial' ? 3 : null,
  email_verified: true,
  // Two studios, so the switcher in the account menu shows in a preview.
  studios: [
    { profile_id: uid(1), company_id: uid(0xaa), company_name: 'Demo Studio', role: 'super_admin', is_owner: true },
    { profile_id: uid(0xf1), company_id: uid(0xab), company_name: 'Lensworks Weddings', role: 'employee', is_owner: false },
  ],
}

/** Directory rows carry a lot of nullable columns; only name the ones that vary. */
function member(
  user_id: string,
  name: string,
  email: string | null,
  role: string,
  over: Partial<{
    phone: string | null
    alternate_phone: string | null
    status: string
    engagement_type: string | null
    login_enabled: boolean
    salary: number | null
    address: string | null
    created_at: string
    role_ids: string[]
    role_names: string[]
    payout_type: 'salary' | 'per_shoot' | 'per_day' | 'per_project' | 'custom' | null
    commission_pct: number | null
    commission_basis: 'revenue' | 'payment' | 'profit' | 'manual' | null
    stipend_amount: number | null
    pay_effective_from: string | null
    pay_effective_to: string | null
    compensation_notes: string | null
    payment_type: string | null
    pay_components: ('monthly_salary' | 'freelancer_rate' | 'commission' | 'stipend')[]
    payment_status: 'active' | 'paused' | 'ended'
  }> = {},
) {
  return {
    user_id,
    name,
    email,
    role,
    phone: null,
    alternate_phone: null,
    status: 'active',
    engagement_type: null,
    login_enabled: true,
    salary: null,
    address: null,
    created_at: '2026-05-01T10:00:00Z',
    role_ids: [],
    role_names: [],
    payout_type: null,
    commission_pct: null,
    commission_basis: null,
    stipend_amount: null,
    pay_effective_from: null,
    pay_effective_to: null,
    compensation_notes: null,
    payment_type: null,
    pay_components: [],
    payment_status: 'active' as const,
    ...over,
  }
}

const clients: Client[] = [
  fakeClient(CLIENT.sharma, 'Sharma Family', '9876543210'),
  fakeClient(CLIENT.verma, 'Verma Weddings', '9812345678'),
  fakeClient(CLIENT.nova, 'Nova Events', '9900112233'),
]

const projects: ProjectListItem[] = [
  fakeProject(PROJ.p1, 'Sharma Wedding', 'active', 'Sharma Family', 185000, 227000),
  fakeProject(PROJ.p2, 'Verma Reception', 'on_hold', 'Verma Weddings', 90000, 90000),
  fakeProject(PROJ.p3, 'Nova Product Shoot', 'completed', 'Nova Events', 60000, 72000),
  fakeProject(PROJ.p4, 'Kapoor Pre-Wedding', 'active', 'Sharma Family', 45000, 45000),
]

const projectDetail: ProjectDetail = {
  id: PROJ.p1,
  name: 'Sharma Wedding',
  status: 'active',
  client_id: CLIENT.sharma,
  client_name: 'Sharma Family',
  client_phone: '9876543210',
  client_email: 'client@example.test',
  client_address: '12 Turner Road, Bandra West, Mumbai',
  package_cost: 185000,
  additional_deliverables_cost: 42000,
  total_cost: 227000,
  show_quotation: true,
  created_at: '2026-06-01T10:00:00Z',
  quotation_terms: null,
  quotation_display_prefs: {},
  quotation_accepted_at: null,
  quotation_accepted_by: null,
  quotation_issued_at: null,
  deliverables: [
    delv(uid(0xd1), 'Wedding album (40 sheets)', 'client', true, 30000, [], { due: 40 }),
    delv(uid(0xd2), 'Highlight film', 'client', true, 12000, [{ id: uid(0x61), name: 'Engagement shoot' }], {
      status: 'review',
      code: 'with_manager',
      due: -2,
      editor: [uid(0xe3), 'Sana Khan'],
      shoot: [uid(0x61), 'Engagement shoot'],
      link: 'https://drive.google.com/demo-highlight',
      notes: 3,
      voice: 1,
      activity: { daysAgo: 1, by: 'Sana Khan', kind: 'voice', body: null },
    }),
    delv(uid(0xd3), 'Raw footage archive', 'internal', false, 0, [], { status: 'completed', delivered: -1 }),
    delv(uid(0xd4), 'Edited Photos', 'client', false, 0, [], {
      status: 'in_progress',
      due: -3,
      editor: [uid(1), 'Demo Owner'],
      shoot: [uid(0x62), 'Wedding day'],
      notes: 1,
      code: 'changes_requested',
      activity: { daysAgo: 2, by: 'Demo Owner', kind: 'event', body: 'sent_back:x' },
    }),
    delv(uid(0xd5), 'Data Sorting', 'internal', false, 0, [], { shoot: [uid(0x62), 'Wedding day'], due: 5 }),
  ],
  payments: [
    { id: uid(0xf1), amount: 100000, paid_on: '2026-06-02', mode: 'upi', reference: 'TXN9931', status: null, description: null, is_gst: false, gst_number: null, invoice_id: null, invoice_number: null },
    { id: uid(0xf2), amount: 50000, paid_on: '2026-07-15', mode: 'bank', reference: 'NEFT5521', status: null, description: null, is_gst: false, gst_number: null, invoice_id: null, invoice_number: null },
    { id: uid(0xf3), amount: 40000, paid_on: '2026-10-01', mode: 'UPI', reference: null, status: 'pending', description: 'Before the wedding', is_gst: false, gst_number: null, invoice_id: null, invoice_number: null },
  ],
}

const boardTasks = [
  boardTask(uid(0x1a), 'Cull & select — Sharma', 'to_do', 'high', 'Sharma Wedding', 0, {
    due_date: '2026-08-28',
    description: 'First pass, then hand to the editor.',
  }),
  boardTask(uid(0x1b), 'Colour grade film', 'to_do', 'urgent', 'Sharma Wedding', 1, {
    due_date: '2026-09-01',
    assignee_names: [],
  }),
  boardTask(uid(0x1c), 'Album layout', 'in_progress', 'medium', 'Sharma Wedding', 0),
  boardTask(uid(0x1d), 'Edit teaser', 'in_progress', 'high', 'Verma Reception', 1),
  boardTask(uid(0x1e), 'Client review call', 'completed', 'low', 'Nova Product Shoot', 0),
  boardTask(uid(0x1f), 'Retouch product set', 'completed', 'medium', 'Nova Product Shoot', 1),
]

/** Canned response for a path, or NOT_MOCKED to fall through to the network. */
/**
 * Theme is the one fixture that must REMEMBER a write: the picker saves, then
 * refetches, so a hard-coded reply would snap the selection back and make the
 * palette impossible to try in preview mode.
 */
/** Mirrors the theme fixture: a write here has to survive the refetch. */
const profileFx = {
  name: 'Demo Owner',
  email: 'owner@demostudio.in',
  phone: '9800000000',
  role: 'super_admin',
  status: 'active',
  avatar_url: null,
  completeness: { percent: 75, missing: ['date_of_birth', 'pan'] as ('date_of_birth' | 'pan')[] },
}

/** Help (0236): what the panel and /help show. */
/** Platform -> Support calls (0280). */
const supportCallsFx = {
  settings: {
    official_on: false,
    bot_on: true,
    team_numbers: ['919876500001'],
    group_jid: '120363025555555555@g.us' as string | null,
    group_name: 'Studio AutoPilot Support' as string | null,
    hourly_cap: 20,
    daily_cap: 100,
    daily_summary: true,
    tpl_booked: 'support_call_booked',
    tpl_reminder: 'support_call_reminder',
    tpl_cancelled: 'support_call_cancelled',
    tpl_team: 'support_call_team',
  },
  ready: { official_api: true, bot_secret: true },
  calendars: [
    { slot: 1, name: 'Harsh' as string | null, booking_url: 'https://calendar.app.google/harsh-support' as string | null, address: 'calendar.google.com/…/basic.ics' as string | null, checked_at: '2026-10-29T06:00:00Z' as string | null, error: null as string | null, upcoming: 2 },
    { slot: 2, name: 'Abdullah' as string | null, booking_url: 'https://calendar.app.google/abdullah-support' as string | null, address: null as string | null, checked_at: null as string | null, error: null as string | null, upcoming: 0 },
  ],
  bot: { state: 'open', qr: null, me: '919000012345', sent_last_hour: 1, sent_today: 3 },
  bookings: [
    { id: 'b1', status: 'booked', starts_at: '2026-10-27T09:30:00Z', name: 'Asha Rao', studio_name: 'Mehta Studio', whatsapp_ok: true, has_phone: true },
    { id: 'b2', status: 'cancelled', starts_at: '2026-10-26T06:00:00Z', name: 'Rohit', studio_name: 'Lens & Light', whatsapp_ok: false, has_phone: true },
  ],
  messages: [
    { id: 'm1', channel: 'group', audience: 'group', to: null, what: 'Group post · Asha Rao', status: 'sent', last_error: null, send_after: '2026-10-24T10:00:00Z', sent_at: '2026-10-24T10:00:05Z' },
    { id: 'm2', channel: 'official', audience: 'booker', to: '••••3210', what: 'support_call_reminder · Asha Rao', status: 'queued', last_error: null, send_after: '2026-10-27T08:30:00Z', sent_at: null },
    { id: 'm3', channel: 'official', audience: 'booker', to: '••••3210', what: 'support_call_booked · Asha Rao', status: 'skipped', last_error: 'Official messages are off.', send_after: '2026-10-24T10:00:00Z', sent_at: null },
  ],
}

const helpFx = {
  support_whatsapp: '919876543210' as string | null,
  support_call_url: 'https://calendar.app.google/harsh-support' as string | null,
  support_calls: [
    { name: 'Harsh', url: 'https://calendar.app.google/harsh-support' },
    { name: 'Abdullah', url: 'https://calendar.app.google/abdullah-support' },
  ],
  support_email: 'help@studioautopilot.in' as string | null,
  faqs: [
    { id: '00000000-0000-4000-8000-0000000004e0', question: 'Can Studio AutoPilot see my clients and prices?', answer: 'No. Your clients, prices and payments belong to your studio alone.', sort_order: 10 },
  ] as { id: string; question: string; answer: string; sort_order: number }[],
  videos: [] as { page_key: string; title: string; url: string }[],
}

const themeState = { preset_key: 'ipc_classic', font_key: null as string | null, color_scheme: 'light' }

/** A month's payroll, approved, one person already paid; plus shoot payouts owed. */
const payLine = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  id: uid(0x7b00 + n),
  user_id: uid(0xe0 + n),
  name,
  base_amount: 30000,
  working_days: 25,
  period_start: '2026-09-01',
  period_end: '2026-09-30',
  payable_days: 25,
  prorated_base: 30000,
  days_present: 22,
  unpaid_leave_days: 0,
  absent_days: 0,
  late_marks: 0,
  deduction: 0,
  additions: 0,
  additions_note: null,
  other_deductions: 0,
  other_deductions_note: null,
  net_pay: 30000,
  paid_amount: 0,
  paid_at: null,
  payment_mode: null,
  payment_reference: null,
  ...over,
})
const payrollMonthFx = {
  run: {
    id: uid(0x7a01),
    pay_year: 2026,
    pay_month: 9,
    status: 'approved',
    total_base: 63520,
    total_deductions: 4200,
    total_additions: 2000,
    total_net: 61320,
    total_paid: 11520,
    people: 3,
    generated_at: '2026-09-30T10:00:00Z',
    approved_at: '2026-09-30T11:00:00Z',
    approved_by_name: 'Demo Owner',
    paid_at: null,
  },
  lines: [
    payLine(1, 'Rahul Sharma', { days_present: 21, unpaid_leave_days: 2.5, absent_days: 1, late_marks: 2, deduction: 4200, net_pay: 25800 }),
    payLine(2, 'Sneha Iyer', { base_amount: 22000, prorated_base: 22000, additions: 2000, additions_note: 'Wedding season bonus', net_pay: 24000 }),
    // Joined on 12 Sep: paid for 16 of 25 working days.
    payLine(3, 'Arjun Mehta', {
      base_amount: 18000, period_start: '2026-09-12', payable_days: 16, prorated_base: 11520, days_present: 16, net_pay: 11520,
      other_deductions: 0, paid_amount: 11520, paid_at: '2026-09-30T12:00:00Z', payment_mode: 'UPI',
    }),
  ],
  freelancers: [
    { user_id: uid(0xe9), name: 'Vikram (drone)', shoots: 2, owed: 16000, paid: 6000, due: 10000 },
  ],
  can_edit: true,
}

/**
 * Canned response for a path, or NOT_MOCKED to fall through to the network.
 * The paths the app asks for carry query strings (`/allocation?from=…`), so
 * the newer fixtures below match on the path before `?`, and an older exact
 * match is tried again without the query before giving up.
 */
export function mockResponse(path: string, method: string, body?: unknown): unknown {
  const [base = path, query = ''] = path.split('?')
  const extra = extraMock(base, new URLSearchParams(query), method, body)
  if (extra !== NOT_MOCKED) return extra
  const hit = baseMock(path, method, body)
  if (hit !== NOT_MOCKED || base === path) return hit
  return baseMock(base, method, body)
}

function baseMock(path: string, method: string, body?: unknown): unknown {
  if (method === 'GET' && path === '/auth/session') return mockSession
  // Quotation Designer (0295).
  if (path.startsWith('/designs') || path.startsWith('/public/designs/')) return designMock(path, method, body)
  // Referral cards (0298).
  if (path.startsWith('/referrals') || path.startsWith('/public/referrals')) {
    const camp = {
      id: '02980000-0000-4000-8000-000000000001', company_id: '00000000-0000-4000-8000-000000000001',
      name: 'Akshay & Riya Wedding referrals', slug: 'akshay-riya-wedding-a1b2c3', description: null,
      reward_type: 'fixed', reward_value: 5000, reward_description: null, reward_title: '₹5,000 cashback',
      project_id: null, project_name: 'Akshay & Riya Wedding', client_id: null, client_name: 'Akshay & Riya',
      view_token: 'ab12cd34ef56ab78', friend_reward_type: 'fixed', friend_reward_value: 10000,
      friend_reward_title: '₹10,000 off your wedding photography', valid_until: '2027-05-31', views: 4,
      status: 'active', created_at: '2026-11-01T10:00:00Z',
    }
    if (path === '/referrals/campaigns/for-project') return camp
    if (path === '/referrals/campaigns')
      return { campaigns: [camp], summary: { total_campaigns: 1, active_campaigns: 1, total_submissions: 2, converted_submissions: 1, total_rewards: 0 } }
    if (path === '/referrals/settings')
      return method === 'PUT' && body ? body : { is_on: true, reward_type: 'fixed', reward_value: 5000, reward_title: '₹5,000 cashback', friend_reward_type: 'fixed', friend_reward_value: 10000, friend_reward_title: '₹10,000 off your wedding photography', valid_days: 180, card_look: 'ivory' }
    if (path.startsWith('/referrals/offer/'))
      return { referrer: 'Akshay & Riya', friend_reward_type: 'fixed', friend_reward_value: 10000, friend_reward_title: '₹10,000 off your wedding photography' }
    if (path.startsWith('/referrals/submissions')) return { items: [], next_cursor: null }
    if (path.startsWith('/public/referrals/campaign/') && !path.includes('/referrals?'))
      return {
        campaign_id: camp.id, name: camp.name, description: null, reward_type: 'fixed', reward_value: 5000,
        reward_description: null, studio_name: 'Cine World Weddings', logo_url: null, referring_client_name: 'Akshay & Riya',
        reward_title: null, friend_reward_type: 'fixed', friend_reward_value: 10000,
        friend_reward_title: '₹10,000 off your wedding photography', valid_until: '2027-05-31', card_look: 'ivory',
      }
    return { ok: true }
  }
  // AI for leads (owner, 9 Nov): a reply and a sequence, as the server would write them.
  if (method === 'POST' && /\/leads\/[^/]+\/reply$/.test(path))
    return {
      text: 'Hi Priya! Thank you so much for reaching out to Cine World Weddings 🌸\nWe would love to capture your wedding in Jaipur.\nCould you share the venue and which functions you are planning, so we can suggest the right team?',
      can_send_direct: path.startsWith('/crm/'),
    }
  if (method === 'POST' && /\/leads\/[^/]+\/reply\/(sent|send)$/.test(path)) return { ok: true }
  if (method === 'POST' && path === '/crm/sequences/write')
    return {
      name: 'Quotation sent, gone quiet',
      description: null,
      is_active: true,
      auto_start: false,
      stage_filter: null,
      source_filter: null,
      stop_on_reply: true,
      steps: [
        { day_offset: 1, channel: 'whatsapp', send_hour: 11, body: 'Hi {{first_name}}! Did you get a chance to look at the quotation for your {{event_type}}? Happy to walk you through it 😊', subject: null },
        { day_offset: 3, channel: 'reminder', send_hour: 18, note: 'Call them: ask what they liked and what to change', body: null, subject: null },
        { day_offset: 6, channel: 'whatsapp', send_hour: 11, body: 'Hi {{first_name}}, a little peek at a wedding we shot recently: {{website}}\nWe would love to make yours just as special.', subject: null },
        { day_offset: 10, channel: 'whatsapp', send_hour: 12, body: 'Hi {{first_name}}, is {{event_date}} still the plan? Dates fill up fast in the season, so do tell us if we should hold yours.', subject: null },
        { day_offset: 14, channel: 'whatsapp', send_hour: 11, body: 'Hi {{first_name}}, just checking in one last time. If now is not the right time, no worries at all. We are here whenever you need us. – {{studio}}', subject: null },
      ],
    }
  // 0318: the Book a support call form opens a ticket.
  if (method === 'POST' && path === '/support/request') return { id: '00000000-0000-4000-8000-000000000318' }
  if (method === 'POST' && path === '/auth/forgot-password') return { ok: true }
  if (method === 'POST' && (path === '/auth/logout' || path === '/auth/logout-all'))
    return { ok: true }
  if (method === 'POST' && /^\/team\/members\/[^/]+\/reset-password$/.test(path))
    return { ok: true }
  // Enquiry form & QR codes (0274).
  if (method === 'GET' && path === '/enquiry-forms/hub') return enquiryHubFx
  if (method === 'GET' && path === '/enquiry-forms') return [enquiryHubFx.form]
  if (method === 'GET' && path.startsWith('/enquiry-partners/vendors')) return enquiryVendorsFx
  if (method === 'GET' && /^\/enquiry-partners\/[^/]+\/leads$/.test(path)) return enquiryLeadsFx
  if (method === 'GET' && /^\/enquiry-partners\/[0-9a-f-]{36}$/.test(path)) return enquiryPartnersFx[0]
  if (method === 'POST' && path === '/enquiry-partners/wedding') return weddingQrsFx[0]
  if (method === 'GET' && path.startsWith('/enquiry-partners'))
    return path.includes('archived') ? [] : path.includes('kind=wedding') ? weddingQrsFx : path.includes('kind=all') ? [...enquiryPartnersFx, ...weddingQrsFx] : enquiryPartnersFx
  if (method === 'GET' && path.startsWith('/public/forms/'))
    return path.includes('?p=')
      ? { ...publicEnquiryFx, partner: 'Riya Boutique', occasion: enquiryPartnersFx[0]!.occasion, questions: enquiryPartnersFx[0]!.questions }
      : { ...publicEnquiryFx, partner: null }
  if (method === 'POST' && path.startsWith('/public/forms/'))
    return { received: true, redirect_url: waLink('919876921126', 'Hi Asha Studio!') }
  if (method === 'GET' && path.startsWith('/public/enquiry-view/')) return publicPartnerFx
  if (method === 'GET' && path === '/me/follow-ups')
    return [{ id: uid(0xf1), lead_id: uid(0xf2), lead_name: 'Mehta family', lead_phone: '+919800000000', subject: null, due_at: new Date(Date.now() + 3 * 3600_000).toISOString(), priority: 'high' }]
  if (method === 'POST' && /^\/me\/follow-ups\/[^/]+\/done$/.test(path)) return { ok: true }
  if (method === 'PATCH' && /^\/me\/follow-ups\/[^/]+$/.test(path)) return { ok: true }
  if (method === 'GET' && path === '/me/leads') return myLeadsFx()
  if (method === 'GET' && /^\/me\/leads\/[^/]+$/.test(path)) return myLeadDetailFx(path.split('/').pop()!)
  if (method === 'POST' && /^\/me\/leads\/[^/]+\/(notes|follow-ups)$/.test(path)) return { ok: true }
  if (method === 'GET' && path === '/hr/leave/allowances') return [{ kind: 'casual', days_per_year: 12 }, { kind: 'sick', days_per_year: 6 }]
  if (method === 'PUT' && path === '/hr/leave/allowances') return null
  if (method === 'GET' && path.startsWith('/hr/leave/balances'))
    return [
      { user_id: uid(0x7f1), user_name: 'Priya Shah', kind: 'casual', allowance: 12, used: 3, pending: 2, remaining: 9 },
      { user_id: uid(0x7f1), user_name: 'Priya Shah', kind: 'sick', allowance: 6, used: 0.5, pending: 0, remaining: 5.5 },
    ]
  if (method === 'GET' && path === '/me/due')
    return [
      { kind: 'edit', id: uid(0x7d9), title: 'Wedding Teaser', project_id: uid(0x7d8), project_name: 'Mehta Wedding', due: todayInIndia(new Date(Date.now() + 2 * 86_400_000)), days: 2, who: null, mine: true },
    ]
  if (method === 'GET' && /^\/me\/projects\/[^/]+$/.test(path))
    return {
      id: path.split('/')[3], name: 'Mehta Wedding', client_name: 'Mehta', first_date: '2026-10-21', last_date: '2026-10-22',
      shoots: [{
        id: uid(0x7da), name: 'Haldi', shoot_date: '2026-10-21', start_at: null, end_at: null, location: 'Udaipur', map_link: null, status: 'scheduled',
        crew: [{ user_id: uid(0x7f1), name: 'Priya Shah', role: 'Candid Photographer', me: false }],
        data: [{ id: uid(0x7db), label: 'Camera A', whose: 'Priya Shah', main: 'WD Red 03', folder_path: '/2026/Mehta/Haldi', cloud_link: null, backup: null, backup_folder_path: null, backup_cloud_link: null, stage: 'copied', copied_by: 'Ravi', date_received: '2026-10-22', handed_to_editor_at: null, card_count: 2, size_gb: 128, notes: null }],
      }],
      deliverables: [], tasks: [], submissions: [],
    }
  if (method === 'GET' && path === '/projects/deliverables/workload') return []
  if (method === 'GET' && path === '/me/payouts')
    return {
      bookings: [{ slot_id: uid(0x7e1), role: 'Candid Photographer', shoot_name: 'Wedding', project_name: 'Mehta Wedding', shoot_date: '2026-11-12', amount: 6000, is_final: true, paid: 0 }],
      payments: [],
      owed: 6000,
      paid: 0,
      owed_now: 0,
      upcoming: 6000,
      paid_ahead: 0,
      has_pay_details: false,
    }
  if (method === 'GET' && path === '/billing/due')
    return {
      today: '2026-10-02',
      overdue: { amount: 50000, count: 1 },
      soon: { amount: 0, count: 0 },
      later: { amount: 125000, count: 1 },
      received: { amount: 75000, count: 1 },
      lines: [
        { project_id: uid(0x7e4), project_name: 'Mehta Wedding', client_name: 'Mehta family', kind: 'promise', label: 'Promised payment', amount: 50000, due_on: '2026-09-28', bucket: 'overdue', payment_id: uid(0x7e9) },
        { project_id: uid(0x7e4), project_name: 'Mehta Wedding', client_name: 'Mehta family', kind: 'rest', label: 'Rest of the project value', amount: 125000, due_on: null, bucket: 'later' },
      ],
    }
  if (method === 'GET' && (path === '/team-payouts/shoots' || path === '/team-payouts/owed')) {
    const rows = [
      { slot_id: uid(0x7e1), user_id: uid(0x7e2), user_name: 'Rahul Verma', role: 'Candid Photographer', shoot_id: uid(0x7e3), shoot_name: 'Haldi', project_id: uid(0x7e4), project_name: 'Mehta Wedding', shoot_date: '2026-09-20', amount: 6000, cost_status: 'final', paid: 2000, last_paid_date: '2026-09-22', stands: true },
      { slot_id: uid(0x7e5), user_id: uid(0x7e2), user_name: 'Rahul Verma', role: 'Candid Photographer', shoot_id: uid(0x7e6), shoot_name: 'Wedding', project_id: uid(0x7e4), project_name: 'Mehta Wedding', shoot_date: '2026-11-12', amount: 6000, cost_status: 'tentative', paid: 1000, last_paid_date: '2026-09-22', stands: true },
    ]
    const summary = { today: '2026-10-02', owed_now: 4000, upcoming: 5000, paid: 3000, paid_ahead: 1000, people: [{ user_id: uid(0x7e2), user_name: 'Rahul Verma', owed: 4000, bookings: 1 }] }
    return path.endsWith('/owed') ? summary : { ...summary, rows }
  }
  if (method === 'GET' && /^\/team-payouts\/project\/[^/]+$/.test(path))
    return [{ slot_id: uid(0x7e1), user_id: uid(0x7e2), user_name: 'Rahul Verma', engagement_type: 'freelancer', role: 'Candid Photographer', shoot_id: uid(0x7e3), shoot_name: 'Wedding', shoot_date: '2026-11-12', amount: 6000, cost_status: 'final', paid: 0, last_paid_date: null, data_in: true }]
  if (method === 'GET' && /^\/team-payouts\/slot\/[^/]+$/.test(path))
    return { slot_id: path.split('/').pop(), user_name: 'Rahul Verma', amount: 6000, cost_status: 'tentative', paid: 0 }
  if (method === 'POST' && /^\/team-payouts\/slot\/[^/]+\/pay$/.test(path))
    return { slot_id: path.split('/')[3], user_name: 'Rahul Verma', amount: 6000, cost_status: 'final', paid: (body as { paid_now?: number } | undefined)?.paid_now ?? 0 }
  if (method === 'GET' && path === '/me/alert-emails') return { on: true, email: 'you@example.com' }
  if (method === 'PUT' && path === '/me/alert-emails') return { on: (body as { on?: boolean } | undefined)?.on ?? true }
  if (method === 'GET' && path === '/projects/quotation-terms')
    return [{ id: uid(0x7d1), title: 'Wedding terms', body: '50% advance to book the date.\nBalance before delivery.', is_default: true }]
  if (method === 'POST' && path === '/projects/quotation-terms') return { id: uid(0x7d2), is_default: false, ...(body as object) }
  if (method === 'PATCH' && /^\/projects\/quotation-terms\/[^/]+$/.test(path))
    return { id: path.split('/').pop(), title: 'Wedding terms', body: '50% advance', is_default: false, ...(body as object) }
  if (method === 'DELETE' && /^\/projects\/quotation-terms\/[^/]+$/.test(path)) return null
  if (method === 'POST' && /^\/team\/members\/[^/]+\/sign-in$/.test(path))
    return { email: (body as { email?: string } | undefined)?.email ?? 'member@example.com' }
  if (method === 'POST' && path === '/auth/reset-password')
    return {
      access_token: 'mock-token',
      refresh_token: 'mock-refresh',
      token_type: 'bearer',
      expires_in: 1800,
    }
  // The directory pages, so it asks for `/clients?page=…` and expects
  // {items,total}. Matching only the bare path left the page erroring in mock
  // mode, which is the opposite of what a preview is for.
  if (method === 'GET' && path.startsWith('/clients?')) {
    const rows = atStage(clients, 'partial')
    const q = new URLSearchParams(path.split('?')[1] ?? '')
    return {
      items: rows,
      total: rows.length,
      page: Number(q.get('page') ?? 1),
      page_size: Number(q.get('page_size') ?? 25),
    }
  }
  if (method === 'GET' && path === '/clients') return atStage(clients, 'partial')
  if (method === 'GET' && path === '/projects') return atStage(projects, 'partial')
  // The All Projects page asks for one page plus totals across the filter.
  if (method === 'GET' && path.startsWith('/projects?')) {
    const q = new URLSearchParams(path.split('?')[1] ?? '')
    const all = atStage(projects, 'partial') as Array<{ status: string; name: string; client_name: string | null; total_cost: number; received: number }>
    const term = (q.get('search') ?? '').toLowerCase()
    const matched = all.filter((p) => !term || `${p.name} ${p.client_name ?? ''}`.toLowerCase().includes(term))
    const status = q.get('status')
    const rows = matched.filter((p) => !status || p.status === status)
    const value = rows.reduce((n, p) => n + p.total_cost, 0)
    const received = rows.reduce((n, p) => n + p.received, 0)
    const counts: Record<string, number> = {}
    for (const p of matched) counts[p.status] = (counts[p.status] ?? 0) + 1
    return {
      items: rows,
      total: rows.length,
      page: Number(q.get('page') ?? 1),
      page_size: Number(q.get('page_size') ?? 20),
      summary: { value, received, due: Math.max(0, value - received) },
      status_counts: counts,
    }
  }
  if (method === 'GET' && path.split('?')[0] === '/projects/tracking') return atStage(trackingRows, 'partial')
  if (method === 'GET' && path.startsWith('/projects/tracking/'))
    return { deliverables: [], tasks: [], submissions: [], shoots: [], money: null }
  // A deliverable's timeline: notes, voice notes and stage changes.
  if (path.startsWith('/projects/deliverables/') && path.includes('/notes')) {
    if (method === 'DELETE') return {}
    const did = path.split('/')[3] ?? ''
    if (method === 'POST') {
      const b = (body ?? {}) as { kind?: string; body?: string; file_id?: string; duration_seconds?: number }
      return {
        id: uid(0x9f0 + Math.floor(Math.random() * 100)),
        deliverable_id: did,
        kind: b.kind ?? 'text',
        body: b.body ?? null,
        file_id: b.file_id ?? null,
        duration_seconds: b.duration_seconds ?? null,
        author_id: uid(1),
        author_name: 'Demo Owner',
        created_at: new Date().toISOString(),
      }
    }
    const at = (daysAgo: number, h: number) => {
      const d = new Date()
      d.setDate(d.getDate() - daysAgo)
      d.setHours(h, 15, 0, 0)
      return d.toISOString()
    }
    const note = (n: number, kind: string, by: [string, string] | null, extra: object, when: string) => ({
      id: uid(0x9a0 + n), deliverable_id: did, kind, body: null, file_id: null, duration_seconds: null,
      author_id: by?.[0] ?? null, author_name: by?.[1] ?? null, created_at: when, ...extra,
    })
    const owner: [string, string] = [uid(1), 'Demo Owner']
    const sana: [string, string] = [uid(0xe3), 'Sana Khan']
    return [
      note(1, 'event', owner, { body: 'moved:in_progress' }, at(6, 10)),
      note(2, 'text', owner, { body: 'Keep it under 4 minutes. Open with the pheras, end on the vidaai. Song: Kesariya (acoustic).' }, at(6, 10)),
      note(3, 'voice', sana, { file_id: uid(0xfa1), duration_seconds: 14 }, at(3, 18)),
      note(4, 'text', sana, { body: 'First cut is on the drive. Colour pass tomorrow.' }, at(3, 18)),
      note(5, 'event', sana, { body: 'submitted:' + uid(0x5b1), link: 'https://drive.google.com/demo-highlight' }, at(1, 12)),
    ]
  }
  // The studio's named stages.
  if (method === 'GET' && path === '/projects/stages') return deliverableStagesFx
  if (method === 'GET' && /^\/projects\/[^/]+\/client-activity$/.test(path))
    return { views: [{ kind: 'quotation', subject_id: uid(0x7e1), last_viewed_at: new Date(Date.now() - 3600e3).toISOString(), views: 2 }], accepted_at: null, accepted_by: null, declined_at: null }
  if (method === 'POST' && path === '/projects/stages') {
    const b = (body ?? {}) as { label?: string; stage?: string; color?: string; team_allowed?: boolean }
    return { id: uid(0x5c0 + Math.floor(Math.random() * 50)), code: (b.label ?? 'stage').toLowerCase().replace(/\W+/g, '_'), label: b.label ?? 'Stage', stage: b.stage ?? 'in_progress', color: b.color ?? 'slate', team_allowed: b.team_allowed ?? true, sort_order: 50 }
  }
  if (path.startsWith('/projects/stages/')) {
    const id = path.split('/')[3]
    const at = deliverableStagesFx.find((x) => x.id === id)
    return method === 'DELETE' ? {} : { ...at, ...(body as object) }
  }
  // Above the catch-all below, which would answer this with a project detail.
  if (method === 'GET' && path === '/projects/deliverable-sets')
    return atStage(deliverableSetsFx, 'partial')
  if (method === 'POST' && path === '/projects/deliverable-sets')
    return { id: uid(0xd5), ...(body as object) }
  if (method === 'DELETE' && path.startsWith('/projects/deliverable-sets/')) return {}
  // The studio's deliverable types. The fixture is changed in place, so adding,
  // editing and archiving on the Templates page behave as they would for real.
  if (path === '/projects/catalog/deliverable-types') {
    if (method === 'GET') return atStage(deliverableTypesFx, 'partial')
    if (method === 'POST') {
      const b = (body ?? {}) as { title?: string; due_days?: number | null; work_days?: number | null }
      const title = (b.title ?? '').trim()
      const same = deliverableTypesFx.find((t) => t.title.toLowerCase() === title.toLowerCase())
      if (same) {
        // Like the API: a live one is handed back as it is; an archived one comes
        // back, with any number that was typed and its own for the rest.
        if (same.is_archived) {
          same.is_archived = false
          if (b.due_days != null) same.due_days = b.due_days
          if (b.work_days != null) same.work_days = b.work_days
        }
        return same
      }
      const row = { id: uid(0x7d0 + deliverableTypesFx.length + 1), title, due_days: b.due_days ?? null, due_basis: null, work_days: b.work_days ?? null, is_archived: false }
      deliverableTypesFx.push(row)
      return row
    }
  }
  if (path.startsWith('/projects/catalog/deliverable-types/')) {
    const row = deliverableTypesFx.find((t) => t.id === path.split('/')[4])
    if (method === 'DELETE') {
      if (row) row.is_archived = true
      return {}
    }
    if (method === 'PATCH' && row) return Object.assign(row, body as object)
  }
  if (method === 'GET' && path === '/projects/board') {
    const items = projectDetail.deliverables
      .filter((d) => d.status !== 'cancelled')
      .map((d) => ({ ...d, project_name: 'Sharma Wedding', client_name: 'Priya Sharma' }))
    const open = items.filter((d) => d.status !== 'completed')
    const today = todayInIndia()
    return {
      stages: deliverableStagesFx,
      items,
      people: [
        { user_id: uid(1), name: 'Aarav Mehta', role: 'admin', on_shoot_today: false, open_tasks: 2 },
        { user_id: uid(2), name: 'Sana Iyer', role: 'employee', on_shoot_today: true, open_tasks: 0 },
      ],
      counts: {
        open: open.length,
        late: open.filter((d) => !!d.estimated_date && d.estimated_date < today).length,
        due_today: open.filter((d) => d.estimated_date === today).length,
        in_review: open.filter((d) => d.status === 'review').length,
        unassigned: open.filter((d) => !d.assignee_id).length,
        dropped: 0,
        truncated: false,
      },
    }
  }
  if (method === 'GET' && path.startsWith('/projects/deliverables/mine'))
    return projectDetail.deliverables
      .filter((d) => d.assignee_id === uid(1) && !['completed', 'cancelled'].includes(d.status))
      .map((d) => ({
        ...d,
        project_name: 'Sharma Wedding',
        client_name: 'Priya Sharma',
        // "Edited Photos" was sent back, so the preview shows a revision to upload.
        changes_requested: d.custom_status_code === 'changes_requested',
        review_note: d.custom_status_code === 'changes_requested' ? 'Skin tones in the haldi set look too orange. Warm them down a little.' : null,
        last_version: d.custom_status_code === 'changes_requested' ? 1 : null,
      }))
  // The second sample project has no gallery yet, so Create gallery shows.
  if (method === 'GET' && path === `/projects/${PROJ.p2}/gallery`)
    return { connected: true, gallery: null, live: null, trouble: null, plan_ended_on: null, client: { name: 'Anil Mehta', phone: '09812345678' } }
  // The project's Frameline gallery (0261): made, with photos up.
  if (method === 'GET' && /^\/projects\/[^/]+\/gallery$/.test(path))
    return {
      connected: true,
      gallery: {
        gallery_url: 'https://frameline-gallery.pages.dev/7KQ2M9X', short_id: '7KQ2M9X', pin: '4821', full_access_pin: null,
        photo_count: 248, visits: 412, guests: 37, expires_at: '2027-10-12T00:00:00+05:30', created_at: '2026-10-12T10:00:00+05:30',
      },
      live: { photo_count: 248, status: 'live' },
      trouble: null,
      plan_ended_on: null,
      client: { name: 'Priya Sharma', phone: '9845055012' },
      drive: { available: true, import_available: true, connected: true, needs_reconnect: false, email: 'studio@gmail.com', default_for_new: false },
    }
  // Import from Google Drive on the Gallery tab: no Google here, so a sample pick.
  if (method === 'GET' && /^\/projects\/[^/]+\/gallery\/drive\/picker$/.test(path))
    return { access_token: 'sample', expires_at: '2026-10-31T12:00:00Z', api_key: 'sample', app_id: null }
  if (method === 'POST' && /^\/projects\/[^/]+\/gallery\/drive\/expand$/.test(path)) {
    const f = (id: string, folder: string | null, over: Record<string, unknown> = {}) => ({ id, name: `${id}.JPG`, mime_type: 'image/jpeg', size: 4_200_000, folder_path: folder, importable: true, reason: null, ...over })
    return {
      items: [
        ...Array.from({ length: 84 }, (_, i) => f(`HALDI_${1000 + i}`, 'Haldi')),
        ...Array.from({ length: 36 }, (_, i) => f(`CAND_${2000 + i}`, 'Haldi/Candids')),
        ...Array.from({ length: 3 }, (_, i) => f(`RAW_${3000 + i}`, 'Haldi', { name: `RAW_${3000 + i}.CR3`, mime_type: 'image/x-canon-cr3', importable: false, reason: 'RAW and other camera files aren’t imported yet' })),
        f('COUPLE_0001', null),
      ],
      closed_folders: [],
    }
  }
  if (/^\/projects\/[^/]+\/gallery\/drive\/imports/.test(path)) {
    const run = { id: 'di_mock1', name: 'Haldi and 2 more', status: method === 'DELETE' ? 'cancelled' : 'running', total: 121, done: 47, skipped: 0, failed: 0, albums_created: 2, quality: 'web', created_at: '2026-10-31T10:00:00Z', finished_at: null, error: null }
    return method === 'GET' ? { items: [run] } : run
  }
  // Create gallery: made just now, so no photos yet (Open gallery to upload).
  if (method === 'POST' && /^\/projects\/[^/]+\/gallery$/.test(path))
    return {
      connected: true,
      gallery: {
        gallery_url: 'https://frameline-gallery.pages.dev/9MX4K2P', short_id: '9MX4K2P', pin: '6143', full_access_pin: null,
        photo_count: 0, visits: 0, guests: null, expires_at: '2027-10-23T00:00:00+05:30', created_at: '2026-10-23T10:00:00+05:30',
      },
      live: { photo_count: 0, status: 'draft' },
      trouble: null,
      plan_ended_on: null,
      client: { name: 'Priya Sharma', phone: '09845055012' },
    }
  if (method === 'POST' && /^\/projects\/[^/]+\/gallery\/open$/.test(path)) return { url: 'https://frameline-admin.pages.dev/events' }
  // Projects → Galleries and Settings → Gallery (0264).
  if (method === 'GET' && (path === '/galleries' || path === '/galleries?quick=1'))
    return {
      connected: true,
      fresh: true,
      items: [
        { project_id: 'p-1', project_name: 'Priya & Rahul Wedding', client_name: 'Priya Sharma', gallery_url: 'https://frameline-gallery.pages.dev/7KQ2M9X', pin: '4821', full_access_pin: null, photo_count: 248, visits: 412, expires_at: '2027-10-12T00:00:00+05:30', status: 'live' },
        { project_id: 'p-2', project_name: 'Mehta Sangeet', client_name: 'Anil Mehta', gallery_url: 'https://frameline-gallery.pages.dev/3F9E21D', pin: '5211', full_access_pin: null, photo_count: 96, visits: 58, expires_at: '2026-11-02T00:00:00+05:30', status: 'live' },
        { project_id: 'p-3', project_name: 'Kapoor Engagement', client_name: 'Riya Kapoor', gallery_url: 'https://frameline-gallery.pages.dev/2A6F1C9', pin: '7310', full_access_pin: null, photo_count: 0, visits: 0, expires_at: '2027-10-01T00:00:00+05:30', status: 'draft' },
      ],
    }
  if (method === 'GET' && path === '/galleries/account')
    return { connected: true, reachable: true, trouble: null, linked: true, studio_name: 'Asha Studio', plan: 'starter', valid_till: '2027-03-03T00:00:00Z', wallet_rupees: 1250, photos_used: 344, photos_limit: 50000, galleries: 3 }
  if (method === 'POST' && path === '/galleries/account/open') return { url: 'https://frameline-admin.pages.dev/' }
  if (method === 'POST' && path === '/galleries/app/open') return { url: 'about:blank' }
  if (method === 'GET' && path.startsWith('/projects/')) return projectDetail
  if (method === 'GET' && (path === '/tasks/board' || path.startsWith('/tasks/board')))
    return atStage(boardTasks, 'full')
  if (method === 'POST' && path === '/tasks/generate') return { created: 2 }
  // Open tasks a page at a time: every open fixture task on one page, late
  // first then by due date, with the counts beside them.
  if (method === 'GET' && path.startsWith('/tasks/open')) {
    const qs = new URLSearchParams(path.split('?')[1] ?? '')
    const today = qs.get('today') ?? '2026-06-15'
    const open = atStage(boardTasks, 'full')
      .filter((t) => t.status !== 'completed' && t.status !== 'cancelled')
      .sort((a, b) => (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') || a.title.localeCompare(b.title))
    const tab = qs.get('tab')
    const items = open.filter((t) => (tab === 'overdue' ? !!t.due_date && t.due_date < today : !tab || t.status === tab))
    const by = (f: (t: (typeof open)[number]) => boolean) => open.filter(f).length
    const people = new Map<string | null, { user_id: string | null; open: number; late: number }>()
    for (const t of open) {
      const ids = (t as { assignee_ids?: string[] }).assignee_ids ?? []
      for (const id of ids.length ? ids : [null]) {
        const p = people.get(id) ?? { user_id: id, open: 0, late: 0 }
        p.open++
        if (t.due_date && t.due_date < today) p.late++
        people.set(id, p)
      }
    }
    return {
      items,
      next_cursor: null,
      summary: qs.has('cursor')
        ? null
        : {
            open: open.length,
            matching: items.length,
            to_do: by((t) => t.status === 'to_do'),
            in_progress: by((t) => t.status === 'in_progress'),
            review: by((t) => t.status === 'review'),
            blocked: by((t) => t.status === 'blocked'),
            overdue: by((t) => !!t.due_date && t.due_date < today),
            high_priority: by((t) => t.priority === 'high' || t.priority === 'urgent'),
            due_today: by((t) => t.due_date === today),
            people: [...people.values()],
          },
    }
  }
  if (method === 'GET' && (path === '/tasks' || path.startsWith('/tasks?') || path === '/tasks/my' || path.startsWith('/tasks/my?'))) {
    const qs = new URLSearchParams(path.split('?')[1] ?? '')
    const rows = atStage(boardTasks, 'full')
    if (qs.get('done_only') === '1') return rows.filter((t) => t.status === 'completed' || t.status === 'cancelled')
    // Older done tasks a page at a time: one page, then nothing more.
    if (qs.has('done_before'))
      return {
        items: qs.get('done_before')?.includes('|')
          ? []
          : [boardTask(uid(0x2a), 'Back up Sharma cards', 'completed', 'low', 'Sharma Wedding', 0, { updated_at: '2026-06-02T10:00:00+05:30' })],
        next_cursor: null,
      }
    const q = qs.get('q')?.trim().toLowerCase()
    if (q !== undefined) return rows.filter((t) => !q || t.title.toLowerCase().includes(q)).slice(0, 20)
    const parent = qs.get('parent_id')
    if (parent) return [] // no fixture task has subtasks
    if (qs.get('open') === '1') return rows.filter((t) => t.status !== 'completed' && t.status !== 'cancelled')
    return rows
  }
  if (method === 'GET' && /^\/tasks\/[0-9a-f-]{36}$/.test(path)) {
    const t = boardTasks.find((x) => x.id === path.slice('/tasks/'.length))
    return t ?? NOT_MOCKED
  }
  if (method === 'GET' && path === '/tasks/bundles') return atStage(bundlesFx, 'partial')
  if (method === 'POST' && path === '/tasks/bundles') return { id: uid(0xd8) }
  if (method === 'DELETE' && path.startsWith('/tasks/bundles/')) return {}
  if (method === 'POST' && /\/tasks\/bundles\/[^/]+\/apply$/.test(path)) return { created: 4 }
  if (method === 'GET' && path === '/shoots/services') return atStage(servicesFx, 'partial')
  if (method === 'GET' && path.startsWith('/shoots/presets')) {
    // The real endpoint filters on ?kind=; a mock that ignores it would show
    // edit-room presets in the shoot menu and hide the difference.
    const kind = new URLSearchParams(path.split('?')[1] ?? '').get('kind')
    return atStage(
      shootPresetsFx.filter((p) => !kind || p.kind === kind),
      'partial',
    )
  }
  // Echo what was sent: a preset that comes back under someone else's name
  // makes the save look like it saved the wrong thing.
  if (method === 'POST' && path === '/shoots/presets')
    return { id: uid(0x5d), ...(body as object) }
  if (method === 'DELETE' && path.startsWith('/shoots/presets/')) return {}
  if (method === 'GET' && (path === '/shoots' || path.startsWith('/shoots?'))) {
    // The real list takes a window (from / to, inclusive on shoot_date), a
    // project and a search (project, client or shoot name, at most 20).
    const qs = new URLSearchParams(path.split('?')[1] ?? '')
    const from = qs.get('from')
    const to = qs.get('to')
    const project = qs.get('project_id')
    const q = qs.get('q')?.trim().toLowerCase()
    const hits = shootsFx.filter(
      (s) =>
        (!project || s.project_id === project) &&
        (!from || (!!s.shoot_date && s.shoot_date >= from)) &&
        (!to || (!!s.shoot_date && s.shoot_date <= to)) &&
        (!q || `${s.name} ${s.project_name ?? ''} ${s.client_name ?? ''}`.toLowerCase().includes(q)),
    )
    return q ? hits.slice(0, 20) : hits
  }
  // One shoot (GET /shoots/:id) after the literal paths above, as the API does.
  if (method === 'GET' && /^\/shoots\/[^/?]+$/.test(path) && path !== '/shoots/my') {
    const hit = shootsFx.find((s) => s.id === path.slice('/shoots/'.length))
    if (!hit) throw new Error('That shoot was not found.')
    return hit
  }
  if (method === 'POST' && path === '/shoots') return { id: uid(0x5c) }
  if (method === 'PATCH' && path.startsWith('/shoots/')) return {}
  if (method === 'POST' && path === '/projects') return { id: PROJ.p1 }
  if (method === 'PATCH' && path.startsWith('/projects/')) return {}
  if (method === 'DELETE' && path.startsWith('/projects/')) return {}
  if (method === 'PUT' && /^\/projects\/[^/]+\/deliverables\/[^/]+\/shoots$/.test(path)) return {}
  if (method === 'POST' && /^\/projects\/[^/]+\/(deliverables|payments)$/.test(path)) return {}
  if (method === 'POST' && /^\/projects\/deliverables\/[^/]+\/stage$/.test(path)) return {}
  if (method === 'POST' && path === '/clients') return fakeClient(uid(0xc9), 'New Client', null)
  // Single client — the project editor loads this to edit contact details.
  if (method === 'GET' && /^\/clients\/[^/]+$/.test(path)) {
    const id = path.split('/')[2]!
    return clients.find((c) => c.id === id) ?? fakeClient(id, 'Sharma Family', '9876543210')
  }
  if (method === 'PATCH' && /^\/clients\/[^/]+$/.test(path)) {
    const id = path.split('/')[2]!
    const existing = clients.find((c) => c.id === id) ?? fakeClient(id, 'Sharma Family', '9876543210')
    const merged = { ...existing, ...(body as object) }
    const i = clients.findIndex((c) => c.id === id)
    if (i >= 0) clients[i] = merged
    return merged
  }
  if (method === 'GET' && path === '/team/members') return atStage(members, 'partial')
  // The directory page asks for `/team/directory?page=…`; the plain array it
  // gets back is paged client-side by useDirectoryPaged.
  if (method === 'GET' && (path === '/team/directory' || path.startsWith('/team/directory?')))
    return atStage(directory, 'partial')
  if (method === 'GET' && (path === '/settings/profile/documents' || /^\/team\/members\/[^/]+\/documents$/.test(path)))
    return [{ id: uid(0xfa), kind: 'aadhaar', name: 'aadhaar-front.jpg', mime: 'image/jpeg', size_bytes: 412_000, created_at: '2026-09-20T06:00:00Z' }]
  if (method === 'DELETE' && path.startsWith('/settings/profile/documents/')) return {}
  if (method === 'PUT' && /^\/team\/members\/[^/]+\/pay-to$/.test(path)) return { changed: ['upi_id'], notified: true }
  if (method === 'GET' && /^\/team\/members\/[^/]+\/pay-to$/.test(path))
    return { name: 'Rahul Sharma', upi_id: 'rahul@okhdfc', bank_account_name: null, bank_account_number: null, bank_ifsc: null }
  // ── Payroll (0185) ──
  if (method === 'GET' && path.startsWith('/payroll/runs?')) return payrollMonthFx
  if (method === 'POST' && path === '/payroll/runs/generate') return { id: uid(0x7a01) }
  if (method === 'PATCH' && /^\/payroll\/lines\/[^/]+$/.test(path)) {
    const b = body as { additions?: number; other_deductions?: number }
    return { net_pay: 25800 + (b.additions ?? 0) - (b.other_deductions ?? 0) }
  }
  if (method === 'POST' && /^\/payroll\/runs\/[^/]+\/approve$/.test(path)) return {}
  if (method === 'POST' && /^\/payroll\/runs\/[^/]+\/pay$/.test(path))
    return (body as { line_id?: string }).line_id ? { paid_count: 1, paid_total: 25800 } : { paid_count: 2, paid_total: 49800 }
  if (method === 'GET' && /^\/payroll\/runs\/[^/]+\/export$/.test(path))
    return payrollMonthFx.lines.map((l, i) => ({
      name: l.name,
      upi_id: i === 0 ? 'rahul@okhdfc' : null,
      bank_account_name: i === 1 ? 'Sneha Iyer' : null,
      bank_account_number: i === 1 ? '50100123456789' : null,
      bank_ifsc: i === 1 ? 'HDFC0001234' : null,
      net_pay: l.net_pay,
      payable_days: l.payable_days,
    }))
  if (method === 'GET' && path.startsWith('/payroll/payslips?'))
    return [
      { id: uid(0x7b01), pay_year: 2026, pay_month: 8, net_pay: 25800, paid_at: '2026-09-01T06:00:00Z', run_status: 'paid' },
      { id: uid(0x7b02), pay_year: 2026, pay_month: 7, net_pay: 30000, paid_at: '2026-08-01T06:00:00Z', run_status: 'paid' },
    ]
  if (method === 'GET' && /^\/payroll\/payslips\/[^/]+$/.test(path))
    return {
      ...payrollMonthFx.lines[0]!,
      id: path.split('/')[3]!,
      pay_year: 2026,
      pay_month: 8,
      period_start: '2026-08-01',
      period_end: '2026-08-31',
      run_status: 'paid',
      paid_at: '2026-09-01T06:00:00Z',
      payment_mode: 'UPI',
      payment_reference: 'UTR 4521 8890',
      email: 'rahul@demostudio.in',
      phone: '9876500001',
      job_title: 'Candid Photographer',
      company_name: 'Demo Studio',
      company_legal_name: 'Demo Studio LLP',
      company_address: '12 MG Road\nBengaluru 560001',
      company_phone: '+91 98765 43210',
      company_email: 'hello@demostudio.in',
      logo_url: null,
    }
  if (method === 'GET' && /^\/team\/members\/[^/]+\/overview$/.test(path)) {
    const id = path.split('/')[3]!
    const row = (directory as { user_id: string; name: string }[]).find((d) => d.user_id === id)
    return memberOverviewFx(id, row?.name ?? 'Rahul Sharma')
  }
  if (method === 'GET' && (path === '/enquiries' || path.startsWith('/enquiries?')))
    return atStage(enquiriesFx, 'partial').length
      ? { items: enquiriesFx, summary: enquirySummaryFx }
      : { items: [], summary: { total_count: 0, open_count: 0, new_count: 0, reviewed_count: 0, contacted_count: 0, converted_count: 0, closed_count: 0 } }
  if (method === 'POST' && path === '/enquiries') return { id: uid(0xe1) }
  if (method === 'PATCH' && path.startsWith('/enquiries/')) return { ok: true }
  if (method === 'DELETE' && path.startsWith('/enquiries/')) return { ok: true }
  if (method === 'POST' && /^\/enquiries\/[^/]+\/convert$/.test(path)) return { lead_id: uid(0xe9) }
  if (method === 'POST' && path === '/documents/quotations')
    return { id: uid(0x9a), link: 'http://localhost:5173/quotation?token=demo-quote' }
  if (method === 'POST' && path === '/documents/receipts')
    return { link: 'http://localhost:5173/receipt?token=demo-receipt' }
  if (method === 'GET' && path.startsWith('/public/quotation/')) return publicQuotationFx
  if (method === 'POST' && /^\/public\/quotation\/[^/]+\/respond$/.test(path)) return { ok: true }
  if (method === 'GET' && path.startsWith('/public/receipt/')) return publicReceiptFx
  if (method === 'GET' && path.startsWith('/public/delivery/')) return publicDeliveryFx
  if (method === 'GET' && path.startsWith('/public/team-terms/')) return publicTeamTermsFx
  // Client portal (0184): the studio's card and the couple's page.
  if (method === 'GET' && /^\/client-portal\/projects\/[^/]+$/.test(path)) return clientPortalStatusFx
  if (method === 'POST' && /^\/client-portal\/projects\/[^/]+$/.test(path))
    return { link: { ...clientPortalStatusFx.link, view_count: 0, last_viewed_at: null }, url: '/p/demo-portal-token' }
  if (method === 'PATCH' && /^\/client-portal\/projects\/[^/]+$/.test(path))
    return { ...clientPortalStatusFx.link, ...(body as object) }
  if (method === 'DELETE' && /^\/client-portal\/projects\/[^/]+$/.test(path)) return { ok: true }
  if (method === 'GET' && /^\/public\/portal\/[^/]+\/invoices\/[^/]+$/.test(path))
    return { invoice: invoiceDetailFx, company: { name: 'Demo Studio', logo_url: null } }
  if (method === 'GET' && /^\/public\/portal\/[^/]+\/terms\/[^/]+$/.test(path)) return termsDocumentPayloadFx
  if (method === 'POST' && /^\/public\/portal\/[^/]+\/feedback$/.test(path)) return { ok: true }
  if (method === 'GET' && /^\/public\/portal\/[^/]+$/.test(path)) return publicClientPortalFx
  if (method === 'POST' && /^\/public\/team-terms\/[^/]+\/ack$/.test(path)) return { ok: true }
  if (method === 'GET' && path.startsWith('/team-terms/templates'))
    return path.includes('archived=1') ? [] : atStage(teamTermsFx, 'partial')
  if (method === 'POST' && path === '/team-terms/templates') return { id: uid(0xb9) }
  if (method === 'PATCH' && path.startsWith('/team-terms/templates/')) return { ok: true }
  if (method === 'POST' && /\/team-terms\/templates\/[^/]+\/archive/.test(path)) return { ok: true }
  if (method === 'GET' && path.startsWith('/team-terms/sends')) return atStage(teamTermsSendsFx, 'full')
  if (method === 'GET' && path === '/terms/documents') return atStage(termsDocumentsFx, 'partial')
  if (method === 'GET' && /^\/terms\/documents\/[^/]+\/payload$/.test(path)) return termsDocumentPayloadFx
  if (method === 'POST' && path === '/terms/issue')
    return {
      document_id: uid(0xbc),
      token: 'demo-project-terms-token',
      url: 'http://localhost:5199/terms/acknowledge?token=demo-project-terms-token',
      email_status: 'not_requested',
      email_error: null,
    }
  // One project's terms: Sharma Wedding has a version waiting and an older
  // one it replaced; every other project has none yet.
  if (method === 'GET' && /^\/terms\/projects\/[^/]+\/documents$/.test(path))
    return path.includes(PROJ.p1)
      ? [
          {
            id: uid(0xbd), title: 'Terms & conditions — Sharma Wedding', created_at: '2026-09-20T10:00:00Z',
            expires_at: '2026-10-04T10:00:00Z', revoked_at: null, acknowledged_at: null, acknowledged_by_name: null,
            acknowledged_by_email: null, access_count: 2, link_live: true, emailed_to: 'priya@example.com',
          },
          {
            id: uid(0xbe), title: 'Terms & conditions — Sharma Wedding', created_at: '2026-09-10T10:00:00Z',
            expires_at: '2026-09-24T10:00:00Z', revoked_at: '2026-09-20T10:00:00Z', acknowledged_at: null, acknowledged_by_name: null,
            acknowledged_by_email: null, access_count: 1, link_live: false, emailed_to: null,
          },
        ]
      : []
  if (method === 'POST' && /^\/terms\/documents\/[^/]+\/link$/.test(path))
    return {
      document_id: path.split('/')[3]!,
      token: 'demo-fresh-token',
      url: 'http://localhost:5199/terms/acknowledge?token=demo-fresh-token',
      email_status: 'not_requested',
      email_error: null,
    }
  if (method === 'POST' && /^\/terms\/documents\/[^/]+\/email$/.test(path)) return { status: 'sent', error: null }
  if (method === 'POST' && /^\/terms\/documents\/[^/]+\/revoke$/.test(path)) return { ok: true }
  if (method === 'GET' && path === '/terms/templates') return []
  // Drafts: none saved yet; a save echoes back as the stored draft.
  if (method === 'GET' && path.startsWith('/terms/draft')) return null
  if (method === 'PUT' && path === '/terms/draft') {
    const b = (body ?? {}) as Record<string, unknown>
    return {
      id: uid(0xd7), project_id: b.project_id ?? null, rendered_body: b.rendered_body ?? '', title: b.title ?? null,
      payment_summary: null, sections: [], payment_terms: b.payment_terms ?? [], total_cost: b.total_cost ?? null,
      legal_note: null, template_id: null, updated_at: new Date().toISOString(),
    }
  }
  if (method === 'POST' && path === '/team-terms/sends')
    return {
      send_id: uid(0xba),
      link: 'http://localhost:5173/team-terms?token=demo-token',
      expires_at: '2026-12-31T00:00:00Z',
      email: 'skipped' as const,
    }
  if (method === 'POST' && /\/team-terms\/sends\/[^/]+\/revoke/.test(path)) return { ok: true }
  if (method === 'GET' && path === '/team/role-library') return roleLibraryFx
  if (method === 'GET' && path === '/team/roles') return atStage(employeeRoles, 'partial')
  // Echoes the request so a role added from the library comes back under the
  // name that was tapped, not a placeholder.
  if (method === 'POST' && path === '/team/roles') {
    // Kept, with an id of its own, so a role added in the preview shows up
    // picked in the list the way it does against the real API.
    const made = { id: uid(0xf000 + employeeRoles.length), stage: null, member_count: 0, ...(body as object) }
    employeeRoles.push(made as (typeof employeeRoles)[number])
    return made
  }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/team/roles/')) return { ok: true }
  if (method === 'PATCH' && /^\/team\/members\/[^/]+\/roles$/.test(path)) return { ok: true }
  if (method === 'POST' && path === '/team/members')
    return { user_id: uid(0xd5), temp_password: null, linked_existing_login: false }
  if ((method === 'PATCH' || method === 'DELETE') && /^\/team\/members\/[^/]+$/.test(path))
    return { ok: true }
  if (method === 'GET' && path === '/team/invitations') return atStage(invitations, 'partial')
  if (method === 'POST' && path === '/team/invitations')
    return {
      id: uid(0xfb),
      invite_link: 'http://localhost:5173/accept-invite?token=mock-invite-token',
      expires_at: '2026-09-08T10:00:00Z',
    }
  if (method === 'POST' && /^\/team\/invitations\/[^/]+\/resend$/.test(path))
    return {
      id: uid(0xfb),
      invite_link: 'http://localhost:5173/accept-invite?token=mock-invite-token-2',
      expires_at: '2026-09-08T10:00:00Z',
    }
  if (method === 'DELETE' && path.startsWith('/team/invitations/')) return { ok: true }
  if (method === 'GET' && path.startsWith('/auth/invite'))
    return {
      email: 'meera@crew.in',
      name: 'Meera Iyer',
      company_name: 'Demo Studio',
      role: 'employee',
      expires_at: '2026-09-06T10:00:00Z',
    }
  if (method === 'POST' && path === '/auth/accept-invite')
    return {
      access_token: 'mock-token',
      refresh_token: 'mock-refresh',
      token_type: 'bearer',
      expires_in: 1800,
    }
  if (method === 'GET' && path.startsWith('/settings/lookups/active')) return []
  if (method === 'GET' && path.startsWith('/settings/lookups')) return []
  if (method === 'POST' && path === '/settings/lookups') return { id: uid(0xdc) }
  if (method === 'GET' && path === '/settings/profile') return profileFx
  if (method === 'PATCH' && path === '/settings/profile') {
    Object.assign(profileFx, body as Record<string, unknown>)
    return { ...profileFx }
  }
  if (method === 'GET' && path === '/settings/company') return companyFx
  if (method === 'GET' && path === '/studio-referrals')
    return {
      code: 'A1B2C3D4',
      link: 'https://studioautopilot.in/?studio_ref=A1B2C3D4',
      terms: { reward: null, discount_pct: null, hold_days: null },
      referrals: [
        { id: uid(0x5f1), studio_name: 'Bina Films', signed_up_at: '2026-09-20T10:00:00Z', paid_at: '2026-09-28T10:00:00Z', reward_amount: null, rewarded_at: null, void_reason: null },
        { id: uid(0x5f2), studio_name: 'Chitra Clicks', signed_up_at: '2026-09-30T10:00:00Z', paid_at: null, reward_amount: null, rewarded_at: null, void_reason: null },
      ],
    }
  if (method === 'GET' && path === '/platform/studio-referrals') return { terms: { reward: null, discount_pct: null, hold_days: null }, referrals: [] }
  if (path.startsWith('/platform/studio-referrals')) return {}
  if (method === 'GET' && (path === '/public/help' || path === '/platform/help')) return helpFx
  // Platform -> Support calls (0280): a linked bot, a booking and its messages.
  if (method === 'GET' && path === '/platform/support-calls') return supportCallsFx
  if (method === 'GET' && path === '/platform/support-calls/groups')
    return [
      { jid: '120363025555555555@g.us', name: 'Studio AutoPilot Support', size: 6 },
      { jid: '120363026666666666@g.us', name: 'Team chat', size: 14 },
    ]
  if (method === 'PUT' && path === '/platform/support-calls/settings') {
    Object.assign(supportCallsFx.settings, body)
    return { ok: true }
  }
  if (method === 'PUT' && path.startsWith('/platform/support-calls/calendars/')) {
    const cal = supportCallsFx.calendars.find((c) => c.slot === Number(path.split('/').pop()))
    const b = body as { name: string | null; booking_url: string | null; ical_url?: string | null }
    if (cal) {
      cal.name = b.name || null
      cal.booking_url = b.booking_url || null
      if (b.ical_url !== undefined) Object.assign(cal, b.ical_url ? { address: 'calendar.google.com/…/basic.ics', checked_at: new Date().toISOString(), upcoming: 0 } : { address: null, checked_at: null, upcoming: 0 })
    }
    return { ok: true, error: null }
  }
  if (method === 'POST' && path === '/platform/support-calls/calendar/check') return { ok: true, error: null, booked: 1, moved: 0, cancelled: 0 }
  if (method === 'POST' && (path === '/platform/support-calls/test' || path === '/platform/support-calls/sample' || path === '/platform/support-calls/bot/logout')) return { ok: true }
  if (method === 'PUT' && path === '/platform/help/contacts') return Object.assign(helpFx, body as Record<string, unknown>)
  if (method === 'POST' && path === '/platform/help/faqs') {
    const faq = { id: uid(0x4e1 + helpFx.faqs.length), sort_order: helpFx.faqs.length * 10 + 10, ...(body as { question: string; answer: string }) }
    helpFx.faqs.push(faq)
    return faq
  }
  if (path.startsWith('/platform/help/')) return {}
  if (method === 'GET' && path === '/settings/getting-started')
    return { started_at: new Date().toISOString(), setup_closed: true, logo: true, package: false, enquiry: true, booking: false, quotation: false }
  if (method === 'PATCH' && path === '/settings/company') return companyFx
  if (method === 'GET' && path === '/settings/theme') return { ...themeState }
  if (method === 'PATCH' && path === '/settings/theme') {
    // Mirror the server, which writes `is_custom_theme ?? false` — a
    // preset-only PATCH turns the custom palette off. Merging blindly left it
    // on here, so the preview lied about what applying a preset does.
    const patch = body as Record<string, unknown>
    Object.assign(themeState, patch, { is_custom_theme: patch['is_custom_theme'] ?? false })
    return { ...themeState }
  }
  if (method === 'GET' && path === '/allocation') return atStage(slots, 'full')
  if (method === 'GET' && path === '/allocation/payout-memory') return { people: {}, roles: { 'Candid Photographer': [5000, 6000], 'Reels Editor': [4000] } }
  if (method === 'POST' && path === '/allocation') return { id: uid(0x5a), rates_saved: [] }
  if (method === 'POST' && path === '/allocation/batch') {
    const items = ((body as { items?: unknown[] } | undefined)?.items ?? []) as unknown[]
    return { results: items.map((_, index) => ({ index, id: uid(0x5b0 + index), error: null })) }
  }
  if (method === 'POST' && /^\/allocation\/[^/]+\/status$/.test(path)) return {}
  if (method === 'POST' && /^\/allocation\/[^/]+\/note$/.test(path)) return {}
  if (method === 'PATCH' && /^\/projects\/deliverables\/[^/]+\/note$/.test(path)) {
    return { internal_notes: (body as { note?: string | null } | undefined)?.note ?? null }
  }
  if (method === 'GET' && path === '/data/locations') return storageLocationsFx
  if (method === 'POST' && path === '/data/locations') {
    const created = { id: uid(0x77 + storageLocationsFx.length), name: 'New location', kind: 'drive', ...(body as object) }
    storageLocationsFx.push(created)
    return created
  }
  if (method === 'PATCH' && path.startsWith('/data/locations/')) {
    const id = path.split('/').pop()
    const loc = storageLocationsFx.find((l) => l.id === id)
    if (loc) Object.assign(loc, body as object)
    return loc ?? { id, name: 'Location', kind: 'drive' }
  }
  if (method === 'DELETE' && path.startsWith('/data/locations/')) return { archived: false }
  // The data board: every fixture record as a row of its own (no bookings in the preview).
  if (method === 'GET' && path.startsWith('/data/board')) {
    const recs = atStage(dataRecords, 'full') as { id: string; shoot_id: string | null; project_id: string | null; project_name: string | null; data_status: string; team_member_name?: string | null; requirement_name?: string | null; shoot_name?: string | null; shoot_date?: string | null; user_id?: string | null }[]
    return {
      rows: recs.map((r, i) => ({
        key: `r:${r.id}`,
        slot_id: null,
        record: r,
        stage: r.data_status,
        shoot_id: r.shoot_id,
        shoot_name: r.shoot_name ?? null,
        shoot_date: r.shoot_date ?? null,
        project_id: r.project_id,
        project_name: r.project_name,
        client_name: null,
        user_id: r.user_id ?? null,
        user_name: r.team_member_name ?? null,
        phone: null,
        role: r.requirement_name ?? null,
        start_at: null,
        end_at: null,
        age_days: 2 + i * 3,
      })),
      truncated: false,
    }
  }
  if (method === 'GET' && path === '/data/mine') return []
  if (method === 'GET' && (path === '/parties' || path.startsWith('/parties?'))) {
    const q = new URLSearchParams(path.split('?')[1] ?? '')
    const all = [
      { id: uid(0x7b1), name: 'Canvera Albums', kind: 'vendor', phone: '9820000001', email: null, gstin: '27ABCDE1234F1Z5', address: null, state: 'Maharashtra', is_active: true },
      { id: uid(0x7b2), name: 'Aman (drone)', kind: 'freelancer', phone: null, email: null, gstin: null, address: null, state: null, is_active: true },
      { id: uid(0x7b3), name: 'Old Print Shop', kind: 'vendor', phone: null, email: null, gstin: null, address: null, state: null, is_active: false },
    ]
    return all.filter(
      (p) =>
        (!q.get('kind') || p.kind === q.get('kind')) &&
        (!q.get('search') || p.name.toLowerCase().includes((q.get('search') ?? '').toLowerCase())) &&
        (!q.get('active') || String(p.is_active) === q.get('active')),
    )
  }
  if (method === 'POST' && path === '/parties') return { id: uid(0x7b4), kind: 'vendor', is_active: true, ...(body as object) }
  if (method === 'PATCH' && path.startsWith('/parties/')) return { id: path.split('/').pop(), name: 'Canvera Albums', kind: 'vendor', ...(body as object) }
  if (method === 'GET' && path === '/data/people')
    return [
      { id: uid(0x7a1), name: 'Sunil (DIT)', role: 'Freelance DIT', phone: '9810000000', is_active: true },
      { id: uid(0x7a2), name: 'Kabir', role: null, phone: null, is_active: false },
    ]
  if (method === 'POST' && path === '/data/people')
    return { id: uid(0x7a3), name: (body as { name: string }).name, role: null, phone: null, is_active: true }
  if (method === 'PATCH' && path.startsWith('/data/people/'))
    return { id: path.split('/').pop(), name: 'Sunil (DIT)', role: null, phone: null, is_active: true, ...(body as object) }
  if (method === 'POST' && path === '/data/bulk') {
    const b = body as { slot_ids?: string[]; record_ids?: string[] } | undefined
    return { updated: (b?.slot_ids?.length ?? 0) + (b?.record_ids?.length ?? 0), created: 0, skipped: 0 }
  }
  if (method === 'GET' && (path === '/data' || path.startsWith('/data?')))
    return atStage(dataRecords, 'full')
  if (method === 'POST' && path.includes('/verify')) return {}
  if (method === 'POST' && path === '/data') {
    const created = {
      data_type: null,
      project_id: null,
      project_name: null,
      shoot_id: null,
      primary_status: 'pending',
      backup_status: 'pending',
      primary_location_id: null,
      primary_location_name: null,
      backup_location_id: null,
      backup_location_name: null,
      card_count: 0,
      size_gb: 0,
      verified_at: null,
      created_at: new Date().toISOString(),
      ...(body as object),
      id: uid(0x78 + dataRecords.length),
    } as unknown as (typeof dataRecords)[number]
    created.primary_location_name = storageLocationsFx.find((l) => l.id === created.primary_location_id)?.name ?? null
    created.backup_location_name = storageLocationsFx.find((l) => l.id === created.backup_location_id)?.name ?? null
    withStage(created)
    dataRecords.push(created)
    return created
  }
  if (method === 'POST' && /^\/data\/[^/]+\/track$/.test(path)) {
    const id = path.split('/')[2]
    const r = dataRecords.find((x) => x.id === id) as Record<string, unknown> | undefined
    const b = body as { track: 'primary' | 'backup'; status: string }
    if (r) r[`${b.track}_status`] = b.status
    if (r) withStage(r)
    return r ?? {}
  }
  if (method === 'POST' && /^\/allocation\/[^/]+\/data$/.test(path)) {
    const id = path.split('/')[2]
    const sl = slots.find((x) => x.id === id) as Record<string, unknown> | undefined
    if (sl) Object.assign(sl, body as object)
    return {}
  }
  if (method === 'PATCH' && /^\/data\/[^/]+$/.test(path)) {
    const id = path.split('/').pop()
    const rec = dataRecords.find((r) => r.id === id)
    if (rec) {
      Object.assign(rec, body as object)
      rec.primary_location_name = storageLocationsFx.find((l) => l.id === rec.primary_location_id)?.name ?? null
      rec.backup_location_name = storageLocationsFx.find((l) => l.id === rec.backup_location_id)?.name ?? null
      withStage(rec)
    }
    return rec ?? null
  }
  if (method === 'DELETE' && /^\/data\/[^/]+$/.test(path)) return {}
  if (method === 'GET' && (path === '/work/submissions' || path.startsWith('/work/submissions?'))) return workSubs
  if (method === 'POST' && path === '/work/submissions') return { id: uid(0x8a) }
  if (method === 'POST' && /^\/work\/submissions\/[^/]+\/review$/.test(path)) return {}
  if (method === 'GET' && path === '/billing/states') return states
  if (method === 'GET' && path === '/billing/invoices') return atStage(invoices2, 'full')
  if (method === 'GET' && /^\/billing\/invoices\/[^/]+\/remind$/.test(path)) return reminderQuoteFx
  if (method === 'POST' && /^\/billing\/invoices\/[^/]+\/remind$/.test(path)) {
    reminderQuoteFx.free_used += 1
    reminderQuoteFx.month_emails += 1
    reminderQuoteFx.reminders_sent += 1
    reminderQuoteFx.last_sent_at = new Date().toISOString()
    return { id: uid(0x7cf), status: 'queued', error: null, cost_paise: 0, free_allowance: true, repeated: false }
  }
  if (method === 'GET' && path.startsWith('/billing/invoices/')) return invoiceDetailFx
  if (method === 'POST' && path === '/billing/invoices')
    return { id: uid(0x9a), invoice_number: 'INV-0004' }
  if (method === 'POST' && path.includes('/payments')) return {}
  if (method === 'GET' && (path === '/financials/expenses' || path.startsWith('/financials/expenses?')))
    return expensesFx
  if (method === 'POST' && path === '/financials/expenses') return expensesFx[0]
  if (method === 'GET' && path === '/financials/tax-rates') return [{ id: uid(0x7c5), name: 'GST 3%', rate: 3, is_active: true }]
  if (method === 'POST' && path === '/financials/tax-rates') return { id: uid(0x7c6), is_active: true, ...(body as object) }
  if (method === 'GET' && path === '/financials/projects') return projectFin
  if (method === 'GET' && path.startsWith('/financials/monthly-profit-summary'))
    return {
      month: '2026-09-01', basis: 'cash', alloc: 'equal', cash_received: 0, booked_revenue: 0, salary_cost: 0, office_fixed: 0,
      variable_cost: 0, fixed_total: 0, total_cost: 0, net_cash: 0, net_booked: 0, warnings: [], projects: [],
      salary_buckets: [
        { bucket: 'salaried', total: 85000 },
        { bucket: 'contractor', total: 42000 },
        { bucket: 'intern', total: 8000 },
      ],
    }
  if (method === 'GET' && path.startsWith('/financials/pnl')) return pnlFx(path)
  if (method === 'GET' && /^\/financials\/project\/[^/]+\/margin/.test(path)) {
    const id = path.split('/')[3] ?? ''
    return pnlFx(`/financials/pnl?from=2000-01-01&to=2100-12-31&basis=booked&project_id=${id}`).projects[0] ?? null
  }
  if (method === 'GET' && path.startsWith('/financials/profitability')) return profitabilityReportFx
  if (method === 'GET' && path.startsWith('/activity')) return activityLogFx
  if (method === 'POST' && path === '/activity') return { id: uid(0xea) }
  if (method === 'GET' && /^\/crm\/leads\/[^/]+\/timeline/.test(path)) return crmTimelineFx
  if (method === 'GET' && /^\/crm\/activities\/[^/]+\/ics$/.test(path)) return NOT_MOCKED
  if (method === 'POST' && path === '/crm/activities/call') return { activity: crmActivitiesFx[0], placed: false, provider: 'manual', call_sid: null, dial_url: 'tel:+919876500001' }
  if (method === 'POST' && path === '/crm/activities/meeting') return { activity: crmActivitiesFx[2], ics_url: '/crm/activities/x/ics' }
  if (method === 'POST' && path === '/crm/activities/email/sync') return { status: 'not_configured', provider: null, fetched: 0, imported: 0, unmatched: 0, message: 'Mailbox sync is not configured in preview.' }
  if (method === 'GET' && path.startsWith('/crm/activities/late')) {
    const now = Date.now()
    return { late: boardTasksFx().filter((t) => t.due_at && new Date(t.due_at).getTime() < now).length }
  }
  if (method === 'GET' && path.startsWith('/crm/activities')) return path.includes('open_tasks=1') ? (path.includes('lead_id=') ? crmActivitiesFx.filter((x) => x.type === 'task' && !x.done_at) : boardTasksFx()) : crmActivitiesFx
  if (method === 'POST' && path === '/crm/activities') return { ...crmActivitiesFx[0], id: uid(0xe9), ...(body as Record<string, unknown>) }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/activities/')) return {}
  if (method === 'GET' && path === '/crm/integrations') return crmIntegrationsFx
  if (method === 'PUT' && path.startsWith('/crm/integrations/')) return {}
  if (method === 'GET' && path === '/crm/pipelines') return crmPipelinesFx
  if (method === 'POST' && path === '/crm/pipelines') return { ...crmPipelinesFx[0], id: uid(0xd8), name: String((body as { name?: string }).name ?? 'Pipeline'), is_default: false }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/pipelines/') && !path.endsWith('/stages')) return {}
  if (method === 'POST' && /^\/crm\/pipelines\/[^/]+\/stages$/.test(path)) return crmPipelinesFx[0]
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/stages/')) return {}
  if (method === 'POST' && /^\/crm\/leads\/[^/]+\/stage$/.test(path))
    return { status: 'contacted', stage_id: String((body as { stage_id?: string }).stage_id ?? STAGE.contacted) }
  if (method === 'GET' && path === '/crm/lost-reasons') return crmLostReasonsFx
  if (method === 'POST' && path === '/crm/lost-reasons') return { id: uid(0xd9), label: String((body as { label?: string }).label ?? 'Other'), position: 9, is_active: true }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/lost-reasons/')) return {}
  if (method === 'GET' && path.startsWith('/crm/contacts/')) return crmContactsFx[0]
  if (method === 'GET' && path.startsWith('/crm/contacts')) return crmContactsFx
  if (method === 'POST' && path === '/crm/contacts') return { ...crmContactsFx[0], id: uid(0xda), ...(body as Record<string, unknown>) }
  if (method === 'PATCH' && path.startsWith('/crm/contacts/')) return {}
  if (method === 'GET' && path.startsWith('/crm/companies/')) return crmCompaniesFx[0]
  if (method === 'GET' && path.startsWith('/crm/companies')) return crmCompaniesFx
  if (method === 'POST' && path === '/crm/companies') return { ...crmCompaniesFx[0], id: uid(0xdb), ...(body as Record<string, unknown>) }
  if (method === 'PATCH' && path.startsWith('/crm/companies/')) return {}
  if (method === 'GET' && path.startsWith('/crm/forecast')) return crmForecastFx
  if (method === 'GET' && path.startsWith('/crm/quotes')) return crmQuotesFx
  if (method === 'POST' && path === '/crm/quotes')
    return { ...crmQuotesFx[0], id: uid(0xd0), ...(body as Record<string, unknown>) }
  if (method === 'POST' && /^\/crm\/quotes\/[^/]+\/send$/.test(path))
    return { url: 'https://app.example/quote/accept?token=demo', open_url: null, delivery: 'none' }
  if (method === 'POST' && /^\/crm\/quotes\/[^/]+\/outcome$/.test(path))
    return { status: String((body as { status?: string }).status ?? 'accepted') }
  if (method === 'DELETE' && path.startsWith('/crm/quotes/')) return {}
  if (method === 'GET' && path === '/crm/prefs') return crmPrefsFx
  if (method === 'GET' && path === '/subscription/brands') return { used: 1, limit: 3, is_owner: true, can_add: true, plan_name: 'Diamond Pro', plan_tier: 'pro' }
  if (method === 'PUT' && path === '/crm/prefs') return { ...crmPrefsFx, ...(body as Record<string, unknown>) }
  if (method === 'GET' && path.startsWith('/public/quote/')) return publicQuoteFx
  if (method === 'POST' && path.includes('/public/quote/')) return { ok: true }
  if (method === 'GET' && (path === '/crm/leads' || path.startsWith('/crm/leads?'))) {
    // outcome= splits by how a lead ended, as the API does; shape=card is the
    // same rows (the contract keeps only the card's fields).
    const outcome = new URLSearchParams(path.split('?')[1] ?? '').get('outcome')
    const closed = (l: { status: string }) => l.status === 'converted' || l.status === 'lost'
    const rows = dealLeads().filter((l) =>
      outcome === 'open' ? !closed(l) : outcome === 'won' ? l.status === 'converted' : outcome === 'lost' ? l.status === 'lost' : true,
    )
    return atStage(rows, 'partial')
  }
  // The paged reads (speed audit, 21 Nov): the mock has a handful of open
  // leads, so every one fits on the first page and filters are not applied.
  if (method === 'GET' && (path.startsWith('/crm/leads/page') || path.startsWith('/crm/leads/columns') || path.startsWith('/crm/leads/counts'))) {
    const open = atStage(dealLeads(), 'partial').filter((l) => l.status !== 'converted' && l.status !== 'lost') as Array<
      Record<string, unknown> & { stage_id?: string | null; deal_value?: number | null; status: string }
    >
    if (path.startsWith('/crm/leads/page')) return { items: open, next_cursor: null, total: open.length }
    if (path.startsWith('/crm/leads/counts')) {
      return { all: open.length, uncontacted: open.filter((l) => l.status === 'new' && !l.last_contacted_at).length }
    }
    const byStage = new Map<string | null, typeof open>()
    for (const l of open) byStage.set(l.stage_id ?? null, [...(byStage.get(l.stage_id ?? null) ?? []), l])
    const worth = (ls: typeof open) => ls.reduce((n, l) => n + (l.deal_value ?? 0), 0)
    return {
      columns: [...byStage].map(([stage_id, items]) => ({ stage_id, total: items.length, value: worth(items), items, next_cursor: null })),
      total: open.length,
      value: worth(open),
    }
  }
  if (method === 'GET' && path.startsWith('/crm/leads/summary')) {
    const open = atStage(dealLeads(), 'partial').filter((l) => l.status !== 'converted' && l.status !== 'lost')
    const byStage = new Map<string | null, { count: number; value: number }>()
    for (const l of open) {
      const k = (l as { stage_id?: string | null }).stage_id ?? null
      const at = byStage.get(k) ?? { count: 0, value: 0 }
      byStage.set(k, { count: at.count + 1, value: at.value + ((l as { deal_value?: number | null }).deal_value ?? 0) })
    }
    return {
      stages: [...byStage].map(([stage_id, v]) => ({ stage_id, ...v })),
      open_total: open.length,
      open_value: open.reduce((sum, l) => sum + ((l as { deal_value?: number | null }).deal_value ?? 0), 0),
      not_contacted: open.filter((l) => l.status === 'new' && !(l as { last_contacted_at?: string | null }).last_contacted_at).length,
    }
  }
  if (method === 'GET' && /^\/crm\/leads\/[0-9a-f-]{36}$/.test(path)) {
    const lead = dealLeads().find((l) => l.id === path.slice('/crm/leads/'.length))
    if (!lead) throw new Error('That lead was not found.')
    return lead
  }
  if (method === 'POST' && /^\/crm\/leads\/[^/]+\/send-template$/.test(path))
    return { url: waLink('919876543210', 'Hi'), rendered: 'Hi', delivery: 'link' }
  if (method === 'POST' && path === '/crm/leads/bulk') return { updated: 0, previous: [] }
  if (method === 'POST' && path === '/crm/leads/bulk/undo') return { restored: 0 }
  if (method === 'POST' && path === '/crm/leads/merge') return { merged: 1 }
  if (method === 'POST' && path === '/crm/leads/unmerge') return { restored: 1 }
  if (method === 'GET' && path === '/crm/duplicates') return []
  if (method === 'GET' && path === '/crm/templates') return crmTemplatesFx
  if (method === 'POST' && path === '/crm/templates')
    return { ...crmTemplatesFx[0], id: uid(0xc8), ...(body as Record<string, unknown>) }
  if (method === 'DELETE' && path.startsWith('/crm/templates/')) return {}
  if (method === 'GET' && path === '/crm/workflows') return crmWorkflowsFx
  if (method === 'POST' && path === '/crm/workflows') return { ...crmWorkflowsFx[0], id: uid(0xf5), ...(body as Record<string, unknown>), steps: crmWorkflowsFx[0]!.steps }
  if (method === 'POST' && /^\/crm\/workflows\/[^/]+\/enroll$/.test(path)) return { enrolled: 1 }
  if (method === 'GET' && /^\/crm\/workflows\/[^/]+\/enrollments$/.test(path)) return crmEnrollmentsFx
  if (method === 'GET' && path === '/crm/outbox') return crmOutboxFx
  if (method === 'GET' && /^\/crm\/leads\/[^/]+\/enrollments$/.test(path)) return crmEnrollmentsFx.filter((e) => e.status === 'active')
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/workflows/')) return {}
  if (method === 'POST' && path.startsWith('/crm/enrollments/')) return {}
  if (method === 'GET' && path === '/crm/scoring-rules') return crmScoringFx
  if (method === 'POST' && path === '/crm/scoring-rules') return { ...crmScoringFx[0], id: uid(0xf6), ...(body as Record<string, unknown>) }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/scoring-rules/')) return {}
  if (method === 'POST' && path === '/crm/scoring/recompute') return { rescored: 4 }
  if (method === 'GET' && path.startsWith('/crm/stats')) return crmStatsFx
  if (method === 'GET' && path.startsWith('/crm/team-stats')) return crmTeamStatsFx
  if (method === 'POST' && path === '/crm/imports/preview') return crmPreviewFx
  if (method === 'POST' && path === '/crm/imports/commit')
    return { created: 1, skipped: 0, invalid: 0, ids: [uid(0xbe)] }
  if (method === 'POST' && path === '/crm/distribution') return { id: uid(0xca) }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/distribution/')) return {}
  if (method === 'GET' && path === '/crm/views') return crmViewsFx
  if (method === 'POST' && path === '/crm/views')
    return { ...crmViewsFx[0], id: uid(0xcb), ...(body as Record<string, unknown>) }
  if (method === 'DELETE' && path.startsWith('/crm/views/')) return {}
  if (method === 'PATCH' && path.startsWith('/crm/views/')) return {}
  if (method === 'GET' && path === '/crm/settings') return { sla_hours: 24, hot_score: 60 }
  if (method === 'PATCH' && path === '/crm/settings') return { sla_hours: 24, hot_score: 60, ...(body as Record<string, unknown>) }
  if (method === 'GET' && path === '/crm/cadences') return crmCadencesFx
  if (method === 'POST' && path === '/crm/cadences') return { id: uid(0xcc) }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/cadences/')) return {}
  if (method === 'GET' && /^\/crm\/leads\/[^/]+\/cadence$/.test(path)) return null
  if (method === 'POST' && /^\/crm\/leads\/[^/]+\/cadence$/.test(path)) return { next_at: '2026-09-07T04:30:00Z' }
  if (method === 'DELETE' && /^\/crm\/leads\/[^/]+\/cadence$/.test(path)) return {}
  if (method === 'POST' && /^\/crm\/leads\/[^/]+\/convert$/.test(path))
    return { client_id: CLIENT.sharma, project_id: PROJ.p1 }
  if (method === 'GET' && path.startsWith('/cron/runs')) return cronRunsFx
  if (method === 'GET' && path.startsWith('/settings/audit')) return auditFx
  if (method === 'POST' && path === '/auth/change-password')
    return { access_token: 'mock-token', refresh_token: 'mock-refresh', token_type: 'bearer', expires_in: 1800 }
  if (method === 'GET' && path === '/shoots/my') return shootsFx
  if (method === 'PUT' && path.startsWith('/hr/attendance/')) return { id: uid(0xc2) }
  if (method === 'GET' && path === '/crm/distribution') return atStage(distributionFx, 'partial')
  if (method === 'GET' && path === '/crm/sources') return atStage(sourcesFx, 'partial')
  if (method === 'POST' && path === '/crm/sources')
    return {
      ...sourcesFx[0],
      id: uid(0xc7),
      ...(body as Record<string, unknown>),
      source_key: 'wf_' + '0'.repeat(29) + 'new',
      lead_count: 0,
      last_lead_at: null,
    }
  if ((method === 'PATCH' || method === 'DELETE') && path.startsWith('/crm/sources/')) return {}
  if (method === 'POST' && path === '/crm/leads')
    return {
      lead: {
        ...dealLeads()[3],
        id: uid(0xbf),
        ...(body as Record<string, unknown>),
        status: 'new',
        assignee_name: null,
      },
      created: true,
    }
  if (method === 'PATCH' && path.startsWith('/crm/leads/')) return {}
  if (method === 'GET' && path === '/hr/attendance/my') return attendanceFx
  // Two on, four off — the state most studios are actually in, and the one
  // worth seeing in the preview.
  if (method === 'GET' && path === '/settings/integrations')
    return {
      environment: 'development',
      items: [
        { key: 'email', label: 'Email (Resend)', configured: true,
          detail: 'Verification, invitations, quotations and receipts are delivered by the system.',
          requires: ['RESEND_API_KEY', 'EMAIL_FROM'] },
        { key: 'whatsapp', label: 'WhatsApp (Cloud API)', configured: false,
          detail: 'Opens wa.me with the text filled in, for someone to press send by hand. Nothing is delivered automatically.',
          requires: ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN'] },
        { key: 'calls', label: 'Click to call (Twilio)', configured: false,
          detail: 'Call only logs an activity. Dial the number yourself.',
          requires: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'] },
        { key: 'payments', label: 'Subscription payments (Razorpay)', configured: false,
          detail: 'Renewal cannot take a payment.',
          requires: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'] },
        { key: 'meta_leads', label: 'Meta lead ads', configured: false,
          detail: 'Only a generic JSON webhook works. Posts are not signature-verified.',
          requires: ['META_APP_ID', 'META_APP_SECRET', 'META_VERIFY_TOKEN'] },
        { key: 'errors', label: 'Error tracking (Sentry)', configured: true,
          detail: 'Errors, traces and nightly job check-ins are reported.',
          requires: ['SENTRY_DSN'] },
      ],
    }
  if (method === 'GET' && path === '/hr/location')
    return {
      lat: 19.076,
      lng: 72.8777,
      radius_m: 150,
      timezone: 'Asia/Kolkata',
      is_active: true,
      // A studio that has declared its working day, so the preview shows the
      // fields populated rather than the untouched state.
      expected_checkin_time: '10:00:00',
      late_grace_minutes: 15,
      missed_cutoff_time: '12:00:00',
    }
  if (method === 'PATCH' && path === '/hr/location')
    return { ...(body as Record<string, unknown>), timezone: 'Asia/Kolkata' }
  if (method === 'GET' && path.startsWith('/hr/attendance?')) return atStage(rosterFx, 'partial')
  if (method === 'GET' && path.startsWith('/hr/leave')) return path.includes('scope=team') ? leaveFx : leaveFx.filter((l) => l.user_id === uid(0xe1))
  if (method === 'POST' && path === '/hr/leave') return { id: uid(0xc8) }
  if (method === 'POST' && /^\/hr\/leave\/[^/]+\/(decide|cancel)$/.test(path)) return {}
  if (method === 'GET' && path.startsWith('/hr/corrections')) return correctionsFx
  if (method === 'POST' && path === '/hr/corrections') return { id: uid(0xc9) }
  if (method === 'POST' && /^\/hr\/corrections\/[^/]+\/decide$/.test(path)) return {}
  if (method === 'GET' && path.startsWith('/hr/holidays')) return holidaysFx
  if (method === 'POST' && path === '/hr/holidays') return { id: uid(0xca), ...(body as Record<string, unknown>) }
  if (method === 'DELETE' && path.startsWith('/hr/holidays/')) return {}
  if (method === 'GET' && path === '/hr/policy')
    return {
      weekly_off: [0], enabled: true, enabled_at: '2026-09-01T04:30:00Z', day_start: '10:00', grace_min: 15,
      day_end: '19:00', half_day_hours: 4, selfie_required: false, late_marks_per_half_day: 0,
    }
  if (method === 'PATCH' && path === '/hr/policy') return mockResponse('/hr/policy', 'GET')
  if (method === 'GET' && path.startsWith('/hr/today')) {
    const at = (h: number, m = 0) => new Date(new Date().setHours(h, m, 0, 0)).toISOString()
    const base = { avatar_url: null, check_out_at: null, place_name: null, distance_m: null, accuracy_m: null, selfie_file_id: null,
      source: null, closed_by_system: false, leave: null, shoot: null, expected: '10:00', grace: 15, late_minutes: 0 }
    return {
      date: todayInIndia(), enabled: true, day_off: null,
      rows: [
        { ...base, user_id: uid(0xa1), name: 'Rahul Sharma', status: 'present', check_in_at: at(9, 52), place_name: 'Studio', distance_m: 18, accuracy_m: 12, source: 'auto_login' },
        { ...base, user_id: uid(0xa2), name: 'Sneha Iyer', status: 'late', check_in_at: at(10, 37), late_minutes: 37, place_name: 'Studio', distance_m: 40, accuracy_m: 20 },
        { ...base, user_id: uid(0xa3), name: 'Arjun Mehta', status: null, check_in_at: null },
        { ...base, user_id: uid(0xa4), name: 'Vikram Rao', status: null, check_in_at: null, shoot: { name: 'Haldi', start_at: at(15), end_at: at(18), arrived_at: null } },
      ],
    }
  }
  if (method === 'GET' && path.startsWith('/hr/register')) {
    const month = new URL(`http://x${path}`).searchParams.get('month') ?? todayInIndia().slice(0, 7)
    const [y, m] = month.split('-').map(Number) as [number, number]
    const days = new Date(y, m, 0).getDate()
    const cells = Array.from({ length: days }, (_, i) => {
      const day = `${month}-${String(i + 1).padStart(2, '0')}`
      const dow = new Date(`${day}T12:00:00`).getDay()
      return { day, status: dow === 0 ? null : i % 9 === 4 ? 'late' : i % 13 === 6 ? 'absent' : 'present', source: null,
        day_off: dow === 0 ? 'Weekly off' : null, leave: null, leave_unpaid: false, shoot: i % 11 === 3 }
    })
    return { month, tracked_from: `${month}-01`, today: todayInIndia(), late_marks_per_half_day: 0,
      people: [{ user_id: uid(0xa1), name: 'Rahul Sharma', cells }, { user_id: uid(0xa2), name: 'Sneha Iyer', cells }] }
  }
  if (method === 'POST' && path === '/hr/check-out') return { id: uid(0xc1) }
  if (method === 'POST' && path === '/hr/check-in') return { id: uid(0xc0) }
  if (method === 'GET' && (path === '/notifications' || path.startsWith('/notifications?')))
    return notificationsFor(path)
  if (method === 'GET' && path === '/notifications/unread-count')
    return { unread_count: notifs.filter((n) => !n.read_at && !n.dismissed_at).length }
  if (method === 'POST' && path === '/notifications/read-all') {
    for (const n of notifs) n.read_at ??= new Date().toISOString()
    return {}
  }
  {
    const m = /^\/notifications\/([^/]+)\/(read|dismiss)$/.exec(path)
    const n = m && method === 'POST' ? notifs.find((x) => x.id === m[1]) : undefined
    if (m && n) {
      if (m[2] === 'read') n.read_at ??= new Date().toISOString()
      else n.dismissed_at ??= new Date().toISOString()
      return {}
    }
  }
  if (method === 'POST' && path.includes('/notifications/')) return {}
  if (method === 'GET' && (path === '/reminders' || path.startsWith('/reminders?'))) return remindersList()
  if (method === 'POST' && path === '/reminders') {
    const b = (body ?? {}) as Partial<(typeof remindersFx)[number]> & { assigned_to?: string | null }
    // A counter, not the list length: after a delete the length repeats an id.
    const id = uid(++reminderSeq)
    remindersFx.push({
      id,
      company_id: uid(0xaa),
      user_id: b.assigned_to ?? uid(1),
      created_by: uid(1),
      title: b.title ?? 'Reminder',
      description: b.description ?? null,
      priority: b.priority ?? 'medium',
      status: 'active',
      entity_type: b.entity_type ?? null,
      entity_id: b.entity_id ?? null,
      entity_name: null,
      due_at: b.due_at ?? null,
      created_at: new Date().toISOString(),
    })
    return { id }
  }
  {
    // Edit, complete, delete: kept, so the board shows what was just done.
    const m = /^\/reminders\/([^/]+)(\/status)?$/.exec(path)
    const at = m ? remindersFx.findIndex((r) => r.id === m[1]) : -1
    const r = remindersFx[at]
    if (m && r && (method === 'PATCH' || method === 'DELETE')) {
      const b = (body ?? {}) as Partial<(typeof remindersFx)[number]>
      if (method === 'DELETE') remindersFx.splice(at, 1)
      else if (m[2]) r.status = b.status ?? r.status
      else Object.assign(r, { ...b, entity_name: b.entity_id === r.entity_id ? r.entity_name : null })
      return { ok: true }
    }
  }
  if (method === 'GET' && path === '/subscription/plans') return plansFx
  // Wishes (0243): one couple with their dates, nothing else yet.
  if (method === 'GET' && /^\/wishes\/project\/[^/]+$/.test(path))
    return {
      client: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Priya Sharma', phone: '+919876543210', email: null },
      studio_name: 'Asha Studio',
      occasions: [
        { id: '00000000-0000-4000-8000-0000000000e1', client_id: '00000000-0000-4000-8000-0000000000c1', project_id: null, kind: 'birthday', person_name: 'Priya', month: 3, day: 14, year: null, wish: true, source: 'studio' },
        { id: '00000000-0000-4000-8000-0000000000e2', client_id: '00000000-0000-4000-8000-0000000000c1', project_id: null, kind: 'anniversary', person_name: '', month: 12, day: 12, year: 2026, wish: true, source: 'wedding_day' },
      ],
    }
  if (method === 'GET' && (/^\/wishes\/client\/[^/]+$/.test(path) || path.startsWith('/wishes/upcoming'))) return []
  if (method === 'GET' && /^\/client-details\/projects\/[^/]+$/.test(path)) return { sent_at: null, last_submitted_at: null, waiting: [] }
  if (method === 'POST' && /^\/client-details\/projects\/[^/]+$/.test(path)) return { url: 'http://localhost:5173/details/mock-token' }
  if (path.startsWith('/client-details/studio')) return { url: 'http://localhost:5173/details/mockstudio01' }
  // A trial studio: every plan is a plain purchase (0242).
  if (method === 'GET' && path === '/subscription/quotes') return []
  // Both price lists (0262/0263): regular for everyone, and the IPC Diamond members' one below it.
  if (method === 'GET' && path === '/public/plans') return tierPlansFx('regular')
  if (method === 'GET' && path === '/public/plans?list=member') return tierPlansFx('member')
  if (method === 'GET' && path === '/subscription/usage')
    return {
      plan_key: null,
      plan_name: null,
      tier: null,
      limits: {},
      includes: [],
      used: { projects: 21, leads: 140, invoices: 30, team_logins: 4, team_members: 9, enquiry_forms: 1, facebook_pages: 1, packages: 2, storage_mb: 120 },
      window_starts: null,
      window_ends: null,
      period: 'year',
    }
  if (method === 'POST' && path === '/subscription/order')
    return { order_id: uid(0xd0), amount: 5900 }
  if (method === 'POST' && path === '/subscription/activate')
    return { duplicate: false, expires_at: '2027-01-01T00:00:00Z' }
  if (method === 'GET' && path.startsWith('/public/terms/'))
    return {
      title: 'Terms & conditions', project_name: "Priya & Rahul's Wedding", client_name: 'Priya Sharma', client_phone: '+919876500001',
      company_name: 'Asha Studio', logo_url: null, company_phone: '+919876921126', company_email: 'hello@ashastudio.in',
      company_address: '12 Turner Road, Bandra West, Mumbai', payment_summary: null, expires_at: null, revoked: false,
      acknowledged_at: null, acknowledged_by_name: null, access_count: 1, document_number: 'T-0012', issued_at: '2026-10-20T10:00:00Z',
      total_cost: 350000,
      payment_terms: [
        { label: 'On booking', value: 30, mode: 'percentage', due_trigger: 'On booking' },
        { label: 'Before the wedding', value: 50, mode: 'percentage', due_trigger: '7 days before' },
        { label: 'On delivery', value: 20, mode: 'percentage', due_trigger: 'On delivery' },
      ],
      sections: [
        { heading: 'What we will shoot', body: 'Haldi, Mehendi, Wedding and Reception, with two photographers and one cinematographer on each day.' },
        { heading: 'Delivery', body: 'Edited photos within 30 days of the wedding, the film within 60 days, and the album after you pick your photos.' },
      ],
      body: Array.from({ length: 6 }, (_, i) =>
        `${i + 1}. ${['Booking', 'Payments', 'Travel and stay', 'Changes to dates', 'Delivery and backups', 'Use of photos'][i]}\nThe studio keeps the date only once the booking amount is received. Any change to the dates must be told at least 30 days before the event. Travel and stay outside the city are paid by the client. Raw files are kept for 6 months after delivery.`,
      ).join('\n\n'),
    }
  if (method === 'POST' && path.includes('/terms/') && path.endsWith('/ack')) return { ok: true }
  if (method === 'GET' && path === '/platform/studios') return platformStudiosFx
  // 0268: activity beside each studio, the offers list, and making one.
  if (method === 'GET' && path === '/platform/activity')
    return platformStudiosFx.map((st, i) => ({
      company_id: st.id, projects: [12, 3, 0][i % 3], invoices: [6, 1, 0][i % 3], leads: [40, 8, 0][i % 3], shoots: [20, 2, 0][i % 3],
      team: [5, 1, 0][i % 3], active_days_7: [5, 1, 0][i % 3], active_days_30: [22, 6, 0][i % 3],
      last_active: [new Date().toISOString(), new Date(Date.now() - 4 * 86_400_000).toISOString(), null][i % 3],
      last_made: null, bought: i % 3 === 0 && i > 0,
    }))
  if (method === 'GET' && path === '/platform/offers') return []
  if (method === 'POST' && path === '/platform/offers') return { made: 1, skipped: [] }
  if (method === 'GET' && path === '/subscription/offer')
    return { id: uid(0x0ff), percent: 20, tiers: ['starter', 'pro', 'max'], for_diamond: false, ends_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), note: 'For being one of our busiest studios' }
  if (method === 'POST' && path.startsWith('/subscription/offer/')) return { ok: true }
  if (method === 'GET' && path === '/platform/plans')
    return [
      { id: uid(0x7c1), key: 'diamond-annual', name: 'Diamond Annual', price: 18000, billing_interval: 'yearly', duration_days: 365, audience: 'diamond', is_active: true },
      { id: uid(0x7c2), key: 'outsider-annual', name: 'Studio Annual', price: 100000, billing_interval: 'yearly', duration_days: 365, audience: 'outsider', is_active: false, studios: 2 },
      { id: uid(0x7c5), key: 'starter_yearly', name: 'Starter', price: 17988, billing_interval: 'yearly', duration_days: 365, audience: 'outsider', is_active: true, tier: 'starter', sort_order: 10, studios: 9, limits: { projects: 30, leads: 30, invoices: 30, team_logins: 3, team_members: 10 } },
      { id: uid(0x7c6), key: 'pro_yearly', name: 'Pro', price: 29988, billing_interval: 'yearly', duration_days: 365, audience: 'outsider', is_active: true, tier: 'pro', sort_order: 20, studios: 14, limits: {} },
    ]
  if (method === 'GET' && path === '/platform/plans/counts') return { paying: 25, on_trial: 18 }
  if (path.startsWith('/calendar/link')) return { scope: path.includes('studio') ? 'studio' : 'mine', url: 'http://localhost:8787/public/calendar/demo-calendar-token-0000000000.ics' }
  if (method === 'PATCH' && path.startsWith('/platform/plans/')) return { ok: true }
  if (method === 'POST' && /^\/platform\/studios\/[^/]+\/assign-plan$/.test(path)) return { ok: true, until: '2027-10-01T00:00:00Z' }
  if (method === 'GET' && path === '/platform/payments/recovery')
    return {
      stuck: [
        { order_id: uid(0x7c3), company_id: uid(0x7c4), company_name: 'Mehta Studio', plan_name: 'Diamond Annual', amount: 21240, created_at: '2026-09-30T09:00:00Z', razorpay_order_id: 'order_Abc123', captured_payment_id: 'pay_Xyz789' },
      ],
      unmatched: [],
      can_check: false,
    }
  if (method === 'POST' && /^\/platform\/payments\/[^/]+\/credit$/.test(path)) return { expires_at: '2027-10-01T00:00:00Z', duplicate: false, payment_id: 'pay_Xyz789' }
  if (method === 'POST' && path === '/feedback/features') return { id: uid(0xfe1) }
  if (method === 'GET' && path.startsWith('/platform/feedback')) return feedbackFx
  if (method === 'PATCH' && path.startsWith('/platform/feedback/')) return {}
  if (method === 'GET' && path === '/platform/usage') return platformUsageFx
  if (method === 'POST' && /^\/platform\/studios\/[^/]+\/plan$/.test(path)) return { ok: true }
  {
    const m = messagingMock(method, path, body)
    if (m !== NOT_MOCKED) return m
  }
  // 204-style writes: return an empty object so the schema (z.any) passes.
  if (method === 'POST' && path === '/tasks/board/order') return {}
  if (method === 'PATCH' && path.includes('/status')) return {}
  return NOT_MOCKED
}

const platformStudiosFx = [
  {
    id: uid(0xaa),
    name: 'Demo Studio',
    owner_email: 'owner@demostudio.in',
    plan_gate: 'active',
    plan_expiry: '2027-01-01T00:00:00Z',
    user_count: 4,
    project_count: 4,
    created_at: '2026-05-01T10:00:00Z',
  },
  {
    id: uid(0xab),
    name: 'Lens & Light',
    owner_email: 'hi@lenslight.in',
    plan_gate: 'grandfathered',
    plan_expiry: null,
    user_count: 2,
    project_count: 7,
    created_at: '2026-06-12T10:00:00Z',
  },
  {
    id: uid(0xac),
    name: 'Frame Story',
    owner_email: 'team@framestory.in',
    plan_gate: 'grace',
    plan_expiry: '2026-08-01T00:00:00Z',
    user_count: 6,
    project_count: 12,
    created_at: '2026-03-20T10:00:00Z',
  },
  {
    id: uid(0xad),
    name: 'Old Studio',
    owner_email: 'x@old.in',
    plan_gate: 'expired',
    plan_expiry: '2026-04-01T00:00:00Z',
    user_count: 1,
    project_count: 2,
    created_at: '2025-11-02T10:00:00Z',
  },
]

const platformUsageFx = {
  studio_count: 4,
  active_studio_count: 2,
  total_users: 13,
  revenue_last_30d: 17700,
}

const storageLocationsFx = [
  { id: uid(0x74), name: 'Studio NAS', kind: 'nas' },
  { id: uid(0x75), name: 'Drive B', kind: 'drive' },
  { id: uid(0x76), name: 'Google Drive', kind: 'cloud' },
]

/**
 * The stage is the database's to work out (0160), so the mock works it out
 * too -- with the same rules -- rather than echoing whatever was sent.
 */
function withStage(r: object) {
  const x = r as Record<string, unknown>
  const people = members as { user_id: string; name: string }[]
  x.data_status = deriveStage({
    primary_status: (x.primary_status as 'pending') ?? 'pending',
    backup_status: (x.backup_status as 'pending') ?? 'pending',
    date_received: (x.date_received as string | null) ?? null,
    issue_found: !!x.issue_found,
    is_not_required: !!x.is_not_required,
  })
  if (x.copied_by_uid) x.copied_by_name = people.find((m) => m.user_id === x.copied_by_uid)?.name ?? null
  const sl = slots.find((s) => s.id === x.slot_id)
  if (sl) {
    x.user_id = sl.user_id
    x.user_name = sl.user_name
  }
}

const dataRecords = [
  {
    id: uid(0x71),
    data_label: 'CF Card A (Cam 1)',
    data_type: 'photo',
    project_id: PROJ.p1,
    project_name: 'Sharma Wedding',
    shoot_id: uid(0x61),
    primary_status: 'verified',
    backup_status: 'verified',
    primary_location_id: storageLocationsFx[0]!.id,
    primary_location_name: storageLocationsFx[0]!.name,
    backup_location_id: storageLocationsFx[2]!.id,
    backup_location_name: storageLocationsFx[2]!.name,
    card_count: 2,
    size_gb: 64.5,
    verified_at: '2026-07-02T09:00:00Z',
    created_at: '2026-07-01T09:00:00Z',
    // Rahul's Candid seat on the engagement shoot: data safe, both copies checked.
    slot_id: uid(0x51),
    user_id: uid(0xe1),
    user_name: 'Rahul Verma',
    team_member_name: 'Rahul Verma',
    requirement_name: 'Candid Photographer',
    copied_by_name: 'Sana Khan',
    data_status: 'verified',
  },
  {
    id: uid(0x72),
    data_label: 'SD Card B (Cam 2)',
    data_type: 'photo',
    project_id: PROJ.p1,
    project_name: 'Sharma Wedding',
    shoot_id: uid(0x61),
    primary_status: 'copied',
    backup_status: 'pending',
    primary_location_id: storageLocationsFx[1]!.id,
    primary_location_name: storageLocationsFx[1]!.name,
    backup_location_id: null,
    backup_location_name: null,
    card_count: 1,
    size_gb: 32,
    verified_at: null,
    created_at: '2026-07-01T09:05:00Z',
    data_status: 'copied',
  },
  {
    id: uid(0x73),
    data_label: 'Cinema drive',
    data_type: 'video',
    project_id: PROJ.p1,
    project_name: 'Sharma Wedding',
    shoot_id: uid(0x62),
    primary_status: 'copied',
    backup_status: 'copied',
    primary_location_id: null,
    primary_location_name: null,
    backup_location_id: null,
    backup_location_name: null,
    card_count: 4,
    size_gb: 512,
    verified_at: null,
    created_at: '2026-07-05T09:00:00Z',
    data_status: 'backed_up',
  },
]

const plansFx = [
  { id: uid(0xe0), key: 'starter', name: 'Starter', price: 2000, billing_interval: 'monthly' },
  { id: uid(0xe1a), key: 'pro', name: 'Pro', price: 5000, billing_interval: 'monthly' },
  {
    id: uid(0xe2a),
    key: 'studio',
    name: 'Studio (Yearly)',
    price: 50000,
    billing_interval: 'yearly',
  },
]

/** Starter, Pro and Studio Max yearly and monthly, at the regular price or the IPC Diamond member price. */
function tierPlansFx(list: 'regular' | 'member') {
  const member = list === 'member'
  const rows = [
    { tier: 'starter', name: 'Starter', y: member ? 1499 : 2999, m: member ? 1999 : 3999, limits: { projects: 30, leads: 30, invoices: 30, team_logins: 3, team_members: 10 } },
    { tier: 'pro', name: 'Pro', y: member ? 2499 : 4999, m: member ? 2999 : 5999, limits: {} },
    { tier: 'max', name: 'Studio Max', y: member ? 3999 : 7999, m: member ? 4999 : 9999, limits: {} },
  ] as const
  return rows.flatMap((r, i) => [
    {
      id: uid(0xa00 + i * 2 + (member ? 0x10 : 0)),
      key: `${r.tier}_yearly${member ? '' : '_regular'}`,
      name: member ? `Diamond ${r.name}` : r.name,
      price: r.y * 12,
      billing_interval: 'yearly',
      monthly_equivalent: r.y,
      sort_order: i * 2 + 1,
      badge: r.tier === 'pro' ? 'Most Popular' : null,
      tier: r.tier,
      limits: r.limits,
      includes: r.tier === 'max' ? ['white_label'] : [],
      features: r.tier === 'max' ? ['Everything unlimited, as many brands as you like', 'Photo Sharing App via Google Drive', 'Your own name, logo and WhatsApp number (white label)'] : r.tier === 'pro' ? ['Unlimited projects, leads and team', 'Photo Sharing App via Google Drive', 'Up to 3 brands on one login'] : ['30 projects a year', '3 team logins'],
    },
    {
      id: uid(0xa01 + i * 2 + (member ? 0x10 : 0)),
      key: `${r.tier}_monthly${member ? '' : '_regular'}`,
      name: member ? `Diamond ${r.name}` : r.name,
      price: r.m,
      billing_interval: 'monthly',
      monthly_equivalent: r.m,
      sort_order: i * 2 + 2,
      badge: r.tier === 'pro' ? 'Most Popular' : null,
      tier: r.tier,
      limits: r.limits,
      includes: r.tier === 'max' ? ['white_label'] : [],
      features: r.tier === 'max' ? ['Everything unlimited, as many brands as you like', 'Photo Sharing App via Google Drive', 'Your own name, logo and WhatsApp number (white label)'] : r.tier === 'pro' ? ['Unlimited projects, leads and team', 'Photo Sharing App via Google Drive', 'Up to 3 brands on one login'] : ['30 projects a year', '3 team logins'],
    },
  ])
}

/** An ISO time this long before the preview was opened, so the bell reads "25m ago", not a date. */
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

/**
 * Alerts, one of each look the bell's panel has to draw: unread and read, each
 * severity, with and without a body and a link. Like the theme, reads and
 * dismissals are remembered, so the badge and the list move when pressed.
 */
const notifs: {
  id: string
  type: string
  severity: 'info' | 'warning' | 'critical'
  title: string
  body: string | null
  read_at: string | null
  dismissed_at: string | null
  deep_link: string | null
  created_at: string
}[] = [
  {
    id: uid(0xf1),
    type: 'reminder',
    severity: 'info',
    title: 'Follow up: Wedding album (40 sheets) · Sharma Wedding',
    body: 'Ask Priya which cover photo she picked',
    read_at: null,
    dismissed_at: null,
    deep_link: `/projects/${PROJ.p1}?tab=deliverables&d=${uid(0xd1)}`,
    created_at: minutesAgo(25),
  },
  {
    id: uid(0xf2),
    type: 'work',
    severity: 'info',
    title: 'Album v1 was approved',
    body: 'Great work',
    read_at: null,
    dismissed_at: null,
    deep_link: '/my-work',
    created_at: minutesAgo(2 * 60 + 10),
  },
  {
    id: uid(0xf4),
    type: 'shoot.upcoming',
    severity: 'warning',
    title: 'Shoot coming up',
    body: 'Engagement shoot on 28 Sep',
    read_at: null,
    dismissed_at: null,
    deep_link: '/shoots/my',
    created_at: minutesAgo(26 * 60),
  },
  {
    id: uid(0xf3),
    type: 'invoice.overdue',
    severity: 'critical',
    title: 'INV-0001 is overdue',
    body: null,
    read_at: minutesAgo(3 * 24 * 60),
    dismissed_at: null,
    deep_link: '/billing',
    created_at: minutesAgo(12 * 24 * 60),
  },
]

/** GET /notifications with the filters the bell and the Alerts page send. */
function notificationsFor(path: string) {
  const q = new URLSearchParams(path.split('?')[1] ?? '')
  const flag = (k: string) => q.get(k) === '1' || q.get(k) === 'true'
  const limit = Number(q.get('limit')) || 50
  return notifs
    .filter((n) => flag('include_dismissed') || !n.dismissed_at)
    .filter((n) => !flag('unread_only') || !n.read_at)
    .filter((n) => !q.get('severity') || n.severity === q.get('severity'))
    .filter((n) => !q.get('type_prefix') || n.type.startsWith(q.get('type_prefix')!))
    .slice(0, limit)
}

/** Reminders set in the preview, "Remind me" included, so the board shows them. */
const remindersFx: {
  id: string
  company_id: string
  user_id: string
  created_by: string
  title: string
  description: string | null
  priority: 'low' | 'medium' | 'high' | 'urgent'
  status: 'active' | 'completed' | 'dismissed'
  entity_type: string | null
  entity_id: string | null
  entity_name: string | null
  due_at: string | null
  created_at: string
}[] = [
  {
    id: uid(0x7e1),
    company_id: uid(0xaa),
    user_id: uid(1),
    created_by: uid(1),
    title: 'Follow up: Sharma Wedding',
    description: 'Balance payment before the album goes out',
    priority: 'high',
    status: 'active',
    entity_type: 'project',
    entity_id: PROJ.p1,
    entity_name: 'Sharma Wedding',
    due_at: minutesAgo(-2 * 24 * 60),
    created_at: minutesAgo(3 * 24 * 60),
  },
]

let reminderSeq = 0x7e1

function remindersList() {
  const now = Date.now()
  const active = remindersFx.filter((r) => r.status === 'active')
  const today = new Date().toDateString()
  return {
    items: remindersFx,
    summary: {
      total_count: remindersFx.length,
      active_count: active.length,
      overdue_count: active.filter((r) => r.due_at && Date.parse(r.due_at) < now).length,
      due_today_count: active.filter((r) => r.due_at && new Date(r.due_at).toDateString() === today).length,
    },
  }
}

/** One of each shape the roster has to render: closed, still in, late, absent. */
const rosterFx = [
  {
    user_id: uid(0xe1),
    name: 'Rahul Sharma',
    email: 'rahul@demostudio.in',
    phone: '9811111111',
    engagement_type: 'in_house',
    status: 'present',
    check_in_at: '2026-09-01T03:34:00Z',
    check_out_at: '2026-09-01T12:04:00Z',
  },
  {
    user_id: uid(0xe3),
    name: 'Sana Khan',
    email: 'sana@demostudio.in',
    phone: '9833333333',
    engagement_type: 'in_house',
    status: 'present',
    check_in_at: '2026-09-01T04:02:00Z',
    check_out_at: null,
  },
  {
    user_id: uid(0xe2),
    name: 'Anita Desai',
    email: 'anita@demostudio.in',
    phone: null,
    engagement_type: 'freelancer',
    status: 'late',
    // 11:11 against a 10:00 start: seventy-one minutes, so the preview shows
    // the hours-and-minutes form rather than only the badge.
    late_minutes: 71,
    check_in_at: '2026-09-01T05:41:00Z',
    check_out_at: '2026-09-01T12:30:00Z',
  },
  {
    user_id: uid(0xe4),
    name: 'Imran Qureshi',
    email: null,
    phone: '9844444444',
    engagement_type: 'freelancer',
    status: 'absent',
    check_in_at: null,
    check_out_at: null,
  },
  {
    user_id: uid(0xe5),
    name: 'Meera Iyer',
    email: 'meera@demostudio.in',
    phone: '9855555555',
    engagement_type: 'in_house',
    status: 'absent',
    on_leave: true,
    check_in_at: null,
    check_out_at: null,
  },
]

const leaveFx = [
  {
    id: uid(0xd5),
    user_id: uid(0xe3),
    user_name: 'Sana Khan',
    kind: 'sick',
    start_date: '2026-09-29',
    end_date: '2026-09-30',
    half_day: false,
    reason: 'Fever -- doctor says two days of rest.',
    status: 'pending',
    decided_by_name: null,
    decided_at: null,
    decision_note: null,
    created_at: '2026-09-25T04:10:00Z',
  },
  {
    id: uid(0xd6),
    user_id: uid(0xe1),
    user_name: 'Rahul Sharma',
    kind: 'casual',
    start_date: '2026-10-06',
    end_date: '2026-10-06',
    half_day: true,
    reason: 'Bank work in the morning.',
    status: 'approved',
    decided_by_name: 'Priya Mehta',
    decided_at: '2026-09-24T06:00:00Z',
    decision_note: null,
    created_at: '2026-09-23T09:30:00Z',
  },
]

const correctionsFx = [
  {
    id: uid(0xd7),
    user_id: uid(0xe2),
    user_name: 'Anita Desai',
    a_date: '2026-09-22',
    check_in_at: '2026-09-22T04:25:00Z',
    check_out_at: '2026-09-22T12:40:00Z',
    reason: 'Was at the Bandra shoot all day; the app did not load at the venue.',
    status: 'pending',
    decision_note: null,
    created_at: '2026-09-23T05:00:00Z',
  },
]

const holidaysFx = [
  { id: uid(0xd8), holiday_date: '2026-10-02', name: 'Gandhi Jayanti' },
  { id: uid(0xd9), holiday_date: '2026-10-20', name: 'Dussehra' },
  { id: uid(0xda), holiday_date: '2026-11-08', name: 'Diwali' },
]

const attendanceFx = [
  {
    id: uid(0xd1),
    a_date: '2026-07-06',
    check_in_at: '2026-07-06T04:05:00Z',
    check_out_at: null,
    status: 'present',
  },
  {
    id: uid(0xd2),
    a_date: '2026-07-05',
    check_in_at: '2026-07-05T04:35:00Z',
    check_out_at: '2026-07-05T13:00:00Z',
    status: 'late',
  },
  { id: uid(0xd3), a_date: '2026-07-04', check_in_at: null, check_out_at: null, status: 'absent' },
]

/** Dates are relative to "now" so the due/overdue buckets are always live. */
const daysFromNow = (n: number, hour = 10) => {
  const at = new Date()
  at.setDate(at.getDate() + n)
  at.setHours(hour, 0, 0, 0)
  return at.toISOString()
}

const COMPANY = { verma: uid(0xde) }
const PIPELINE = uid(0xd0)
const STAGE = { new: uid(0xd1), contacted: uid(0xd2), qualified: uid(0xd3), proposal: uid(0xd4), won: uid(0xd5), lost: uid(0xd6) }
/** Deal fields for the fixtures above: a stage per status, a value on most. */
const STAGE_FOR: Record<string, string> = {
  new: STAGE.new,
  contacted: STAGE.contacted,
  qualified: STAGE.qualified,
  proposal_sent: STAGE.proposal,
  converted: STAGE.won,
  lost: STAGE.lost,
}
const withDeal = <T extends { status: string; name: string | null }>(l: T, i: number) => ({
  ...l,
  pipeline_id: PIPELINE,
  stage_id: STAGE_FOR[l.status] ?? STAGE.new,
  deal_value: i % 3 === 2 ? null : 60000 + i * 15000,
  close_date: i % 2 === 0 ? '2026-10-15' : null,
  title: i === 0 ? 'December wedding' : null,
  score: [72, 35, 10, 55, 20, 65][i % 6] ?? 0,
  crm_company_id: i === 1 ? COMPANY.verma : null,
  crm_company_name: i === 1 ? 'Verma Weddings' : null,
  // Availability (0193). The server derives this from shoots and the other
  // open leads; the mock spreads the three states across the list so the
  // preview shows a contested date, a taken one and a free one.
  date_status: i === 0 ? 'contested' : i === 2 ? 'booked' : 'free',
  date_wanted_by: i === 0 ? 2 : 1,
})
const dealLeads = () => rawLeads.map(withDeal)

const rawLeads = [
  {
    id: uid(0xb1),
    name: 'Priya & Arjun',
    phone: '9876500001',
    email: 'priya@x.in',
    source: 'facebook',
    status: 'new',
    assigned_to: uid(0xe1),
    assignee_name: 'Rahul',
    notes: 'Dec wedding, asked for two photographers.',
    follow_up_at: daysFromNow(-2),
    last_contacted_at: null,
    converted_at: null,
    is_hot: true,
    created_at: '2026-07-05T08:00:00Z',
  },
  {
    id: uid(0xb2),
    name: 'Meera',
    phone: '9876500002',
    email: null,
    source: 'webform',
    // Came through a partner's QR code (0274): the card says "via Riya Boutique".
    source_label: 'Enquiry form',
    partner_id: '00000000-0000-4000-8000-0000000008f1',
    partner_name: 'Riya Boutique',
    // Their QR's own questions, answered (0281).
    enquiry_occasion: "Priya & Rahul's wedding, 14 Feb",
    enquiry_answers: [
      { question: 'Bride side or groom side?', answer: 'Bride side' },
      { question: 'What did you like at this wedding?', answer: 'The candid photos and the drone shots at the pheras.' },
    ],
    status: 'contacted',
    assigned_to: uid(0xe3),
    assignee_name: 'Sana',
    notes: null,
    follow_up_at: daysFromNow(0, 16),
    last_contacted_at: daysFromNow(-3),
    converted_at: null,
    is_hot: false,
    created_at: '2026-07-04T08:00:00Z',
  },
  {
    id: uid(0xb3),
    name: 'Corporate Event',
    phone: '9876500003',
    email: 'events@co.in',
    source: 'referral',
    status: 'proposal_sent',
    assigned_to: uid(0xe1),
    assignee_name: 'Rahul',
    notes: 'Quote sent for a two-day conference shoot.',
    follow_up_at: daysFromNow(4),
    last_contacted_at: daysFromNow(-5),
    converted_at: null,
    is_hot: false,
    created_at: '2026-07-03T08:00:00Z',
  },
  {
    id: uid(0xb4),
    name: 'Walk-in enquiry',
    phone: '9876500004',
    email: null,
    source: 'enquiry',
    status: 'new',
    assigned_to: null,
    assignee_name: null,
    notes: null,
    follow_up_at: null,
    last_contacted_at: null,
    converted_at: null,
    is_hot: false,
    created_at: '2026-07-02T08:00:00Z',
  },
  {
    id: uid(0xb5),
    name: 'Kapoor Family',
    phone: '9876500005',
    email: null,
    source: 'referral',
    status: 'converted',
    assigned_to: uid(0xe3),
    assignee_name: 'Sana',
    notes: 'Booked the pre-wedding package.',
    follow_up_at: null,
    last_contacted_at: daysFromNow(-12),
    converted_at: daysFromNow(-6),
    is_hot: false,
    created_at: '2026-06-20T08:00:00Z',
  },
]

const sourcesFx = [
  {
    id: uid(0xc5),
    label: 'Website contact form',
    source_key: 'wf_9f2c41ba7e5d4a1b8c3e6f0d2a4b7c91',
    kind: 'webform',
    is_active: true,
    created_at: '2026-06-01T10:00:00Z',
    lead_count: 2,
    last_lead_at: '2026-07-04T08:00:00Z',
  },
  {
    id: uid(0xc6),
    label: 'Meta — Wedding campaign',
    source_key: 'mt_3a7e91c05b2d4e6f8a1c3b5d7e9f0a2c',
    kind: 'meta',
    is_active: false,
    created_at: '2026-05-12T10:00:00Z',
    lead_count: 1,
    last_lead_at: '2026-07-05T08:00:00Z',
  },
]

const distributionFx = [
  { id: uid(0xba), user_id: uid(0xe1), user_name: 'Rahul Sharma', priority: 0, is_active: true, lead_count: 2 },
  { id: uid(0xbb), user_id: uid(0xe3), user_name: 'Sana Khan', priority: 1, is_active: true, lead_count: 1 },
]

const expensesFx = [
  {
    id: uid(0xa1),
    project_id: PROJ.p1,
    party_id: null,
    party_name: null,
    category: 'Travel',
    description: 'Outstation shoot',
    amount: 15000,
    expense_date: '2026-06-20',
    gst_treatment: 'non_gst',
    gst_rate: null,
    is_fixed_overhead: false,
  },
  {
    id: uid(0xa2),
    project_id: null,
    party_id: null,
    party_name: null,
    category: 'Rent',
    description: 'Studio rent',
    amount: 40000,
    expense_date: '2026-06-01',
    gst_treatment: 'gst_applicable',
    gst_rate: 18,
    is_fixed_overhead: true,
  },
  {
    id: uid(0xa3),
    project_id: PROJ.p3,
    party_id: null,
    party_name: null,
    category: 'Props',
    description: 'Product staging',
    amount: 8000,
    expense_date: '2026-06-28',
    gst_treatment: 'non_gst',
    gst_rate: null,
    is_fixed_overhead: false,
  },
]

const projectFin = [
  {
    project_id: PROJ.p1,
    name: 'Sharma Wedding',
    revenue: 227000,
    received: 150000,
    direct_team_cost: 40000,
    project_expenses: 15000,
    gross_profit: 172000,
    balance_pending: 77000,
  },
  {
    project_id: PROJ.p3,
    name: 'Nova Product Shoot',
    revenue: 72000,
    received: 72000,
    direct_team_cost: 18000,
    project_expenses: 8000,
    gross_profit: 46000,
    balance_pending: 0,
  },
]

const profitabilityReportFx = {
  items: projectFin.map((p) => ({
    project_id: p.project_id,
    project_name: p.name,
    client_id: CLIENT.sharma,
    client_name: p.name === 'Sharma Wedding' ? 'Sharma Family' : 'Nova Events',
    project_status: 'active',
    created_at: '2026-06-01T10:00:00Z',
    project_total_value: p.revenue,
    paid_income: p.received,
    receivables: p.revenue - p.received,
    company_expense_total: p.project_expenses,
    gross_profit: p.gross_profit,
    expected_project_profit: p.gross_profit,
    gross_margin: p.revenue ? Math.round((p.gross_profit / p.revenue) * 100) : 0,
    expected_margin: p.revenue ? Math.round((p.gross_profit / p.revenue) * 100) : 0,
    collection_rate: p.revenue ? Math.round((p.received / p.revenue) * 100) : 0,
    expense_ratio: p.revenue ? Math.round((p.project_expenses / p.revenue) * 100) : 0,
    balance_status: p.balance_pending > 0 ? 'pending' : 'settled',
    profitability_status: 'healthy',
    attention_flags: [] as string[],
  })),
  summary: {
    project_count: projectFin.length,
    total_project_value: projectFin.reduce((s, p) => s + p.revenue, 0),
    total_paid_income: projectFin.reduce((s, p) => s + p.received, 0),
    total_receivables: projectFin.reduce((s, p) => s + (p.revenue - p.received), 0),
    total_company_expenses: projectFin.reduce((s, p) => s + p.project_expenses, 0),
    total_gross_profit: projectFin.reduce((s, p) => s + p.gross_profit, 0),
    average_gross_margin: 70,
    average_collection_rate: 90,
    loss_project_count: 0,
    pending_project_count: projectFin.filter((p) => p.balance_pending > 0).length,
    over_collected_project_count: 0,
  },
  pagination: { page: 1, page_size: 50, total_count: projectFin.length, total_pages: 1 },
}

const activityLogFx = {
  items: [
    {
      id: uid(0xeb),
      user_id: uid(0x1),
      user_name: 'Demo Owner',
      action: 'company.update',
      entity_type: 'company',
      entity_id: null,
      metadata: { name: 'Demo Studio' },
      created_at: '2026-09-05T13:00:00Z',
    },
    {
      id: uid(0xec),
      user_id: uid(0x1),
      user_name: 'Demo Owner',
      action: 'lead.created',
      entity_type: 'lead',
      entity_id: uid(0xb1),
      metadata: { name: 'Priya & Arjun' },
      created_at: '2026-09-05T10:00:00Z',
    },
    {
      id: uid(0xed),
      user_id: uid(0xe1),
      user_name: 'Rahul Sharma',
      action: 'task.completed',
      entity_type: 'task',
      entity_id: null,
      metadata: { title: 'Edit teaser' },
      created_at: '2026-09-04T16:30:00Z',
    },
  ],
  next_cursor: null,
}

const invoiceDetailFx = {
  id: uid(0x91),
  invoice_number: 'INV-0001',
  invoice_date: '2026-06-10',
  status: 'partial',
  place_of_supply: '27',
  client_name: 'Sharma Family',
  subtotal: 120000,
  discount: 0,
  taxable: 120000,
  tax: 20400,
  total: 140400,
  amount_paid: 100000,
  balance_due: 40400,
  created_at: '2026-06-10T10:00:00Z',
  items: [
    {
      id: uid(0x9b1),
      description: 'Photography package',
      quantity: 1,
      rate: 100000,
      amount: 100000,
      gst_rate: 18,
      cgst: 9000,
      sgst: 9000,
      igst: 0,
    },
    {
      id: uid(0x9b2),
      description: 'Wedding album',
      quantity: 2,
      rate: 10000,
      amount: 20000,
      gst_rate: 12,
      cgst: 1200,
      sgst: 1200,
      igst: 0,
    },
  ],
  payments: [{ id: uid(0x9c1), amount: 100000, paid_on: '2026-06-12', mode: 'upi' }],
}

const states = [
  { code: '27', name: 'Maharashtra' },
  { code: '07', name: 'Delhi' },
  { code: '29', name: 'Karnataka' },
  { code: '33', name: 'Tamil Nadu' },
]

const invoices2 = [
  {
    id: uid(0x91),
    invoice_number: 'INV-0001',
    client_name: 'Sharma Family',
    invoice_date: '2026-06-10',
    total: 140400,
    balance_due: 40400,
    status: 'partial',
  },
  {
    id: uid(0x92),
    invoice_number: 'INV-0002',
    client_name: 'Verma Weddings',
    invoice_date: '2026-06-18',
    total: 90000,
    balance_due: 0,
    status: 'paid',
  },
  {
    id: uid(0x93),
    invoice_number: 'INV-0003',
    client_name: 'Nova Events',
    invoice_date: '2026-07-01',
    total: 72000,
    balance_due: 72000,
    status: 'sent',
  },
]

const workSubs = [
  {
    id: uid(0x81),
    project_id: PROJ.p1,
    task_id: null,
    submission_link: 'https://drive.google.com/album-v1',
    location_note: null,
    title: 'Wedding album — first cut',
    submitted_by_name: 'Rajesh Kumar',
    notes: 'First album cut',
    status: 'submitted',
    review_notes: null,
    created_at: '2026-07-03T08:00:00Z',
  },
  {
    id: uid(0x82),
    project_id: PROJ.p1,
    task_id: null,
    submission_link: 'https://drive.google.com/film-v2',
    location_note: null,
    title: 'Highlight film',
    submitted_by_name: 'Anita Rao',
    notes: 'Highlight film',
    status: 'approved',
    review_notes: 'Great work',
    created_at: '2026-07-01T08:00:00Z',
  },
  {
    id: uid(0x83),
    project_id: PROJ.p2,
    task_id: null,
    submission_link: 'https://drive.google.com/teaser',
    title: 'Teaser reel',
    submitted_by_name: 'Rajesh Kumar',
    location_note: null,
    notes: null,
    status: 'rejected',
    review_notes: 'Re-grade the outdoor shots',
    created_at: '2026-06-28T08:00:00Z',
  },
  {
    id: uid(0x84),
    project_id: PROJ.p1,
    task_id: null,
    title: 'Pre-wedding edits',
    submitted_by_name: 'Anita Rao',
    submission_link: 'https://drive.google.com/prewed',
    location_note: null,
    notes: null,
    status: 'sent',
    review_notes: null,
    created_at: '2026-06-25T08:00:00Z',
  },
]

const teamPick = (
  id: number,
  name: string,
  roleNames: string[],
  over: Partial<{ role: string; engagement_type: string; payout_type: string; freelancer_rate: number; phone: string }> = {},
) => ({
  user_id: uid(id),
  name,
  role: over.role ?? 'employee',
  role_names: roleNames,
  engagement_type: over.engagement_type ?? 'in_house',
  phone: over.phone ?? null,
  email: null,
  payout_type: over.payout_type ?? null,
  freelancer_rate: over.freelancer_rate ?? null,
})

// Job roles and pay so the assign desk shows role matches, who is busy, and a
// freelancer's rate pre-filling the payout.
const members = [
  teamPick(0xe1, 'Rahul Verma', ['Candid Photographer'], { payout_type: 'salary' }),
  teamPick(0xe2, 'Anita Rao', ['Cinematographer'], { payout_type: 'salary' }),
  teamPick(0xe3, 'Sana Khan', ['Video Editor'], { role: 'manager' }),
  teamPick(0xe4, 'Vikram Singh', ['Candid Photographer', 'Traditional Photographer'], {
    engagement_type: 'freelancer',
    payout_type: 'per_shoot',
    freelancer_rate: 12000,
  }),
  teamPick(0xe5, 'Meera Iyer', ['Traditional Videographer'], {
    engagement_type: 'freelancer',
    payout_type: 'per_day',
    freelancer_rate: 9000,
  }),
  teamPick(0xe6, 'Arjun Das', ['Drone Operator'], { engagement_type: 'freelancer', payout_type: 'per_shoot', freelancer_rate: 7000 }),
  teamPick(0xe7, 'Kavya Nair', ['Photographer'], { engagement_type: 'freelancer', payout_type: 'per_shoot', freelancer_rate: 10000 }),
]

const bundlesFx = [
  {
    id: uid(0xd6),
    name: 'Wedding editing',
    items: [
      { id: uid(0xd61), title: 'Cull and select', priority: 'high', sort_order: 0 },
      { id: uid(0xd62), title: 'Colour grade', priority: 'medium', sort_order: 1 },
      { id: uid(0xd63), title: 'Album layout', priority: 'medium', sort_order: 2 },
      { id: uid(0xd64), title: 'Client review', priority: 'low', sort_order: 3 },
    ],
  },
  {
    id: uid(0xd7),
    name: 'Shoot preparation',
    items: [
      { id: uid(0xd71), title: 'Confirm call sheet', priority: 'urgent', sort_order: 0 },
      { id: uid(0xd72), title: 'Charge batteries and format cards', priority: 'high', sort_order: 1 },
    ],
  },
]

const deliverableSetsFx = [
  {
    id: uid(0x78),
    name: 'House standard',
    items: [
      { title: 'Edited Photos', is_additional_charge: false, additional_charge_amount: 0, show_on_quotation: true },
      { title: 'Wedding Teaser', is_additional_charge: false, additional_charge_amount: 0, show_on_quotation: true },
      { title: 'Drone Shots', is_additional_charge: true, additional_charge_amount: 15000, show_on_quotation: true },
    ],
  },
]

/** Templates → Deliverable types: one number left blank, so the guess shows. */
const deliverableTypesFx: {
  id: string
  title: string
  due_days: number | null
  due_basis: string | null
  work_days: number | null
  is_archived: boolean
}[] = [
  { id: uid(0x7d1), title: 'Photo Album', due_days: 90, due_basis: 'after_wedding_day', work_days: 20, is_archived: false },
  { id: uid(0x7d2), title: 'Highlight Film', due_days: 30, due_basis: null, work_days: 12, is_archived: false },
  { id: uid(0x7d3), title: 'Edited Photos', due_days: 21, due_basis: 'after_last_shoot', work_days: null, is_archived: false },
  { id: uid(0x7d4), title: 'Instagram Reels Pack', due_days: 14, due_basis: null, work_days: 5, is_archived: false },
]

const ROLE = { photographer: uid(0xf1), editor: uid(0xf2), drone: uid(0xf3) }

const enquiriesFx = [
  {
    id: uid(0xe2),
    name: 'Meera Iyer',
    phone: '9812000001',
    email: 'meera@example.com',
    message: 'Wedding in December, looking for candid plus a film.',
    source: 'website',
    enquiry_status: 'new' as const,
    assigned_to: null,
    assigned_to_name: null,
    converted_lead_id: null,
    created_at: '2026-09-05T09:10:00Z',
  },
  {
    id: uid(0xe3),
    name: 'Arjun Nair',
    phone: '9812000002',
    email: null,
    message: 'Asked about pre-wedding packages in Goa.',
    source: 'instagram',
    enquiry_status: 'contacted' as const,
    assigned_to: uid(0x3),
    assigned_to_name: 'Rahul Sharma',
    converted_lead_id: null,
    created_at: '2026-09-03T14:20:00Z',
  },
  {
    id: uid(0xe4),
    name: 'Kavya Reddy',
    phone: '9812000003',
    email: 'kavya@example.com',
    message: null,
    source: 'referral',
    enquiry_status: 'converted' as const,
    assigned_to: uid(0x3),
    assigned_to_name: 'Rahul Sharma',
    converted_lead_id: uid(0xe9),
    created_at: '2026-08-28T11:00:00Z',
  },
]

const enquirySummaryFx = {
  total_count: 3,
  open_count: 2,
  new_count: 1,
  reviewed_count: 0,
  contacted_count: 1,
  converted_count: 1,
  closed_count: 0,
}

const publicQuotationFx = {
  snapshot: {
    items: [
      { title: 'Traditional Photography', chargeable: false, amount: 0 },
      { title: 'Candid Photography', chargeable: false, amount: 0 },
      { title: 'Wedding Album', chargeable: false, amount: 0 },
      { title: 'Drone Shots', chargeable: true, amount: 15000 },
    ],
    package_cost: 150000,
    add_ons: 15000,
    total: 165000,
    project_name: 'Sharma Wedding',
  },
  notes: 'Valid for 30 days. 50% advance confirms the date.',
  accepted_at: null,
  accepted_by_name: null,
  declined_at: null,
  client_name: 'Sharma Family',
  company_name: 'Demo Studio',
}

const publicReceiptFx = {
  amount: 50000,
  paid_on: '2026-07-20',
  mode: 'upi',
  reference: 'UPI/2026/0720',
  project_name: 'Sharma Wedding',
  client_name: 'Sharma Family',
  company_name: 'Demo Studio',
  total_cost: 165000,
  received_total: 50000,
}

const publicDeliveryFx = {
  submission_link: 'https://drive.example/sharma-wedding',
  notes: 'Full set of edited photographs and the highlight film.',
  delivered_at: '2026-09-01T10:00:00Z',
  project_name: 'Sharma Wedding',
  client_name: 'Sharma Family',
  company_name: 'Demo Studio',
}

const clientPortalStatusFx = {
  link: {
    id: uid(0x7a1),
    created_at: '2026-09-20T06:00:00Z',
    expires_at: null,
    show_payments: true,
    show_team: true,
    allow_feedback: true,
    last_viewed_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    view_count: 4,
  },
  recent_feedback: [
    {
      id: uid(0x7b1),
      deliverable_id: uid(0x7d1),
      deliverable_title: 'Wedding album',
      kind: 'change_requested',
      message: 'Could the photos on page 4 be a little brighter?',
      created_at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
    },
  ],
}

const publicClientPortalFx = {
  // The Frameline gallery card (0261): live galleries carry no couple's PIN while face privacy is off.
  gallery: { url: 'https://frameline-gallery.pages.dev/7KQ2M9X', pin: '4821', full_access_pin: null },
  studio: {
    name: 'Demo Studio',
    logo_url: null,
    phone: '+91 98765 43210',
    email: 'hello@demostudio.in',
    website: 'https://demostudio.in',
    city: 'Jaipur',
    brand_color: '#8a2d3b',
    theme_preset: 'ipc_classic',
  },
  project: { name: 'Ananya & Rohan — Wedding', client_name: 'Ananya & Rohan', status: 'active' },
  options: { show_payments: true, allow_feedback: true, expires_at: null },
  shoots: [
    {
      id: uid(0x7c1),
      name: 'Pre-wedding',
      shoot_date: '2026-09-02',
      start_at: '2026-09-02T01:30:00Z',
      end_at: '2026-09-02T06:30:00Z',
      location: 'Amer Fort, Jaipur',
      map_link: null,
      status: 'completed',
      team: [{ first_name: 'Priya', role: 'Candid photographer' }],
    },
    {
      id: uid(0x7c2),
      name: 'Haldi & Mehendi',
      shoot_date: '2026-11-21',
      start_at: '2026-11-21T04:30:00Z',
      end_at: '2026-11-21T12:30:00Z',
      location: 'The Leela Palace, Udaipur',
      map_link: null,
      status: 'planned',
      team: [
        { first_name: 'Priya', role: 'Candid photographer' },
        { first_name: 'Arjun', role: 'Cinematographer' },
      ],
    },
    {
      id: uid(0x7c3),
      name: 'Wedding day',
      shoot_date: '2026-11-22',
      start_at: null,
      end_at: null,
      location: 'The Leela Palace, Udaipur',
      map_link: null,
      status: 'planned',
      team: [],
    },
  ],
  deliverables: [
    {
      id: uid(0x7d2),
      title: 'Pre-wedding film',
      description: 'A 3-minute film from your Amer Fort shoot.',
      status: 'ready',
      expected_date: '2026-09-20',
      delivered_at: '2026-09-18T10:00:00Z',
      delivery_link: 'https://drive.google.com/demo-film',
      shoot_name: 'Pre-wedding',
      feedback: { kind: 'approved', message: null, created_at: '2026-09-19T08:00:00Z' },
    },
    {
      id: uid(0x7d1),
      title: 'Wedding album',
      description: null,
      status: 'in_progress',
      expected_date: '2027-01-15',
      delivered_at: null,
      delivery_link: null,
      shoot_name: 'Wedding day',
      feedback: null,
    },
    {
      id: uid(0x7d3),
      title: 'Highlight film',
      description: null,
      status: 'not_started',
      expected_date: null,
      delivered_at: null,
      delivery_link: null,
      shoot_name: null,
      feedback: null,
    },
  ],
  money: {
    total: 350000,
    received: 150000,
    balance: 200000,
    invoices: [
      { id: uid(0x91), invoice_number: 'INV-0001', invoice_date: '2026-06-10', due_date: '2026-11-15', status: 'partial', total: 140400, balance_due: 40400 },
    ],
  },
  terms: [
    { id: uid(0x7e1), title: 'Wedding photography agreement', sent_at: '2026-06-01T06:00:00Z', agreed_at: '2026-06-02T09:00:00Z', agreed_by: 'Ananya' },
  ],
}

const publicTeamTermsFx = {
  status: 'viewed' as const,
  mode: 'acknowledgement_required' as const,
  recipient_name: 'Anita Desai',
  role_name: 'Photographer',
  rendered_body:
    'Photographer & Cinematographer Undertaking\n\nThis undertaking is executed on 2026-07-20 between Demo Studio, having its office at 12 MG Road, Mumbai (the "Company"), and Anita Desai (the "Team Member"), assigned as Photographer for Engagement shoot under project Sharma Wedding scheduled on 2026-08-10.\n\nConfidential Information\nThe Team Member shall maintain strict confidentiality of all client and project information.\n\nAcknowledgement\nBy acknowledging this document electronically, the Team Member confirms that they have read, understood, and agreed to all terms above.',
  acknowledged_at: null,
  acknowledged_by_name: null,
  expires_at: '2026-09-18T09:00:00Z',
  shoot_name: 'Engagement shoot',
  shoot_date: '2026-08-10',
  project_name: 'Sharma Wedding',
  company_name: 'Demo Studio',
}

const teamTermsFx = [
  {
    id: uid(0xb1),
    title: 'Photographer & Cinematographer Undertaking',
    description: 'For anyone shooting on the day.',
    body: 'The Team Member is booked as {{role}} for {{shoot_name}} on {{shoot_date}}.',
    mode: 'acknowledgement_required' as const,
    validity_days: 60,
    category: 'production' as const,
    version: 2,
    is_active: true,
    archived_at: null,
    role_ids: [ROLE.photographer],
    send_count: 3,
  },
  {
    id: uid(0xb2),
    title: 'Shoot Day Call Sheet',
    description: 'Reporting time and dress code. Nothing to sign.',
    body: 'Report by {{reporting_time}} at {{shoot_name}}.',
    mode: 'send_only' as const,
    validity_days: null,
    category: 'general' as const,
    version: 1,
    is_active: true,
    archived_at: null,
    role_ids: [],
    send_count: 0,
  },
]

const termsDocumentsFx = [
  {
    id: uid(0xbb),
    project_id: PROJ.p1,
    project_name: 'Sharma Wedding',
    client_name: 'Sharma Family',
    client_phone: '9876543210',
    acknowledged_at: '2026-06-05T10:00:00Z',
    acknowledged_by_name: 'Sharma Family',
    has_active_link: false,
    link_expires_at: null,
    created_at: '2026-06-01T10:00:00Z',
  },
]

/** What the in-app document viewer reads — the studio's own copy. */
const termsDocumentPayloadFx = {
  title: 'Wedding photography — terms & agreement',
  body: [
    '1. Booking is confirmed on receipt of the booking amount.',
    '2. The shoot date is held only against a confirmed booking.',
    '3. Edited photographs are delivered within 45 working days of the event.',
    '4. Raw footage remains with the studio and is not part of the deliverables.',
    '5. Travel and stay outside city limits are billed at actuals.',
  ].join('\n\n'),
  project_name: 'Sharma Wedding',
  client_name: 'Sharma Family',
  client_phone: '9876543210',
  company_name: 'IPC Studios',
  logo_url: null,
  company_phone: '9820000000',
  company_email: 'hello@ipcstudios.test',
  company_address: '2nd Floor, Linking Road\nBandra West, Mumbai 400050',
  payment_summary: null,
  sections: [
    { heading: 'Cancellation', body: 'The booking amount is non-refundable within 30 days of the event.' },
  ],
  expires_at: null,
  revoked: false,
  acknowledged_at: '2026-06-05T10:00:00Z',
  acknowledged_by_name: 'Sharma Family',
  access_count: 3,
  company_legal_name: 'IPC Studios Private Limited',
  company_website: 'ipcstudios.test',
  client_email: 'sharma@example.test',
  client_address: 'Juhu, Mumbai',
  gstin: '27AAAAA0000A1Z5',
  document_number: 'T-1A2B3C4D',
  issued_at: '2026-06-01T10:00:00Z',
  payment_terms: [
    { id: 't1', label: 'On booking', mode: 'percentage', value: 40, due_trigger: 'On signing', due_date: null, notes: null },
    { id: 't2', label: 'Before the event', mode: 'percentage', value: 40, due_trigger: '7 days prior', due_date: null, notes: null },
    { id: 't3', label: 'On delivery', mode: 'percentage', value: 20, due_trigger: 'On handover', due_date: null, notes: null },
  ],
  total_cost: 250000,
  legal_note: 'Subject to Mumbai jurisdiction.',
  document_footer_note: 'Thank you for choosing IPC Studios.',
  already_acknowledged: null,
}

const teamTermsSendsFx = [
  {
    id: uid(0xb5),
    shoot_id: uid(0x61),
    shoot_name: 'Engagement shoot',
    shoot_date: '2026-08-10',
    project_id: PROJ.p1,
    user_id: uid(0x3),
    role_name: 'Photographer',
    template_id: uid(0xb1),
    template_title: 'Photographer & Cinematographer Undertaking',
    template_version: 2,
    mode: 'acknowledgement_required' as const,
    recipient_name: 'Rahul Sharma',
    recipient_email: 'rahul@demostudio.in',
    recipient_phone: null,
    status: 'acknowledged' as const,
    sent_via: 'email',
    sent_at: '2026-07-20T09:00:00Z',
    viewed_at: '2026-07-20T10:15:00Z',
    acknowledged_at: '2026-07-20T10:18:00Z',
    acknowledged_by_name: 'Rahul Sharma',
    expires_at: '2026-09-18T09:00:00Z',
    created_at: '2026-07-20T09:00:00Z',
  },
]

const servicesFx = [
  { id: uid(0x71), name: 'Photographer' },
  { id: uid(0x72), name: 'Cinematographer' },
  { id: uid(0x73), name: 'Drone Pilot' },
  { id: uid(0x74), name: 'Candid Photographer' },
  { id: uid(0x75), name: 'Light Assistant' },
]

const shootPresetsFx = [
  {
    id: uid(0x76),
    kind: 'shoot' as const,
    name: 'Wedding day (full crew)',
    payload: {
      requirements: [
        { name: 'Photographer', quantity: 2 },
        { name: 'Cinematographer', quantity: 2 },
        { name: 'Drone Pilot', quantity: 1 },
      ],
      internal_work: ['Wedding Day Edited Photos', 'Wedding Day Reel', 'Data Sorting'],
    },
  },
  {
    id: uid(0x77),
    kind: 'internal_work' as const,
    name: 'Standard edit room',
    payload: { requirements: [], internal_work: ['Edited Photos', 'Reel', 'Data Sorting'] },
  },
]

/** The shoot day, as a plain date — the booking calendar groups on it. */
const shootDay = (n: number) => daysFromNow(n).slice(0, 10)

const shootsFx = [
  {
    id: uid(0x61),
    name: 'Engagement shoot',
    project_id: PROJ.p1,
    project_name: 'Sharma Wedding',
    client_name: 'Priya Sharma',
    shoot_date: shootDay(3),
    start_at: null,
    end_at: null,
    location: 'Bandra, Mumbai',
    map_link: null,
    status: 'confirmed',
    requirements: [
      { service_id: uid(0x74), name: 'Candid Photographer', quantity: 2 },
      { service_id: uid(0x72), name: 'Cinematographer', quantity: 1 },
    ],
  },
  {
    id: uid(0x62),
    name: 'Wedding day',
    project_id: PROJ.p1,
    project_name: 'Sharma Wedding',
    client_name: 'Priya Sharma',
    shoot_date: shootDay(9),
    start_at: null,
    end_at: null,
    location: 'Taj Lands End',
    map_link: null,
    status: 'planned',
    requirements: [
      { service_id: uid(0x74), name: 'Candid Photographer', quantity: 2 },
      { service_id: uid(0x73), name: 'Drone Pilot', quantity: 1 },
    ],
  },
  // No requirements on purpose: the booking screen has to say so rather than
  // showing a shoot that looks fully staffed because nothing was asked for.
  {
    id: uid(0x63),
    name: 'Product set A',
    project_id: PROJ.p3,
    project_name: 'Nova Product Shoot',
    client_name: 'Nova Retail',
    shoot_date: shootDay(-4),
    start_at: null,
    end_at: null,
    location: 'Studio',
    map_link: null,
    status: 'completed',
    requirements: [],
  },
]

const companyFx = {
  name: 'Demo Studio',
  legal_name: 'Demo Studio Pvt Ltd',
  display_name: 'Demo Studio',
  city: 'Mumbai',
  state: 'Maharashtra',
  country: 'India',
  website: 'https://demostudio.in',
  invoice_gst_number: '27ABCDE1234F1Z5',
  avatar_url: null,
  invoice_number_prefix: 'INV-',
  invoice_next_number: 4,
  quote_number_prefix: 'QT-',
  quote_next_number: 1,
}


const employeeRoles = [
  {
    id: ROLE.photographer,
    type_name: 'Photographer',
    role_code: 'photographer',
    stage: 'production' as const,
    member_count: 2,
  },
  // Unstaged on purpose: this is the shape of a role saved before the stage
  // column existed, and the page has to file it by name.
  { id: ROLE.editor, type_name: 'Editor', role_code: 'editor', stage: null, member_count: 1 },
  {
    id: ROLE.drone,
    type_name: 'Drone Operator',
    role_code: 'drone_operator',
    stage: 'production' as const,
    member_count: 1,
  },
]

const roleLibraryFx = [
  { id: uid(0xa1), type_name: 'Client Coordinator', role_code: 'client_coordinator', stage: 'pre' as const },
  { id: uid(0xa2), type_name: 'Creative Director', role_code: 'creative_director', stage: 'pre' as const },
  { id: uid(0xa3), type_name: 'Candid Photographer', role_code: 'candid_photographer', stage: 'production' as const },
  { id: uid(0xa4), type_name: 'Cinematographer', role_code: 'cinematographer', stage: 'production' as const },
  { id: uid(0xa5), type_name: 'Drone Operator', role_code: 'drone_operator', stage: 'production' as const },
  { id: uid(0xa6), type_name: 'Lighting Technician', role_code: 'lighting_technician', stage: 'production' as const },
  { id: uid(0xa7), type_name: 'Same Day Video Editor', role_code: 'same_day_video_editor', stage: 'post' as const },
  { id: uid(0xa8), type_name: 'Album Designer', role_code: 'album_designer', stage: 'post' as const },
  { id: uid(0xa9), type_name: 'Data Manager', role_code: 'data_manager', stage: 'post' as const },
  { id: uid(0xaa), type_name: 'Operations Manager', role_code: 'operations_manager', stage: 'other' as const },
]

/** One of each shape the directory has to render: owner, staff, freelancer, no-login. */
const directory = [
  member(uid(0x1), 'Demo Owner', 'owner@demostudio.in', 'super_admin', {
    phone: '9800000000',
    engagement_type: 'in_house',
    created_at: '2026-05-01T10:00:00Z',
  }),
  member(uid(0xe1), 'Rahul Sharma', 'rahul@demostudio.in', 'employee', {
    phone: '9811111111',
    engagement_type: 'in_house',
    salary: 45000,
    role_ids: [ROLE.photographer],
    role_names: ['Photographer'],
    created_at: '2026-05-14T10:00:00Z',
    payment_type: 'salaried',
    pay_components: ['monthly_salary'],
    payment_status: 'active',
    pay_effective_from: '2026-05-14',
  }),
  member(uid(0xe2), 'Anita Desai', 'anita@demostudio.in', 'employee', {
    engagement_type: 'freelancer',
    salary: 12000,
    role_ids: [ROLE.photographer, ROLE.drone],
    role_names: ['Drone Operator', 'Photographer'],
    created_at: '2026-06-02T10:00:00Z',
    payment_type: 'freelancer',
    pay_components: ['freelancer_rate', 'commission'],
    commission_pct: 5,
    commission_basis: 'revenue',
    payment_status: 'active',
    pay_effective_from: '2026-06-02',
  }),
  member(uid(0xe3), 'Sana Khan', 'sana@demostudio.in', 'manager', {
    phone: '9833333333',
    alternate_phone: '9822222222',
    engagement_type: 'in_house',
    salary: 68000,
    role_ids: [ROLE.editor],
    role_names: ['Editor'],
    created_at: '2026-06-20T10:00:00Z',
    payment_type: 'salaried',
    pay_components: ['monthly_salary'],
    payment_status: 'active',
    pay_effective_from: '2026-06-20',
  }),
  member(uid(0xe4), 'Imran Qureshi', null, 'employee', {
    phone: '9844444444',
    engagement_type: 'freelancer',
    login_enabled: false,
    status: 'inactive',
    created_at: '2026-07-11T10:00:00Z',
  }),
]

const invitations = [
  {
    id: uid(0xf9),
    email: 'meera@crew.in',
    name: 'Meera Iyer',
    role: 'employee',
    expires_at: '2026-09-06T10:00:00Z',
    created_at: '2026-08-30T10:00:00Z',
    last_sent_at: '2026-08-30T10:00:00Z',
    send_count: 1,
    expired: false,
  },
]

/** Tracking rows: one burning, one late, one waiting, one stalled, one done. */
const trackingRows = [
  {
    id: PROJ.p1,
    name: 'Sharma Wedding',
    status: 'active',
    client_name: 'Sharma Family',
    total_cost: 227000,
    tasks_total: 8,
    tasks_done: 3,
    tasks_overdue: 2,
    deliverables_total: 3,
    deliverables_done: 1,
    deliverables_late: 2,
    data_records_total: 4,
    data_records_unverified: 3,
    pending_reviews: 1,
    shoots_total: 2,
    shoots_done: 2,
    next_shoot_date: null,
    last_activity_at: '2026-08-28T10:00:00Z',
  },
  {
    id: PROJ.p2,
    name: 'Verma Reception',
    status: 'on_hold',
    client_name: 'Verma Weddings',
    total_cost: 90000,
    tasks_total: 5,
    tasks_done: 2,
    tasks_overdue: 1,
    deliverables_total: 2,
    deliverables_done: 0,
    data_records_total: 2,
    data_records_unverified: 0,
    pending_reviews: 2,
    shoots_total: 1,
    shoots_done: 1,
    next_shoot_date: null,
    last_activity_at: '2026-08-20T10:00:00Z',
  },
  {
    id: PROJ.p3,
    name: 'Nova Product Shoot',
    status: 'completed',
    client_name: 'Nova Events',
    total_cost: 72000,
    tasks_total: 4,
    tasks_done: 4,
    tasks_overdue: 0,
    deliverables_total: 2,
    deliverables_done: 2,
    data_records_total: 3,
    data_records_unverified: 0,
    pending_reviews: 0,
    shoots_total: 1,
    shoots_done: 1,
    next_shoot_date: null,
    last_activity_at: '2026-08-15T10:00:00Z',
  },
  {
    id: PROJ.p4,
    name: 'Kapoor Pre-Wedding',
    status: 'active',
    client_name: 'Sharma Family',
    total_cost: 45000,
    tasks_total: 3,
    tasks_done: 1,
    tasks_overdue: 0,
    deliverables_total: 1,
    deliverables_done: 0,
    data_records_total: 0,
    data_records_unverified: 0,
    pending_reviews: 0,
    shoots_total: 2,
    shoots_done: 0,
    next_shoot_date: '2026-09-18',
    last_activity_at: '2026-08-31T10:00:00Z',
  },
]

// Booked against the shoots above by id and role name, which is what the
// booking screen counts: the engagement day is one candid short of its two.
const slots = [
  {
    id: uid(0x51),
    user_id: uid(0xe1),
    user_name: 'Rahul Verma',
    shoot_id: uid(0x61),
    service_name: 'Candid Photographer',
    start_at: daysFromNow(3, 10),
    end_at: daysFromNow(3, 22),
    status: 'booked',
    estimated_cost: 8000,
    final_cost: null,
    cost_status: 'tentative',
    cost_notes: null,
    note: 'Bring the 70-200 and a spare battery',
    note_by_name: 'Asha Rao',
    note_at: daysFromNow(-1, 16),
  },
  {
    id: uid(0x52),
    user_id: uid(0xe2),
    user_name: 'Anita Rao',
    shoot_id: uid(0x61),
    service_name: 'Cinematographer',
    start_at: daysFromNow(3, 10),
    end_at: daysFromNow(3, 22),
    status: 'booked',
    estimated_cost: 10000,
    final_cost: null,
    cost_status: 'tentative',
    cost_notes: null,
  },
]

function boardTask(
  id: string,
  title: string,
  status: string,
  priority: string,
  project_name: string,
  sort_order: number,
  over: { due_date?: string | null; description?: string | null; assignee_names?: string[]; updated_at?: string } = {},
) {
  return {
    id,
    title,
    description: null,
    status,
    priority,
    due_date: null,
    project_id: PROJ.p1,
    project_name,
    assignee_names: ['Rahul Sharma'],
    sort_order,
    ...over,
  }
}

function fakeClient(id: string, name: string, phone: string | null): Client {
  return {
    id,
    company_id: mockSession.company_id,
    name,
    email: null,
    phone,
    alternate_phone: null,
    address: null,
    city: 'Mumbai',
    relation: null,
    gstin: null,
    notes: null,
    created_at: '2026-05-01T10:00:00Z',
  }
}

function fakeProject(
  id: string,
  name: string,
  status: ProjectListItem['status'],
  client_name: string,
  pkg: number,
  total: number,
): ProjectListItem {
  return {
    id,
    name,
    status,
    client_id: CLIENT.sharma,
    client_name,
    client_phone: '9876543210',
    package_cost: pkg,
    total_cost: total,
    // Part paid, so the list's received and pending columns have something to
    // show rather than a wall of zeroes.
    received: Math.round(total * 0.4),
    created_at: '2026-06-01T10:00:00Z',
    next_shoot_date: null,
    tasks_overdue: 0,
  }
}

/** A believable year for a small wedding studio, for the Profit & Loss preview. */
function pnlFx(path: string) {
  const q = new URLSearchParams(path.split('?')[1] ?? '')
  const from = q.get('from') ?? '2026-09-01'
  const to = q.get('to') ?? '2026-09-30'
  const basis = q.get('basis') === 'booked' ? 'booked' : 'cash'
  const project = q.get('project_id')
  const line = (income: number, crew: number, payouts: number, projExp: number, salaries: number, overheads: number, studio: number) => ({
    income,
    gst_collected: Math.round(income * 0.05),
    team_crew: crew,
    team_payouts: payouts,
    project_expenses: projExp,
    gross_profit: income - crew - payouts - projExp,
    salaries,
    overheads,
    studio_expenses: studio,
    net_profit: income - crew - payouts - projExp - salaries - overheads - studio,
  })
  const shape = [0.4, 0.3, 0.5, 0.7, 1.2, 1.5, 0.8, 0.5, 0.9, 1.4, 1.1, 1.0]
  const end = new Date(`${to}T00:00:00`)
  const monthly = shape.map((k, i) => {
    const d = new Date(end.getFullYear(), end.getMonth() - (11 - i), 1)
    const inc = Math.round(420000 * k * (basis === 'booked' ? 1.1 : 1))
    return { month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, ...line(inc, Math.round(inc * 0.22), 15000, Math.round(inc * 0.06), 90000, 38000, 12000) }
  })
  const lines = basis === 'booked' ? line(462000, 101640, 15000, 27720, 90000, 38000, 12000) : line(420000, 84000, 15000, 25200, 90000, 38000, 12000)
  const projects = [
    { project_id: PROJ.p1, name: 'Sharma Wedding', client_name: 'Priya Sharma', status: 'active', income: 150000, team: 42000, expenses: 9800, to_collect: 77000 },
    { project_id: '00000000-0000-4000-8000-000000000092', name: 'Kapoor Engagement', client_name: 'Rohan Kapoor', status: 'active', income: 120000, team: 26000, expenses: 6400, to_collect: 30000 },
    { project_id: '00000000-0000-4000-8000-000000000093', name: 'Mehta Pre-wedding', client_name: 'Anika Mehta', status: 'completed', income: 90000, team: 11000, expenses: 5200, to_collect: 0 },
    { project_id: '00000000-0000-4000-8000-000000000094', name: 'Iyer Reception', client_name: 'S. Iyer', status: 'active', income: 60000, team: 5000, expenses: 3800, to_collect: 140000 },
  ].map((p) => ({ ...p, profit: p.income - p.team - p.expenses, margin: p.income ? Math.round(((p.income - p.team - p.expenses) / p.income) * 1000) / 10 : null }))
  return {
    from,
    to,
    basis,
    lines,
    monthly,
    categories: [
      { category: 'rent', amount: 25000 },
      { category: 'Travel', amount: 14200 },
      { category: 'Albums & prints', amount: 11000 },
      { category: 'software', amount: 8000 },
      { category: 'internet', amount: 5000 },
      { category: 'Food', amount: 4000 },
    ],
    projects: project ? projects.filter((p) => p.project_id === project) : projects,
    rail: { still_to_collect: 247000, owed_to_team: 36000, unbanked: 55000 },
  }
}

const stageRow = (n: number, code: string, label: string, stage: string, color: string, team_allowed: boolean, sort_order: number) => ({
  id: `00000000-0000-4000-8000-0000000005${String(n).padStart(2, '0')}`,
  code,
  label,
  stage,
  color,
  team_allowed,
  sort_order,
})
const deliverableStagesFx = [
  stageRow(1, 'changes_requested', 'Changes requested', 'in_progress', 'rose', true, 10),
  stageRow(2, 'with_manager', 'With manager', 'review', 'violet', true, 10),
  stageRow(3, 'approved', 'Approved', 'review', 'teal', false, 20),
  stageRow(4, 'with_client', 'With client', 'review', 'amber', true, 30),
  stageRow(5, 'client_approved', 'Client approved', 'review', 'green', false, 40),
]

const feedbackFx = [
  {
    id: '00000000-0000-4000-8000-000000000fe1',
    company_id: '00000000-0000-4000-8000-0000000000c0',
    company_name: 'Mulberry Weddings',
    user_id: '00000000-0000-4000-8000-0000000000e3',
    user_name: 'Sana Khan',
    user_email: 'sana@example.test',
    body: 'Can the album selection link go on WhatsApp straight from the deliverable?',
    voice_file_id: '00000000-0000-4000-8000-000000000fa1',
    voice_seconds: 12,
    screenshot_file_id: null,
    page_url: '/projects/00000091-0000-4000-8000-000000000000?tab=deliverables',
    user_agent: 'Mozilla/5.0',
    status: 'new',
    admin_note: null,
    created_at: '2026-09-24T09:30:00Z',
  },
]

function delv(
  id: string,
  title: string,
  visibility_scope: 'client' | 'internal',
  is_additional_charge: boolean,
  amount: number,
  sourceShoots: { id: string; name: string }[] = [],
  extra: {
    status?: string
    /** The studio's named stage inside the step. */
    code?: string
    /** Days from today it is due; negative is late. */
    due?: number
    delivered?: number
    editor?: [string, string]
    shoot?: [string, string]
    link?: string
    notes?: number
    voice?: number
    activity?: { daysAgo: number; by: string; kind: 'text' | 'voice' | 'event'; body: string | null }
  } = {},
) {
  // A local date so this can run before the helpers further down exist.
  const day = (n: number) => {
    const at = new Date()
    at.setDate(at.getDate() + n)
    const p = (x: number) => String(x).padStart(2, '0')
    return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`
  }
  return {
    id,
    project_id: PROJ.p1,
    title,
    list_key: 'primary',
    is_additional_charge,
    additional_charge_amount: amount,
    visibility_scope,
    show_on_quotation: visibility_scope === 'client',
    start_rule: sourceShoots.length > 0 ? ('specific_shoots' as const) : ('whole_project' as const),
    status: extra.status ?? 'pending',
    custom_status_code: extra.code ?? null,
    estimated_date: extra.due !== undefined ? day(extra.due) : null,
    delivered_at: extra.delivered !== undefined ? `${day(extra.delivered)}T10:00:00Z` : null,
    assignee_id: extra.editor?.[0] ?? null,
    assignee_name: extra.editor?.[1] ?? null,
    shoot_id: extra.shoot?.[0] ?? null,
    shoot_name: extra.shoot?.[1] ?? null,
    delivery_link: extra.link ?? null,
    notes_count: extra.notes ?? 0,
    voice_count: extra.voice ?? 0,
    last_activity_at: extra.activity ? `${day(-extra.activity.daysAgo)}T09:30:00Z` : null,
    last_activity_by: extra.activity?.by ?? null,
    last_activity_kind: extra.activity?.kind ?? null,
    last_activity_body: extra.activity?.body ?? null,
  }
}


const stageFx = (id: string, name: string, key: string, position: number, kind: 'open' | 'won' | 'lost', probability_default: number, deal_count: number) => ({
  id,
  pipeline_id: PIPELINE,
  name,
  key,
  position,
  kind,
  probability_default,
  wip_limit: key === 'proposal_sent' ? 5 : null,
  required_fields: key === 'proposal_sent' ? ['deal_value'] : [],
  deal_count,
})
const crmPipelinesFx = [
  {
    id: PIPELINE,
    name: 'Sales',
    is_default: true,
    position: 0,
    created_at: '2026-08-01T09:00:00Z',
    stages: [
      stageFx(STAGE.new, 'New', 'new', 0, 'open', 10, 1),
      stageFx(STAGE.contacted, 'Contacted', 'contacted', 1, 'open', 25, 1),
      stageFx(STAGE.qualified, 'Qualified', 'qualified', 2, 'open', 50, 1),
      stageFx(STAGE.proposal, 'Proposal sent', 'proposal_sent', 3, 'open', 75, 0),
      stageFx(STAGE.won, 'Won', 'converted', 4, 'won', 100, 1),
      stageFx(STAGE.lost, 'Lost', 'lost', 5, 'lost', 0, 0),
    ],
  },
]
const crmLostReasonsFx = [
  { id: uid(0xd7), label: 'Budget', position: 0, is_active: true },
  { id: uid(0xdc), label: 'Timing', position: 1, is_active: true },
  { id: uid(0xdd), label: 'Went elsewhere', position: 2, is_active: true },
]
const crmCompaniesFx = [
  {
    id: COMPANY.verma,
    name: 'Verma Weddings',
    domain: 'vermaweddings.in',
    phone: '9812345678',
    city: 'Pune',
    notes: null,
    owner_id: uid(1),
    owner_name: 'Demo Owner',
    is_archived: false,
    contact_count: 1,
    deal_count: 1,
    open_value: 90000,
    created_at: '2026-08-01T09:00:00Z',
  },
]
const crmContactsFx = [
  {
    id: uid(0xdf),
    name: 'Aanya Sharma',
    phone: '9876543210',
    email: 'aanya@example.in',
    lifecycle: 'lead',
    owner_id: uid(1),
    owner_name: 'Demo Owner',
    source: 'facebook',
    crm_company_id: null,
    crm_company_name: null,
    notes: null,
    is_archived: false,
    deal_count: 1,
    open_deal_count: 1,
    last_contacted_at: null,
    created_at: '2026-08-01T09:00:00Z',
  },
  {
    id: uid(0xe1),
    name: 'Rahul Verma',
    phone: '9812345678',
    email: null,
    lifecycle: 'customer',
    owner_id: uid(1),
    owner_name: 'Demo Owner',
    source: 'referral',
    crm_company_id: COMPANY.verma,
    crm_company_name: 'Verma Weddings',
    notes: 'Repeat client',
    is_archived: false,
    deal_count: 2,
    open_deal_count: 1,
    last_contacted_at: '2026-08-20T09:00:00Z',
    created_at: '2026-07-01T09:00:00Z',
  },
]
const crmForecastFx = {
  from: '2026-08-07',
  to: '2026-12-05',
  count: 3,
  total_value: 330000,
  weighted: 197500,
  won_value: 90000,
  open_value: 240000,
  by_stage: [
    { stage_id: STAGE.contacted, name: 'Contacted', kind: 'open', count: 1, total_value: 150000, weighted: 37500 },
    { stage_id: STAGE.qualified, name: 'Qualified', kind: 'open', count: 1, total_value: 90000, weighted: 45000 },
    { stage_id: STAGE.won, name: 'Won', kind: 'won', count: 1, total_value: 90000, weighted: 90000 },
  ],
  by_owner: [{ user_id: uid(1), name: 'Demo Owner', count: 3, total_value: 330000, weighted: 197500 }],
  by_month: [
    { month: '2026-09', count: 2, total_value: 240000, weighted: 82500 },
    { month: '2026-10', count: 1, total_value: 90000, weighted: 90000 },
  ],
}

const crmQuotesFx = [
  {
    id: uid(0xd1),
    lead_id: uid(0xb1),
    lead_name: 'Priya & Arjun',
    quote_number: 'Q-0007',
    title: 'Wedding package',
    status: 'sent',
    valid_until: '2026-09-20',
    place_of_supply: 'Maharashtra',
    intra_state: true,
    subtotal: 120000,
    discount: 0,
    taxable: 120000,
    tax: 21600,
    total: 141600,
    notes: 'Half in advance to confirm the date.',
    terms: 'Balance before delivery.',
    sent_at: '2026-09-04T09:00:00Z',
    accepted_at: null,
    accepted_by_name: null,
    accepted_by_email: null,
    accepted_ip: null,
    declined_at: null,
    decline_reason: null,
    items: [
      { description: 'Wedding coverage', quantity: 1, rate: 100000, amount: 100000, gst_rate: 18, taxable: 100000, cgst: 9000, sgst: 9000, igst: 0 },
      { description: 'Album', quantity: 2, rate: 10000, amount: 20000, gst_rate: 18, taxable: 20000, cgst: 1800, sgst: 1800, igst: 0 },
    ],
    created_at: '2026-09-04T09:00:00Z',
  },
  {
    id: uid(0xd2),
    lead_id: uid(0xb2),
    lead_name: 'Meera',
    quote_number: 'Q-0006',
    title: 'Pre-wedding shoot',
    status: 'accepted',
    valid_until: '2026-09-10',
    place_of_supply: 'Maharashtra',
    intra_state: true,
    subtotal: 50000,
    discount: 5000,
    taxable: 45000,
    tax: 8100,
    total: 53100,
    notes: null,
    terms: null,
    sent_at: '2026-08-28T09:00:00Z',
    accepted_at: '2026-08-30T09:00:00Z',
    accepted_by_name: 'Meera',
    accepted_by_email: 'meera@x.in',
    accepted_ip: '203.0.113.7',
    declined_at: null,
    decline_reason: null,
    items: [
      { description: 'Pre-wedding shoot', quantity: 1, rate: 50000, amount: 50000, gst_rate: 18, taxable: 45000, cgst: 4050, sgst: 4050, igst: 0 },
    ],
    created_at: '2026-08-28T09:00:00Z',
  },
]

const crmPrefsFx = {
  columns: ['lead', 'stage', 'score', 'source', 'owner', 'value', 'follow_up'],
  default_view_id: null,
  density: 'comfortable',
  pipeline_id: null,
}

const publicQuoteFx = {
  quote_number: 'Q-0007',
  title: 'Wedding package',
  status: 'sent',
  valid_until: '2026-09-20',
  subtotal: 120000,
  discount: 0,
  taxable: 120000,
  tax: 21600,
  total: 141600,
  notes: 'Half in advance to confirm the date.',
  terms: 'Balance before delivery.',
  accepted_at: null,
  declined_at: null,
  studio: 'Demo Studio',
  client_name: 'Priya & Arjun',
  items: [
    { description: 'Wedding coverage', quantity: 1, rate: 100000, amount: 100000, gst_rate: 18, taxable: 100000, cgst: 9000, sgst: 9000, igst: 0 },
    { description: 'Album', quantity: 2, rate: 10000, amount: 20000, gst_rate: 18, taxable: 20000, cgst: 1800, sgst: 1800, igst: 0 },
  ],
  expired: false,
}

const activityFx = (id: string, over: Partial<Record<string, unknown>>) => ({
  id,
  lead_id: uid(0xb1),
  lead_name: 'Priya & Arjun',
  contact_id: uid(0xdf),
  contact_name: 'Aanya Sharma',
  type: 'note',
  direction: 'none',
  subject: null,
  body: null,
  outcome: null,
  started_at: '2026-09-04T09:00:00Z',
  ended_at: null,
  duration_s: null,
  due_at: null,
  done_at: null,
  assigned_to: uid(1),
  assignee_name: 'Demo Owner',
  actor_id: uid(1),
  actor_name: 'Demo Owner',
  provider: 'manual',
  external_id: null,
  location: null,
  created_at: '2026-09-04T09:00:00Z',
  ...over,
})
const crmActivitiesFx = [
  activityFx(uid(0xe2), { type: 'call', direction: 'out', outcome: 'answered', duration_s: 660, body: 'Wants two photographers and a drone.' }),
  activityFx(uid(0xe3), { type: 'task', subject: 'Send the album mock-up', due_at: '2026-09-05T04:30:00Z', created_at: '2026-09-03T09:00:00Z' }),
  activityFx(uid(0xe4), { type: 'meeting', direction: 'out', subject: 'Venue recce', location: 'Taj Lands End, Bandra', started_at: '2026-09-10T04:30:00Z', ended_at: '2026-09-10T05:30:00Z', created_at: '2026-09-02T09:00:00Z' }),
  activityFx(uid(0xe5), { type: 'whatsapp', direction: 'in', subject: 'Yes, Sunday works', provider: 'whatsapp', created_at: '2026-09-01T12:00:00Z', lead_id: uid(0xb2), lead_name: 'Meera' }),
]
/** Open follow-ups for the follow-up board, dated from now so every column has some. */
const boardTasksFx = () => {
  const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()
  const t = (n: number, over: Partial<Record<string, unknown>>) =>
    activityFx(uid(0x700 + n), { type: 'task', subject: 'Call', priority: 'Normal', whose_id: uid(1), whose_name: 'Asha Rao', lead_phone: '+919812345670', ...over })
  return [
    t(1, { lead_name: 'Meera Joshi', due_at: at(-26), priority: 'Urgent', body: 'Promised the quote by Friday.' }),
    t(2, { lead_name: 'Kavya & Rohan', subject: 'Site visit', due_at: at(-2), whose_id: uid(2), whose_name: 'Ravi' }),
    t(3, { lead_name: 'Priya & Arjun', due_at: at(0.15), body: 'Ask about the haldi date.' }),
    t(4, { lead_name: 'Sana Khan', subject: 'WhatsApp', due_at: at(3), whose_id: uid(2), whose_name: 'Ravi' }),
    t(5, { lead_name: 'Ritu Malhotra', due_at: at(26), priority: 'High' }),
    t(6, { lead_name: 'Anu & Dev', subject: 'Meeting', due_at: at(70), whose_id: uid(3), whose_name: 'Neha' }),
    t(7, { lead_name: 'The Kapoors', due_at: at(24 * 12) }),
  ]
}

const myLeadsFx = () => {
  const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()
  const base = { email: null, status: 'contacted', stage_name: 'Contacted', stage_color: 'amber', quality: null, partner_name: null, enquiry_occasion: null, next_subject: 'Call', last_note: null, last_note_at: null, created_at: at(-72) }
  return [
    { ...base, id: uid(0x7a1), name: 'Meera Joshi', phone: '+919812345671', event_type: 'Wedding', event_date: '2027-02-14', city: 'Jaipur', follow_up_at: at(-20), last_note: 'Wants the drone too, will confirm budget.' },
    { ...base, id: uid(0x7a2), name: 'Kavya & Rohan', phone: '+919812345672', event_type: 'Engagement', event_date: '2026-12-02', city: 'Udaipur', follow_up_at: at(4), partner_name: 'Riya Boutique', enquiry_occasion: "Priya & Rahul's wedding" },
    { ...base, id: uid(0x7a3), name: 'Sana Khan', phone: '+919812345673', event_type: 'Wedding', event_date: null, city: 'Delhi', follow_up_at: null, stage_name: 'New', stage_color: 'blue', status: 'new' },
    { ...base, id: uid(0x7a4), name: 'Ritu Malhotra', phone: '+919812345674', event_type: 'Pre-wedding', event_date: '2027-01-10', city: 'Goa', follow_up_at: at(50), next_subject: 'Meeting' },
    { ...base, id: uid(0x7a5), name: 'The Kapoors', phone: '+919812345675', event_type: 'Wedding', event_date: '2026-11-20', city: 'Jaipur', follow_up_at: null, status: 'converted', stage_name: 'Booked', stage_color: 'green' },
  ]
}

const myLeadDetailFx = (id: string) => {
  const l = myLeadsFx().find((x) => x.id === id) ?? myLeadsFx()[0]!
  const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()
  return {
    ...l,
    notes: null,
    enquiry_answers: l.partner_name ? [{ question: 'Bride side or groom side?', answer: 'Bride side' }] : null,
    activities: [
      ...(l.follow_up_at ? [{ id: uid(0x7b1), type: 'task', subject: l.next_subject, body: null, outcome: null, due_at: l.follow_up_at, done_at: null, actor_name: 'Asha Rao', created_at: at(-24) }] : []),
      { id: uid(0x7b2), type: 'note', subject: null, body: l.last_note ?? 'First call: wants candid and traditional.', outcome: null, due_at: null, done_at: null, actor_name: 'Ravi', created_at: at(-30) },
    ],
  }
}

const crmTimelineFx = {
  items: [
    ...crmActivitiesFx.filter((a) => a.lead_id === uid(0xb1)).map((a) => ({ kind: 'activity', at: a.created_at, activity: a })),
    { kind: 'event', at: '2026-08-01T09:00:00Z', event: { id: uid(0xe0), lead_id: uid(0xb1), from_status: null, to_status: 'new', actor_id: null, actor_name: null, note: 'arrived via facebook', created_at: '2026-08-01T09:00:00Z' } },
  ],
  next_cursor: null,
}
const crmIntegrationsFx = [
  { provider: 'gmail', status: 'not_configured', credentials_present: false, config: {}, last_error: null, last_sync_at: null, connected_by: null, updated_at: null },
  { provider: 'o365', status: 'not_configured', credentials_present: false, config: {}, last_error: null, last_sync_at: null, connected_by: null, updated_at: null },
  { provider: 'twilio', status: 'connected', credentials_present: true, config: {}, last_error: null, last_sync_at: null, connected_by: uid(1), updated_at: '2026-09-01T09:00:00Z' },
]


const crmTemplatesFx = [
  {
    id: uid(0xc5),
    name: 'First follow-up',
    body: 'Hi {{name}}, thanks for reaching out to {{studio}}!',
    kind: 'whatsapp',
    created_at: '2026-08-01T09:00:00Z',
  },
]

const WF = uid(0xf0)
const crmWorkflowsFx = [
  {
    id: WF,
    name: 'Facebook nurture',
    trigger: 'lead_created',
    condition: { source: 'facebook' },
    is_active: true,
    allow_reenroll: false,
    exit_on_reply: true,
    steps: [
      { id: uid(0xf1), step_no: 1, kind: 'action', config: { action: 'mark_hot' } },
      { id: uid(0xf2), step_no: 2, kind: 'delay', config: { amount: 1, unit: 'days' } },
      { id: uid(0xf3), step_no: 3, kind: 'branch', config: { conditions: [{ field: 'inbound_replies', op: 'gte', value: 1 }], yes_step: 5, no_step: 4 } },
      { id: uid(0xf4), step_no: 4, kind: 'action', config: { action: 'notify_assignee', note: 'No reply yet — call them.' } },
      { id: uid(0xf7), step_no: 5, kind: 'exit', config: {} },
    ],
    active_count: 1,
    completed_count: 3,
    errored_count: 0,
    last_enrolled_at: '2026-09-04T09:00:00Z',
    created_at: '2026-08-01T09:00:00Z',
  },
]
const crmEnrollmentsFx = [
  { id: uid(0xf8), workflow_id: WF, workflow_name: 'Facebook nurture', lead_id: uid(0xb1), lead_name: 'Priya & Arjun', current_step: 3, next_at: '2026-09-06T09:00:00Z', status: 'active', exit_reason: null, steps_run: 2, log: [{ step: 1, kind: 'action', result: 'mark_hot', at: '2026-09-04T09:00:00Z' }, { step: 2, kind: 'delay', at: '2026-09-04T09:00:01Z' }], enrolled_at: '2026-09-04T09:00:00Z' },
  { id: uid(0xf9), workflow_id: WF, workflow_name: 'Facebook nurture', lead_id: uid(0xb2), lead_name: 'Meera', current_step: 5, next_at: null, status: 'completed', exit_reason: null, steps_run: 4, log: [{ step: 1, kind: 'action', result: 'mark_hot', at: '2026-08-20T09:00:00Z' }], enrolled_at: '2026-08-20T09:00:00Z' },
]
const crmOutboxFx = [
  {
    id: uid(0xb7),
    lead_id: uid(0xb1),
    lead_name: 'Priya & Arjun',
    template_name: 'First follow-up',
    channel: 'whatsapp',
    status: 'manual',
    error: null,
    created_at: '2026-09-04T09:05:00Z',
    sent_at: '2026-09-04T10:00:00Z',
  },
  {
    id: uid(0xb8),
    lead_id: uid(0xb2),
    lead_name: 'Meera',
    template_name: 'First follow-up',
    channel: 'whatsapp',
    status: 'failed',
    error: 'whatsapp send failed 401: check the access token',
    created_at: '2026-09-03T09:05:00Z',
    sent_at: null,
  },
]

const crmScoringFx = [
  { id: uid(0xfa), label: 'Has an email address', field: 'has_email', op: 'eq', value: true, points: 10, is_active: true, position: 0 },
  { id: uid(0xfb), label: 'Came by referral', field: 'source', op: 'eq', value: 'referral', points: 15, is_active: true, position: 1 },
  { id: uid(0xfc), label: 'Deal worth 50,000 or more', field: 'deal_value', op: 'gte', value: 50000, points: 20, is_active: true, position: 2 },
  { id: uid(0xfd), label: 'Has replied', field: 'inbound_replies', op: 'gte', value: 1, points: 25, is_active: true, position: 3 },
  { id: uid(0xfe), label: 'Gone quiet for 14 days', field: 'days_since_contact', op: 'gte', value: 14, points: -15, is_active: true, position: 6 },
]

const crmStatsFx = {
  from: '2026-08-01',
  to: '2026-08-31',
  total: 4,
  overdue: 1,
  uncontacted: 1,
  created: 4,
  won: 1,
  lost: 0,
  conversion_rate: 0.25,
  byStatus: { new: 1, contacted: 1, proposal_sent: 1, converted: 1 },
  bySource: { facebook: 2, enquiry: 2 },
  pipeline_value: 485000,
  quality_breakdown: { hot: 1, warm: 1, cold: 0, unset: 1 },
  follow_up_health: { overdue: 1, due_today: 1, due_tomorrow: 0, upcoming_7d: 2, no_follow_up: 1 },
  activity_trend: [
    { day: '2026-08-04', count: 3 },
    { day: '2026-08-12', count: 5 },
    { day: '2026-08-20', count: 2 },
  ],
  won_lost_trend: [{ day: '2026-08-18', won: 1, lost: 0 }],
  proposal_count: 1,
  proposal_value: 180000,
}

const crmTeamStatsFx = [
  {
    user_id: uid(0xe1),
    user_name: 'Rahul',
    open: 2,
    overdue: 1,
    due_today: 0,
    uncontacted: 1,
    hot: 1,
    created: 2,
    won: 1,
    lost: 0,
    within_sla: 2,
    sla_hours: 24,
    avg_first_response_hours: 3.5,
  },
]

const crmPreviewFx = {
  columns: ['name', 'phone', 'email', 'notes'],
  rows: [
    {
      row: 2,
      name: 'Priya',
      phone: '9876543210',
      email: 'priya@test.in',
      source: 'manual',
      notes: 'Interested',
      valid: true,
      error: null,
      phone_norm: '919876543210',
      is_duplicate: false,
    },
  ],
  total: 1,
  valid: 1,
  duplicates: 0,
}

const cronRunsFx = [
  {
    id: uid(0xd9),
    job_name: 'reminder_cron',
    started_at: '2026-09-05T08:00:00Z',
    finished_at: '2026-09-05T08:00:01Z',
    dry_run: false,
    summary: { reminders_due: 2, notifications_created: 1 },
  },
  {
    id: uid(0xda),
    job_name: 'crm_followup_cron',
    started_at: '2026-09-05T08:00:01Z',
    finished_at: '2026-09-05T08:00:02Z',
    dry_run: false,
    summary: { overdue: 1, notified: 1, rules_applied: 0 },
  },
]

const auditFx = {
  items: [
    {
      id: uid(0xdb),
      actor_user_id: uid(1),
      actor_name: 'Demo Owner',
      action: 'company.update',
      entity_type: 'company',
      entity_id: uid(0xaa),
      before: { name: 'Demo' },
      after: { name: 'Demo Studio' },
      ip: '127.0.0.1',
      correlation_id: 'req-demo-1',
      created_at: '2026-09-05T07:30:00Z',
    },
  ],
  next_cursor: null,
}

const crmViewsFx = [
  {
    id: uid(0xca),
    user_id: uid(1),
    name: 'My overdue',
    query: { search: '', filters: ['overdue'], status: 'all', assignee: 'all' },
    visibility: 'private',
    created_at: '2026-08-01T09:00:00Z',
  },
]

const crmCadencesFx = [
  {
    id: uid(0xcd),
    name: 'Wedding enquiry follow-up',
    is_active: true,
    steps: [
      { id: uid(0xce), step_no: 1, day_offset: 0, template_id: null, template_name: null, note: 'Call and confirm the date' },
      { id: uid(0xcf), step_no: 2, day_offset: 3, template_id: uid(0xc5), template_name: 'First follow-up', note: null },
    ],
    active_leads: 1,
    created_at: '2026-08-01T09:00:00Z',
  },
]

/** The member page, filled in the way a busy in-house photographer's would be. */
function memberOverviewFx(id: string, name: string) {
  const today = todayInIndia()
  const dayOffset = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
  return {
    member: {
      user_id: id,
      name,
      email: `${name.split(' ')[0]!.toLowerCase()}@demostudio.in`,
      phone: '9811111111',
      alternate_phone: null,
      address: 'Flat 4B, Sea View, Bandra West, Mumbai 400050',
      avatar_url: null,
      role: 'employee',
      status: 'active',
      engagement_type: 'in_house',
      login_enabled: true,
      is_owner: id === uid(0x1),
      created_at: '2026-05-14T10:00:00Z',
      role_names: ['Photographer'],
      salary: 45000,
      freelancer_rate: null,
    },
    profile: { percent: 71, missing: ['photo', 'pan'] },
    private: {
      date_of_birth: '1996-03-18',
      blood_group: 'B+',
      joined_on: '2026-05-14',
      emergency_name: 'Sunita Sharma',
      emergency_relation: 'Mother',
      emergency_phone: '9822222222',
      upi_id: 'rahul@okhdfc',
      bank_account_name: null,
      bank_account_last4: null,
      bank_ifsc: null,
      pan_on_file: false,
    },
    attendance: {
      month: today.slice(0, 7),
      present: 14,
      late: 3,
      absent: 1,
      leave_days: 1.5,
      late_minutes: 55,
      today: { status: 'present', check_in_at: `${today}T04:32:00Z`, check_out_at: null, on_leave: false },
    },
    work: {
      shoots: [
        { id: uid(0xf1), shoot_id: uid(0xf2), shoot_name: 'Haldi', service_name: 'Candid Photographer', project_id: PROJ.p1, project_name: 'Sharma Wedding', client_name: 'Sharma Family', start_at: daysFromNow(2, 9), end_at: daysFromNow(2, 14), location: 'Taj Lands End' },
        { id: uid(0xf3), shoot_id: uid(0xf4), shoot_name: 'Reception', service_name: 'Candid Photographer', project_id: PROJ.p1, project_name: 'Sharma Wedding', client_name: 'Sharma Family', start_at: daysFromNow(4, 18), end_at: daysFromNow(4, 23), location: 'ITC Maratha' },
      ],
      deliverables: [
        { id: uid(0xf5), title: 'Pre-wedding teaser', project_id: PROJ.p1, project_name: 'Sharma Wedding', status: 'in_progress', estimated_date: dayOffset(-2), started_at: daysFromNow(-6), late: true },
        { id: uid(0xf6), title: 'Engagement album', project_id: PROJ.p1, project_name: 'Sharma Wedding', status: 'pending', estimated_date: dayOffset(12), started_at: null, late: false },
      ],
      tasks: [
        { id: uid(0xf7), title: 'Cull haldi photos', project_id: PROJ.p1, project_name: 'Sharma Wedding', status: 'to_do', priority: 'high', due_date: dayOffset(3), late: false },
      ],
      shoots_this_month: 6,
    },
    leave: [{ id: uid(0xd6), kind: 'casual', start_date: dayOffset(11), end_date: dayOffset(11), half_day: true, status: 'approved' }],
    salaries: [
      { id: uid(0xf8), month: 8, year: 2026, base_amount: 45000, paid_amount: 45000, status: 'paid' },
      { id: uid(0xf9), month: 7, year: 2026, base_amount: 45000, paid_amount: 45000, status: 'paid' },
    ],
    payouts: [],
    can: { edit: true, see_pay: true, manage_access: true },
  }
}

// ── messaging wallet ─────────────────────────────────────────────
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

const walletFx = { balance_paise: 8420, low_balance_paise: 10000 }
const messagingSettingsFx = [
  { event: 'start_reminder', whatsapp: true, email: true },
  { event: 'leave_decided', whatsapp: true, email: false },
  { event: 'payslip_ready', whatsapp: false, email: true },
  { event: 'shoot_tomorrow', whatsapp: false, email: false },
  { event: 'client_payment_due', whatsapp: false, email: true },
]
/** The platform switch (0188): WhatsApp is set aside for now. */
const messagingPlatformFx = { whatsapp_enabled: false }
const reminderQuoteFx = {
  client_email: 'rahul.mehta@example.com',
  price_paise: 20,
  free_monthly: 100,
  free_used: 31,
  month_emails: 31,
  email_monthly_cap: 10000,
  can_afford: true,
  auto_on: true,
  last_sent_at: null as string | null,
  reminders_sent: 0,
}
const rechargeFx: Array<Record<string, unknown>> = [
  { id: uid(0x7a1), amount_paise: 100000, note: 'Paid by UPI', status: 'fulfilled', created_at: hoursAgo(240), decided_at: hoursAgo(230), admin_note: null },
]
const ledgerFx = [
  { id: uid(0x7b1), kind: 'debit', amount_paise: 20, balance_after: 8420, source: 'whatsapp', reference: null, note: null, message_id: uid(0x7c1), created_at: hoursAgo(2) },
  { id: uid(0x7b2), kind: 'credit', amount_paise: 20, balance_after: 8440, source: 'refund', reference: null, note: 'WhatsApp could not deliver it', message_id: uid(0x7c2), created_at: hoursAgo(5) },
  { id: uid(0x7b3), kind: 'debit', amount_paise: 20, balance_after: 8420, source: 'whatsapp', reference: null, note: null, message_id: uid(0x7c2), created_at: hoursAgo(6) },
  { id: uid(0x7b4), kind: 'credit', amount_paise: 100000, balance_after: 100000, source: 'recharge_manual', reference: 'UTR 4412 9087', note: 'Paid by UPI', message_id: null, created_at: hoursAgo(230) },
]
const recentFx = [
  { id: uid(0x7c1), channel: 'whatsapp', to_address: '919876543210', template_key: 'start_reminder', subject: 'Demo Studio: Start Album design today', status: 'delivered', cost_paise: 20, error: null, created_at: hoursAgo(2), refunded: false },
  { id: uid(0x7c3), channel: 'email', to_address: 'priya@demostudio.in', template_key: 'start_reminder', subject: 'Demo Studio: Start Album design today', status: 'sent', cost_paise: 0, error: null, created_at: hoursAgo(2), refunded: false },
  { id: uid(0x7c2), channel: 'whatsapp', to_address: '919812345678', template_key: 'leave_decided', subject: 'Demo Studio: Leave approved', status: 'failed', cost_paise: 20, error: 'Number not on WhatsApp', created_at: hoursAgo(6), refunded: true },
]
const templatesFx = [
  { id: uid(0x7d1), key: 'start_reminder', name: 'Work start reminder', meta_template_name: 'ipc_work_start_reminder', language: 'en', category: 'utility', body: 'Hi {{1}}, a work reminder from {{2}}: {{3}}. Details: {{4}}. Open the IPC Studios app to see your work.', variables: ['First name', 'Studio name', 'What to start', 'Project and due date'], status: 'approved', updated_at: hoursAgo(300) },
  { id: uid(0x7d2), key: 'leave_decided', name: 'Leave decision', meta_template_name: 'ipc_leave_decision', language: 'en', category: 'utility', body: 'Hi {{1}}, {{2}} has replied to your leave request: {{3}}. Dates: {{4}}.', variables: ['First name', 'Studio name', 'Approved or not', 'Dates and note'], status: 'pending', updated_at: hoursAgo(300) },
]
const platformPricesFx = [
  { id: uid(0x7e1), channel: 'whatsapp', category: 'utility', meta_cost_paise: 12, markup_pct: 25, markup_fixed_paise: 5, free_monthly: 0, effective_from: hoursAgo(500), price_paise: 20 },
  { id: uid(0x7e2), channel: 'whatsapp', category: 'marketing', meta_cost_paise: 79, markup_pct: 25, markup_fixed_paise: 5, free_monthly: 0, effective_from: hoursAgo(500), price_paise: 104 },
  { id: uid(0x7e3), channel: 'whatsapp', category: 'authentication', meta_cost_paise: 12, markup_pct: 25, markup_fixed_paise: 5, free_monthly: 0, effective_from: hoursAgo(500), price_paise: 20 },
  { id: uid(0x7e5), channel: 'email', category: 'email', meta_cost_paise: 0, markup_pct: 0, markup_fixed_paise: 20, free_monthly: 100, effective_from: hoursAgo(20), price_paise: 20 },
  { id: uid(0x7e4), channel: 'email', category: 'email', meta_cost_paise: 0, markup_pct: 0, markup_fixed_paise: 20, free_monthly: 500, effective_from: hoursAgo(500), price_paise: 20 },
]

function messagingMock(method: string, path: string, body: unknown): unknown {
  const wa = messagingPlatformFx.whatsapp_enabled
  if (method === 'GET' && path === '/messaging/wallet')
    return { ...walletFx, low: walletFx.balance_paise < walletFx.low_balance_paise, whatsapp_live: true, whatsapp_enabled: wa }
  if (method === 'GET' && path === '/messaging')
    return {
      wallet: { ...walletFx, low: walletFx.balance_paise < walletFx.low_balance_paise, whatsapp_live: true, whatsapp_enabled: wa },
      usage: {
        whatsapp_count: wa ? 412 : 0, whatsapp_paise: wa ? 8240 : 0, email_free_used: 100, email_free_monthly: 100,
        email_charged_count: 31, email_paise: 620, skipped_no_balance: 0,
        email_month_count: 131, email_monthly_cap: 10000, skipped_limit: 0,
      },
      prices: [
        ...(wa
          ? [
              { channel: 'whatsapp', category: 'authentication', price_paise: 20, free_monthly: 0 },
              { channel: 'whatsapp', category: 'marketing', price_paise: 104, free_monthly: 0 },
              { channel: 'whatsapp', category: 'utility', price_paise: 20, free_monthly: 0 },
            ]
          : []),
        { channel: 'email', category: 'email', price_paise: 20, free_monthly: 100 },
      ],
      settings: messagingSettingsFx.map((x) => ({ ...x, whatsapp: wa && x.event !== 'client_payment_due' ? x.whatsapp : false })),
      requests: rechargeFx,
      recent: wa ? recentFx : recentFx.filter((m) => m.channel === 'email'),
      email_live: true,
      whatsapp_enabled: wa,
    }
  if (method === 'GET' && path.startsWith('/messaging/ledger')) {
    const source = new URLSearchParams(path.split('?')[1] ?? '').get('source')
    return source ? ledgerFx.filter((l) => l.source === source) : ledgerFx
  }
  if (method === 'POST' && path === '/messaging/recharge-requests') {
    const b = (body ?? {}) as { amount_paise?: number; note?: string }
    const id = uid(0x7a0 + rechargeFx.length + 1)
    rechargeFx.unshift({ id, amount_paise: b.amount_paise ?? 100000, note: b.note ?? null, status: 'pending', created_at: new Date().toISOString(), decided_at: null, admin_note: null })
    return { id }
  }
  {
    const m = /^\/messaging\/recharge-requests\/([^/]+)\/cancel$/.exec(path)
    if (m && method === 'POST') {
      const r = rechargeFx.find((x) => x.id === m[1])
      if (r) r.status = 'cancelled'
      return {}
    }
  }
  if (method === 'PATCH' && path === '/messaging/settings') {
    const b = (body ?? {}) as { events?: Array<{ event: string; whatsapp: boolean; email: boolean }>; low_balance_paise?: number }
    for (const e of b.events ?? []) {
      const s = messagingSettingsFx.find((x) => x.event === e.event)
      if (s) Object.assign(s, e)
    }
    if (b.low_balance_paise !== undefined) walletFx.low_balance_paise = b.low_balance_paise
    return { ok: true }
  }
  if (method === 'POST' && path === '/messaging/test') return { id: uid(0x7c9), status: 'queued', error: null }

  if (method === 'GET' && path === '/platform/messaging/status') return { whatsapp_live: true, email_live: true, webhook_signed: true }
  if (method === 'GET' && path === '/platform/messaging/settings')
    return { whatsapp_enabled: wa, month_emails: 771, month_whatsapp: wa ? 1622 : 0, month_skipped_limit: 0 }
  if (method === 'PUT' && path === '/platform/messaging/settings') {
    messagingPlatformFx.whatsapp_enabled = !!(body as { whatsapp_enabled?: boolean } | null)?.whatsapp_enabled
    return { ok: true }
  }
  if (method === 'POST' && path === '/platform/messaging/email-cap') return { ok: true }
  if (method === 'GET' && path === '/platform/messaging/wallets')
    return [
      { company_id: uid(0xaa), company_name: 'Demo Studio', balance_paise: walletFx.balance_paise, low_balance_paise: walletFx.low_balance_paise, overdraft_paise: 0, pending_requests: rechargeFx.filter((r) => r.status === 'pending').length, month_whatsapp: 412, month_emails: 131, month_charged_paise: 8240, last_activity: hoursAgo(2), email_monthly_cap: 10000 },
      { company_id: uid(0xab), company_name: 'Lensworks Weddings', balance_paise: 152000, low_balance_paise: 10000, overdraft_paise: 5000, pending_requests: 0, month_whatsapp: 1210, month_emails: 640, month_charged_paise: 26200, last_activity: hoursAgo(1), email_monthly_cap: 10000 },
    ]
  if (method === 'GET' && path.startsWith('/platform/messaging/requests')) {
    const pendingOnly = path.includes('status=pending')
    return rechargeFx
      .filter((r) => !pendingOnly || r.status === 'pending')
      .map((r) => ({ ...r, company_id: uid(0xaa), company_name: 'Demo Studio', requested_by_name: 'Demo Owner', balance_paise: walletFx.balance_paise }))
  }
  if (method === 'POST' && path === '/platform/messaging/credit') {
    const b = (body ?? {}) as { amount_paise?: number; request_id?: string }
    walletFx.balance_paise += b.amount_paise ?? 0
    const r = rechargeFx.find((x) => x.id === b.request_id)
    if (r) r.status = 'fulfilled'
    return { id: uid(0x7b9) }
  }
  if (method === 'POST' && (path === '/platform/messaging/adjust' || path === '/platform/messaging/overdraft')) return { id: uid(0x7ba), ok: true }
  if (method === 'POST' && /^\/platform\/messaging\/requests\/[^/]+\/reject$/.test(path)) return {}
  if (method === 'GET' && path === '/platform/messaging/prices') return platformPricesFx
  if (method === 'POST' && path === '/platform/messaging/prices') return { id: uid(0x7e9) }
  if (method === 'GET' && path === '/platform/messaging/templates') return templatesFx
  if (method === 'PUT' && path === '/platform/messaging/templates') return { id: uid(0x7d9) }
  if (method === 'GET' && path.startsWith('/platform/messaging/outbox'))
    return recentFx
      .filter((m) => !path.includes('status=') || path.includes(`status=${m.status}`))
      .map((m) => ({ ...m, company_id: uid(0xaa), company_name: 'Demo Studio', sent_at: m.created_at }))
  if (method === 'GET' && path.startsWith('/platform/messaging/margin'))
    return [
      { month: '2026-09', channel: 'whatsapp', messages: 1622, charged_paise: 32440, cost_paise: 19464, margin_paise: 12976 },
      { month: '2026-09', channel: 'email', messages: 771, charged_paise: 0, cost_paise: 0, margin_paise: 0 },
      { month: '2026-08', channel: 'whatsapp', messages: 1380, charged_paise: 27600, cost_paise: 16560, margin_paise: 11040 },
    ]
  return NOT_MOCKED
}

// ── enquiry form & QR codes (0274) ────────────────────────────────
const enquiryFieldsFx = {
  email: 'optional', event_type: 'optional', event_date: 'optional', city: 'optional',
  services: 'optional', guests: 'off', budget: 'off', message: 'optional',
} as const
const enquiryHubFx = {
  form: {
    id: uid(0x8e1), name: 'Enquiry form', kind: null, phone: null, notes: null, code: 'k7m2qab', source_id: uid(0x8e2),
    show_phone: false, is_active: true, archived_at: null, created_at: '2026-09-01T10:00:00Z', scans: 42, enquiries: 9,
    booked: 2, last_enquiry_at: '2026-10-18T09:00:00Z', page_views: 0, page_viewed_at: null,
    form_url: 'https://studioautopilot.in/enquire/k7m2qab', page_url: null, purpose: 'website', title: null, intro: null,
    thank_you: null, accent: null, show_logo: true, fields: enquiryFieldsFx,
    embed_code: '<iframe src="https://studioautopilot.in/enquire/k7m2qab?embed=1"></iframe>',
    is_main: true, slug: 'asha-studio-649a72', after_submit: 'whatsapp', whatsapp_phone: null, whatsapp_text: null, redirect_url: null,
  },
  default_whatsapp_phone: '+919876921126',
  studio: 'Asha Studio',
  share_url: 'https://studioautopilot.in/f/asha-studio-649a72',
  services: ['Photography', 'Cinematography', 'Pre-wedding shoot', 'Drone', 'Album'],
  can_manage: true,
}
const enquiryPartnersFx = [
  {
    id: '00000000-0000-4000-8000-0000000008f1', name: 'Riya Boutique', label: 'Boutique, Salon', party_id: null, vendor_name: null,
    phone: '+919812345670', notes: 'QR at the trial room mirror. 5% on bookings.', code: 'r1y2a3', show_phone: false, scans: 12,
    enquiries: 4, booked: 1, last_enquiry_at: '2026-10-17T09:00:00Z', page_viewed_at: '2026-10-19T09:00:00Z', archived_at: null, created_at: '2026-09-10T10:00:00Z',
    form_url: 'https://studioautopilot.in/f/asha-studio-649a72?p=r1y2a3',
    page_url: 'https://studioautopilot.in/enquiry-view/riyatoken_abcdefghijklmnop',
    after_submit: 'link', redirect_url: 'https://wa.me/message/RIYAWEDDING', occasion: "Priya & Rahul's wedding, 14 Feb",
    questions: [
      { id: 'side1234', label: 'Bride side or groom side?', kind: 'choice', options: ['Bride side', 'Groom side'], required: true },
      { id: 'like1234', label: 'What did you like at this wedding?', kind: 'text', options: [], required: false },
    ],
  },
  {
    id: '00000000-0000-4000-8000-0000000008f2', name: 'Kiran Florist', label: 'Decorator', party_id: uid(0x8f3), vendor_name: 'Kiran Flowers',
    phone: null, notes: null, code: 'k1r2n3', show_phone: false, scans: 1, enquiries: 1, booked: 0, last_enquiry_at: null,
    archived_at: null, created_at: '2026-10-01T10:00:00Z', form_url: 'https://studioautopilot.in/f/asha-studio-649a72?p=k1r2n3', page_url: null,
  },
]
// Wedding QR codes (0299): a QR placed at a client's wedding for the guests.
const weddingQrsFx = [
  {
    id: '00000000-0000-4000-8000-0000000008f9', name: "Priya & Rahul's Wedding", label: null, party_id: null, vendor_name: null,
    phone: null, notes: null, code: 'w3d4p5', show_phone: false, scans: 42, enquiries: 6, booked: 1, last_enquiry_at: '2026-11-02T09:00:00Z',
    archived_at: null, created_at: '2026-10-20T10:00:00Z', form_url: 'https://studioautopilot.in/f/asha-studio-649a72?p=w3d4p5', page_url: null,
    occasion: "Priya & Rahul's Wedding", kind: 'wedding', project_id: PROJ.p1, project_name: "Priya & Rahul's Wedding",
  },
]
const enquiryVendorsFx = [
  { id: uid(0x8f3), name: 'Kiran Flowers', phone: null, categories: ['Decorator'], state: 'Rajasthan', partner_id: '00000000-0000-4000-8000-0000000008f2' },
  { id: uid(0x8f4), name: 'Lens Lab Album Printers', phone: '9812300000', categories: ['Album printer'], state: 'Rajasthan', partner_id: null },
]
const enquiryLeadsFx = [
  { id: uid(0x8f5), name: 'Meera Joshi', phone: '+919810000001', status: 'new', event_type: 'Wedding', event_date: '2027-02-14', created_at: '2026-10-18T09:00:00Z' },
  { id: uid(0x8f6), name: 'Neha Gupta', phone: '+919822200011', status: 'converted', event_type: 'Engagement / Roka', event_date: '2026-12-02', created_at: '2026-10-02T09:00:00Z' },
]
const publicEnquiryFx = {
  studio: 'Asha Studio', form_name: 'Enquiry form', is_open: true, purpose: 'website', title: null, intro: null, thank_you: null,
  accent: null, logo_url: null, fields: enquiryFieldsFx, city: 'Jaipur',
  services: ['Photography', 'Cinematography', 'Pre-wedding shoot', 'Drone', 'Album'],
  event_types: ['Wedding', 'Engagement / Roka', 'Pre-wedding', 'Haldi', 'Mehendi', 'Sangeet', 'Reception'],
  partner: null, goes_to: 'whatsapp',
}
const publicPartnerFx = {
  studio: 'Asha Studio', form_name: 'Riya Boutique', city: 'Jaipur', logo_url: null, scans: 12, enquiries: 2, booked: 1, full_details: true,
  leads: [
    { name: 'Meera Joshi', phone: '+919810000001', email: 'meera@example.com', city: 'Jaipur', enquired_on: '2026-10-18T09:00:00Z', event_type: 'Wedding', event_date: '2027-02-14', status: 'New' },
    { name: 'Neha Gupta', phone: '+919822200011', email: null, city: 'Udaipur', enquired_on: '2026-10-02T09:00:00Z', event_type: 'Engagement / Roka', event_date: '2026-12-02', status: 'Booked' },
  ],
}

const DESIGN_ID = '0295d000-0000-4000-8000-000000000001'
const designPhotosFx = ['assign', 'board', 'client', 'data', 'attendance', 'details-form'].map((n, i) => ({
  id: `0297d000-0000-4000-8000-00000000000${i}`,
  url: `/help/${n}.jpg`,
  name: `${n}.jpg`,
  width: 1600,
  height: 1067,
  size_bytes: 900000,
  created_at: new Date().toISOString(),
}))
let designDocFx: DesignDoc | null = null
function designMock(path: string, method: string, body?: unknown): unknown {
  // A new design or a save keeps its pages, so the editor opens what was made.
  const sent = (body as { doc?: DesignDoc } | undefined)?.doc
  if (sent && (method === 'POST' || method === 'PATCH') && path.startsWith('/designs') && !path.includes('/link'))
    designDocFx = sent
  designDocFx ??= fillDesign({
    template: 'ivory',
    studio: 'Cine World Weddings',
    project: {
      name: 'Akshay & Riya Wedding',
      client_name: 'Akshay & Riya',
      total_cost: 85000,
      deliverables: [
        { title: 'Candid & traditional photographs', description: 'all edited, in high resolution', list_key: 'primary', visibility_scope: 'client', show_on_quotation: true, status: 'pending', additional_charge_amount: 0 },
        { title: 'Cinematic wedding film', description: '8-10 minutes', list_key: 'primary', visibility_scope: 'client', show_on_quotation: true, status: 'pending', additional_charge_amount: 0 },
        { title: 'Pre Wedding Shoot', description: '1 day, 2 locations', list_key: 'additional', visibility_scope: 'client', show_on_quotation: true, status: 'pending', additional_charge_amount: 25000 },
      ],
    },
    shoots: [
      { name: 'Haldi', shoot_date: '2027-04-18', location: 'Taj Lake Palace, Udaipur', requirements: [{ name: 'Candid Photographer', quantity: 1 }, { name: 'Cinematographer', quantity: 1 }] },
      { name: 'Wedding', shoot_date: '2027-04-19', location: 'Taj Lake Palace, Udaipur', requirements: [{ name: 'Candid Photographer', quantity: 2 }, { name: 'Cinematographer', quantity: 1 }] },
    ],
    instalments: [
      { label: 'Advance', mode: 'amount', value: 25000, due_trigger: null },
      { label: 'On Engagement', mode: 'amount', value: 10000, due_trigger: null },
      { label: 'Before the Wedding', mode: 'amount', value: 50000, due_trigger: null },
    ],
  })
  const now = new Date().toISOString()
  const summary = { id: DESIGN_ID, title: 'Akshay & Riya Wedding – Quotation', template: 'ivory', project_id: null, project_name: 'Akshay & Riya Wedding', cover_url: null, pages: designDocFx.pages.length, created_at: now, updated_at: now }
  if (path === '/designs/photos') return method === 'GET' ? designPhotosFx : { id: uid(0xd9), url: '/help/check-in.jpg', name: 'new.jpg', width: 1200, height: 800, size_bytes: 400000, created_at: now }
  if (path.startsWith('/designs/photos/')) return { ok: true }
  if (path === '/designs?templates=1') return [{ ...summary, id: '0295d000-0000-4000-8000-000000000002', title: 'Our wedding template', is_template: true }]
  if (path === '/designs/ad-scripts')
    return {
      scripts: [
        {
          angle: 'how_to_choose',
          title: "Don't judge by Instagram",
          hook: 'शादी के लिए फोटोग्राफर ढूँढ रहे हैं? रुकिए, ये 10 सेकंड सुन लीजिए।',
          parts: [
            { at: '3–15 s', text: 'आजकल हर फोटोग्राफर के इंस्टाग्राम पर सुंदर तस्वीरें होती हैं। पर शादी एक दिन की नहीं, पूरे परिवार की कहानी है।' },
            { at: '15–45 s', text: 'इसलिए पूछिए: हल्दी से विदाई तक कौन कवर करेगा? फिल्म कैसी बनेगी? Cine World Weddings 500 से ज्यादा शादियाँ पूरी टीम के साथ कवर कर चुका है।' },
            { at: '45–60 s', text: 'नीचे Get Quote दबाइए, अपनी जानकारी भेजिए। हमारी टीम आपको कॉल करके आपके लिए पैकेज बनाएगी।' },
          ],
          on_screen: ['500+ शादियाँ', 'हल्दी से विदाई तक', 'Get Quote ↓'],
          model_notes: 'Warm smile, lean in on the hook, pause after "पूरे परिवार की कहानी है". Cut to the bride\'s entry and a family hug.',
          words: 92,
          seconds: 42,
        },
        {
          angle: 'invite',
          title: 'Your wedding, your story',
          hook: 'Jaipur में शादी है? तो ये वीडियो आपके लिए है।',
          parts: [
            { at: '3–15 s', text: 'हम हैं Cine World Weddings: कैंडिड फोटो, सिनेमैटिक फिल्म और ड्रोन, सब एक टीम में।' },
            { at: '15–45 s', text: 'हर शादी अलग होती है, इसलिए हर पैकेज भी आपकी शादी के हिसाब से बनता है।' },
            { at: '45–60 s', text: 'Get Quote दबाइए। बस दो मिनट, और आपका पर्सनलाइज्ड पैकेज तैयार।' },
          ],
          on_screen: ['Candid · Films · Drone', 'Get Quote ↓'],
          model_notes: 'Confident and quick. Cut to the drone shot on "ड्रोन".',
          words: 64,
          seconds: 29,
        },
      ],
    }
  if (path === '/designs/captions')
    return {
      captions: [
        { text: 'Forever started with a glance across the mandap ✨\nPriya & Rahul, Udaipur. Thank you for letting us tell your story.', hashtags: ['#WeddingPhotography', '#UdaipurWedding', '#IndianWedding', '#CandidMoments'] },
        { text: 'Some moments are louder than the baraat 💛\nA palace, a sunset and two families becoming one.', hashtags: ['#WeddingStories', '#PalaceWedding', '#BrideAndGroom'] },
        { text: 'Pheras at golden hour. Need we say more? 🌅\nDates for 2027 are opening -- DM us.', hashtags: ['#WeddingSeason', '#Udaipur', '#Photography'] },
      ],
    }
  if (path === '/designs/write')
    return { text: 'At Cine World Weddings we tell your story the way you lived it: the quiet glances, the loud laughter and every ritual in between, captured with care so you can live your day again.', lines: ['400+ hand-edited photographs in high resolution', 'A cinematic wedding film of 8-10 minutes', 'A 60-second teaser for Instagram'] }
  if (path.endsWith('/link')) return method === 'DELETE' ? { token: null } : { token: '0295d000-0000-4000-8000-0000000000010295d000-0000-4000-8000-000000000001', views: 3, first_viewed_at: now, last_viewed_at: now }
  if (path.startsWith('/public/designs/')) return { title: summary.title, studio: 'Cine World Weddings', doc: designDocFx }
  if (method === 'GET' && path === '/designs') return [summary]
  if (method === 'GET') return { ...summary, doc: designDocFx }
  if (method === 'PATCH') return { ok: true, updated_at: now }
  if (method === 'DELETE') return { ok: true }
  return { id: DESIGN_ID }
}

// ─── Money, team, reports and settings pages (preview audit, 17 Nov) ─────────
// One studio's month, told the same way everywhere: Home's "To collect",
// Payments' tiles and the Billing overview all add up to the same rupees.

/** Today in India, so "today" rows never read as yesterday before 5:30 am. */
const indiaToday = () => todayInIndia()
const monthStart = () => `${indiaToday().slice(0, 7)}-01`

const hintsFx: Record<string, unknown> = { welcome: { shown: 1, closed: true } }

const NOV = { from: '2026-11-01', to: '2026-11-30' }

const dueFx = () => ({
  today: indiaToday(),
  overdue: { amount: 40000, count: 1 },
  soon: { amount: 72000, count: 1 },
  later: { amount: 37000, count: 1 },
  received: { amount: 45000, count: 1 },
  lines: [
    { project_id: PROJ.p1, project_name: 'Sharma Wedding', client_name: 'Sharma Family', kind: 'promise', label: 'Before the wedding', amount: 40000, due_on: '2026-11-10', bucket: 'overdue', payment_id: uid(0xf3) },
    { project_id: PROJ.p3, project_name: 'Nova Product Shoot', client_name: 'Nova Events', kind: 'invoice', label: 'INV-0003', amount: 72000, due_on: '2026-11-25', bucket: 'soon', invoice_id: uid(0x93) },
    { project_id: PROJ.p1, project_name: 'Sharma Wedding', client_name: 'Sharma Family', kind: 'rest', label: 'Rest of the project value', amount: 37000, due_on: null, bucket: 'later' },
  ],
})

const paymentRow = (n: number, over: Record<string, unknown>) => ({
  id: uid(0xf0 + n),
  project_id: PROJ.p1 as string,
  project_name: 'Sharma Wedding',
  invoice_id: null as string | null,
  invoice_number: null as string | null,
  client_id: CLIENT.sharma as string,
  client_name: 'Sharma Family',
  client_phone: '9876543210' as string | null,
  client_email: 'client@example.test' as string | null,
  amount: 0,
  description: null as string | null,
  status: 'paid' as 'paid' | 'pending',
  is_gst: false,
  gst_number: null,
  date_received: null as string | null,
  file_url: null,
  receipt_number: null as string | null,
  mode: 'UPI',
  reference: null as string | null,
  created_at: '2026-06-02T10:00:00Z',
  ...over,
})
const paymentsFx = [
  paymentRow(8, { project_id: PROJ.p4, project_name: 'Kapoor Pre-Wedding', amount: 45000, date_received: '2026-11-05', receipt_number: 'RCPT-0014', reference: 'UPI 6612 0981', created_at: '2026-11-05T07:30:00Z' }),
  paymentRow(3, { amount: 40000, status: 'pending', description: 'Before the wedding', date_received: '2026-11-10', created_at: '2026-10-01T10:00:00Z' }),
  paymentRow(2, { amount: 50000, date_received: '2026-07-15', mode: 'Bank transfer', reference: 'NEFT5521', receipt_number: 'RCPT-0006', created_at: '2026-07-15T10:00:00Z' }),
  paymentRow(1, { amount: 100000, date_received: '2026-06-02', reference: 'TXN9931', receipt_number: 'RCPT-0002', created_at: '2026-06-02T10:00:00Z' }),
  paymentRow(9, { project_id: PROJ.p2, project_name: 'Verma Reception', invoice_id: uid(0x92), invoice_number: 'INV-0002', client_id: CLIENT.verma, client_name: 'Verma Weddings', client_phone: '9812345678', client_email: null, amount: 90000, date_received: '2026-06-18', receipt_number: 'RCPT-0003', created_at: '2026-06-18T10:00:00Z' }),
]

const invoiceRows = () =>
  invoices2.map((i) => ({
    ...i,
    project_id: i.id === uid(0x91) ? PROJ.p1 : i.id === uid(0x92) ? PROJ.p2 : PROJ.p3,
    project_name: i.id === uid(0x91) ? 'Sharma Wedding' : i.id === uid(0x92) ? 'Verma Reception' : 'Nova Product Shoot',
    due_date: i.id === uid(0x93) ? '2026-11-25' : null,
    client_phone: null,
    taxable: Math.round(i.total / 1.18),
  }))

const expenseRows = () =>
  [
    ...expensesFx.map((e) => ({ ...e, reimbursement_status: 'none' })),
    { id: uid(0xa4), project_id: PROJ.p1, party_id: null, party_name: 'Mumbai Cabs', category: 'Travel', description: 'Cab for the haldi crew', amount: 3200, expense_date: '2026-11-08', gst_treatment: 'non_gst', gst_rate: null, is_fixed_overhead: false, paid_by_user_id: uid(0xe1), paid_by_name: 'Rahul Sharma', reimbursement_status: 'pending' },
    { id: uid(0xa5), project_id: null, party_id: null, party_name: 'Airtel', category: 'Internet', description: 'Studio broadband', amount: 1499, expense_date: '2026-11-03', gst_treatment: 'gst_applicable', gst_rate: 18, is_fixed_overhead: true, reimbursement_status: 'none' },
  ].map((e) => ({ ...e, project_name: e.project_id === PROJ.p1 ? 'Sharma Wedding' : e.project_id === PROJ.p3 ? 'Nova Product Shoot' : null }))

type HealthBand = 'critical' | 'high' | 'low_progress' | 'healthy' | 'completed'
const healthFx = (band: HealthBand, completion: number, next_action: string, reasons: { code: string; count: number; action: string }[] = []) => ({
  completion,
  band,
  score: band === 'critical' ? 90 : band === 'high' ? 60 : band === 'low_progress' ? 35 : 0,
  flags: {
    critical: band === 'critical',
    high_risk: band === 'high',
    low_progress: band === 'low_progress',
    data_missing: reasons.some((r) => r.code === 'data'),
    overdue: reasons.some((r) => r.code === 'late'),
    pending_review: reasons.some((r) => r.code === 'review'),
    completed: band === 'completed',
  },
  next_action,
  reasons,
})
const HEALTH: Record<string, ReturnType<typeof healthFx>> = {
  [PROJ.p1]: healthFx('critical', 38, 'Check the 3 data cards', [
    { code: 'late', count: 2, action: 'Chase the 2 late edits' },
    { code: 'data', count: 3, action: 'Check the 3 data cards' },
    { code: 'review', count: 1, action: 'Review 1 hand-in' },
  ]),
  [PROJ.p2]: healthFx('high', 29, 'Review 2 hand-ins', [{ code: 'review', count: 2, action: 'Review 2 hand-ins' }]),
  [PROJ.p3]: healthFx('completed', 100, 'All done'),
  [PROJ.p4]: healthFx('healthy', 25, 'Book the team for the next shoot'),
}

const scoreCard = (score: number | null, over: Record<string, unknown> = {}) => ({
  from: NOV.from,
  to: NOV.to,
  score,
  work: { deliverables: 4, tasks: 9, with_due: 11, on_time: 9, avg_days_late: 1.5, pct: 82 },
  quality: { approved: 5, sent_back: 1, pct: 83 },
  shoots: { shoots: 3, measured: 3, on_time: 3, declined: 0, pct: 100 },
  attendance: { present: 12, late: 1, absent: 0, pct: 92 } as Record<string, number> | null,
  late_now: [] as { title: string; project: string | null; days_late: number }[],
  ...over,
})

const routinePerson = (n: number, name: string, today: 'done' | 'open' | 'late' | 'none', done_7: number) => ({
  user_id: uid(0xe0 + n), name, today, task_id: today === 'none' ? null : uid(0x7700 + n), done_7, missed_7: done_7 < 5 ? 2 : 0,
})

const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number]
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`
}

function extraMock(path: string, q: URLSearchParams, method: string, body?: unknown): unknown {
  // ── platform pages and the email switches (audit, 17 Nov: the last gaps) ──
  if (method === 'GET' && path === '/health') return { ok: true, service: 'ipc-api', version: 'preview', uptime_s: 86_400, db: 'ok', db_latency_ms: 3 }
  if ((method === 'GET' || method === 'PUT') && (path === '/settings/morning-email' || path === '/settings/weekly-email')) {
    const on = method === 'PUT' ? Boolean((body as { on?: unknown } | undefined)?.on) : true
    return { on, applies: true }
  }
  if (method === 'GET' && path === '/platform/diamond') return []
  if ((method === 'GET' || method === 'PUT') && path === '/platform/diamond/sheet') {
    return {
      url: 'https://docs.google.com/spreadsheets/d/e/2PACX-demo/pubhtml',
      synced_at: '2026-11-17T06:30:00Z',
      rows: 214,
      error: null,
      verified: [{ company_id: '000000aa-0000-4000-8000-000000000000', studio: 'Demo Studio', phone: '9876543210', verified_at: '2026-11-02T10:15:00Z' }],
    }
  }
  if (method === 'GET' && path === '/platform/diamond/misses') {
    return [{ company_id: '000000ab-0000-4000-8000-000000000000', studio: 'Lensworks Weddings', owner_email: 'owner@lensworks.in', phone: '9812345670', why: 'not_found', tries: 2, last_at: '2026-11-16T12:40:00Z', used_by: null, on_list: false }]
  }
  if (method === 'GET' && path === '/platform/email') {
    return {
      key_set: true,
      from: 'Studio AutoPilot <hello@studioautopilot.in>',
      from_domain: 'studioautopilot.in',
      app_url: 'https://studioautopilot.in',
      domain: { name: 'studioautopilot.in', status: 'verified' },
      domain_note: null,
      last_7_days: { sent: 42, failed: 1, skipped: 118 },
      recent: [
        { id: '0e000001-0000-4000-8000-000000000000', kind: 'client_doc', to_address: 'priya@example.com', subject: 'Your quotation from Demo Studio', status: 'sent', provider_message_id: 're_demo1', error: null, created_at: '2026-11-17T09:12:00Z' },
        { id: '0e000002-0000-4000-8000-000000000000', kind: 'morning', to_address: 'owner@demostudio.in', subject: null, status: 'skipped', provider_message_id: null, error: null, created_at: '2026-11-17T02:30:00Z' },
      ],
    }
  }
  if (method === 'GET' && path === '/platform/usage') {
    return {
      studio_count: 128, active_studio_count: 74, total_users: 611, revenue_last_30d: 186000,
      active_today: 31, active_week: 58, active_month: 74, inactive_count: 54,
      sessions_30d: 2140, events_30d: 48210, avg_sessions_per_studio: 16.7, avg_session_seconds: 412,
      modules: [{ module: 'projects', events: 12400 }, { module: 'crm', events: 9800 }, { module: 'billing', events: 6100 }],
      top_studios: [{ company_id: '000000aa-0000-4000-8000-000000000000', company_name: 'Demo Studio', events: 3120 }],
      recent_events: [{ company_id: '000000aa-0000-4000-8000-000000000000', route: '/projects', module: 'projects', occurred_at: '2026-11-17T09:40:00Z' }],
      activation_funnel: { signed_up: 128, team: 96, client: 81, project: 70, quotation: 52 },
      health_by_studio: [{ company_id: '000000aa-0000-4000-8000-000000000000', health_label: 'Busy', last_active: '2026-11-17T09:40:00Z', sessions: 44 }],
      activity_logs: [{ company_id: '000000aa-0000-4000-8000-000000000000', company_name: 'Demo Studio', module: 'projects', route: '/projects', occurred_at: '2026-11-17T09:40:00Z' }],
    }
  }
  if (method === 'GET' && path === '/platform/usage/stuck') {
    return [
      { flow: 'team-bulk', opened: 96, done: 71, left: 18, refused: 7, stuck: 9, videos: 22, studios: 90 },
      { flow: 'project-step-2', opened: 70, done: 41, left: 21, refused: 8, stuck: 14, videos: 12, studios: 66 },
    ]
  }
  // ── account, hints, plan ───────────────────────────────────────────────
  if (method === 'GET' && path === '/auth/hints') return { ...hintsFx }
  if (method === 'PUT' && path.startsWith('/auth/hints/')) {
    const key = path.slice('/auth/hints/'.length)
    const value = (body as { value?: unknown } | undefined)?.value
    if (value === null || value === undefined) delete hintsFx[key]
    else hintsFx[key] = value
    return { ...hintsFx }
  }
  if (method === 'GET' && path === '/auth/learn') return { teammates: 5, clients: 3, projects: 4, since: '2026-05-01T10:00:00Z' }
  if (method === 'POST' && path === '/auth/welcome') return { sent: false, kind: null }
  if (method === 'POST' && path === '/activity/track') return { ok: true }
  // 0320: Platform -> Plans, taking plan payments in the app.
  if (path === '/platform/plans/pay-online')
    return { on: method === 'PUT' ? Boolean((body as { on?: boolean } | undefined)?.on) : false, keys_ready: true, webhook_ready: false, mode: 'test', webhook_url: 'https://api.studioautopilot.in/webhooks/razorpay' }
  if (method === 'GET' && path === '/subscription/status')
    return {
      pay_online: true,
      plan_key: 'studio_max',
      plan_name: 'Studio Max',
      plan_gate: 'active',
      plan_expiry: mockSession.plan_expiry,
      access_until: mockSession.plan_expiry,
      days_left: Math.max(0, Math.round((Date.parse('2027-01-01T00:00:00Z') - Date.now()) / 86_400_000)),
      can_purchase: true,
      plan_source: 'paid',
      latest_order_id: null,
      latest_order_status: null,
      webhook_configured: true,
      member_tier: 'outsider',
      diamond_claim: null,
      diamond_group_link: null,
      history: [{ id: uid(0x9e1), plan_name: 'Studio Max', amount: 95988, status: 'paid', created_at: '2026-01-01T09:00:00Z', expires_at: '2027-01-01T00:00:00Z' }],
    }
  // Off, so the preview draws no assistant button.
  if (method === 'GET' && path === '/assistant/state') return { enabled: false, ready: false, call_url: null, asked_today: 0, daily_limit: 20 }
  if (method === 'GET' && path === '/features') return { keys: ['sequences_auto'] }
  if (method === 'GET' && path === '/features/branding')
    return { enabled: false, studio_name: 'Demo Studio', logo_url: null, from_name: 'Demo Studio', reply_to: 'owner@demostudio.in', footer_line: null }

  // ── attendance ─────────────────────────────────────────────────────────
  if (method === 'GET' && path === '/hr/attendance/me') {
    const day = indiaToday()
    return {
      today: {
        id: uid(0x7a90), a_date: day, check_in_at: `${day}T04:35:00Z`, check_out_at: null, status: 'present', late_minutes: 0,
        place_name: 'Demo Studio, Bandra', check_in_distance_m: 18, source: 'auto_login', closed_by_system: false, accuracy_m: 12, selfie_file_id: null,
      },
      mode: 'required', place_name: 'Demo Studio, Bandra', rule_from: 'studio', configured: true, enabled: true, selfie_required: false,
      day_start: '10:00', grace_min: 15, day_end: '19:00', fenced: true, day_off: null, on_leave: false, shoot_today: null,
    }
  }
  if (method === 'GET' && path === '/hr/places')
    return [{ id: uid(0x7a80), name: 'Demo Studio, Bandra', lat: 19.0596, lng: 72.8295, radius_m: 150, is_active: true, is_primary: true }]
  if (method === 'GET' && path === '/hr/rules')
    return [
      { id: uid(0x7a81), scope: 'role', role_id: ROLE.photographer, user_id: null, label: 'Photographers', mode: 'anywhere', place_id: null, radius_m: null, expected_checkin_time: null, late_grace_minutes: null },
      { id: uid(0x7a82), scope: 'user', role_id: null, user_id: uid(0xe3), label: 'Sana Khan', mode: 'required', place_id: uid(0x7a80), radius_m: 200, expected_checkin_time: '10:30', late_grace_minutes: 15 },
    ]

  // ── leads: calls, sequences, tags ──────────────────────────────────────
  if (method === 'GET' && path === '/crm/queue') {
    const items = [
      { id: uid(0xb1), name: 'Priya & Arjun', phone: '9876500001', event_type: 'Wedding', event_date: '2026-12-12', city: 'Mumbai', status: 'new', quality: 'hot', follow_up_at: daysFromNow(-2), last_contacted_at: null, last_call_outcome: null, call_attempts: 0, assigned_to: uid(0xe1), priority: 100, reason: 'Follow-up 2 days late' },
      { id: uid(0xb4), name: 'Walk-in enquiry', phone: '9876500004', event_type: 'Pre-wedding', event_date: null, city: 'Pune', status: 'new', quality: null, follow_up_at: null, last_contacted_at: null, last_call_outcome: null, call_attempts: 0, assigned_to: null, priority: 80, reason: 'Not contacted yet' },
      { id: uid(0xb2), name: 'Meera', phone: '9876500002', event_type: 'Wedding', event_date: '2027-02-14', city: 'Jaipur', status: 'contacted', quality: 'warm', follow_up_at: daysFromNow(0, 16), last_contacted_at: daysFromNow(-3, 12), last_call_outcome: 'no_answer', call_attempts: 1, assigned_to: uid(0xe3), priority: 60, reason: 'Follow-up due today' },
    ]
    const scope = q.get('scope') === 'all' ? 'all' : 'mine'
    return { scope, items: scope === 'all' ? items : items.filter((i) => i.assigned_to !== uid(0xe3)) }
  }
  if (method === 'GET' && path === '/crm/queue/day')
    return {
      user_id: q.get('user') ?? mockSession.user_id, day: indiaToday(), calls_made: 6, calls_answered: 4, messages: 5, follow_ups_done: 3, leads_moved: 2, quotes_sent: 1, booked: 0, leads_touched: 7, overdue_left: 1, due_today_left: 2,
      lead_lines: [
        { id: uid(0xb3), name: 'Corporate Event', phone: '9876500003', last_type: 'call', last_outcome: 'answered', last_note: 'Wants a quote for 2 days', last_at: daysFromNow(0, 11), next_at: daysFromNow(2, 11) },
        { id: uid(0xb2), name: 'Meera', phone: '9876500002', last_type: 'whatsapp', last_outcome: null, last_note: 'Sent the wedding packages', last_at: daysFromNow(0, 12), next_at: null },
      ],
    }
  if (method === 'GET' && path === '/crm/queue/team')
    return {
      day: indiaToday(),
      items: [
        { user_id: uid(0xe1), user_name: 'Rahul Sharma', calls_made: 6, calls_answered: 4, messages: 5, quotes_sent: 1, booked: 0, leads_touched: 7, overdue_left: 1 },
        { user_id: uid(0xe3), user_name: 'Sana Khan', calls_made: 3, calls_answered: 2, messages: 2, quotes_sent: 0, booked: 1, leads_touched: 4, overdue_left: 0 },
      ],
    }
  if (method === 'GET' && path === '/crm/sequences/sends')
    return {
      items: [
        { id: uid(0x5e1), lead_id: uid(0xb1), lead_name: 'Priya & Arjun', phone: '9876500001', email: 'priya@x.in', sequence_name: 'New enquiry, no reply', step_no: 2, channel: 'whatsapp', subject: null, text: 'Hi Priya! Just checking if you saw our wedding packages. Happy to set up a quick call 😊', status: 'manual', delivery: null, error: null, due_at: daysFromNow(0, 11), sent_at: null },
        { id: uid(0x5e2), lead_id: uid(0xb3), lead_name: 'Corporate Event', phone: '9876500003', email: 'events@co.in', sequence_name: 'Quotation sent, gone quiet', step_no: 1, channel: 'email', subject: 'Your quotation from Demo Studio', text: 'Hello! Did you get a chance to look at the quotation?', status: 'sent', delivery: 'read', error: null, due_at: daysFromNow(-1, 11), sent_at: daysFromNow(-1, 11) },
      ],
    }
  if (method === 'GET' && path === '/crm/tags')
    return [
      { id: uid(0x7a1), name: 'Destination', color: 'violet', is_active: true, lead_count: 3 },
      { id: uid(0x7a2), name: 'Budget 3L+', color: 'green', is_active: true, lead_count: 2 },
      { id: uid(0x7a3), name: 'Referral', color: 'teal', is_active: true, lead_count: 1 },
      { id: uid(0x7a4), name: 'Call after 6 pm', color: 'amber', is_active: true, lead_count: 1 },
    ]

  // ── tasks ──────────────────────────────────────────────────────────────
  if (method === 'GET' && path === '/tasks/priorities')
    return [
      { id: uid(0x7b1), code: 'low', label: 'Low', tone: 'neutral', sort_order: 1 },
      { id: uid(0x7b2), code: 'medium', label: 'Medium', tone: 'info', sort_order: 2 },
      { id: uid(0x7b3), code: 'high', label: 'High', tone: 'warning', sort_order: 3 },
      { id: uid(0x7b4), code: 'urgent', label: 'Urgent', tone: 'danger', sort_order: 4 },
    ]
  if (method === 'GET' && path === '/tasks/routines') {
    const all = [
      { id: uid(0x7c1), title: 'Back up yesterday’s cards', description: 'Main disk and backup disk, then tick the data record.', priority: 'high', repeat: 'days', weekdays: [1, 2, 3, 4, 5, 6], month_day: null, due_time: '12:00', starts_on: '2026-11-01', ends_on: null, paused: false, project_id: null, project_name: null, created_by_name: 'Demo Owner', people: [routinePerson(1, 'Rahul Sharma', 'done', 6), routinePerson(4, 'Imran Qureshi', 'late', 4)] },
      { id: uid(0x7c2), title: 'Post one reel', description: null, priority: 'medium', repeat: 'days', weekdays: [1, 3, 5], month_day: null, due_time: null, starts_on: '2026-11-01', ends_on: null, paused: false, project_id: null, project_name: null, created_by_name: 'Demo Owner', people: [routinePerson(3, 'Sana Khan', 'open', 3)] },
    ]
    // The owner is on none of them: "mine" is empty for them.
    return q.get('mine') ? [] : all
  }

  // ── money ──────────────────────────────────────────────────────────────
  if (method === 'GET' && path === '/billing/due') return dueFx()
  // Money → Overview (phases 1-2): a filter halves the figures, so the page visibly answers it.
  if (method === 'GET' && path === '/billing/money-overview') {
    const k = q.getAll('client').length || q.getAll('event').length || q.getAll('source').length || q.getAll('gst').length ? 0.5 : 1
    const m = (n: number) => Math.round(n * k)
    const months = ['04', '05', '06', '07', '08', '09', '10', '11', '12', '01', '02', '03'].map((mm, i) => ({
      month: `${i < 9 ? 2026 : 2027}-${mm}`,
      invoiced: i < 9 ? m(180000 + i * 40000) : 0,
      received: i < 9 ? m(150000 + i * 35000) : 0,
      spent: i < 9 ? m(60000 + i * 9000) : 0,
    }))
    return {
      from: q.get('from'), to: q.get('to'),
      booked: { amount: m(650000), count: k === 1 ? 6 : 3 },
      invoiced: { amount: m(531000), turnover: m(450000), gst: m(81000), count: k === 1 ? 5 : 2 },
      received: { amount: m(320000), count: k === 1 ? 7 : 3 },
      spent: { crew: m(84000), expenses: m(26000), salaries: k === 1 ? 90000 : 0, overheads: k === 1 ? 35000 : 0, total: m(110000) + (k === 1 ? 125000 : 0) },
      profit: m(320000) - m(110000) - (k === 1 ? 125000 : 0),
      to_collect: {
        total: m(415000), not_invoiced: m(120000),
        ages: [
          { age: 'not_due', amount: m(140000), count: 2 }, { age: 'd1_15', amount: m(60000), count: 1 },
          { age: 'd16_30', amount: m(45000), count: 1 }, { age: 'd31_45', amount: 0, count: 0 }, { age: 'd45_plus', amount: m(50000), count: 1 },
        ],
      },
      months, fy_label: 'FY 2026-27', filtered: k !== 1,
    }
  }
  if (method === 'GET' && path === '/billing/money-overview/clients') {
    return [
      { id: uid(0x9c1), name: 'Priya Mehta', projects: 3 }, { id: uid(0x9c2), name: 'Riya Kapoor', projects: 2 }, { id: uid(0x9c3), name: 'Aman Gupta', projects: 1 },
    ]
  }
  if (method === 'GET' && path === '/billing/money-overview/list') {
    const kind = q.get('kind') ?? 'owed'
    const base = { project_id: uid(0x9d1), project_name: 'Mehta Wedding', client_name: 'Priya Mehta', client_phone: '9876500001', client_email: null, invoice_total: null, invoice_number: null, late_days: null, age: null }
    const rows =
      kind === 'owed'
        ? [
            { ...base, kind: 'invoice', id: uid(0x9e1), title: 'INV-2026-014', invoice_number: 'INV-2026-014', invoice_total: 118000, amount: 50000, date: '2026-10-28', late_days: 55, age: 'd45_plus' },
            { ...base, kind: 'invoice', id: uid(0x9e2), title: 'INV-2026-019', project_name: 'Kapoor Engagement', client_name: 'Riya Kapoor', client_phone: null, invoice_number: 'INV-2026-019', invoice_total: 45000, amount: 45000, date: '2026-11-30', late_days: 22, age: 'd16_30' },
            { ...base, kind: 'invoice', id: uid(0x9e3), title: 'INV-2026-022', invoice_number: 'INV-2026-022', invoice_total: 140000, amount: 140000, date: '2027-01-05', late_days: 0, age: 'not_due' },
            { ...base, kind: 'project', id: uid(0x9d2), project_id: uid(0x9d2), title: 'Gupta Reception', project_name: 'Gupta Reception', client_name: 'Aman Gupta', amount: 120000, date: null },
          ]
        : kind === 'received'
          ? [{ ...base, kind: 'payment', id: uid(0x9f1), title: 'Advance', amount: 100000, date: '2026-12-02' }, { ...base, kind: 'payment', id: uid(0x9f2), title: 'Second part', amount: 70000, date: '2026-12-15' }]
          : kind === 'invoiced'
            ? [{ ...base, kind: 'invoice', id: uid(0x9e1), title: 'INV-2026-014', invoice_number: 'INV-2026-014', invoice_total: 118000, amount: 118000, date: '2026-12-01' }]
            : [{ ...base, kind: 'project', id: uid(0x9d1), title: 'Mehta Wedding', amount: 350000, date: '2026-12-04' }, { ...base, kind: 'project', id: uid(0x9d2), project_id: uid(0x9d2), title: 'Gupta Reception', project_name: 'Gupta Reception', client_name: 'Aman Gupta', amount: 300000, date: '2026-12-11' }]
    return { kind, count: rows.length, amount: rows.reduce((n, r) => n + r.amount, 0), rows }
  }
  if (method === 'GET' && path === '/billing/payments') {
    const rows = atStage(paymentsFx, 'full')
    const paid = rows.filter((p) => p.status === 'paid')
    const pending = rows.filter((p) => p.status === 'pending')
    const sum = (r: typeof rows) => r.reduce((n, p) => n + p.amount, 0)
    return {
      items: rows,
      summary: {
        total_received_amount: sum(paid),
        pending_amount: sum(pending),
        paid_count: paid.length,
        pending_count: pending.length,
        gst_count: 0,
        received_this_month: 45000,
        received_this_fy: sum(paid),
        promised_amount: sum(pending),
        promised_count: pending.length,
      },
      total: rows.length,
      page: Number(q.get('page') ?? 1),
      page_size: Number(q.get('page_size') ?? 25),
    }
  }
  if (method === 'GET' && path === '/billing/overview') {
    const open = invoiceRows().filter((i) => i.balance_due > 0)
    const due = dueFx()
    // As the server counts them (billing/routes-due.ts): invoices alone, by
    // their due date -- never Payments' promises and plan parts.
    const today = todayInIndia()
    const week = todayInIndia(new Date(Date.now() + 7 * 86_400_000))
    const sum = (xs: typeof open) => ({ count: xs.length, amount: xs.reduce((n, i) => n + i.balance_due, 0) })
    return {
      to_collect: due.overdue.amount + due.soon.amount + due.later.amount,
      overdue: sum(open.filter((i) => i.due_date && i.due_date < today)),
      due_soon: sum(open.filter((i) => i.due_date && i.due_date >= today && i.due_date <= week)),
      received_this_month: due.received.amount,
      invoiced_this_month: 0,
      due_invoices: open.map((i) => ({ id: i.id, invoice_number: i.invoice_number, invoice_date: i.invoice_date, due_date: i.due_date, total: i.total, balance_due: i.balance_due, status: i.status, client_name: i.client_name, client_phone: i.client_phone, project_id: i.project_id, project_name: i.project_name })),
    }
  }
  if (method === 'GET' && path === '/billing/invoices') {
    const rows = atStage(invoiceRows(), 'full')
    // No filters: the legacy bare array. With filters: the envelope.
    if (![...q.keys()].length) return rows
    const billed = rows.reduce((n, i) => n + i.total, 0)
    const pending = rows.reduce((n, i) => n + i.balance_due, 0)
    return {
      items: rows,
      summary: { total_invoices: rows.length, billed, paid: billed - pending, pending },
      total: rows.length,
      page: Number(q.get('page') ?? 1),
      page_size: Number(q.get('page_size') ?? 25),
    }
  }
  if (method === 'GET' && path === '/billing/templates')
    return { items: [{ id: uid(0x7d01), company_id: mockSession.company_id, name: 'Classic', is_default: true, created_at: '2026-05-01T10:00:00Z' }] }
  if (method === 'GET' && path === '/billing/bank-accounts')
    return {
      items: [{ id: uid(0x7d11), company_id: mockSession.company_id, label: 'HDFC current', holder: 'Demo Studio', bank: 'HDFC Bank', number: '50200012345678', ifsc: 'HDFC0000123', upi: 'demostudio@hdfcbank', branch: 'Bandra West', notes: null, is_default: true, is_active: true, created_at: '2026-05-01T10:00:00Z' }],
    }
  if (method === 'GET' && path === '/billing/note-templates')
    return {
      items: [
        { id: uid(0x7d21), company_id: mockSession.company_id, title: 'Payment terms', content: '50% advance to book the date. Balance before delivery.', template_type: 'terms', is_default: true, created_at: '2026-05-01T10:00:00Z' },
        { id: uid(0x7d22), company_id: mockSession.company_id, title: 'Thank you', content: 'Thank you for choosing Demo Studio!', template_type: 'note', is_default: false, created_at: '2026-05-01T10:00:00Z' },
      ],
    }
  if (method === 'GET' && path === '/billing/items')
    return [
      { id: uid(0x7d31), name: 'Wedding package (2 days)', description: 'Candid, traditional, cinematic film', rate: 185000, hsn_sac: '998386', gst_rate: 18, kind: 'service' },
      { id: uid(0x7d32), name: 'Pre-wedding shoot', description: null, rate: 45000, hsn_sac: '998386', gst_rate: 18, kind: 'service' },
      { id: uid(0x7d33), name: 'Album (40 sheets)', description: 'Lay-flat, premium cover', rate: 30000, hsn_sac: '4911', gst_rate: 12, kind: 'goods' },
    ]
  if (method === 'GET' && path === '/financials/expenses') {
    const rows = expenseRows()
    const keys = [...q.keys()]
    // A project's own expenses come back as a plain list; the Expenses page gets a page.
    if (keys.length === 1 && keys[0] === 'project_id') return rows.filter((e) => e.project_id === q.get('project_id'))
    return { items: rows, total: rows.length, page: Number(q.get('page') ?? 1), page_size: Number(q.get('page_size') ?? 25) }
  }
  if (method === 'GET' && path === '/financials/expenses/summary') {
    const rows = expenseRows().filter((e) => !q.get('reimbursement') || e.reimbursement_status === q.get('reimbursement'))
    const total = rows.reduce((n, e) => n + e.amount, 0)
    return {
      count: rows.length, total, tax_total: 6329, rcm_total: 0,
      linked_count: rows.filter((e) => e.project_id).length, category_count: new Set(rows.map((e) => e.category)).size,
      this_month: rows.filter((e) => e.expense_date >= '2026-11-01').reduce((n, e) => n + e.amount, 0), this_fy: total,
      to_reimburse: rows.filter((e) => e.reimbursement_status === 'pending').reduce((n, e) => n + e.amount, 0),
    }
  }
  if (method === 'GET' && path === '/financials/gst-summary')
    return {
      from: q.get('from') ?? NOV.from,
      to: q.get('to') ?? NOV.to,
      months: [{ month: '2026-11', taxable_sales: 61017, cgst: 5492, sgst: 5491, igst: 0, gst_collected: 10983, purchases: 1270, gst_paid: 229, rcm: 0 }],
    }
  if (method === 'GET' && path === '/financials/fixed-overheads') {
    const month = q.get('month') ? `${q.get('month')!.slice(0, 7)}-01` : monthStart()
    return [
      { id: uid(0x7e01), category: 'Rent', label: 'Studio rent', amount: 40000, alloc_basis: 'revenue', month, is_active: true, created_at: '2026-05-01T10:00:00Z' },
      { id: uid(0x7e02), category: 'Software', label: 'Adobe + Studio AutoPilot', amount: 8500, alloc_basis: 'revenue', month, is_active: true, created_at: '2026-05-01T10:00:00Z' },
      { id: uid(0x7e03), category: 'Internet', label: 'Broadband', amount: 1499, alloc_basis: 'equal', month, is_active: true, created_at: '2026-05-01T10:00:00Z' },
    ]
  }

  // ── team pay and people ────────────────────────────────────────────────
  if (method === 'GET' && path === '/team-payouts')
    return {
      items: [
        { id: uid(0x7f01), company_id: mockSession.company_id, user_id: uid(0xe1), user_name: 'Rahul Sharma', amount: 12000, period_start: '2026-11-01', period_end: '2026-11-15', status: 'completed', payment_mode: 'UPI', reference: 'UPI 7781', notes: 'Sharma haldi + mehendi', created_at: '2026-11-16T10:00:00Z' },
        { id: uid(0x7f02), company_id: mockSession.company_id, user_id: uid(0xe2), user_name: 'Anita Desai', amount: 10000, period_start: '2026-11-01', period_end: '2026-11-15', status: 'pending', payment_mode: null, reference: null, notes: null, created_at: '2026-11-16T10:00:00Z' },
      ],
      summary: { total_payouts: 2, total_amount: 22000, pending_amount: 10000, completed_amount: 12000, this_month_amount: 22000 },
    }
  if (method === 'GET' && path === '/team-payouts/settlements')
    return {
      entries: [
        { id: uid(0x7f11), slot_id: uid(0x51), member_uid: uid(0xe1), project_id: PROJ.p1, shoot_id: uid(0x61), amount_due: 8000, amount_paid: 3000, paid_date: '2026-11-12', payment_mode: 'UPI', payment_reference: 'UPI 6610', notes: 'Advance', entry_type: 'payment', reverses_settlement_id: null, created_by: mockSession.user_id, created_at: '2026-11-12T09:00:00Z' },
      ],
      aggregates: [{ slot_id: uid(0x51), paid_total: 3000, last_paid_date: '2026-11-12', last_reference: 'UPI 6610', entries_count: 1 }],
    }
  if (method === 'GET' && path === '/team/profile-gaps')
    return [
      { user_id: uid(0xe1), percent: 88, missing: ['pan'] },
      { user_id: uid(0xe2), percent: 63, missing: ['date_of_birth', 'emergency_contact', 'pan'] },
      { user_id: uid(0xe4), percent: 38, missing: ['photo', 'address', 'emergency_contact', 'payout', 'id_document'] },
    ]
  if (method === 'GET' && path === '/team/monthly-salaries') {
    const month = Number(q.get('month') ?? 11)
    const year = Number(q.get('year') ?? 2026)
    const items = [
      { id: uid(0x7f21), user_id: uid(0xe1), name: 'Rahul Sharma', email: 'rahul@demostudio.in', phone: null, engagement_type: 'salaried', month, year, base_amount: 30000, paid_amount: 30000, status: 'paid', created_at: '2026-11-01T10:00:00Z' },
      { id: uid(0x7f22), user_id: uid(0xe3), name: 'Sana Khan', email: 'sana@demostudio.in', phone: null, engagement_type: 'salaried', month, year, base_amount: 35000, paid_amount: 15000, status: 'partial', created_at: '2026-11-01T10:00:00Z' },
      { id: uid(0x7f23), user_id: uid(0xe2), name: 'Anita Desai', email: 'anita@demostudio.in', phone: null, engagement_type: 'salaried', month, year, base_amount: 22000, paid_amount: 0, status: 'unpaid', created_at: '2026-11-01T10:00:00Z' },
    ]
    return { items, totals: { base: 87000, paid: 45000, pending: 42000, count: 3, paid_count: 1, partial_count: 1, unpaid_count: 1 } }
  }
  if (method === 'GET' && path === '/performance')
    return {
      from: NOV.from,
      to: NOV.to,
      items: [
        { user_id: uid(0xe3), name: 'Sana Khan', engagement_type: 'salaried', card: scoreCard(91) },
        { user_id: uid(0xe1), name: 'Rahul Sharma', engagement_type: 'salaried', card: scoreCard(78, { work: { deliverables: 2, tasks: 6, with_due: 8, on_time: 6, avg_days_late: 2, pct: 75 }, late_now: [{ title: 'Highlight film', project: 'Sharma Wedding', days_late: 2 }] }) },
        { user_id: uid(0xe2), name: 'Anita Desai', engagement_type: 'freelancer', card: scoreCard(null, { attendance: null, work: { deliverables: 0, tasks: 0, with_due: 0, on_time: 0, avg_days_late: null, pct: null } }) },
      ],
    }
  if (method === 'GET' && (path === '/performance/me' || path.startsWith('/performance/members/'))) {
    const id = path === '/performance/me' ? mockSession.user_id : path.split('/').pop()!
    const months = ['2026-11', '2026-10', '2026-09'].map((m, i) => ({ ...scoreCard(88 - i * 6), from: `${m}-01`, to: monthEnd(m) }))
    return { user_id: id, name: id === mockSession.user_id ? 'Demo Owner' : 'Sana Khan', months }
  }

  // ── reports ────────────────────────────────────────────────────────────
  if (method === 'GET' && path.startsWith('/reports/')) {
    const from = q.get('from') ?? NOV.from
    const to = q.get('to') ?? NOV.to
    const tab = path.slice('/reports/'.length)
    if (tab === 'sales')
      return {
        from, to, enquiries: 18, booked: 4, conversion_pct: 22, bookings: 4, booking_value: 512000,
        sources: [{ source: 'Instagram', enquiries: 8, booked: 2 }, { source: 'Facebook', enquiries: 5, booked: 1 }, { source: 'Referral', enquiries: 3, booked: 1 }, { source: 'Enquiry form', enquiries: 2, booked: 0 }],
        lost: 5, lost_reasons: [{ reason: 'Budget', count: 3 }, { reason: 'Date not free', count: 2 }],
      }
    if (tab === 'money')
      return {
        from, to, billed: 0, invoices: 0, received: 45000, to_collect: 149000, overdue: 40000, overdue_invoices: 0, expenses: 4699,
        owes: [
          { client_id: CLIENT.sharma, client_name: 'Sharma Family', outstanding: 77000, overdue: 40000, overdue_days: 7, invoice_id: null, project_id: PROJ.p1 },
          { client_id: CLIENT.nova, client_name: 'Nova Events', outstanding: 72000, overdue: 0, overdue_days: null, invoice_id: uid(0x93), project_id: PROJ.p3 },
        ],
      }
    if (tab === 'delivery')
      return {
        from, to, delivered: 6, with_due_date: 6, on_time: 5, on_time_pct: 83, avg_days_to_deliver: 18.5, late_now: 2,
        late: [
          { id: uid(0xd2), title: 'Highlight film', project_id: PROJ.p1, project_name: 'Sharma Wedding', client_name: 'Sharma Family', due_date: daysFromNow(-2).slice(0, 10), days_late: 2, assignee_name: 'Sana Khan' },
          { id: uid(0xd4), title: 'Edited Photos', project_id: PROJ.p1, project_name: 'Sharma Wedding', client_name: 'Sharma Family', due_date: daysFromNow(-3).slice(0, 10), days_late: 3, assignee_name: 'Demo Owner' },
        ],
      }
    if (tab === 'team')
      return {
        from, to,
        members: [
          { user_id: uid(0xe1), name: 'Rahul Sharma', shoots: 4, delivered: 2, late_now: 0, days_present: 12, leave_days: 1 },
          { user_id: uid(0xe3), name: 'Sana Khan', shoots: 2, delivered: 4, late_now: 1, days_present: 13, leave_days: 0 },
          { user_id: uid(0xe2), name: 'Anita Desai', shoots: 3, delivered: 0, late_now: 0, days_present: 0, leave_days: 0 },
        ],
      }
  }

  // ── integrations and settings ──────────────────────────────────────────
  if (method === 'GET' && path === '/meta/status')
    return { connected: false, page_count: 0, connected_page_count: 0, webhook_subscribed_count: 0, missing_config: [], last_synced_at: null, last_error: null, ready: true, webhook_url: null, last_lead_at: null }
  if (method === 'GET' && path === '/meta/connect-url')
    return { connect_url: 'https://www.facebook.com/dialog/oauth?client_id=demo', app_id: 'demo', redirect_uri: 'https://studioautopilot.in/meta/callback', missing_config: [] }
  if (method === 'GET' && path === '/meta/pages') return []
  if (method === 'GET' && path === '/whatsapp') return { entitled: false, ready: true, embedded: null, connection: null }
  if (method === 'GET' && path === '/work/reminder-settings') return { enabled: true, reminder_days: [3, 1, 0] }

  // ── projects ───────────────────────────────────────────────────────────
  if (method === 'GET' && path.split('?')[0] === '/projects/tracking')
    return atStage(trackingRows, 'partial').map((r) => ({ ...r, health: HEALTH[r.id] ?? healthFx('healthy', 0, 'Add the first task') }))
  if (method === 'GET' && path === '/projects/templates')
    return {
      items: [
        {
          id: uid(0x7e21), company_id: mockSession.company_id, name: 'Sample — Wedding', description: 'Two-day wedding: haldi, mehendi, wedding.',
          deliverables_json: [{ name: 'Wedding album (40 sheets)', description: null, quantity: 1 }, { name: 'Highlight film', description: null, quantity: 1 }, { name: 'Edited Photos', description: null, quantity: 1 }],
          shoots_json: [{ name: 'Haldi', kind: 'haldi', duration_hours: 4 }, { name: 'Wedding', kind: 'wedding', duration_hours: 8 }],
          tasks_json: [{ title: 'Back up the cards', priority: 'high', sort_order: 0 }],
          is_sample: true, created_at: '2026-05-01T10:00:00Z',
        },
      ],
    }
  if (method === 'GET' && path === '/projects/catalog/shoot-types')
    return [
      { id: uid(0x7e31), name: 'Haldi', category: 'wedding', usage_count: 6, is_archived: false },
      { id: uid(0x7e32), name: 'Mehendi', category: 'wedding', usage_count: 5, is_archived: false },
      { id: uid(0x7e33), name: 'Wedding', category: 'wedding', usage_count: 9, is_archived: false },
      { id: uid(0x7e34), name: 'Reception', category: 'wedding', usage_count: 4, is_archived: false },
      { id: uid(0x7e35), name: 'Pre-wedding', category: 'couple', usage_count: 3, is_archived: false },
    ]
  if (method === 'GET' && /^\/projects\/[^/]+\/billing$/.test(path)) {
    const id = path.split('/')[2]!
    const inv = invoiceRows().filter((i) => i.project_id === id)
    return {
      plan: id === PROJ.p1
        ? {
            document_id: uid(0x7e41), title: 'Wedding terms', agreed_at: '2026-06-01T12:00:00Z', total_cost: 227000,
            instalments: [
              { label: 'On booking', mode: 'percent', value: 40, due_trigger: 'on_booking' },
              { label: 'Before the wedding', mode: 'percent', value: 40, due_trigger: 'before_wedding' },
              { label: 'On delivery', mode: 'percent', value: 20, due_trigger: 'on_delivery' },
            ],
          }
        : null,
      invoices: inv.map((i) => ({ id: i.id, invoice_number: i.invoice_number, invoice_date: i.invoice_date, due_date: i.due_date, status: i.status, total: i.total, taxable: i.taxable, balance_due: i.balance_due })),
    }
  }
  if (method === 'GET' && /^\/projects\/[^/]+\/costs$/.test(path)) {
    const id = path.split('/')[2]!
    const team = id === PROJ.p1
      ? slots.map((s) => ({ slot_id: s.id, user_name: s.user_name, role: s.service_name, shoot_name: 'Engagement shoot', shoot_date: s.start_at.slice(0, 10), cost: s.estimated_cost, cost_status: s.cost_status, paid: s.id === uid(0x51) ? 3000 : 0 }))
      : []
    const exp = expenseRows().filter((e) => e.project_id === id).map((e) => ({ id: e.id, category: e.category, description: e.description, party_name: e.party_name, expense_date: e.expense_date, amount: e.amount }))
    const project_value = projects.find((p) => p.id === id)?.total_cost ?? 0
    const team_total = team.reduce((n, t) => n + t.cost, 0)
    const expenses_total = exp.reduce((n, e) => n + e.amount, 0)
    const total_cost = team_total + expenses_total
    return { project_value, team, expenses: exp, team_total, team_paid: team.reduce((n, t) => n + t.paid, 0), expenses_total, total_cost, profit: Math.max(0, project_value - total_cost) }
  }
  return NOT_MOCKED
}
