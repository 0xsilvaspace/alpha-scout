/**
 * The Scout: a broad web search, run daily after the Harvester.
 *
 * Fixed sources only find what they publish. The Scout asks Google
 * Search (through Gemini's search grounding, on the same Gemini key) a
 * few rotating questions each day, e.g. "grants for African startups
 * with applications open now". Search answers are never trusted as
 * listings. Only the result LINKS are used:
 *
 *   1. resolve each result link to the real page;
 *   2. skip social sites, pages already listed, and pages already read
 *      with the same content;
 *   3. fetch the page politely (robots.txt respected) and run the normal
 *      Extractor + decide() on it, exactly like a source page, so every
 *      rule applies: open, free, evidence that Nigerians can apply,
 *      international-only scholarships, official link only from the page.
 *
 * Everything it adds starts "pending" and goes through the Verifier.
 */
import fs from "node:fs";
import path from "node:path";
import { requireEnv, todayLagos, USER_AGENT } from "./config";
import { db, finishRun, selectAll, startRun, type OpportunityRow, type SourceRow } from "./db";
import {
  AiBudgetExhausted,
  aiCallsUsed,
  callGeminiSearch,
  extract,
  SearchUnavailable,
  setAiBudget,
} from "./extract";
import { politeFetch, sha256 } from "./http";
import { decide, fingerprint, normalizeUrl, sameProgramme } from "./normalize";
import { extractAllLinks, htmlToText, mainHtml } from "./parse";

function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
/** Searches per day (rotating through scout-queries.json). */
export const QUERIES_PER_RUN = int("SCOUT_QUERIES_PER_RUN", 4);
/** Result pages read per search. */
export const PAGES_PER_QUERY = int("SCOUT_PAGES_PER_QUERY", 6);
/** Listings kept from any one page (list articles can name dozens). */
export const MAX_PER_PAGE = int("SCOUT_MAX_PER_PAGE", 5);
export const MAX_SCOUT_AI_CALLS = int("SCOUT_MAX_AI_CALLS", 30);

const SKIP_HOSTS =
  /(^|\.)(linkedin|facebook|instagram|x|twitter|tiktok|youtube|reddit|pinterest|t|telegram|whatsapp|medium|quora|wikipedia)\.(com|org|me)$|(^|\.)(google|bing|duckduckgo)\.[a-z.]+$/i;

/** Today's queries: a different slice each day, so all are covered every few days. */
export function todaysQueries(all: string[], today: string, n = QUERIES_PER_RUN): string[] {
  if (!all.length) return [];
  const day = Math.floor(new Date(today).getTime() / 86_400_000);
  const start = (day * n) % all.length;
  return Array.from({ length: Math.min(n, all.length) }, (_, i) => all[(start + i) % all.length]);
}

export function searchPrompt(query: string, today: string): string {
  return `Today is ${today}. Search the web for: ${query}.
List up to 8 specific, currently open opportunities (closing date today or later, or rolling) that people or organisations in Nigeria can apply for. Prefer the organiser's or funder's own page over news or blog posts. For each, give one line: the name, then the URL of its official page.`;
}

