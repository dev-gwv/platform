import { z } from '@ipc/contracts'
import type { Answer, Caller } from './caller'

/** One thing the brain can do. The same list serves the chat, MCP and the ChatGPT action schema. */
export interface BrainTool {
  name: string
  /** For the model. */
  description: string
  /** For the person watching, after "Looking at" and "Looked at": "profit by project". */
  step: string
  /** JSON Schema of the input, for the model. */
  schema: JsonSchema
  /** The same input, checked before anything runs. */
  input: z.ZodType<Record<string, unknown>, z.ZodTypeDef, unknown>
}
export interface ReadTool extends BrainTool {
  kind: 'read'
  run(c: Caller, args: Record<string, unknown>): Promise<Answer>
}
/** What the person reads before they press Confirm, looked up by us and never taken from the model. */
export interface Plan {
  title: string
  lines: string[]
}
export interface ActTool extends BrainTool {
  kind: 'act'
  plan(c: Caller, args: Record<string, unknown>): Promise<{ ok: true; plan: Plan } | { ok: false; error: string }>
  /** Resolves to the sentence shown when it is done. */
  run(c: Caller, args: Record<string, unknown>): Promise<Answer>
}
export type AnyTool = ReadTool | ActTool

export interface JsonSchema {
  type: 'object'
  properties: Record<string, Record<string, unknown>>
  required: string[]
  additionalProperties: false
  [k: string]: unknown
}

// ── Inputs: one line each, giving the zod check and the model's schema together ──
interface Field {
  zod: z.ZodTypeAny
  json: Record<string, unknown>
  optional: boolean
}
const field = (zod: z.ZodTypeAny, json: Record<string, unknown>): Field => ({ zod, json, optional: false })
export const id = (d: string) => field(z.string().uuid(), { type: 'string', description: `${d} (an id from another tool)` })
export const day = (d: string) =>
  field(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(v))), { type: 'string', description: `${d}, as YYYY-MM-DD` })
export const text = (d: string, max: number) => field(z.string().trim().min(1).max(max), { type: 'string', description: d })
export const pick = (d: string, options: readonly [string, ...string[]]) => field(z.enum(options), { type: 'string', enum: [...options], description: d })
export const opt = (f: Field): Field => ({ zod: f.zod.nullish().transform((v: unknown) => v ?? undefined), json: f.json, optional: true })

export function fields(shape: Record<string, Field>): Pick<BrainTool, 'schema' | 'input'> {
  return {
    schema: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(shape).map(([k, f]) => [k, f.json])),
      required: Object.entries(shape).filter(([, f]) => !f.optional).map(([k]) => k),
      additionalProperties: false,
    },
    input: z.object(Object.fromEntries(Object.entries(shape).map(([k, f]) => [k, f.zod]))) as unknown as BrainTool['input'],
  }
}

export type Row = Record<string, unknown>
export const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : [])
export const row = (v: unknown): Row => (v && typeof v === 'object' ? (v as Row) : {})
/** Only these fields, and only where there is something in them: a model pays for every word it reads. */
export const only = (r: Row, keys: readonly string[]): Row =>
  Object.fromEntries(keys.filter((k) => r[k] !== null && r[k] !== undefined && r[k] !== '').map((k) => [k, r[k]]))
export const good = (data: unknown): Answer => ({ ok: true, data })

/**
 * A read's answer as the model gets it. A long list is cut at a row, and says
 * so: a silent cut would make "all your projects" a lie.
 */
export function forModel(data: unknown, max = 24_000): string {
  const s = JSON.stringify(data)
  if (s.length <= max) return s
  const o = row(data)
  const key = Object.keys(o).find((k) => Array.isArray(o[k]))
  if (key) {
    const list = rows(o[key])
    let n = list.length
    while (n > 1 && JSON.stringify({ ...o, [key]: list.slice(0, n) }).length > max) n = Math.floor(n * 0.8)
    return JSON.stringify({ ...o, [key]: list.slice(0, n), cut_short: `Only the first ${n} of ${list.length} are here. Ask for a narrower list.` })
  }
  return `${s.slice(0, max)} ... (cut short)`
}
