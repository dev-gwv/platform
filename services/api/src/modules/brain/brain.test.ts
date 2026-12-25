import type Anthropic from '@anthropic-ai/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '../../context'
import { KEY_RE, newKey, overLimit } from './api-keys'
import type { Answer, Caller } from './caller'
import { MAX_ROUNDS, whyRefused, type Turn } from './engine'
import { claudeCostMicros, claudeEngine, type ClaudeClient } from './engine-claude'
import { openAiEngine, sseData } from './engine-openai'
import { findGaps, gapsFrom, type GapInput } from './gaps'
import { openApi } from './mcp'
import { listModels, tryKey } from './models'
import { RULES } from './rules'
import { OWN_KEY_LIMIT, stateFrom, type BrainSetup } from './setup'
import { remembered, titleFrom } from './store'
import { checkArgs, runRead, TOOLS, toolNamed } from './tools'
import { forModel } from './tool-kit'
import { yearStart } from './tools-read'

const P1 = '00000000-0000-4000-8000-0000000000a1'
const D1 = '00000000-0000-4000-8000-0000000000d1'
const KAVYA = '00000000-0000-4000-8000-0000000000e1'
const ROHAN = '00000000-0000-4000-8000-0000000000e2'

const board = {
  stages: [{ id: 'x', code: 'colour', label: 'Colour grading', stage: 'in_progress' }, { id: 'y', code: 'qc', label: 'Quality check', stage: 'review' }],
  people: [{ user_id: KAVYA, name: 'Kavya', open_tasks: 2, on_shoot_today: false }],
  counts: {},
  items: [{ id: D1, title: 'Teaser', project_id: P1, project_name: 'Sharma Wedding', status: 'pending', estimated_date: '2026-12-01', assignee_id: null, assignee_name: null }],
}
/** The app's API, answering from a list; everything else is refused as it would be for someone without access. */
function fake(answers: Record<string, unknown>, seesMoney = true): Caller & { sent: { method: string; path: string; body: unknown }[]; asked: string[] } {
  const sent: { method: string; path: string; body: unknown }[] = []
  const asked: string[] = []
  const get = async (path: string, query?: Record<string, string | number | undefined>): Promise<Answer> => {
    asked.push(path + (query ? JSON.stringify(query) : ''))
    return path in answers ? { ok: true, data: answers[path] } : { ok: false, status: 403, error: 'You do not have access to this action.' }
  }
  return { seesMoney, sent, asked, get, send: async (method, path, body) => (sent.push({ method, path, body }), { ok: true, data: null }) }
}
const members = [{ user_id: KAVYA, name: 'Kavya', role: 'employee' }, { user_id: ROHAN, name: 'Rohan', role: 'employee', phone: '9876500000', email: 'r@x.in' }]

