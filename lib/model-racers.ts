/* ------------------------------------------------------------------ */
/* Model racers: which providers answer a judgment question, and how  */
/* ------------------------------------------------------------------ */

// The chatbot races its providers and the first GOOD answer wins.
// OpenRouter's free tier allows 50 requests a day on a $0-credit key,
// shared across every free model, so firing two OpenRouter models per
// question halved the daily budget. Each question now fires ONE
// OpenRouter model, picked from the verified free list below, and
// only falls back to the next one when the pick fails. That doubles
// the judgment questions the daily budget covers and spreads the
// load across four models instead of two.
//
// The list was read from OpenRouter's public /models endpoint on
// 2026-11-13. Free models churn (names appear and disappear), so a
// model that 404s is skipped by the fallback, never fatal.

export const OPENROUTER_FREE_MODELS = [
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "baidu/ernie-5.5-flash-preview:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  // Added 2026-11-30, verified live in OpenRouter's /models response
  // the same day. Adding models does NOT raise the shared 50/day
  // cap, it only spreads load and survives retirements.
  "nvidia/nemotron-3.5-lightning:free",
  "recursive/flint-v1.0:free",
  "nvidia/nemotron-3.5-super-vl:free",
] as const;

export type OpenRouterFreeModel = (typeof OPENROUTER_FREE_MODELS)[number];

// Stable per question: the same question always picks the same model,
// different questions spread across the list. A plain hash, so it
// needs no server state (serverless functions do not share memory).
export function pickOpenRouterModel(question: string): OpenRouterFreeModel {
  let hash = 0;
  for (let i = 0; i < question.length; i++) {
    hash = (hash * 31 + question.charCodeAt(i)) >>> 0;
  }
  return OPENROUTER_FREE_MODELS[hash % OPENROUTER_FREE_MODELS.length];
}

// The other models, in list order after the pick, for the sequential
// fallback when the picked model fails.
export function openRouterFallbackOrder(first: OpenRouterFreeModel): OpenRouterFreeModel[] {
  const rest = OPENROUTER_FREE_MODELS.filter((m) => m !== first);
  const idx = OPENROUTER_FREE_MODELS.indexOf(first);
  return [...rest.slice(idx), ...rest.slice(0, idx)];
}

// Optional providers, activated only when their key is set in Vercel:
// - CEREBRAS_API_KEY: CORRECTION 2026-11-30, there is no permanent
//   Cerebras free tier any more. New accounts get a one-time $5
//   credit, a verified payment method is required, and it expires
//   in 30 days. An existing key may still work if it was created
//   before the change, but treat it as expiring, not permanent.
//   gpt-oss-120b is the model. Sign up at cloud.cerebras.ai.
// - OPENAI_API_KEY: OpenAI has no free API tier, so this needs a
//   paid key (a $5 credit buys gpt-4o-mini for a long time at this
//   volume). Only set it if you decide to pay for it.
// - GEMINI_API_KEY_2 to GEMINI_API_KEY_15: extra Gemini keys, each
//   from a DIFFERENT Google Cloud project. Quotas are per project,
//   so a second key in the same project adds nothing. The Gemini
//   caller tries the next key only when the previous one is
//   rate-limited (429).
// - GROQ_API_KEY: Groq, fallback only (never in the parallel race),
//   added 2026-11-30. No card. gpt-oss-120b, reported Nov 2026 at
//   30 RPM / 1,000 requests/day / 200K tokens/day per model, so at
//   about 3,500 tokens a question the token cap binds first, about
//   57 questions a day. Re-check console.groq.com/docs/rate-limits
//   before relying on it. Sign up at console.groq.com.
// - NVIDIA_NIM_API_KEY: NVIDIA NIM free endpoints (build.nvidia.com),
//   added 2026-11-30, fallback only (never in the parallel race).
//   No card, phone verification may be asked. OpenAI-compatible
//   at integrate.api.nvidia.com/v1, published ceiling up to 40
//   requests/minute, no per-token billing, no published daily cap.
//   Trial terms cover testing and evaluation only, not production,
//   and NVIDIA defines production as serving real end users, so
//   using it as the live chatbot backend is arguably against the
//   terms. That is why it only fires when Gemini, OpenRouter,
//   Cerebras and OpenAI have all failed, never on every question.
//   Models are retired with an end-of-life date, so a 404/410 is
//   skipped by the fallback, never fatal. The three IDs below
//   passed API tests on 2026-11-24 (third-party probe) and are
//   the ones to re-check first on build.nvidia.com.
export const CEREBRAS_URL = "https://api.cerebras.ai/v1/chat/completions";
export const CEREBRAS_MODEL = "gpt-oss-120b";
export const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
export const OPENAI_MODEL = "gpt-4o-mini";
export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const GROQ_MODEL = "openai/gpt-oss-120b";
export const NVIDIA_NIM_URL =
  "https://integrate.api.nvidia.com/v1/chat/completions";