/** URLs written in the answer text, plus the grounding sources. */
export function candidateLinks(text: string, sources: { uri: string }[]): string[] {
  const fromText = [...text.matchAll(/https?:\/\/[^\s)\]>"']+/g)].map((m) => m[0].replace(/[.,;]+$/, ""));
  return [...new Set([...fromText, ...sources.map((s) => s.uri)])];
}

/** Grounding links are redirects; read where they point without visiting the target. */
async function resolve(url: string): Promise<string | null> {
  if (!/grounding-api-redirect|vertexaisearch/.test(url)) return url;
  try {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    return res.headers.get("location");
  } catch {
    return null;
  }
}

export function skipHost(url: string): boolean {
  try {
    return SKIP_HOSTS.test(new URL(url).hostname.replace(/^www\./, ""));
  } catch {
    return true;
  }
}

interface Stats {
  queries: string[];
  searches: number;
  candidates: number;
  skippedKnown: number;
  pagesRead: number;
  added: { id: number; title: string; track: string; status: string }[];
  merged: number;
  rejected: number;
  aiCalls: number;
  aiBudgetHit: boolean;
  searchUnavailable?: string;
}

async function main() {
  requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_PIPELINE_KEY");
  setAiBudget(MAX_SCOUT_AI_CALLS);
  const runId = await startRun("scout");
  const today = todayLagos();
  const stats: Stats = {
    queries: [], searches: 0, candidates: 0, skippedKnown: 0, pagesRead: 0,
    added: [], merged: 0, rejected: 0, aiCalls: 0, aiBudgetHit: false,
  };

  const { data: src } = await db().from("sources").select("*").eq("kind", "search").eq("status", "active").limit(1);
  const source = (src?.[0] ?? null) as SourceRow | null;
  if (!source) {
    console.log("No active search source; Scout skipped.");
    await finishRun(runId, true, stats, "no active search source");
    return;
  }

  // Dedupe index, same as the Harvester's.
  const rows = await selectAll<Pick<OpportunityRow, "id" | "title" | "source_url" | "lead_url">>(
    "opportunities",
    "id,title,source_url,lead_url",
  );
  const byUrl = new Map<string, number>();
  const byFp = new Map<string, number>();
  for (const r of rows) {
    byUrl.set(normalizeUrl(r.source_url), r.id);
    if (r.lead_url) byUrl.set(normalizeUrl(r.lead_url), r.id);
    const fp = fingerprint(r.title);
    if (fp) byFp.set(fp, r.id);
  }
  const seenItems = new Map(
    (await selectAll<{ item_key: string; content_hash: string }>("source_items", "id,item_key,content_hash", (q) =>
      q.eq("source_id", source.id),
    )).map((r) => [r.item_key, r.content_hash]),
  );

  const all = JSON.parse(fs.readFileSync(path.join(__dirname, "scout-queries.json"), "utf8")) as string[];
  stats.queries = todaysQueries(all, today);

  try {
    for (const query of stats.queries) {
      const result = await callGeminiSearch(searchPrompt(query, today));
      stats.searches++;
      const links: string[] = [];
      for (const raw of candidateLinks(result.text, result.sources)) {
        const url = await resolve(raw);
        if (!url || skipHost(url)) continue;
        if (byUrl.has(normalizeUrl(url))) {
          stats.skippedKnown++;
          continue;
        }
        links.push(url);
        if (links.length >= PAGES_PER_QUERY) break;
      }
      stats.candidates += links.length;

      for (const url of links) {
        let page;
        try {
          page = await politeFetch(url);
        } catch {
          continue; // blocked, robots.txt, 404: just move on
        }
        const main = mainHtml(page.body);
        const text = htmlToText(main).slice(0, 15000);
        if (text.length < 200) continue;
        const hash = sha256(text);
        if (seenItems.get(normalizeUrl(page.finalUrl)) === hash) {
          stats.skippedKnown++;
          continue;
        }
        const pageLinks = extractAllLinks(main, page.finalUrl);
        stats.pagesRead++;
        const found = await extract(
          [{ ref: "page", title: "", url: page.finalUrl, published: null, text, links: pageLinks }],
          "page",
        );
        let kept = 0;
        for (const ex of found) {
          if (kept >= MAX_PER_PAGE) break;
          const d = decide(ex, {
            itemUrl: page.finalUrl,
            allowedLinks: [...pageLinks, page.finalUrl],
            sourceRole: "lead",
            sourceName: "a web search",
            sourceId: source.id,
            today,
          });
          if (!d.keep || !d.row) {
            stats.rejected++;
            continue;
          }
          const row = d.row;
          let dupe = byUrl.get(normalizeUrl(row.source_url)) ?? byFp.get(row.fingerprint);
          if (dupe === undefined) for (const [fp, id] of byFp) if (sameProgramme(fp, row.fingerprint)) { dupe = id; break; }
          if (dupe !== undefined) {
            stats.merged++;
            await db().from("opportunities").update({ last_seen_at: new Date().toISOString() }).eq("id", dupe);
            continue;
          }
          const { data, error } = await db().from("opportunities").insert(row).select("id").single();
          if (error) throw new Error(`insert: ${error.message}`);
          byUrl.set(normalizeUrl(row.source_url), data.id);
          byFp.set(row.fingerprint, data.id);
          stats.added.push({ id: data.id, title: row.title, track: row.track, status: row.status });
          kept++;
        }
        await db().from("source_items").upsert(
          {
            source_id: source.id,
            item_key: normalizeUrl(page.finalUrl),
            content_hash: hash,
            title: (found[0]?.title ?? url).slice(0, 300),
            outcome: kept ? "opportunity" : "irrelevant",
            outcome_reason: `${kept} kept from web search: ${query}`.slice(0, 300),
            last_seen_at: new Date().toISOString(),
          },
          { onConflict: "source_id,item_key" },
        );
      }
    }
  } catch (e) {
    if (e instanceof AiBudgetExhausted) stats.aiBudgetHit = true;
    else if (e instanceof SearchUnavailable) stats.searchUnavailable = e.message;
    else throw e;
  }

  stats.aiCalls = aiCallsUsed();
  await db()
    .from("sources")
    .update({
      last_checked_at: new Date().toISOString(),
      last_success_at: stats.searches ? new Date().toISOString() : undefined,
      opportunities_found: (source.opportunities_found ?? 0) + stats.added.length,
      last_error: stats.searchUnavailable ?? null,
    })
    .eq("id", source.id);
  await finishRun(runId, true, stats);
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync("pipeline-output/scout-stats.json", JSON.stringify(stats, null, 2));
  console.log(JSON.stringify({ ...stats, added: stats.added.length }, null, 2));
}

if (process.argv[1]?.endsWith("scout.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
