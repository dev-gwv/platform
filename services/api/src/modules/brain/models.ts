import Anthropic from '@anthropic-ai/sdk'
import { AI_PROVIDER_LABEL, type AiProvider } from '@ipc/contracts'
import { whyRefused } from './engine'
import { OPENAI_BASE } from './engine-openai'
import { engineFor } from './setup'

export type Models = { ok: true; models: string[]; suggested: string | null } | { ok: false; error: string }

/** Names in a provider's list that cannot hold a conversation. */
const NOT_CHAT = /embed|whisper|tts|audio|speech|image|dall-e|imagen|veo|moderation|realtime|transcri|guard|rerank|instruct$|search|sora|aqa|codex/i

/** The first of these that the key can use is offered ready picked. Only where the name is known to be right. */
const BEST: Partial<Record<AiProvider, readonly string[]>> = { claude: ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6'] }

/** Which models this key may use, asked of the provider itself: a list kept here would be wrong within months. */
export async function listModels(provider: AiProvider, key: string, fetchImpl: typeof fetch = fetch): Promise<Models> {
  const label = AI_PROVIDER_LABEL[provider]
  try {
    let ids: string[]
    if (provider === 'claude') {
      const page = await new Anthropic({ apiKey: key, timeout: 15_000, maxRetries: 1, fetch: fetchImpl }).models.list({ limit: 100 })
      ids = page.data.map((m) => m.id)
    } else {
      const res = await fetchImpl(`${OPENAI_BASE[provider]}/${provider === 'openrouter' ? 'models/user' : 'models'}`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) return { ok: false, error: whyRefused(res.status === 400 ? 401 : res.status, label).error }
      const body = (await res.json()) as { data?: { id?: string; created?: number }[] }
      ids = (body.data ?? []).flatMap((m) => (m.id ? [{ id: m.id.replace(/^models\//, ''), at: m.created ?? 0 }] : [])).sort((a, b) => b.at - a.at).map((m) => m.id)
      ids = ids.filter((m) => !NOT_CHAT.test(m) && (provider !== 'openai' || /^(gpt-|o\d|chatgpt)/.test(m)))
    }
    if (!ids.length) return { ok: false, error: `${label} has no models for this key.` }
    return { ok: true, models: ids.slice(0, 300), suggested: BEST[provider]?.find((m) => ids.includes(m)) ?? null }
  } catch (e) {
    const status = e instanceof Anthropic.APIError && !(e instanceof Anthropic.APIConnectionError) ? (e.status ?? null) : null
    return { ok: false, error: whyRefused(status, label).error }
  }
}

/**
 * One real question that can only be answered by using a tool, before a key is
 * saved. A model that chats but cannot use tools would otherwise be found out
 * by the studio, later, as wrong answers.
 */
export async function tryKey(provider: AiProvider, key: string, model: string, engine = engineFor(provider, key, model)): Promise<{ ok: true } | { ok: false; error: string }> {
  let asked = false
  const r = await engine.answer({
    rules: 'You check a connection. Use the tool, then answer with only the number it gave.',
    about: 'This is a test.',
    history: [{ role: 'user', text: 'How many projects are open? Use the tool.' }],
    tools: [{ name: 'count_projects', description: 'How many projects are open.', schema: { type: 'object', properties: {}, required: [], additionalProperties: false } }],
    runTool: async () => {
      asked = true
      return { text: '{"open_projects": 7}', failed: false }
    },
    onText: () => undefined,
    signal: AbortSignal.timeout(45_000),
  })
  if (!r.ok) return { ok: false, error: r.error }
  if (!asked) return { ok: false, error: `${model} cannot look things up in your studio. Pick another model.` }
  return { ok: true }
}
