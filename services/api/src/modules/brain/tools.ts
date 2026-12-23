import { forModel, type AnyTool } from './tool-kit'
import { READ_TOOLS } from './tools-read'
import { ACT_TOOLS } from './tools-act'
import type { Caller } from './caller'

export const TOOLS: readonly AnyTool[] = [...READ_TOOLS, ...ACT_TOOLS]
export const toolNamed = (name: string): AnyTool | undefined => TOOLS.find((t) => t.name === name)

export type Checked = { ok: true; args: Record<string, unknown> } | { ok: false; error: string }
/** A model's input is a guess until it has been checked. */
export function checkArgs(tool: AnyTool, raw: unknown): Checked {
  const p = tool.input.safeParse(raw ?? {})
  if (p.success) return { ok: true, args: Object.fromEntries(Object.entries(p.data).filter(([, v]) => v !== undefined)) }
  const i = p.error.issues[0]
  return { ok: false, error: `Check the input${i?.path.length ? ` "${i.path.join('.')}"` : ''}: ${i?.message ?? 'not valid'}.` }
}

/** What a refused read tells the model, so it can tell the person instead of guessing. */
export const refused = (status: number, error: string): string =>
  status === 403 ? `This person may not see that (${error}). Say so plainly; do not guess the numbers.` : `This could not be read: ${error}`

export async function runRead(tool: AnyTool, c: Caller, args: Record<string, unknown>): Promise<{ text: string; failed: boolean }> {
  if (tool.kind !== 'read') return { text: 'Not a read.', failed: true }
  const r = await tool.run(c, args)
  return r.ok ? { text: forModel(r.data), failed: false } : { text: refused(r.status, r.error), failed: true }
}
