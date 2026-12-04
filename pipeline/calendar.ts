/**
 * The deadline calendar (ideas 1 and 6, agreed 2026-12-03).
 *
 * Most scholarships, fellowships, grants and programmes come round every
 * year on the organiser's own page. Instead of hoping a blog or a search
 * turns them up again, the calendar remembers each programme's official
 * page and checks it when its next cycle is due:
 *
 *   1. Sync: every listing with a deadline on an organiser's page (from
 *      the live feed or the pipeline) becomes a calendar entry.
 *      "waiting" while its current cycle is open; when the deadline
 *      passes it turns "watching", so an expiring listing becomes a
 *      watch for its next cycle instead of disappearing.
 *   2. Check: each night, the watching entries that are due (closest
 *      expected deadline first) are fetched. A page that changed is read
 *      by the Extractor; a listing with a later deadline than the last
 *      cycle is a new cycle, saved like any other find (deduped, then
 *      checked by the Verifier).
 *
 * Schedule for a watching entry, from the expected next deadline (last
 * deadline + 1 year): first look 150 days before it, then weekly, every
 * 2 days in the last 45 days, until 30 days after it. A cycle that never
 * shows up counts as a miss and the entry rolls on a year; two misses in
 * a row retire it.
 */
import { requireEnv, todayLagos } from "./config";
import { db, finishRun, selectAll, startRun, type OpportunityRow } from "./db";
import { AiBudgetExhausted, AiUnavailable, aiCallsUsed, extract, setAiBudget, type ExtractInput } from "./extract";
import { politeFetch, sha256 } from "./http";
import { decide, fingerprint, isSiteRoot, JOB_BOARD_HOST, NIGERIA_STUDY, normalizeUrl, sameProgramme } from "./normalize";
import { extractAllLinks, htmlToText, mainHtml } from "./parse";
import { loadIndex, save, storeStats } from "./store";

export const CALENDAR_AI_CALLS = Number(process.env.CALENDAR_AI_CALLS ?? 15);
export const CALENDAR_MAX_FETCHES = Number(process.env.CALENDAR_MAX_FETCHES ?? 60);
const PAGES_PER_AI_CALL = 4;

export interface CalendarEntry {
  id?: number;
  url_key: string;
  official_url: string;
  programme: string;
  track: string;
  last_title: string;
  last_deadline: string;
  status: "waiting" | "watching" | "retired";
  listing_id: number | null;
  page_hash?: string | null;
  last_checked_at?: string | null;
  next_check_at: string | null;
  checks?: number;
  misses: number;
  cycles_found?: number;
  last_found_at?: string | null;
  last_error?: string | null;
  added_by?: string;
}

/* ---------------- pure helpers (tested) ---------------- */

const DAY = 86_400_000;
export const addDays = (d: string, n: number) => new Date(new Date(d).getTime() + n * DAY).toISOString().slice(0, 10);
export const addYear = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  const out = new Date(Date.UTC(y + 1, m - 1, Math.min(dd, m === 2 ? 28 : dd)));
  return out.toISOString().slice(0, 10);
};