describe('the tools', () => {
  it('have names ChatGPT and Claude accept, and a schema that matches the check', () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length)
    expect(TOOLS.length).toBeLessThanOrEqual(30) // a custom GPT's limit
    for (const t of TOOLS) {
      expect(t.name).toMatch(/^[a-z_]{1,64}$/)
      expect(t.schema.additionalProperties).toBe(false)
      const empty = t.input.safeParse({})
      expect(empty.success, t.name).toBe(t.schema.required.length === 0)
    }
  })

  it('has no tool that deletes, touches money or messages a client', () => {
    for (const t of TOOLS.filter((x) => x.kind === 'act')) expect(t.name).not.toMatch(/delete|remove|pay|invoice|expense|send|whatsapp|email|deliver/)
    expect(checkArgs(toolNamed('move_stage')!, { deliverable_id: D1, status: 'completed' }).ok).toBe(false)
  })

  it('refuse a made-up id, an impossible day and nothing else', () => {
    const t = toolNamed('set_due_date')!
    expect(checkArgs(t, { deliverable_id: 'teaser', due_date: '2026-12-30' }).ok).toBe(false)
    expect(checkArgs(t, { deliverable_id: D1, due_date: '30/12/2026' }).ok).toBe(false)
    expect(checkArgs(t, { deliverable_id: D1, due_date: '2026-12-30' })).toEqual({ ok: true, args: { deliverable_id: D1, due_date: '2026-12-30' } })
    // A model sends null for "not given".
    expect(checkArgs(toolNamed('list_projects')!, { search: null })).toEqual({ ok: true, args: {} })
  })

  it('never send a phone number or an email to the AI', async () => {
    const c = fake({ '/team/members': members, '/projects/deliverables/workload': [], '/projects/board': board })
    const r = await runRead(toolNamed('team_workload')!, c, {})
    expect(r.text).toContain('Rohan')
    expect(r.text).not.toMatch(/9876500000|r@x\.in/)
  })

  it('leave money out, rather than as 0, for someone who may not see it', async () => {
    const p = [{ id: P1, name: 'Sharma Wedding', status: 'active', total_cost: 0, received: 0, outstanding: 0 }]
    const poor = await runRead(toolNamed('list_projects')!, fake({ '/projects/tracking': p }, false), {})
    expect(poor.text).not.toContain('total_cost')
    const rich = await runRead(toolNamed('list_projects')!, fake({ '/projects/tracking': p }), {})
    expect(rich.text).toContain('total_cost')
  })

  it('say plainly when the person may not see something', async () => {
    const r = await runRead(toolNamed('project_profit')!, fake({}), {})
    expect(r.failed).toBe(true)
    expect(r.text).toContain('do not guess')
  })

  it('cut a long list at a row and say so', () => {
    const s = forModel({ total: 500, projects: Array.from({ length: 500 }, (_, i) => ({ id: i, name: `Project number ${i} with a long name` })) }, 4000)
    const back = JSON.parse(s) as { projects: unknown[]; cut_short: string }
    expect(s.length).toBeLessThan(4200)
    expect(back.cut_short).toContain(`projects: only the first ${back.projects.length} of 500`)
  })

  it('cut the longest list, not the first', () => {
    const r = (n: number) => Array.from({ length: n }, (_, i) => ({ project: `Wedding ${i}`, amount: 1000 }))
    const back = JSON.parse(forModel({ not_due: r(3), no_invoice: r(400) }, 5000)) as { not_due: unknown[]; cut_short: string }
    expect(back.not_due).toHaveLength(3)
    expect(back.cut_short).toMatch(/^no_invoice: only the first \d+ of 400/)
  })
  it('do not call everyone free when who has what could not be read', async () => {
    const r = await runRead(toolNamed('team_workload')!, fake({ '/team/members': members, '/projects/board': board }), {})
    expect(r.text).not.toMatch(/"free"|open_deliverables/)
    expect(r.text).toContain('do not say who is free')
  })
  it('keep a deal’s value and the bookings’ value from someone without money access', async () => {
    const lead = { '/crm/leads/page': { total: 1, items: [{ id: P1, name: 'Riya', deal_value: 55000 }] }, '/reports/sales': { enquiries: 3, booking_value: 100000 } }
    for (const [tool, args] of [['list_leads', {}], ['studio_reports', { report: 'sales' }]] as const) {
      expect((await runRead(toolNamed(tool)!, fake(lead, false), args)).text).not.toMatch(/55000|100000/)
      expect((await runRead(toolNamed(tool)!, fake(lead), args)).text).toMatch(/55000|100000/)
    }
  })
  it('start the year on 1 April', () => {
    expect(yearStart('2026-12-23')).toBe('2026-04-01')
    expect(yearStart('2027-03-31')).toBe('2026-04-01')
    expect(yearStart('2027-04-01')).toBe('2027-04-01')
  })
})

describe('what a person confirms', () => {
  const c = () => fake({ '/projects/board': board, '/team/members': members })
  it('is written from the studio, not from the model: who has it now, who gets it, the old date', async () => {
    const t = toolNamed('give_work')!
    if (t.kind !== 'act') throw new Error()
    expect(await t.plan(c(), { deliverable_id: D1, person_id: KAVYA, due_date: '2026-12-30' })).toEqual({
      ok: true,
      plan: { title: 'Give work to Kavya', lines: ['Teaser · Sharma Wedding', 'Nobody on it → Kavya', 'Not started → In progress', 'Due 30 Dec 2026'] },
    })
  })
  it('quotes the model’s own words, so they cannot pass for ours', async () => {
    const t = toolNamed('add_task')!
    if (t.kind !== 'act') throw new Error()
    const p = await t.plan(c(), { title: 'Call the venue', details: 'For Kavya' })
    expect(p.ok && p.plan.lines).toEqual(['“Call the venue”', 'Details: “For Kavya”', 'For nobody yet'])
  })
  it('refuses a person or work that is not there', async () => {
    const t = toolNamed('give_work')!
    if (t.kind !== 'act') throw new Error()
    expect((await t.plan(c(), { deliverable_id: D1, person_id: P1 })).ok).toBe(false)
    expect((await t.plan(c(), { deliverable_id: P1, person_id: KAVYA })).ok).toBe(false)
  })
  it('gives the work through the project the work really is in', async () => {
    const t = toolNamed('give_work')!
    if (t.kind !== 'act') throw new Error()
    const x = c()
    await t.run(x, { deliverable_id: D1, person_id: KAVYA })
    expect(x.sent).toEqual([{ method: 'PATCH', path: `/projects/${P1}/deliverables/${D1}`, body: { assignee_id: KAVYA } }])
  })
  it('knows a stage by the studio’s own name, and refuses one from another step', async () => {
    const t = toolNamed('move_stage')!
    if (t.kind !== 'act') throw new Error()
    const good = await t.plan(c(), { deliverable_id: D1, status: 'in_progress', stage_code: 'colour' })
    expect(good.ok && good.plan.lines[1]).toBe('Not started → Colour grading')
    expect((await t.plan(c(), { deliverable_id: D1, status: 'in_progress', stage_code: 'qc' })).ok).toBe(false)
  })
})

