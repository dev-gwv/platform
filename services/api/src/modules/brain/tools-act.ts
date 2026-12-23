import type { Caller } from './caller'
import { day, fields, id, only, opt, pick, row, rows, text, type ActTool, type Row } from './tool-kit'

/**
 * What the brain can do, always after the person presses Confirm: give work,
 * change a date, move a stage, leave a note, add a task or a follow-up. It
 * cannot delete anything, touch money, or send anything to a client -- not by
 * instruction but because no such tool exists.
 *
 * `plan` looks every name up again. A model can mix up two ids; the person
 * must read the names of what will really change, never the model's own words
 * for them.
 */
const dmy = (d: unknown): string => {
  const [y, m, dd] = String(d).split('-')
  return `${Number(dd)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}`
}
const no = (error: string) => ({ ok: false as const, error })
const yes = (title: string, lines: (string | null | false | undefined)[]) => ({ ok: true as const, plan: { title, lines: lines.filter((l): l is string => !!l) } })

async function person(c: Caller, uid: unknown): Promise<string | null> {
  const r = await c.get('/team/members')
  if (!r.ok) return null
  const p = rows(r.data).find((x) => x['user_id'] === uid)
  return p ? String(p['name']) : null
}
async function deliverableOf(c: Caller, did: unknown): Promise<{ d: Row; board: Row } | null> {
  const r = await c.get('/projects/board')
  if (!r.ok) return null
  const board = row(r.data)
  const d = rows(board['items']).find((x) => x['id'] === did)
  return d ? { d, board } : null
}
async function leadOf(c: Caller, lid: unknown): Promise<Row | null> {
  const r = await c.get(`/crm/leads/${String(lid)}`)
  if (!r.ok) return null
  const o = row(r.data)
  return only(row(o['lead'] ?? o), ['id', 'name', 'assignee_name'])
}
async function projectName(c: Caller, pid: unknown): Promise<string | null> {
  const r = await c.get(`/projects/${String(pid)}`)
  return r.ok ? String(row(r.data)['name']) : null
}
const GONE = 'That deliverable was not found among the open work.'
const where = (d: Row): string => `${String(d['title'])} · ${String(d['project_name'])}`