/** Programme name without years, cohorts or rounds: "Amgen Scholars Program — Kyoto University". */
export function programmeName(title: string): string {
  return title
    .replace(/\((19|20)\d\d[^)]*\)/g, "")
    .replace(/\b(19|20)\d\d(\s*[/–-]\s*(19|20)?\d\d)?\b/g, "")
    .replace(/\b(cohort|round|cycle|call|batch|edition|intake)\s*\d+\b/gi, "")
    .replace(/\b\d+(st|nd|rd|th)\b/gi, "")
    .replace(/\s*[—–-]\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Aggregators, short links, forms and job boards are never a programme's own page. */
const NOT_ORGANISER =
  /(^|\.)(opportunit\w*|fundsforngos|scholarwing|scholarshipregion|scholars4dev|scholarshipair|afterschoolafrica|msmeafricaonline|terravivagrants|worldscholarshipforum|youthopportunitieshub|devpost|linkedin|lnkd|bit|tinyurl|airtable|tally|typeform|jotform)\.(com|org|net|info|in|ly|so|me)$|^(forms\.gle|docs\.google\.com|forms\.office\.com|funding\.unima\.ac\.mw)$/i;

const CYCLE_TRACKS = new Set(["scholarships", "grants", "competitions", "internships"]);
const PROGRAMME_WORDS = /\b(fellowships?|programmes?|programs?|scholars?|scholarships?|residency|academy|summer school|award|prize|challenge|competition|internships?)\b/i;
/** Removed for a reason that should not bring the programme back next year. */
const NO_RETURN = /not open to Nigerians|fee|Nigeria-based|no money|Kenneth|loan|duplicate|aggregator|homepage|no funding|private/i;

/**
 * The site's own name (registrable label): "scholarshipregion" for
 * www.scholarshipregion.com, "gabata" for gabata.com.ng.
 */
function siteLabel(host: string): string {
  const parts = host.split(".");
  const twoPart = /^(com|org|net|edu|gov|ac|co)\.[a-z]{2}$/.test(parts.slice(-2).join("."));
  return parts[parts.length - (twoPart ? 3 : 2)] ?? "";
}
/** Blogs that repost scholarships and jobs; their pages are never the programme's own. */
const REPOSTER_LABEL = /scholar(ship)?s?|opportunit|afterschool|studytribune|schoolcrib|meritleaders|parwaz|gabata|afriwide|myschool|naija|careeraidhub|myedegree|careershelpdesk|unlockitnow|pontly|youthworkshub|learnstar|aapbridge|jobs?$|careers?$|^(facebook|instagram|twitter|x|threads|youtube|medium|substack|blogspot|wordpress|shorturl|tinyurl|bitly)$/i;
const EDU_OR_GOV = /\.(edu|gov|ac|int)(\.[a-z]{2})?$|\.(ac|edu|gov)\.[a-z]{2}$/i;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\d?\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** A listing that recurs on its organiser's page, so worth a watch for its next cycle. */
export function isCalendarCandidate(r: Pick<OpportunityRow, "track" | "title" | "source_url" | "expires_on" | "status" | "status_reason"> & { eligibility?: string | null }): boolean {
  if (!r.expires_on) return false;
  const host = hostOf(r.source_url);
  if (!host || NOT_ORGANISER.test(host) || JOB_BOARD_HOST.test(host) || isSiteRoot(r.source_url)) return false;
  if (!EDU_OR_GOV.test(host) && REPOSTER_LABEL.test(siteLabel(host))) return false;
  // International-only rule for scholarships: no Nigeria-based study.
  if (r.track === "scholarships" && NIGERIA_STUDY.test(`${r.title} ${r.eligibility ?? ""}`)) return false;
  const tracked = CYCLE_TRACKS.has(r.track) || ((r.track === "jobs" || r.track === "hackathons") && PROGRAMME_WORDS.test(r.title));
  if (!tracked) return false;
  if (r.status === "active") return true;
  return r.status === "removed" && /^(expired|closed per its page)/.test(r.status_reason ?? "") && !NO_RETURN.test(r.status_reason ?? "");
}

/**
 * When to look next at a watching entry. Returns the new next-check date,
 * or a roll-over (missed cycle) when the expected deadline is long past.
 */
export function schedule(lastDeadline: string, today: string): { nextCheck: string; rolled: boolean; lastDeadline: string } {
  let last = lastDeadline;
  let rolled = false;
  // Expected next deadline; if even that is 30+ days gone, the cycle was missed.
  while (addDays(addYear(last), 30) < today) {
    last = addYear(last);
    rolled = true;
  }
  const expected = addYear(last);
  const firstLook = addDays(expected, -150);
  if (today < firstLook) return { nextCheck: firstLook, rolled, lastDeadline: last };
  const step = today >= addDays(expected, -45) ? 2 : 7;
  return { nextCheck: addDays(today, step), rolled, lastDeadline: last };
}

/** First look at a newly watched entry: today if its window is already open. */
export function firstCheck(lastDeadline: string, today: string): { nextCheck: string; lastDeadline: string } {
  const s = schedule(lastDeadline, today);
  const firstLook = addDays(addYear(s.lastDeadline), -150);
  return { nextCheck: today >= firstLook ? today : firstLook, lastDeadline: s.lastDeadline };
}

/**
 * Bring the calendar up to date with the listings. Returns the entries to
 * insert and the changes to existing ones; touches nothing itself.
 */
export function syncPlan(
  rows: OpportunityRow[],
  entries: CalendarEntry[],
  banned: Set<number>,
  today: string,
): { inserts: CalendarEntry[]; updates: { id: number; patch: Partial<CalendarEntry> }[] } {
  // Newest deadline per organiser page.
  const best = new Map<string, OpportunityRow>();
  for (const r of rows) {
    if (banned.has(Number(r.id)) || !isCalendarCandidate(r)) continue;
    const key = normalizeUrl(r.source_url);
    const cur = best.get(key);
    if (!cur || String(r.expires_on) > String(cur.expires_on)) best.set(key, r);
  }
  const byKey = new Map(entries.map((e) => [e.url_key, e]));
  const inserts: CalendarEntry[] = [];
  const updates: { id: number; patch: Partial<CalendarEntry> }[] = [];
  for (const [key, r] of best) {
    const deadline = String(r.expires_on).slice(0, 10);
    const open = r.status === "active" && deadline >= today;
    const e = byKey.get(key);
    if (!e) {
      const s = firstCheck(deadline, today);
      inserts.push({
        url_key: key,
        official_url: r.source_url,
        programme: programmeName(r.title) || r.title,
        track: r.track,
        last_title: r.title,
        last_deadline: open ? deadline : s.lastDeadline,
        status: open ? "waiting" : "watching",
        listing_id: Number(r.id),
        next_check_at: open ? null : s.nextCheck,
        misses: 0,
        added_by: Number(r.id) >= 5000 ? "pipeline" : "feed",
      });
      continue;
    }
    if (e.status === "retired") continue;
    const patch: Partial<CalendarEntry> = {};
    // A later deadline for the same page: a new cycle is listed (or Muse corrected the date).
    if (deadline > e.last_deadline) {
      patch.last_deadline = deadline;
      patch.last_title = r.title;
      patch.listing_id = Number(r.id);
      patch.misses = 0;
    }
    const lastDeadline = patch.last_deadline ?? e.last_deadline;
    if (open && e.status !== "waiting") {
      patch.status = "waiting";
      patch.next_check_at = null;
    } else if (!open && e.status === "waiting") {
      // The cycle closed: watch for the next one.
      patch.status = "watching";
      patch.next_check_at = firstCheck(lastDeadline, today).nextCheck;
    }
    if (Object.keys(patch).length) updates.push({ id: e.id!, patch });
  }
  // Waiting entries whose listing has gone from the feed altogether still close on their date.
  for (const e of entries) {
    if (e.status !== "waiting" || best.has(e.url_key)) continue;
    if (e.last_deadline < today) {
      updates.push({ id: e.id!, patch: { status: "watching", next_check_at: firstCheck(e.last_deadline, today).nextCheck } });
    }
  }
  return { inserts, updates };
}

/** Is this extracted listing the programme's next cycle? */
export function isNextCycle(entry: Pick<CalendarEntry, "last_title" | "programme" | "last_deadline">, title: string, deadline: string | null): boolean {
  if (!deadline || deadline <= addDays(entry.last_deadline, 60)) return false;
  const a = fingerprint(title);
  const b = fingerprint(entry.last_title);
  if (sameProgramme(a, b)) return true;
  // Distinctive words of the programme name must all appear.
  const words = fingerprint(entry.programme).split(" ").filter((w) => w.length > 3);
  return words.length >= 2 && words.every((w) => a.includes(w));
}

/* ---------------- the nightly run ---------------- */

interface Stats {
  synced: { added: number; nowWatching: number; nowWaiting: number };
  totals: Record<string, number>;
  due: number;
  checked: number;
  unchanged: number;
  failed: number;
  read: number;
  aiCalls: number;
  aiErrors: number;
  aiBudgetHit: boolean;
  found: { id: number; title: string; deadline: string | null; isNew: boolean }[];
  rolled: number;
  retired: string[];
}

async function main() {
  requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_PIPELINE_KEY");
  setAiBudget(CALENDAR_AI_CALLS);
  const runId = await startRun("calendar");
  const today = todayLagos();
  const nowIso = new Date().toISOString();
  const stats: Stats = {
    synced: { added: 0, nowWatching: 0, nowWaiting: 0 }, totals: {}, due: 0, checked: 0, unchanged: 0, failed: 0,
    read: 0, aiCalls: 0, aiErrors: 0, aiBudgetHit: false, found: [], rolled: 0, retired: [],
  };

  // The calendar's own source row owns what it finds.
  let source = (await selectAll<{ id: number; kind: string }>("sources", "id,kind")).find((s) => s.kind === "calendar");
  if (!source) {
    const { data } = await db().from("sources").insert({
      name: "Calendar (official programme pages)", url: "pipeline://calendar", kind: "calendar", role: "official", status: "active", cite_allowed: true, added_by: "pipeline",
    }).select("id,kind").single();
    source = data as { id: number; kind: string };
  }

  // 1. Sync.
  const rows = await selectAll<OpportunityRow>("opportunities");
  const banned = new Set((await selectAll<{ id: number }>("banned_ids", "id")).map((b) => Number(b.id)));
  let entries = await selectAll<CalendarEntry>("calendar");
  const plan = syncPlan(rows, entries, banned, today);
  for (let i = 0; i < plan.inserts.length; i += 200) {
    const { error } = await db().from("calendar").insert(plan.inserts.slice(i, i + 200));
    if (error) throw new Error(`calendar insert: ${error.message}`);
  }
  for (const u of plan.updates) await db().from("calendar").update(u.patch).eq("id", u.id);
  stats.synced.added = plan.inserts.length;
  stats.synced.nowWatching = plan.updates.filter((u) => u.patch.status === "watching").length;
  stats.synced.nowWaiting = plan.updates.filter((u) => u.patch.status === "waiting").length;
  entries = await selectAll<CalendarEntry>("calendar");

  // 2. Check what's due, closest expected deadline first.
  const due = entries
    .filter((e) => e.status === "watching" && e.next_check_at && e.next_check_at.slice(0, 10) <= today)
    .sort((a, b) => a.last_deadline.localeCompare(b.last_deadline) || Number(a.id) - Number(b.id))
    .slice(0, CALENDAR_MAX_FETCHES);
  stats.due = due.length;
  await loadIndex();

  const changed: { e: CalendarEntry; input: ExtractInput; hash: string }[] = [];
  for (const e of due) {
    const s = schedule(e.last_deadline, today);
    const patch: Partial<CalendarEntry> & { checks?: number } = {
      last_checked_at: nowIso, next_check_at: s.nextCheck, checks: (e.checks ?? 0) + 1,
    };
    if (s.rolled) {
      // The expected cycle never showed up.
      patch.last_deadline = s.lastDeadline;
      patch.misses = e.misses + 1;
      stats.rolled++;
      if (patch.misses >= 2) {
        patch.status = "retired";
        patch.next_check_at = null;
        stats.retired.push(e.programme);
      }
    }
    try {
      const res = await politeFetch(e.official_url);
      stats.checked++;
      const main = mainHtml(res.body);
      const text = htmlToText(main).slice(0, 15000);
      const hash = sha256(text);
      patch.last_error = null;
      if (hash === e.page_hash || res.notModified) {
        stats.unchanged++;
      } else {
        changed.push({ e: { ...e, ...patch } as CalendarEntry, hash, input: { ref: String(e.id), title: e.programme, url: res.finalUrl, published: null, text, links: [...extractAllLinks(main, res.finalUrl), res.finalUrl] } });
      }
    } catch (err) {
      stats.failed++;
      patch.last_error = (err as Error).message.slice(0, 200);
    }
    await db().from("calendar").update(patch).eq("id", e.id);
  }

  // 3. Read the changed pages, a few per AI call.
  for (let i = 0; i < changed.length; i += PAGES_PER_AI_CALL) {
    const batch = changed.slice(i, i + PAGES_PER_AI_CALL);
    let results;
    try {
      results = await extract(batch.map((b) => b.input), "page");
    } catch (err) {
      if (err instanceof AiBudgetExhausted) {
        stats.aiBudgetHit = true;
        break; // unread pages keep their old hash, so they're read next time
      }
      if (err instanceof AiUnavailable) {
        stats.aiErrors++;
        continue;
      }
      throw err;
    }
    stats.read += batch.length;
    for (const b of batch) {
      const mine = results.filter((x) => x.ref === b.input.ref);
      let hit: { id: number; isNew: boolean; title: string; deadline: string | null } | null = null;
      for (const ex of mine) {
        const d = decide(ex, {
          itemUrl: b.input.url,
          allowedLinks: b.input.links,
          sourceRole: "official",
          sourceName: "Calendar",
          sourceId: source!.id,
          today,
          citeAllowed: true,
        });
        if (!d.keep || !d.row || !isNextCycle(b.e, d.row.title, d.row.expires_on)) continue;
        const saved = await save(d.row);
        hit = { ...saved, title: d.row.title, deadline: d.row.expires_on };
        break;
      }
      const patch: Partial<CalendarEntry> = { page_hash: b.hash };
      if (hit) {
        // The new cycle is listed: wait until it closes, then watch again.
        patch.status = "waiting";
        patch.next_check_at = null;
        patch.last_deadline = hit.deadline!;
        patch.last_title = hit.title;
        patch.listing_id = hit.id;
        patch.misses = 0;
        patch.cycles_found = (b.e.cycles_found ?? 0) + 1;
        patch.last_found_at = nowIso;
        stats.found.push({ id: hit.id, title: hit.title, deadline: hit.deadline, isNew: hit.isNew });
      }
      await db().from("calendar").update(patch).eq("id", b.e.id);
    }
  }

  entries = await selectAll<CalendarEntry>("calendar", "status");
  for (const e of entries) stats.totals[e.status] = (stats.totals[e.status] ?? 0) + 1;
  stats.aiCalls = aiCallsUsed();
  await finishRun(runId, true, { ...stats, added: storeStats.added.length, merged: storeStats.merged });
  const fs = await import("node:fs");
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync("pipeline-output/calendar-stats.json", JSON.stringify(stats, null, 2));
  console.log(JSON.stringify({ calendar: stats }, null, 2));
}

if (process.argv[1]?.endsWith("calendar.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
