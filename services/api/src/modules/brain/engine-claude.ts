import Anthropic from '@anthropic-ai/sdk'
import { CUT_SHORT, EMPTY, MAX_ROUNDS, NEXT_STEP, TOOLS_A_STEP, noUse, whyRefused, type Engine, type Turn, type TurnResult, type Used } from './engine'

type BetaMessages = Anthropic['beta']['messages']
/** The part of the SDK we use; a stand-in replaces it in tests. */
export interface ClaudeClient {
  beta: { messages: { stream: BetaMessages['stream'] } }
}
type MessageParam = Anthropic.Beta.BetaMessageParam

/** Models that take the server-side fallback when a safety check declines a harmless question. */
const HAS_FALLBACK = /^claude-(opus-5|fable-5|sonnet-5-[56])/

/** The oldest models (Haiku 4.5, Sonnet 4.5) refuse an effort level. */
const TAKES_EFFORT = /^claude-[a-z]+-(5|4-[678])/

/** US dollars for a million tokens: in, out, read from cache. Writing to the cache costs a quarter more than `in`. */
const PRICES: readonly [RegExp, number, number, number][] = [
  [/^claude-opus-5-[56]/, 4, 20, 0.2],
  [/^claude-opus/, 5, 25, 0.5],
  [/^claude-sonnet-5/, 2, 10, 0.1],
  [/^claude-sonnet/, 3, 15, 0.3],
  [/^claude-haiku-5/, 0.5, 2.5, 0.05],
  [/^claude-haiku/, 1, 5, 0.1],
]
/** What a turn cost, in millionths of a dollar. An unknown model is priced high, so the daily ceiling errs on the safe side. */
export function claudeCostMicros(model: string, u: Used): number {
  const [, inn, out, read] = PRICES.find(([re]) => re.test(model)) ?? [null, 10, 50, 1]
  const fresh = Math.max(0, u.input - u.cacheRead - u.cacheWrite)
  return Math.ceil(fresh * inn + u.cacheWrite * inn * 1.25 + u.cacheRead * read + u.output * out)
}

export function claudeEngine(apiKey: string, model: string, client?: ClaudeClient): Engine {
  const api = client ?? new Anthropic({ apiKey, timeout: 120_000, maxRetries: 2 })
  return {
    provider: 'claude',
    model,
    async answer(t: Turn): Promise<TurnResult> {
      const used = noUse()
      const tools: Anthropic.Beta.BetaTool[] = t.tools.map((x) => ({
        name: x.name, description: x.description, input_schema: x.schema, eager_input_streaming: true,
      }))
      // Only ever added to: Claude ties its thinking to the exact conversation before it.
      const messages: MessageParam[] = t.history.map((m) => ({ role: m.role, content: m.text }))
      let text = ''
      let served = model
      try {
        for (let round = 0; ; round++) {
          const last = round >= MAX_ROUNDS
          const stream = api.beta.messages.stream(
            {
              model,
              max_tokens: 16_000,
              ...(HAS_FALLBACK.test(model) ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const } : {}),
              ...(TAKES_EFFORT.test(model) ? { output_config: { effort: 'medium' as const } } : {}),
              cache_control: { type: 'ephemeral' },
              system: [
                { type: 'text', text: t.rules, cache_control: { type: 'ephemeral' } },
                { type: 'text', text: t.about },
              ],
              tools,
              tool_choice: { type: last ? 'none' : 'auto' },
              messages,
            },
            { signal: t.signal },
          )
          let fresh = true
          stream.on('text', (d) => {
            // Words from an earlier round and this one are two paragraphs.
            const add = fresh && text ? `\n\n${d}` : d
            fresh = false
            text += add
            t.onText(add)
          })
          // Counted as it is spent: a round that is cut off is billed like any other.
          let written = 0
          stream.on('streamEvent', (e) => {
            if (e.type === 'message_start') {
              const n = e.message.usage
              const read = n.cache_read_input_tokens ?? 0
              const wrote = n.cache_creation_input_tokens ?? 0
              used.cacheRead += read
              used.cacheWrite += wrote
              used.input += n.input_tokens + read + wrote
            } else if (e.type === 'message_delta') {
              used.output += e.usage.output_tokens - written
              written = e.usage.output_tokens
            }
          })
          const m = await stream.finalMessage()
          served = m.model || served

          if (m.stop_reason === 'refusal') return { ok: false, error: 'Claude would not answer that one. Please ask it another way.', keyProblem: false, used, partial: text.trim() }
          if (m.stop_reason === 'pause_turn') {
            messages.push({ role: 'assistant', content: m.content })
            continue
          }
          if (m.stop_reason !== 'tool_use') {
            if (m.stop_reason === 'max_tokens') {
              text += CUT_SHORT
              t.onText(CUT_SHORT)
            }
            return { ok: true, text: text.trim() || EMPTY, model: served, used }
          }
          messages.push({ role: 'assistant', content: m.content })
          const calls = m.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
          const results = await Promise.all(
            calls.map(async (b, i): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
              if (i >= TOOLS_A_STEP) return { type: 'tool_result', tool_use_id: b.id, content: NEXT_STEP, is_error: true }
              const r = await t.runTool(b.name, b.input)
              return { type: 'tool_result', tool_use_id: b.id, content: r.text, ...(r.failed ? { is_error: true } : {}) }
            }),
          )
          messages.push({ role: 'user', content: results })
        }
      } catch (e) {
        if (t.signal.aborted) return { ok: false, error: 'That took too long. Please ask something narrower.', keyProblem: false, used, partial: text.trim() }
        const status = e instanceof Anthropic.APIConnectionError ? null : e instanceof Anthropic.APIError ? (e.status ?? 500) : 500
        console.error('[brain] claude failed', status, e instanceof Error ? e.message.slice(0, 300) : e)
        return { ok: false, ...whyRefused(status, 'Claude', e instanceof Error ? e.message : ''), used, partial: text.trim() }
      }
    },
  }
}