describe('gaps', () => {
  const none: GapInput = { today: '2026-12-23', profit: null, tracking: null, board: null, people: null, workload: null, freeEditors: null, noInvoice: null, lateFollowUps: null }
  const proj = (name: string, value: number, cost: number) => ({
    project_id: P1, project_name: name, project_status: 'active', project_total_value: value, company_expense_total: cost,
    expected_project_profit: value - cost, expected_margin: ((value - cost) / value) * 100,
  })
  it('names a project once, at its worst: loss, then thin, then costly', () => {
    const g = gapsFrom({ ...none, profit: [proj('Loss', 100, 120), proj('Thin', 100, 90), proj('Costly', 100, 65), proj('Fine', 100, 30), proj('No costs yet', 100, 0), proj('No value', 0, 50)] })
    expect(g.map((x) => [x.kind, x.items.map((i) => i.label)])).toEqual([['losing', ['Loss']], ['low_margin', ['Thin']], ['high_cost', ['Costly']]])
    expect(g[0]!.items[0]!.detail).toBe('₹20 loss')
  })
  it('counts late and unowned work, short shoots and late calls', () => {
    const g = gapsFrom({ ...none, board: board.items, tracking: [{ id: P1, name: 'Sharma Wedding', shoots_short: 2, overdue_amount: 125000 }], lateFollowUps: 3 })
    expect(g.map((x) => x.title)).toEqual(['₹1,25,000 past its due date', '1 delivery past the due date', '1 delivery with nobody on it', '2 shoots still short of crew', '3 lead follow-ups late'])
  })
  it('a delivery due today is not late', () => {
    expect(gapsFrom({ ...none, board: [{ ...board.items[0], estimated_date: '2026-12-23', assignee_id: KAVYA }] })).toEqual([])
  })
  it('says what it could check, so silence is never taken for "all good"', async () => {
    const r = await findGaps(fake({ '/projects/tracking': [], '/projects/board': { items: [] } }, false))
    expect(r).toEqual({ gaps: [], checked: ['editing work', 'shoots'] })
  })
})

// ── The two AI connections ─────────────────────────────────────────────
function turn(over: Partial<Turn> = {}): Turn & { words: string[]; ran: unknown[] } {
  const words: string[] = []
  const ran: unknown[] = []
  return {
    rules: 'R', about: 'A', history: [{ role: 'user', text: 'Hi' }], tools: [{ name: 'look', description: 'd', schema: { type: 'object', properties: {}, required: [], additionalProperties: false } }],
    runTool: async (name, input) => (ran.push([name, input]), { text: 'seen', failed: false }), onText: (d) => words.push(d), signal: new AbortController().signal, words, ran, ...over,
  }
}
type Msg = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason' | 'model'> & { usage: Record<string, number> }
function claude(replies: (Partial<Msg> & { say?: string; boom?: boolean })[]) {
  const bodies: Record<string, unknown>[] = []
  const client = {
    beta: {
      messages: {
        stream: (body: Record<string, unknown>) => {
          bodies.push(structuredClone(body))
          const r = replies[Math.min(bodies.length - 1, replies.length - 1)]!
          return {
            on: (e: string, f: (d: unknown) => void) => {
              if (e === 'text' && r.say) f(r.say)
              if (e === 'streamEvent') {
                f({ type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 100 } } })
                f({ type: 'message_delta', usage: { output_tokens: 5 } })
              }
            },
            finalMessage: async () => r.boom ? Promise.reject(new Error('line lost')) : ({ model: 'claude-opus-5-6', content: [], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 }, ...r }),
          }
        },
      },
    },
  } as unknown as ClaudeClient
  return { client, bodies }
}
const use = (id: string) => ({ stop_reason: 'tool_use' as const, content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id, name: 'look', input: {} }] as never })