export const NVIDIA_NIM_MODELS = [
  // DeepSeek Flash first: it is not a heavy reasoner, so it answers
  // inside the token cap instead of spending it all thinking.
  // Nemotron 3.5 Lightning last: tested 2026-11-30, it spent all
  // 500 test tokens on reasoning_content for a one-sentence greeting
  // and returned content null with finish_reason "length". With
  // Ask Scout's 400 / 1,500 token caps it would do the same and be
  // rejected by the quality gate, so it is only a last resort.
  "deepseek-ai/deepseek-v4.1-flash",
  "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/nemotron-3.5-lightning-30b-a3b",
] as const;

export type NvidiaNimModel = (typeof NVIDIA_NIM_MODELS)[number];

export function pickNvidiaModel(_question: string): NvidiaNimModel {
  // Always DeepSeek Flash first, not a hash pick: the Nemotron
  // models are heavy reasoners and would spend the token cap on
  // thinking before answering, so they only come in as fallbacks.
  return NVIDIA_NIM_MODELS[0];
}

export function nvidiaFallbackOrder(first: NvidiaNimModel): NvidiaNimModel[] {
  const rest = NVIDIA_NIM_MODELS.filter((m) => m !== first);
  const idx = NVIDIA_NIM_MODELS.indexOf(first);
  return [...rest.slice(idx), ...rest.slice(0, idx)];
}

export interface ProviderEnv {
  GEMINI_API_KEY?: string;
  GEMINI_API_KEY_2?: string;
  OPENROUTER_API_KEY?: string;
  CEREBRAS_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GROQ_API_KEY?: string;
  NVIDIA_NIM_API_KEY?: string;
}

export type ProviderName =
  | "gemini"
  | "openrouter"
  | "cerebras"
  | "openai"
  | "groq"
  | "nvidia";

// Which providers can race for this question, from the environment
// actually set. The deterministic path never needs any of them.
// Groq and NVIDIA are NOT in the race: they are fallback-only, tried
// one at a time after the race, only when every racer failed, so a
// token-capped provider (Groq) or a trial-terms provider (NVIDIA) is
// not spent on every question.
export function availableProviders(env: ProviderEnv): ProviderName[] {
  const out: ProviderName[] = [];
  if (env.GEMINI_API_KEY) out.push("gemini");
  if (env.OPENROUTER_API_KEY) out.push("openrouter");
  if (env.CEREBRAS_API_KEY) out.push("cerebras");
  if (env.OPENAI_API_KEY) out.push("openai");
  return out;
}

// Fallback-only providers, in the order to try them after the race
// fails: Groq first, then NVIDIA.
export function fallbackProviders(env: ProviderEnv): ProviderName[] {
  const out: ProviderName[] = [];
  if (env.GROQ_API_KEY) out.push("groq");
  if (env.NVIDIA_NIM_API_KEY) out.push("nvidia");
  return out;
}
