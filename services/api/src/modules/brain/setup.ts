import { AI_PROVIDER_LABEL, type AiProvider, type BrainState } from '@ipc/contracts'
import type { AuthContext, Env } from '../../context'
import { withService } from '../../lib/db'
import { open, secretBoxReady } from '../../lib/secret-box'
import type { Engine } from './engine'
import { claudeEngine } from './engine-claude'
import { openAiEngine } from './engine-openai'

/** Questions a day on a studio's own key: they pay for them, so this only stops a runaway. */
export const OWN_KEY_LIMIT = 300

export interface StudioAiRow {
  provider: AiProvider
  model: string
  key_sealed: string
  key_hint: string
  is_on: boolean
  last_error: string | null
  updated_at: string
}
export interface BrainSetup {
  platform: { brain_enabled: boolean; brain_model: string; brain_daily_questions: number; brain_daily_usd: number }
  own: StudioAiRow | null
  /** `studio_micros`: what this studio alone has cost the platform today (0348). */
  used: { platform_questions: number; own_questions: number; platform_micros: number; studio_micros: number }
}

/**
 * The most of the day's budget one studio may use on the platform's key, so
 * twenty heavy questions from one studio cannot rest the brain for all the
 * others (25 Dec review).
 */
export const STUDIO_SHARE = 0.25

export const readSetup = (env: Env, companyId: string): Promise<BrainSetup> =>
  withService(env, async (sql) => {
    const [platform] = await sql<BrainSetup['platform'][]>`
      select brain_enabled, brain_model, brain_daily_questions, brain_daily_usd::float8 as brain_daily_usd from platform_settings limit 1`
    const [own] = await sql<StudioAiRow[]>`
      select provider, model, key_sealed, key_hint, is_on, last_error, updated_at from studio_ai where company_id = ${companyId}`
    const [used] = await sql<BrainSetup['used'][]>`select * from brain_used_today(${companyId})`
    return {
      platform: platform ?? { brain_enabled: false, brain_model: 'claude-opus-5-6', brain_daily_questions: 0, brain_daily_usd: 0 },
      own: own ?? null,
      used: { platform_questions: used?.platform_questions ?? 0, own_questions: used?.own_questions ?? 0, platform_micros: Number(used?.platform_micros ?? 0), studio_micros: Number(used?.studio_micros ?? 0) },
    }
  })

export const canSetUp = (auth: AuthContext): boolean => auth.isOwner || auth.role === 'super_admin' || auth.role === 'admin'

/** Who would answer now, and why nobody can, in words for the person asking. */
export function stateFrom(s: BrainSetup, auth: AuthContext, platformKey: boolean): BrainState {
  const own = !!s.own?.is_on
  const base = {
    own_key: own,
    provider: own ? s.own!.provider : ('claude' as const),
    asked_today: own ? s.used.own_questions : s.used.platform_questions,
    daily_limit: own ? OWN_KEY_LIMIT : s.platform.brain_daily_questions,
    can_set_up: canSetUp(auth),
  }
  const blocked = ((): string | null => {
    if (!s.platform.brain_enabled) return 'The brain is switched off for now.'
    if (auth.planGate === 'expired') return 'Your plan has ended. Renew it to ask the brain.'
    if (own) return base.asked_today >= OWN_KEY_LIMIT ? `That is ${OWN_KEY_LIMIT} questions today. Ask again tomorrow.` : null
    if (!platformKey) return base.can_set_up ? 'The brain is not switched on yet. Connect your own AI to start now.' : 'The brain is not switched on yet.'
    if (base.asked_today >= base.daily_limit) {
      return `Your studio has asked its ${base.daily_limit} questions for today. Ask again tomorrow${base.can_set_up ? ', or connect your own AI to go on now' : ''}.`
    }
    if (s.used.platform_micros >= s.platform.brain_daily_usd * 1_000_000) {
      return `The brain is resting for today. Ask again tomorrow${base.can_set_up ? ', or connect your own AI to go on now' : ''}.`
    }
    if (s.used.studio_micros >= s.platform.brain_daily_usd * 1_000_000 * STUDIO_SHARE) {
      return `Your studio has used its share of the brain for today. Ask again tomorrow${base.can_set_up ? ', or connect your own AI to go on now' : ''}.`
    }
    return null
  })()
  return { ...base, blocked }
}

export const engineFor = (provider: AiProvider, key: string, model: string): Engine =>
  provider === 'claude' ? claudeEngine(key, model) : openAiEngine(provider, key, model)

/** The engine for this studio, or the sentence that says why there is none. */
export async function chooseEngine(env: Env, s: BrainSetup): Promise<{ engine: Engine; own: boolean } | { error: string }> {
  if (s.own?.is_on) {
    if (!secretBoxReady(env)) return { error: 'Your AI key cannot be opened on the server just now. Please tell support.' }
    const key = await open(env, s.own.key_sealed).catch(() => null)
    if (!key) return { error: `Your ${AI_PROVIDER_LABEL[s.own.provider]} key could not be read. Please add it again.` }
    return { engine: engineFor(s.own.provider, key, s.own.model), own: true }
  }
  if (!env.ANTHROPIC_API_KEY) return { error: 'The brain is not switched on yet.' }
  return { engine: claudeEngine(env.ANTHROPIC_API_KEY, s.platform.brain_model), own: false }
}
