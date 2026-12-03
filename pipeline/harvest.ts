/**
 * The Harvester. Run daily by .github/workflows/pipeline.yml.
 *
 *   1. Read every active or candidate source (paused ones only on Mondays).
 *   2. Skip anything unchanged: 304 responses, same page hash, posts
 *      already seen with the same content.
 *   3. Drop obvious non-matches by code (other countries, listicles,
 *      old posts) before any AI call.
 *   4. Send what is left to the Extractor in batches, then let
 *      normalize.decide() accept, hold back or reject each result.
 *   5. Merge duplicates by fingerprint or URL instead of adding twice.
 *   6. Update each source's health; promote, pause or retire sources.
 */
import {
  AI_BATCH_SIZE,
  FAILURES_BEFORE_PAUSE,
  MAX_ITEMS_PER_SOURCE,
  MAX_ITEM_AGE_DAYS,
  RUNS_BEFORE_PROMOTION,
  requireEnv,
  todayLagos,
} from "./config";
import { db, finishRun, selectAll, startRun, type OpportunityRow, type SourceRow } from "./db";
import { AiBudgetExhausted, AiUnavailable, aiCallsUsed, extract, type ExtractInput } from "./extract";
import { politeFetch, sha256 } from "./http";
import { decide, fingerprint, normalizeUrl, prefilter, sameProgramme } from "./normalize";
import { extractAllLinks, htmlToText, mainHtml, parseFeed, type RawItem } from "./parse";
import { fetchDevpost, mapDevpost } from "./adapters/devpost";
import { detailUrl, fetchGrantsGovText, keywordFromUrl, searchGrantsGov } from "./adapters/grantsgov";
import { searchEuCalls, textFromUrl } from "./adapters/eufunding";

requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_PIPELINE_KEY");

interface Stats {
  sourcesChecked: number;
  sourcesUnchanged: number;
  sourcesFailed: { name: string; error: string }[];
  sourcesPromoted: string[];
  sourcesPaused: string[];
  itemsSeen: number;
  itemsUnchanged: number;
  itemsPrefiltered: number;
  sentToAi: number;
  added: { id: number; title: string; track: string; status: string }[];
  merged: number;
  rejected: number;
  watchChanged: string[];
  aiCalls: number;
  aiErrors: number;
  aiBudgetHit: boolean;
}

const stats: Stats = {
  sourcesChecked: 0, sourcesUnchanged: 0, sourcesFailed: [], sourcesPromoted: [], sourcesPaused: [],
  itemsSeen: 0, itemsUnchanged: 0, itemsPrefiltered: 0, sentToAi: 0, added: [], merged: 0,
  rejected: 0, watchChanged: [], aiCalls: 0, aiErrors: 0, aiBudgetHit: false,
};

const today = todayLagos();

// In-memory dedupe index, loaded once.
// Lead URLs are kept apart from listing URLs: one board page or roundup
// post (the lead) can carry many different listings, so two listings that
// share a lead are NOT the same listing. A lead only ever matches a
// listing's own link.
const byFingerprint = new Map<string, number>();
const byUrl = new Map<string, number>(); // listing links (source_url)
const byLead = new Map<string, number>(); // lead pages (lead_url)
const sourcePages = new Set<string>(); // board/feed pages we harvest: never a listing link

async function loadIndex() {
  const rows = await selectAll<Pick<OpportunityRow, "id" | "title" | "source_url" | "lead_url">>(
    "opportunities",
    "id,title,source_url,lead_url",
  );
  for (const r of rows) {
    // Recomputed from the title, so rows added by SQL or by hand dedupe
    // exactly like rows added by the pipeline.
    const fp = fingerprint(r.title);
    if (fp) byFingerprint.set(fp, r.id);
    byUrl.set(normalizeUrl(r.source_url), r.id);
    if (r.lead_url) byLead.set(normalizeUrl(r.lead_url), r.id);
  }
}

function findDuplicate(row: Omit<OpportunityRow, "id">): number | undefined {
  const link = normalizeUrl(row.source_url);
  const lead = row.lead_url ? normalizeUrl(row.lead_url) : null;
  const exact =
    byFingerprint.get(row.fingerprint) ??
    (sourcePages.has(link) ? undefined : (byUrl.get(link) ?? byLead.get(link))) ??
    (lead && !sourcePages.has(lead) ? byUrl.get(lead) : undefined);
  if (exact !== undefined) return exact;
  for (const [fp, id] of byFingerprint) if (sameProgramme(fp, row.fingerprint)) return id;
  return undefined;
}