describe('Claude', () => {
  it('looks things up, sends every result back in one message, and only ever adds to the conversation', async () => {
    const { client, bodies } = claude([{ ...use('a') }, { say: 'Sharma Wedding.' }])
    const t = turn()
    const r = await claudeEngine('k', 'claude-opus-5-6', client).answer(t)
    expect(r).toMatchObject({ ok: true, text: 'Sharma Wedding.', used: { input: 220, output: 10, cacheRead: 200 } })
    const [first, second] = bodies.map((b) => b['messages'] as unknown[])
    expect(second!.slice(0, first!.length)).toEqual(first)
    // The thinking goes back exactly as it came.
    expect(second![1]).toEqual({ role: 'assistant', content: use('a').content })
    expect(second![2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'seen' }] })
    expect(bodies[0]).not.toHaveProperty('temperature')
  })
  it('stops looking after enough rounds, and must answer then', async () => {
    const { client, bodies } = claude([...Array.from({ length: MAX_ROUNDS }, (_, i) => use(`t${i}`)), { say: 'Enough.' }])
    const r = await claudeEngine('k', 'claude-opus-5-6', client).answer(turn())
    expect(r.ok && r.text).toBe('Enough.')
    expect(bodies).toHaveLength(MAX_ROUNDS + 1)
    expect(bodies.at(-1)!['tool_choice']).toEqual({ type: 'none' })
  })
  it('never runs a tool from an answer that was cut off or refused', async () => {
    for (const stop_reason of ['max_tokens', 'refusal'] as const) {
      const t = turn()
      const r = await claudeEngine('k', 'claude-opus-5-6', claude([{ ...use('a'), stop_reason }]).client).answer(t)
      expect(t.ran).toEqual([])
      expect(r.ok).toBe(stop_reason === 'max_tokens')
    }
  })
  it('counts and keeps what was written before the line was lost', async () => {
    const r = await claudeEngine('k', 'claude-opus-5-6', claude([{ say: 'Half an ans', boom: true }]).client).answer(turn())
    expect(r).toMatchObject({ ok: false, partial: 'Half an ans', used: { input: 110, output: 5 } })
  })
  it('asks older models without what they refuse', async () => {
    const { client, bodies } = claude([{ say: 'ok' }])
    await claudeEngine('k', 'claude-haiku-4-5', client).answer(turn())
    expect(bodies[0]).not.toHaveProperty('output_config')
    expect(bodies[0]).not.toHaveProperty('fallbacks')
  })
  it('costs what the price list says, and an unknown model is never free', () => {
    const u = { input: 1_100_000, output: 100_000, cacheRead: 900_000, cacheWrite: 100_000 }
    // 100k fresh at $4 + 100k written at $5 + 900k read at $0.20 + 100k out at $20
    expect(claudeCostMicros('claude-opus-5-6', u)).toBe(400_000 + 500_000 + 180_000 + 2_000_000)
    expect(claudeCostMicros('claude-next-9', u)).toBeGreaterThan(claudeCostMicros('claude-opus-5-6', u))
  })
})

const sse = (...events: unknown[]) => new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''), { status: 200 })
const delta = (d: unknown, finish_reason: string | null = null) => ({ choices: [{ delta: d, finish_reason }] })

