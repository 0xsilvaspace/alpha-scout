import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { MODE, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from "./config";

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (!client && process.env.PIPELINE_FAKE_DB) {
    // End-to-end tests only (pipeline/test/fake-db.ts).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    client = require("./test/fake-db").createFakeClient(process.env.PIPELINE_FAKE_DB) as SupabaseClient;
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export interface SourceRow {
  id: number;
  name: string;
  url: string;
  kind: "rss" | "html" | "devpost" | "watch" | "search" | "grantsgov" | "eufunding" | "calendar" | "tips";
  cite_allowed: boolean;
  role: "official" | "lead";
  status: "candidate" | "active" | "paused" | "retired";
  track_hint: string | null;
  etag: string | null;
  last_modified: string | null;
  content_hash: string | null;
  last_checked_at: string | null;
  successful_runs: number;
  consecutive_failures: number;
  empty_runs: number;
  items_seen: number;
  opportunities_found: number;
}

export interface OpportunityRow {
  id: number;
  title: string;
  track: string;
  estimated_value: string;
  value_usd: number | null;
  eligibility: string;
  cost_type: "truly-free" | "free-tier" | "free-trial-card";
  expires_on: string | null;
  source_url: string;
  requirements: string;
  action_steps: string;
  verification: "verified" | "pending";
  risk_note: string;
  status: "active" | "quarantined" | "removed";
  status_reason: string | null;
  pinned: boolean;
  fingerprint: string;
  origin: "muse" | "pipeline";
  source_id: number | null;
  lead_url: string | null;
  pinned_value_usd?: number | null;
  /** Internships only (see Deal.placement / Deal.industry). */
  placement?: "nigeria" | "international" | "remote" | null;
  industry?: "oil-gas" | "engineering" | "ai-tech" | "banking-finance" | "other" | null;
  /** When the posting was published (YYYY-MM-DD), if known. */
  posted_on?: string | null;
  first_seen_at?: string;
  last_checked_at?: string | null;
  last_verified_at?: string | null;
}

/** Supabase returns at most 1000 rows per call; read everything in pages. */
export async function selectAll<T>(
  table: string,
  columns = "*",
  filter?: (q: any) => any,
): Promise<T[]> {
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    let q = db().from(table).select(columns).order("id").range(from, from + page - 1);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < page) break;
  }
  return out;
}

export async function startRun(stage: string): Promise<number> {
  const { data, error } = await db()
    .from("pipeline_runs")
    .insert({ stage, mode: MODE })
    .select("id")
    .single();
  if (error) throw new Error(`pipeline_runs: ${error.message}`);
  return data.id as number;
}

export async function finishRun(id: number, ok: boolean, stats: object, notes?: string) {
  await db()
    .from("pipeline_runs")
    .update({ finished_at: new Date().toISOString(), ok, stats, notes: notes ?? null })
    .eq("id", id);
}