/** Insert a new listing, or refresh the one we already have. */
async function save(row: Omit<OpportunityRow, "id">): Promise<{ id: number; isNew: boolean }> {
  const dupe = findDuplicate(row);
  if (dupe !== undefined) {
    // Fill gaps only; never overwrite a listing that was checked by hand.
    const { data: existing } = await db().from("opportunities").select("*").eq("id", dupe).single();
    const patch: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
    if (existing && !existing.expires_on && row.expires_on) patch.expires_on = row.expires_on;
    // Posted again (a newer post date) counts as re-confirmed for the 30-day rule.
    if (existing && row.posted_on && (!existing.posted_on || row.posted_on > String(existing.posted_on))) patch.posted_on = row.posted_on;
    if (existing && existing.verification !== "verified" && existing.origin === "pipeline") {
      if (row.status === "active" && existing.status === "quarantined") {
        patch.status = "active";
        patch.status_reason = null;
        patch.status_changed_at = new Date().toISOString();
      }
    }
    await db().from("opportunities").update(patch).eq("id", dupe);
    stats.merged++;
    return { id: dupe, isNew: false };
  }
  const { data, error } = await db().from("opportunities").insert(row).select("id").single();
  if (error) throw new Error(`insert: ${error.message}`);
  const id = data.id as number;
  byFingerprint.set(row.fingerprint, id);
  byUrl.set(normalizeUrl(row.source_url), id);
  if (row.lead_url) byLead.set(normalizeUrl(row.lead_url), id);
  stats.added.push({ id, title: row.title, track: row.track, status: row.status });
  return { id, isNew: true };
}

async function recordItem(
  source: SourceRow,
  key: string,
  hash: string,
  title: string,
  outcome: string,
  reason: string | null,
  opportunityId: number | null,
) {
  await db()
    .from("source_items")
    .upsert(
      {
        source_id: source.id,
        item_key: key,
        content_hash: hash,
        title: title.slice(0, 300),
        outcome,
        outcome_reason: reason,
        opportunity_id: opportunityId,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "source_id,item_key" },
    );
}

/* ---------------- per-kind handlers ---------------- */

let feedCapped = false;

/** Returns how many opportunities this source produced this run. */
async function harvestRss(source: SourceRow, body: string): Promise<number> {
  const items = parseFeed(body).slice(0, 60);
  if (items.length === 0) throw new Error("feed had no items");
  // Read this source's known posts in pages (a long .in() list of URLs
  // could overflow the request URL).
  const seenRows = await selectAll<{ item_key: string; content_hash: string }>(
    "source_items",
    "id,item_key,content_hash",
    (q) => q.eq("source_id", source.id),
  );
  const seen = new Map(seenRows.map((r) => [r.item_key, r.content_hash]));

  const fresh: (RawItem & { hash: string })[] = [];
  for (const it of items) {
    stats.itemsSeen++;
    const hash = sha256(`${it.title}\n${it.text}`);
    if (seen.get(it.key) === hash) {
      stats.itemsUnchanged++;
      continue;
    }
    const skip = prefilter(it.title, it.published, MAX_ITEM_AGE_DAYS);
    if (skip) {
      stats.itemsPrefiltered++;
      await recordItem(source, it.key, hash, it.title, "skipped", skip, null);
      continue;
    }
    fresh.push({ ...it, hash });
    if (fresh.length >= MAX_ITEMS_PER_SOURCE) {
      // More posts are waiting: don't store the ETag, so the next run
      // reads the feed again instead of getting a 304.
      feedCapped = true;
      break;
    }
  }

  let produced = 0;
  for (let i = 0; i < fresh.length; i += AI_BATCH_SIZE) {
    const batch = fresh.slice(i, i + AI_BATCH_SIZE);
    const inputs: ExtractInput[] = batch.map((it, j) => ({
      ref: `p${j}`,
      title: it.title,
      url: it.url,
      published: it.published,
      text: it.text.slice(0, 3500),
      links: it.links,
    }));
    stats.sentToAi += batch.length;
    const results = await extract(inputs, "posts");
    for (let j = 0; j < batch.length; j++) {
      const it = batch[j];
      const ex = results.find((r) => r.ref === `p${j}`);
      if (!ex) {
        await recordItem(source, it.key, it.hash, it.title, "error", "no AI result", null);
        continue;
      }
      const d = decide(ex, {
        itemUrl: it.url,
        allowedLinks: it.links,
        sourceRole: source.role,
        sourceName: source.name,
        sourceId: source.id,
        today,
        citeAllowed: source.cite_allowed !== false,
        internshipsOnly: source.track_hint === "internships",
      });
      if (!d.keep || !d.row) {
        stats.rejected++;
        await recordItem(source, it.key, it.hash, it.title, ex.relevant ? "rejected" : "irrelevant", d.reason, null);
        continue;
      }
      const saved = await save(d.row);
      produced++;
      await recordItem(source, it.key, it.hash, it.title, saved.isNew ? "opportunity" : "duplicate", d.reason, saved.id);
    }
  }
  return produced;
}