describe('ChatGPT and the others', () => {
  it('joins a tool call sent in pieces, runs it, and answers', async () => {
    const bodies: { messages: unknown[]; tool_choice: string; [k: string]: unknown }[] = []
    const replies = [
      sse(delta({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'look', arguments: '{"a"' } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }, 'tool_calls'), { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2 } }, '[DONE]'),
      sse(delta({ content: 'Sharma ' }), delta({ content: 'Wedding' }, 'stop'), '[DONE]'),
    ]
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => (bodies.push(JSON.parse(String(init!.body)) as (typeof bodies)[number]), replies[bodies.length - 1]!))
    const t = turn()
    const r = await openAiEngine('openai', 'k', 'gpt-x', f as unknown as typeof fetch).answer(t)
    expect(r).toMatchObject({ ok: true, text: 'Sharma Wedding', used: { input: 9, output: 2 } })
    expect(t.ran).toEqual([['look', { a: 1 }]])
    expect(bodies[1]!.messages.slice(-2)).toEqual([
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'look', arguments: '{"a":1}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'seen' },
    ])
    expect(String(f.mock.calls[0]![0])).toBe('https://api.openai.com/v1/chat/completions')
  })
  it('keeps two calls apart when both come as index 0', async () => {
    const replies = [
      sse(delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'look', arguments: '{}' } }] }), delta({ tool_calls: [{ index: 0, id: 'b', function: { name: 'look', arguments: '{"show":"hot"}' } }] }, 'tool_calls'), '[DONE]'),
      sse(delta({ content: 'ok' }, 'stop'), '[DONE]'),
    ]
    const t = turn()
    await openAiEngine('gemini', 'k', 'm', (async () => replies.shift()!) as unknown as typeof fetch).answer(t)
    expect(t.ran).toEqual([['look', {}], ['look', { show: 'hot' }]])
  })
  it('says so when the line stops half way, and runs nothing from it', async () => {
    const t = turn()
    const r = await openAiEngine('groq', 'k', 'm', (async () => sse(delta({ content: 'Sharma Wed' }), delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'look', arguments: '{}' } }] }))) as unknown as typeof fetch).answer(t)
    expect(r.ok && r.text).toContain('cut short')
    expect(t.ran).toEqual([])
  })
  it('reads events split anywhere, even inside a Hindi letter', async () => {
    const bytes = new TextEncoder().encode('data: {"x":"शादी"}\n\ndata: [DONE]\n\n')
    const body = new ReadableStream<Uint8Array>({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close() } })
    const got: string[] = []
    for await (const d of sseData(body)) got.push(d)
    expect(got).toEqual(['{"x":"शादी"}', '[DONE]'])
  })
  it('says in words what is wrong with the key', () => {
    expect(whyRefused(401, 'Claude')).toEqual({ error: 'Claude did not accept the key.', keyProblem: true })
    expect(whyRefused(429, 'ChatGPT (OpenAI)', 'You exceeded your current quota').error).toContain('no credit')
    expect(whyRefused(429, 'Groq', 'rate limit').keyProblem).toBe(false)
    expect(whyRefused(400, 'Claude', 'Your credit balance is too low').keyProblem).toBe(true)
  })
})

describe('trying a studio’s own key', () => {
  afterEach(() => vi.restoreAllMocks())
  it('offers only models that talk, newest first', async () => {
    const f = (async () => Response.json({ data: [{ id: 'gpt-old', created: 1 }, { id: 'text-embedding-3', created: 9 }, { id: 'gpt-new', created: 5 }, { id: 'gpt-image-1', created: 8 }] })) as unknown as typeof fetch
    expect(await listModels('openai', 'k', f)).toEqual({ ok: true, models: ['gpt-new', 'gpt-old'], suggested: null })
  })
  it('will not save a model that talks but cannot look anything up', async () => {
    const chatty = { provider: 'groq' as const, model: 'm', answer: async () => ({ ok: true as const, text: 'Probably 7!', model: 'm', used: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }) }
    expect((await tryKey('groq', 'k', 'm', chatty)).ok).toBe(false)
    expect((await tryKey('groq', 'k', 'm', { ...chatty, answer: async (t) => (await t.runTool('count_projects', {}), chatty.answer()) })).ok).toBe(true)
  })
})

