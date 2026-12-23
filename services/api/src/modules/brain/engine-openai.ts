import { AI_PROVIDER_LABEL, type AiProvider } from '@ipc/contracts'
import { CUT_SHORT, EMPTY, MAX_ROUNDS, noUse, whyRefused, type Engine, type Turn, type TurnResult } from './engine'

/**
 * ChatGPT, Gemini, OpenRouter, Groq and DeepSeek all speak chat-completions,
 * so one driver answers for all five, on a studio's own key only (the
 * platform's brain is Claude).
 *
 * The addresses are ours, never typed: a studio that could name an address
 * could point our server at anything inside our own network.
 */
export const OPENAI_BASE: Record<Exclude<AiProvider, 'claude'>, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  deepseek: 'https://api.deepseek.com/v1',
}

interface WireCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
  /** Gemini sends a signature here and wants it back. */
  extra_content?: unknown
}
type WireMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }
interface Chunk {
  choices?: { delta?: { content?: string | null; tool_calls?: (Partial<WireCall> & { index?: number })[] }; finish_reason?: string | null }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null
  error?: { message?: string; code?: unknown }
}

/** Server-sent events as they arrive, whole lines only. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buf += done ? dec.decode() : dec.decode(value, { stream: true })
      const lines = buf.split(/\r?\n/)
      buf = done ? '' : (lines.pop() ?? '')
      for (const l of lines) if (l.startsWith('data:')) yield l.slice(5).trim()
      if (done) return
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

export function openAiEngine(provider: Exclude<AiProvider, 'claude'>, apiKey: string, model: string, fetchImpl: typeof fetch = fetch): Engine {
  const label = AI_PROVIDER_LABEL[provider]
  return {
    provider,
    model,
    async answer(t: Turn): Promise<TurnResult> {
      const used = noUse()
      const messages: WireMessage[] = [
        { role: 'system', content: `${t.rules}\n\n${t.about}` },
        ...t.history.map((m) => ({ role: m.role, content: m.text }) as WireMessage),
      ]
      const tools = t.tools.map((x) => ({ type: 'function', function: { name: x.name, description: x.description, parameters: x.schema } }))
      let text = ''
      try {
        for (let round = 0; ; round++) {
          const last = round >= MAX_ROUNDS
          const res = await fetchImpl(`${OPENAI_BASE[provider]}/chat/completions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            signal: t.signal,
            body: JSON.stringify({
              model, messages, tools, tool_choice: last ? 'none' : 'auto', stream: true, stream_options: { include_usage: true },
              // OpenAI's newer models refuse the old name; the others only know the old one.
              ...(provider === 'openai' ? { max_completion_tokens: 16_000 } : { max_tokens: 8_000 }),
            }),
          })
          if (!res.ok || !res.body) {
            const said = (await res.text().catch(() => '')).slice(0, 600)
            console.error(`[brain] ${provider} refused ${res.status}: ${said.slice(0, 300)}`)
            return { ok: false, ...whyRefused(res.status, label, said), used }
          }
          const calls: WireCall[] = []
          let said = ''
          let finish = ''
          for await (const data of sseData(res.body)) {
            if (data === '[DONE]') break
            let c: Chunk
            try {
              c = JSON.parse(data) as Chunk
            } catch {
              continue
            }
            if (c.error) return { ok: false, ...whyRefused(500, label), used }
            if (c.usage) {
              used.input += c.usage.prompt_tokens ?? 0
              used.output += c.usage.completion_tokens ?? 0
              used.cacheRead += c.usage.prompt_tokens_details?.cached_tokens ?? 0
            }
            const ch = c.choices?.[0]
            if (ch?.finish_reason) finish = ch.finish_reason
            if (ch?.delta?.content) {
              const add = !said && text ? `\n\n${ch.delta.content}` : ch.delta.content
              said += ch.delta.content
              text += add
              t.onText(add)
            }
            for (const d of ch?.delta?.tool_calls ?? []) {
              const i = d.index ?? calls.length
              const at = (calls[i] ??= { id: d.id || `call_${round}_${i}`, type: 'function', function: { name: '', arguments: '' } })
              if (d.id) at.id = d.id
              if (d.function?.name) at.function.name = d.function.name
              if (d.function?.arguments) at.function.arguments += d.function.arguments
              if (d.extra_content !== undefined) at.extra_content = d.extra_content
            }
          }
          const asked = calls.filter((x) => x?.function.name)
          if (!asked.length || last || finish === 'length') {
            if (finish === 'length') {
              text += CUT_SHORT
              t.onText(CUT_SHORT)
            }
            return { ok: true, text: text.trim() || EMPTY, model, used }
          }
          messages.push({ role: 'assistant', content: said || null, tool_calls: asked })
          const results = await Promise.all(
            asked.map(async (x): Promise<WireMessage> => {
              let input: unknown
              try {
                input = JSON.parse(x.function.arguments || '{}')
              } catch {
                return { role: 'tool', tool_call_id: x.id, content: 'The input was not valid JSON. Send it again.' }
              }
              return { role: 'tool', tool_call_id: x.id, content: (await t.runTool(x.function.name, input)).text }
            }),
          )
          messages.push(...results)
        }
      } catch (e) {
        if (t.signal.aborted) return { ok: false, error: 'That took too long. Please ask something narrower.', keyProblem: false, used }
        console.error(`[brain] ${provider} failed`, e instanceof Error ? e.message : e)
        return { ok: false, ...whyRefused(null, label), used }
      }
    },
  }
}