/** Watched pages: report when they change, never extract (no AI). */
async function harvestWatch(source: SourceRow, body: string): Promise<number | "unchanged"> {
  const hash = sha256(htmlToText(mainHtml(body)));
  if (hash === source.content_hash) return "unchanged";
  if (source.content_hash) stats.watchChanged.push(source.name);
  await db().from("sources").update({ content_hash: hash }).eq("id", source.id);
  return "unchanged"; // counts as a good run; nothing is extracted
}

const SKIP_VENDOR_HOSTS = /(facebook|twitter|x|linkedin|instagram|youtube|whatsapp|telegram|t|pinterest|reddit|tiktok|google|googletagmanager|gstatic|cloudflare|jsdelivr|unpkg)\.(com|me|org|net)$/i;
let follows = 0;

/**
 * Discovery-only sources link each item to their own details page. Open
 * that page once and take the vendor's link: the external host linked
 * most often, ignoring social and CDN hosts. Up to 20 pages per run.
 */
async function followToVendor(detailUrl: string, sourceHost: string): Promise<string | null> {
  if (follows >= 20) return null;
  follows++;
  try {
    const res = await politeFetch(detailUrl);
    if (res.notModified) return null;
    const links = extractAllLinks(mainHtml(res.body), res.finalUrl).filter((l) => {
      const h = new URL(l).hostname.replace(/^www\./, "");
      return h !== sourceHost && !SKIP_VENDOR_HOSTS.test(h);
    });
    const counts = new Map<string, { n: number; url: string }>();
    for (const l of links) {
      const h = new URL(l).hostname;
      const c = counts.get(h);
      counts.set(h, { n: (c?.n ?? 0) + 1, url: c?.url ?? l });
    }
    const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
    return best?.url ?? null;
  } catch {
    return null;
  }
}

async function harvestHtml(source: SourceRow, body: string, finalUrl: string): Promise<number | "unchanged"> {
  const main = mainHtml(body);
  const text = htmlToText(main).slice(0, 15000);
  const hash = sha256(text);
  if (hash === source.content_hash) return "unchanged";
  stats.itemsSeen++;
  stats.sentToAi++;
  const links = extractAllLinks(main, finalUrl);
  const results = await extract(
    [{ ref: "page", title: source.name, url: finalUrl, published: null, text, links }],
    "page",
  );
  let produced = 0;
  sourcePages.add(normalizeUrl(finalUrl)); // after redirects
  const sourceHost = new URL(finalUrl).hostname.replace(/^www\./, "");
  for (const ex of results) {
    const allowedLinks = [...links, finalUrl];
    if (source.cite_allowed === false && ex.relevant && ex.officialUrl) {
      let internal = false;
      try {
        internal = new URL(ex.officialUrl).hostname.replace(/^www\./, "") === sourceHost;
      } catch {}
      if (internal) {
        const vendor = await followToVendor(ex.officialUrl, sourceHost);
        ex.officialUrl = vendor ?? "";
        if (vendor) allowedLinks.push(vendor);
      }
    }
    const d = decide(ex, {
      itemUrl: finalUrl,
      allowedLinks,
      sourceRole: source.role,
      sourceName: source.name,
      sourceId: source.id,
      today,
      citeAllowed: source.cite_allowed !== false,
      internshipsOnly: source.track_hint === "internships",
    });
    if (!d.keep || !d.row) {
      stats.rejected++;
      continue;
    }
    await save(d.row);
    produced++;
  }
  await db().from("sources").update({ content_hash: hash }).eq("id", source.id);
  await recordItem(source, finalUrl, hash, source.name, produced ? "opportunity" : "irrelevant", `${produced} found`, null);
  return produced;
}

async function harvestDevpost(source: SourceRow): Promise<number> {
  const list = await fetchDevpost(source.url);
  let produced = 0;
  for (const h of list) {
    stats.itemsSeen++;
    const row = mapDevpost(h, source.id, today);
    if (!row) continue;
    await save(row);
    produced++;
  }
  return produced;
}

