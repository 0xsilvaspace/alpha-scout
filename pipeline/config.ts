/**
 * Alpha Scout pipeline: settings, read from the environment.
 *
 * Secrets (set in GitHub, repo Settings -> Secrets and variables -> Actions):
 *   SUPABASE_URL                the project URL (same as NEXT_PUBLIC_SUPABASE_URL)
 *   SUPABASE_SERVICE_ROLE_KEY   service role key; never put this in Vercel or the site
 *   GEMINI_PIPELINE_KEY         a Gemini key used only by the pipeline
 *   TELEGRAM_BOT_TOKEN          optional, for the daily digest
 *   TELEGRAM_CHAT_ID            optional, for the daily digest
 *
 * Variables (same page, "Variables" tab):
 *   PIPELINE_MODE               "shadow" (default) or "live"
 */

function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const MODE: "shadow" | "live" =
  process.env.PIPELINE_MODE === "live" ? "live" : "shadow";

export const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
export const GEMINI_KEY = process.env.GEMINI_PIPELINE_KEY ?? "";

/** Same models the site's chatbot uses, tried in order. */
export const GEMINI_MODELS = (process.env.GEMINI_MODELS ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

/** Hard ceiling on AI calls per run, so a bad day can't burn the free quota. */
export const MAX_AI_CALLS = int("PIPELINE_MAX_AI_CALLS", 120);
/** Gap between AI calls. Free Gemini tiers allow about 15 a minute. */
export const AI_CALL_GAP_MS = int("PIPELINE_AI_GAP_MS", 4500);
/** Posts sent to the AI in one call (RSS sources). */
export const AI_BATCH_SIZE = int("PIPELINE_AI_BATCH", 5);
/** New posts read per source per run. */
export const MAX_ITEMS_PER_SOURCE = int("PIPELINE_MAX_ITEMS_PER_SOURCE", 25);
/** Posts older than this are ignored. */
export const MAX_ITEM_AGE_DAYS = int("PIPELINE_MAX_ITEM_AGE_DAYS", 45);

/** Guardian: how many unexplained removals are allowed before it holds them. */
export const MAX_SILENT_REMOVALS = int("GUARDIAN_MAX_SILENT_REMOVALS", 5);
/** Guardian: refuse to publish if the feed shrinks below this share of the last one. */
export const MIN_FEED_RATIO = Number(process.env.GUARDIAN_MIN_FEED_RATIO ?? "0.7");

/** A source is paused after this many failures in a row. */
export const FAILURES_BEFORE_PAUSE = 3;
/** A candidate becomes active after this many good runs that found something. */
export const RUNS_BEFORE_PROMOTION = 3;

export const USER_AGENT =
  "AlphaScoutBot/1.0 (+https://alpha-scout-vercel.vercel.app; free opportunities directory)";

/** Today's date in Lagos, as YYYY-MM-DD. */
export function todayLagos(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
}

export function requireEnv(...names: string[]): void {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) {
    console.error(`Missing required environment variables: ${missing.join(", ")}`);
    process.exit(1);
  }
}
