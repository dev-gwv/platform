import { z } from 'zod'
import { isoDateTime, uuid } from './shared/primitives'

/**
 * The AI brain (0345): ask about the studio in plain words, and give it work.
 * It reads and acts through the app's own API as the person asking, so it
 * never sees or does more than they can.
 */

/** Whose AI answers. Every address is ours to know: a studio picks a name, never types a URL. */
export const aiProvider = z.enum(['claude', 'openai', 'gemini', 'openrouter', 'groq', 'deepseek'])
export type AiProvider = z.infer<typeof aiProvider>
export const AI_PROVIDER_LABEL: Record<AiProvider, string> = {
  claude: 'Claude',
  openai: 'ChatGPT (OpenAI)',
  gemini: 'Google Gemini',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  deepseek: 'DeepSeek',
}
/** Where a studio makes a key for each. */
export const AI_PROVIDER_KEY_PAGE: Record<AiProvider, string> = {
  claude: 'https://platform.claude.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/settings/keys',
  groq: 'https://console.groq.com/keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
}

// ── Chat ───────────────────────────────────────────────────────────────
export const brainActionStatus = z.enum(['proposed', 'running', 'done', 'failed', 'cancelled'])
/** Something the brain wants to do. Nothing happens until the person presses Confirm. */
export const brainAction = z.object({
  id: uuid,
  title: z.string(),
  /** What exactly will change, one line each, in names the server looked up itself. */
  lines: z.array(z.string()),
  status: brainActionStatus,
  result: z.string().nullable(),
})
export type BrainAction = z.infer<typeof brainAction>

export const brainMessage = z.object({
  id: uuid,
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  steps: z.array(z.string()),
  status: z.enum(['working', 'done', 'failed']),
  error: z.string().nullable(),
  actions: z.array(brainAction),
  created_at: isoDateTime,
})
export type BrainMessage = z.infer<typeof brainMessage>

export const brainThread = z.object({ id: uuid, title: z.string(), updated_at: isoDateTime })
export type BrainThread = z.infer<typeof brainThread>
export const brainThreadDetail = brainThread.extend({ messages: z.array(brainMessage) })

export const BRAIN_QUESTION_MAX = 4000
export const brainAskRequest = z.object({
  thread_id: uuid.nullish(),
  text: z.string().trim().min(1, 'Type a question first.').max(BRAIN_QUESTION_MAX, 'That is too long. Please shorten it.'),
})

/** What the answer sends while it is being written, one JSON object an event. */
export const brainEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), thread: brainThread, message_id: uuid }),
  z.object({ type: z.literal('step'), text: z.string() }),
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('action'), action: brainAction }),
  z.object({ type: z.literal('done'), message: brainMessage }),
  z.object({ type: z.literal('ping') }),
])
export type BrainEvent = z.infer<typeof brainEvent>

export const brainState = z.object({
  /** Null when a question can be asked; else why not, as a sentence. */
  blocked: z.string().nullable(),
  /** The studio's own AI answers, not the platform's. */
  own_key: z.boolean(),
  provider: aiProvider,
  asked_today: z.number().int(),
  daily_limit: z.number().int(),
  /** This person may set the studio's own key and make API keys. */
  can_set_up: z.boolean(),
})
export type BrainState = z.infer<typeof brainState>

// ── What needs attention (worked out by the app, no AI) ────────────────
export const brainGapKind = z.enum([
  'losing', 'low_margin', 'high_cost', 'not_collected', 'no_invoice', 'late_work', 'unassigned_work', 'overloaded', 'free_editors', 'short_crew', 'late_follow_ups',
])
export const brainGap = z.object({
  kind: brainGapKind,
  title: z.string(),
  /** Up to five names behind it. */
  items: z.array(z.object({ label: z.string(), detail: z.string(), project_id: uuid.nullable() })),
  more: z.number().int(),
  /** A question to ask the brain about it. */
  ask: z.string(),
})
export type BrainGap = z.infer<typeof brainGap>
export const brainGaps = z.object({ gaps: z.array(brainGap), checked: z.array(z.string()) })

// ── A studio's own AI key ──────────────────────────────────────────────
export const studioAi = z.object({
  provider: aiProvider,
  model: z.string(),
  /** The key's last four characters: all anyone can see of it again. */
  key_hint: z.string(),
  is_on: z.boolean(),
  last_error: z.string().nullable(),
  updated_at: isoDateTime,
})
export type StudioAi = z.infer<typeof studioAi>
const aiKey = z.string().trim().min(10, 'That does not look like a full key.').max(400).regex(/^[\x21-\x7e]+$/, 'A key has no spaces.')
const aiModel = z.string().trim().regex(/^[A-Za-z0-9._/:@-]{1,120}$/, 'Pick a model.')
/** Which models this key can use. The key is checked, not kept. */
export const aiModelsRequest = z.object({ provider: aiProvider, key: aiKey.optional() })
export const aiModelsResponse = z.object({ models: z.array(z.string()), suggested: z.string().nullable() })
/** `key` left out keeps the one that is saved (same provider only). Saved only after one real question works. */
export const saveStudioAiRequest = z.object({ provider: aiProvider, model: aiModel, key: aiKey.optional() })
export const studioAiSwitchRequest = z.object({ is_on: z.boolean() })
export const studioAiState = z.object({ ai: studioAi.nullable(), can_store: z.boolean() })

// ── Studio AutoPilot API keys ──────────────────────────────────────────
export const studioApiKey = z.object({
  id: uuid,
  name: z.string(),
  key_hint: z.string(),
  can_act: z.boolean(),
  made_by: z.string(),
  uses: z.number().int(),
  last_used_at: isoDateTime.nullable(),
  created_at: isoDateTime,
})
export type StudioApiKey = z.infer<typeof studioApiKey>
export const createApiKeyRequest = z.object({
  name: z.string().trim().min(1, 'Give it a name.').max(60),
  can_act: z.boolean().default(false),
})
/** The only time the key itself is ever sent. */
export const createdApiKey = z.object({ row: studioApiKey, key: z.string(), mcp_url: z.string(), private_url: z.string(), openapi_url: z.string() })
export type CreatedApiKey = z.infer<typeof createdApiKey>

// ── Platform ───────────────────────────────────────────────────────────
export const brainPlatformSettings = z.object({
  /** The server holds a Claude key (ANTHROPIC_API_KEY). */
  ready: z.boolean(),
  brain_enabled: z.boolean(),
  brain_model: z.string(),
  brain_daily_questions: z.number().int(),
  brain_daily_usd: z.number(),
  spent_today_usd: z.number(),
  spent_30_days_usd: z.number(),
  questions_30_days: z.number().int(),
  studios_30_days: z.number().int(),
  own_key_studios: z.number().int(),
})
export type BrainPlatformSettings = z.infer<typeof brainPlatformSettings>
export const saveBrainPlatformRequest = z.object({
  brain_enabled: z.boolean(),
  brain_model: z.string().trim().regex(/^[A-Za-z0-9._-]{1,80}$/, 'Check the model name.'),
  brain_daily_questions: z.number().int().min(0).max(1000),
  brain_daily_usd: z.number().min(0).max(10000),
})