describe('who may ask', () => {
  const auth = (o: Partial<AuthContext> = {}) => ({ isOwner: true, role: 'super_admin', planGate: 'active', ...o }) as AuthContext
  const setup = (o: Partial<BrainSetup> = {}): BrainSetup => ({
    platform: { brain_enabled: true, brain_model: 'claude-opus-5-6', brain_daily_questions: 20, brain_daily_usd: 10 }, own: null,
    used: { platform_questions: 0, own_questions: 0, platform_micros: 0, studio_micros: 0 }, ...o,
  })
  const own = { provider: 'openai', model: 'm', key_sealed: '', key_hint: 'abcd', is_on: true, last_error: null, updated_at: '' } as const
  it('stops at the studio’s questions and at the platform’s spend, but not on the studio’s own key', () => {
    expect(stateFrom(setup(), auth(), true).blocked).toBeNull()
    const spent = { platform_questions: 20, own_questions: 0, platform_micros: 11_000_000, studio_micros: 0 }
    expect(stateFrom(setup({ used: { ...spent, platform_micros: 0 } }), auth(), true).blocked).toContain('20 questions')
    expect(stateFrom(setup({ used: { ...spent, platform_questions: 1 } }), auth(), true).blocked).toContain('resting')
    expect(stateFrom(setup({ used: spent, own }), auth(), false)).toMatchObject({ blocked: null, provider: 'openai', daily_limit: OWN_KEY_LIMIT })
    expect(stateFrom(setup({ used: spent, own: { ...own, is_on: false } }), auth(), true).blocked).not.toBeNull()
  })
  it('stops one studio at a quarter of the day’s budget, so it cannot rest the brain for everyone', () => {
    const used = { platform_questions: 3, own_questions: 0, platform_micros: 3_000_000, studio_micros: 2_400_000 }
    expect(stateFrom(setup({ used }), auth(), true).blocked).toBeNull()
    expect(stateFrom(setup({ used: { ...used, studio_micros: 2_500_000 } }), auth(), true).blocked).toContain('its share')
    expect(stateFrom(setup({ used: { ...used, studio_micros: 9_000_000 }, own }), auth(), false).blocked).toBeNull()
  })
  it('is closed on an ended plan and when the platform switches it off, whoever’s key it is', () => {
    expect(stateFrom(setup({ own }), auth({ planGate: 'expired' }), true).blocked).toContain('plan has ended')
    expect(stateFrom({ ...setup({ own }), platform: { ...setup().platform, brain_enabled: false } }, auth(), true).blocked).toContain('switched off')
  })
  it('does not tell someone who cannot set it up to go and set it up', () => {
    expect(stateFrom(setup(), auth({ isOwner: false, role: 'manager' as AuthContext['role'] }), false).blocked).toBe('The brain is not switched on yet.')
  })
})

describe('the conversation', () => {
  it('opens with the person, ends with the question, and says what became of each change', () => {
    const h = remembered([
      { role: 'assistant', text: 'left over' },
      { role: 'user', text: 'Give the teaser to Kavya' },
      { role: 'assistant', text: 'Ready.', did: [{ title: 'Give work to Kavya', lines: ['Teaser'], status: 'cancelled' }] },
    ], 'And now?')
    expect(h.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(h[1]!.text).toContain('cancelled by the person')
  })
  it('drops the oldest when it is long, never the question', () => {
    const h = remembered(Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), text: 'x'.repeat(5000) })), 'Last?')
    expect(h.length).toBeLessThan(6)
    expect(h.at(-1)!.text).toBe('Last?')
    expect(h[0]!.role).toBe('user')
  })
  it('is named after its first question', () => {
    expect(titleFrom('Which project\nis losing money?')).toBe('Which project is losing money?')
    expect(titleFrom('a '.repeat(200)).length).toBeLessThanOrEqual(63)
  })
  it('has rules that are the same for everyone, so they stay cached', () => {
    expect(RULES).not.toMatch(/\d{4}-\d{2}-\d{2}|undefined/)
  })
})

describe('Studio AutoPilot keys', () => {
  it('are long, random and recognisable', () => {
    const k = newKey()
    expect(k).toMatch(KEY_RE)
    expect(newKey()).not.toBe(k)
  })
  it('stop a runaway: 120 calls a minute', () => {
    for (let i = 0; i < 120; i++) expect(overLimit('k1', 1000)).toBe(false)
    expect(overLimit('k1', 1000)).toBe(true)
    expect(overLimit('k2', 1000)).toBe(false)
    expect(overLimit('k1', 62_000)).toBe(false)
  })
  it('describe every tool to ChatGPT within its limits, and mark the ones that change something', () => {
    const doc = openApi('https://api.example.in') as { servers: { url: string }[]; paths: Record<string, { post: Record<string, unknown> & { description: string } }> }
    expect(Object.keys(doc.paths)).toHaveLength(TOOLS.length)
    for (const [p, { post }] of Object.entries(doc.paths)) {
      expect(post.description.length, p).toBeLessThanOrEqual(300)
      expect(post['x-openai-isConsequential']).toBe(toolNamed(p.split('/').pop()!)!.kind === 'act')
    }
  })
})