export const ACT_TOOLS: readonly ActTool[] = [
  {
    kind: 'act',
    name: 'give_work',
    step: 'giving work',
    description: 'Put a person on a deliverable (edit, album, reel ...), with a due date if one is given. Replaces whoever is on it.',
    ...fields({ deliverable_id: id('The deliverable'), person_id: id('Who gets it'), due_date: opt(day('When it is due')) }),
    async plan(c, a) {
      const [found, who] = await Promise.all([deliverableOf(c, a['deliverable_id']), person(c, a['person_id'])])
      if (!found) return no(GONE)
      if (!who) return no('That person is not in the team.')
      const now = found.d['assignee_name']
      return yes(`Give work to ${who}`, [
        where(found.d),
        now ? `Now with ${String(now)} → ${who}` : `Nobody on it → ${who}`,
        // The database starts work the moment somebody is put on it.
        found.d['status'] === 'pending' && 'Not started → In progress',
        a['due_date'] ? `Due ${dmy(a['due_date'])}` : found.d['estimated_date'] ? `Due stays ${dmy(found.d['estimated_date'])}` : 'No due date',
      ])
    },
    async run(c, a) {
      const found = await deliverableOf(c, a['deliverable_id'])
      if (!found) return { ok: false, status: 404, error: GONE }
      return c.send('PATCH', `/projects/${String(found.d['project_id'])}/deliverables/${String(a['deliverable_id'])}`, {
        assignee_id: a['person_id'],
        ...(a['due_date'] ? { estimated_date: a['due_date'] } : {}),
      })
    },
  },
  {
    kind: 'act',
    name: 'set_due_date',
    step: 'changing a due date',
    description: 'Change when a deliverable is due.',
    ...fields({ deliverable_id: id('The deliverable'), due_date: day('The new due date') }),
    async plan(c, a) {
      const found = await deliverableOf(c, a['deliverable_id'])
      if (!found) return no(GONE)
      return yes('Change a due date', [where(found.d), `${found.d['estimated_date'] ? dmy(found.d['estimated_date']) : 'No date'} → ${dmy(a['due_date'])}`])
    },
    async run(c, a) {
      const found = await deliverableOf(c, a['deliverable_id'])
      if (!found) return { ok: false, status: 404, error: GONE }
      return c.send('PATCH', `/projects/${String(found.d['project_id'])}/deliverables/${String(a['deliverable_id'])}`, { estimated_date: a['due_date'] })
    },
  },
  {
    kind: 'act',
    name: 'move_stage',
    step: 'moving a stage',
    description:
      "Move a deliverable to another step: pending (not started), in_progress, review (waiting for a check). `stage_code` is one of the studio's own stage codes from production_board, when one fits. It cannot mark work delivered: that is what the client sees, so a person does it in the app.",
    ...fields({
      deliverable_id: id('The deliverable'),
      status: pick('The step', ['pending', 'in_progress', 'review']),
      stage_code: opt(text("The studio's own stage code, which must belong to that step", 40)),
    }),
    async plan(c, a) {
      const found = await deliverableOf(c, a['deliverable_id'])
      if (!found) return no(GONE)
      const stages = rows(found.board['stages'])
      const plain: Record<string, string> = { pending: 'Not started', in_progress: 'In progress', review: 'In review', completed: 'Delivered' }
      const own = a['stage_code'] ? stages.find((x) => x['code'] === a['stage_code'] && x['stage'] === a['status']) : null
      if (a['stage_code'] && !own) return no('That stage does not belong to that step. Look at the stages in production_board.')
      const now = stages.find((x) => x['code'] === found.d['custom_status_code'])
      return yes('Move to another stage', [
        where(found.d),
        `${String(now?.['label'] ?? plain[String(found.d['status'])] ?? found.d['status'])} → ${String(own?.['label'] ?? plain[String(a['status'])])}`,
      ])
    },
    run: (c, a) => c.send('POST', `/projects/deliverables/${String(a['deliverable_id'])}/stage`, { status: a['status'], custom_status_code: a['stage_code'] ?? null }),
  },
  {
    kind: 'act',
    name: 'note_on_work',
    step: 'a note on work',
    description: 'Leave a note for the team on a deliverable. The editor on it is told. Clients never see it.',
    ...fields({ deliverable_id: id('The deliverable'), note: text('The note, as the team should read it', 1000) }),
    async plan(c, a) {
      const found = await deliverableOf(c, a['deliverable_id'])
      return found ? yes('Leave a note for the team', [where(found.d), `“${String(a['note'])}”`]) : no(GONE)
    },
    run: (c, a) => c.send('POST', `/projects/deliverables/${String(a['deliverable_id'])}/notes`, { kind: 'text', body: a['note'] }),
  },
  {
    kind: 'act',
    name: 'add_task',
    step: 'adding a task',
    description: 'Add a task, for one person or for whoever is asking, with a due date and a project if they fit.',
    ...fields({
      title: text('What is to be done', 200),
      details: opt(text('More about it', 1000)),
      person_id: opt(id('Who does it; leave out if nobody is named')),
      project_id: opt(id('The project it belongs to')),
      due_date: opt(day('When it is due')),
      priority: opt(pick('How urgent', ['low', 'medium', 'high', 'urgent'])),
    }),
    async plan(c, a) {
      const [who, p] = await Promise.all([a['person_id'] ? person(c, a['person_id']) : null, a['project_id'] ? projectName(c, a['project_id']) : null])
      if (a['person_id'] && !who) return no('That person is not in the team.')
      if (a['project_id'] && !p) return no('That project was not found.')
      return yes('Add a task', [
        `“${String(a['title'])}”`, a['details'] ? `Details: “${String(a['details'])}”` : null, who ? `For ${who}` : 'For nobody yet', p ? `Project: ${p}` : null,
        a['due_date'] ? `Due ${dmy(a['due_date'])}` : null, a['priority'] ? `Priority: ${String(a['priority'])}` : null,
      ])
    },
    run: (c, a) =>
      c.send('POST', '/tasks', {
        title: a['title'], description: a['details'], project_id: a['project_id'] ?? null, due_date: a['due_date'], priority: a['priority'] ?? 'medium',
        assignees: a['person_id'] ? [a['person_id']] : [],
      }),
  },
  {
    kind: 'act',
    name: 'add_follow_up',
    step: 'adding a follow-up',
    description: 'Add a follow-up on a lead: what to do and when (India time). It rings the person it is for. It does not message the lead.',
    ...fields({
      lead_id: id('The lead'),
      what: text('What to do, for example "Call about the package"', 200),
      date: day('The day'),
      time: opt({ ...text('The time as HH:MM, 24 hours, India time; 11:00 when left out', 5) }),
      person_id: opt(id('Who does it; leave out for whoever has the lead')),
    }),
    async plan(c, a) {
      if (a['time'] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(a['time']))) return no('The time must be HH:MM.')
      const [lead, who] = await Promise.all([leadOf(c, a['lead_id']), a['person_id'] ? person(c, a['person_id']) : null])
      if (!lead) return no('That lead was not found.')
      if (a['person_id'] && !who) return no('That person is not in the team.')
      return yes('Add a follow-up', [String(lead['name']), `“${String(a['what'])}”`, `${dmy(a['date'])}, ${String(a['time'] ?? '11:00')}`, who ? `For ${who}` : `For ${lead['assignee_name'] ? String(lead['assignee_name']) : 'you'}`])
    },
    run: (c, a) =>
      c.send('POST', '/crm/activities', {
        lead_id: a['lead_id'], type: 'task', subject: a['what'], due_at: `${String(a['date'])}T${String(a['time'] ?? '11:00')}:00+05:30`,
        ...(a['person_id'] ? { assigned_to: a['person_id'] } : {}),
      }),
  },
  {
    kind: 'act',
    name: 'note_on_lead',
    step: 'a note on a lead',
    description: 'Write a note on a lead for the team. The lead never sees it.',
    ...fields({ lead_id: id('The lead'), note: text('The note', 2000) }),
    async plan(c, a) {
      const lead = await leadOf(c, a['lead_id'])
      return lead ? yes('Write a note on a lead', [String(lead['name']), `“${String(a['note'])}”`]) : no('That lead was not found.')
    },
    run: (c, a) => c.send('POST', '/crm/activities', { lead_id: a['lead_id'], type: 'note', body: a['note'] }),
  },
]
