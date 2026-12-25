import type { AiProvider } from '@ipc/contracts'
import type { BrainTool } from './tool-kit'

/** One conversation turn, whoever's AI answers it. */
export interface Turn {
  /** The same for everybody, so a provider can keep it cached. */
  rules: string
  /** Who is asking, which studio, what day it is. */
  about: string
  history: readonly { role: 'user' | 'assistant'; text: string }[]
  tools: readonly Pick<BrainTool, 'name' | 'description' | 'schema'>[]
  runTool(name: string, input: unknown): Promise<{ text: string; failed: boolean }>
  onText(delta: string): void
  signal: AbortSignal
}
export interface Used {
  input: number
  output: number
  /** Part of `input` that came from, or went into, the provider's cache. */
  cacheRead: number
  cacheWrite: number
}
/** `partial`: what the person had already read when it failed. */
/** Tools run side by side in one step; more than this are told to come in the next. */
export const TOOLS_A_STEP = 6
export const NEXT_STEP = 'Only six tools at a time. Call this one again in your next step.'

export type TurnResult = { ok: true; text: string; model: string; used: Used } | { ok: false; error: string; keyProblem: boolean; used: Used; partial?: string }

export interface Engine {
  provider: AiProvider
  model: string
  answer(t: Turn): Promise<TurnResult>
}

/** Looking things up this many times is enough for any question; the next round must answer. */
export const MAX_ROUNDS = 10
export const noUse = (): Used => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
export const CUT_SHORT = '\n\n(This answer was cut short. Ask me to go on.)'
export const EMPTY = 'I looked, but could not put an answer together. Please ask it another way.'

/**
 * Why an AI provider said no, for the person whose key it is. `label` is
 * "Claude", "ChatGPT (OpenAI)" ...
 */
export function whyRefused(status: number | null, label: string, said = ''): { error: string; keyProblem: boolean } {
  if (status === 401 || status === 403) return { error: `${label} did not accept the key.`, keyProblem: true }
  if (status === 402 || (status === 429 && /quota|credit|billing|balance/i.test(said)) || (status === 400 && /credit balance/i.test(said)))
    return { error: `The ${label} account has no credit left.`, keyProblem: true }
  if (status === 404) return { error: `${label} does not have that model for this key.`, keyProblem: true }
  if (status === 429) return { error: `${label} is busy with this account just now. Try again in a minute.`, keyProblem: false }
  if (status === 400 || status === 422) return { error: `${label} could not take that question. Try a shorter one, or start a new chat.`, keyProblem: false }
  if (status === null) return { error: `${label} did not answer in time. Please try again.`, keyProblem: false }
  return { error: `${label} is having trouble. Please try again in a minute.`, keyProblem: false }
}