/** Grants.gov: new notices only, details read by the Extractor (max 10 per run). */
async function harvestGrantsGov(source: SourceRow): Promise<number> {
  const hits = await searchGrantsGov(keywordFromUrl(source.url));
  const seen = new Set(
    (await selectAll<{ item_key: string }>("source_items", "id,item_key", (q) => q.eq("source_id", source.id))).map(
      (r) => r.item_key,
    ),
  );
  let produced = 0;
  let read = 0;
  for (const h of hits) {
    stats.itemsSeen++;
    const url = detailUrl(h.id);
    if (seen.has(url)) {
      stats.itemsUnchanged++;
      continue;
    }
    if (read >= 10) break;
    read++;
    const text = await fetchGrantsGovText(h.id);
    const hash = sha256(text);
    stats.sentToAi++;
    const [ex] = await extract(
      [{ ref: "p0", title: h.title, url, published: null, text: `${h.agencyName ?? ""}\nCloses: ${h.closeDate ?? "not stated"}\n${text}`, links: [url] }],
      "posts",
    );
    if (!ex) {
      await recordItem(source, url, hash, h.title, "error", "no AI result", null);
      continue;
    }
    const d = decide(ex, { itemUrl: url, allowedLinks: [url], sourceRole: "official", sourceName: source.name, sourceId: source.id, today });
    if (!d.keep || !d.row) {
      stats.rejected++;
      await recordItem(source, url, hash, h.title, ex.relevant ? "rejected" : "irrelevant", d.reason, null);
      continue;
    }
    const saved = await save(d.row);
    produced++;
    await recordItem(source, url, hash, h.title, saved.isNew ? "opportunity" : "duplicate", d.reason, saved.id);
  }
  return produced;
}

/** EU Funding & Tenders: new open/forthcoming calls, read by the Extractor in batches (max 15 per run). */
async function harvestEuFunding(source: SourceRow): Promise<number> {
  const calls = await searchEuCalls(textFromUrl(source.url));
  const seen = new Map(
    (await selectAll<{ item_key: string; content_hash: string }>("source_items", "id,item_key,content_hash", (q) =>
      q.eq("source_id", source.id),
    )).map((r) => [r.item_key, r.content_hash]),
  );
  const fresh = [];
  for (const c of calls) {
    stats.itemsSeen++;
    const hash = sha256(c.text);
    if (seen.get(c.url) === hash) {
      stats.itemsUnchanged++;
      continue;
    }
    if (c.deadline && c.deadline < today) continue;
    fresh.push({ ...c, hash });
    if (fresh.length >= 15) break;
  }
  let produced = 0;
  for (let i = 0; i < fresh.length; i += AI_BATCH_SIZE) {
    const batch = fresh.slice(i, i + AI_BATCH_SIZE);
    stats.sentToAi += batch.length;
    const results = await extract(
      batch.map((c, j) => ({ ref: `p${j}`, title: c.title, url: c.url, published: null, text: c.text, links: [c.url] })),
      "posts",
    );
    for (let j = 0; j < batch.length; j++) {
      const c = batch[j];
      const ex = results.find((r) => r.ref === `p${j}`);
      if (!ex) {
        await recordItem(source, c.url, c.hash, c.title, "error", "no AI result", null);
        continue;
      }
      const d = decide(ex, { itemUrl: c.url, allowedLinks: [c.url], sourceRole: "official", sourceName: source.name, sourceId: source.id, today });
      if (!d.keep || !d.row) {
        stats.rejected++;
        await recordItem(source, c.url, c.hash, c.title, ex.relevant ? "rejected" : "irrelevant", d.reason, null);
        continue;
      }
      const saved = await save(d.row);
      produced++;
      await recordItem(source, c.url, c.hash, c.title, saved.isNew ? "opportunity" : "duplicate", d.reason, saved.id);
    }
  }
  return produced;
}

/* ---------------- main ---------------- */

async function harvestSource(source: SourceRow) {
  stats.sourcesChecked++;
  const now = new Date().toISOString();
  try {
    let produced: number | "unchanged";
    let etag: string | null = source.etag;
    let lastModified: string | null = source.last_modified;
    if (source.kind === "devpost") {
      produced = await harvestDevpost(source);
    } else if (source.kind === "grantsgov") {
      produced = await harvestGrantsGov(source);
    } else if (source.kind === "eufunding") {
      produced = await harvestEuFunding(source);
    } else {
      const res = await politeFetch(source.url, {
        etag: source.etag,
        lastModified: source.last_modified,
        accept: source.kind === "rss" ? "application/rss+xml,application/atom+xml,application/xml,text/xml" : undefined,
      });
      etag = res.etag;
      lastModified = res.lastModified;
      feedCapped = false;
      if (res.notModified) produced = "unchanged";
      else if (source.kind === "rss") produced = await harvestRss(source, res.body);
      else if (source.kind === "watch") produced = await harvestWatch(source, res.body);
      else produced = await harvestHtml(source, res.body, res.finalUrl);
      if (feedCapped) {
        etag = null;
        lastModified = null;
      }
    }
    if (produced === "unchanged") stats.sourcesUnchanged++;
    const found = produced === "unchanged" ? 0 : produced;
    const successfulRuns = source.successful_runs + (produced === "unchanged" || found > 0 ? 1 : 0);
    const totalFound = source.opportunities_found + found;
    const patch: Record<string, unknown> = {
      etag,
      last_modified: lastModified,
      last_checked_at: now,
      last_success_at: now,
      consecutive_failures: 0,
      last_error: null,
      successful_runs: successfulRuns,
      opportunities_found: totalFound,
    };
    if (source.status === "paused") patch.status = "active";
    if (source.status === "candidate" && successfulRuns >= RUNS_BEFORE_PROMOTION && totalFound > 0) {
      patch.status = "active";
      stats.sourcesPromoted.push(source.name);
    }
    // A candidate that keeps changing but never yields anything is
    // costing AI calls for nothing: retire it.
    if (source.status === "candidate" && produced !== "unchanged" && found === 0) {
      patch.empty_runs = source.empty_runs + 1;
      if (source.empty_runs + 1 >= 5 && totalFound === 0) patch.status = "retired";
    }
    await db().from("sources").update(patch).eq("id", source.id);
  } catch (e) {
    if (e instanceof AiBudgetExhausted) throw e;
    if (e instanceof AiUnavailable) {
      // Gemini was down, not the source: no failure strike, no ETag saved,
      // so the same content is read again next run.
      stats.aiErrors++;
      await db().from("sources").update({ last_checked_at: now, last_error: `AI unavailable: ${(e as Error).message.slice(0, 120)}` }).eq("id", source.id);
      return;
    }
    const msg = (e as Error).message.slice(0, 300);
    stats.sourcesFailed.push({ name: source.name, error: msg });
    const failures = source.consecutive_failures + 1;
    const patch: Record<string, unknown> = {
      last_checked_at: now,
      consecutive_failures: failures,
      last_error: msg,
    };
    if (failures >= FAILURES_BEFORE_PAUSE) {
      if (source.status === "candidate") patch.status = "retired";
      else if (source.status === "active") {
        patch.status = "paused";
        stats.sourcesPaused.push(source.name);
      } else if (source.status === "paused" && failures >= FAILURES_BEFORE_PAUSE + 4) {
        patch.status = "retired";
      }
    }
    await db().from("sources").update(patch).eq("id", source.id);
  }
}

async function main() {
  const runId = await startRun("harvest");
  await loadIndex();
  const isMonday = new Date().getUTCDay() === 1;
  const allSources = await selectAll<SourceRow>("sources");
  for (const s of allSources) sourcePages.add(normalizeUrl(s.url));
  const sources = allSources.filter(
    (s) =>
      s.kind !== "search" && // the Scout runs web search separately
      (s.status === "active" || s.status === "candidate" || (s.status === "paused" && isMonday)),
  );
  // Official sources first: they matter most if the AI budget runs out.
  sources.sort((a, b) => (a.role === b.role ? a.id - b.id : a.role === "official" ? -1 : 1));

  let ok = true;
  for (const s of sources) {
    try {
      await harvestSource(s);
    } catch (e) {
      if (e instanceof AiBudgetExhausted) {
        stats.aiBudgetHit = true;
        console.warn(`AI budget reached after ${aiCallsUsed()} calls; remaining sources wait for the next run.`);
        break;
      }
      ok = false;
      console.error(`${s.name}: ${(e as Error).message}`);
    }
  }
  stats.aiCalls = aiCallsUsed();
  await finishRun(runId, ok, stats);
  console.log(JSON.stringify({ harvest: { ...stats, added: stats.added.length } }, null, 2));
  // The Guardian reads this for the daily report.
  const fs = await import("node:fs");
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync("pipeline-output/harvest-stats.json", JSON.stringify(stats, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
