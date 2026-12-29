/**
 * The pipeline's store of listings: one in-memory dedupe index and save(),
 * shared by every stage that adds listings (Harvester, Calendar, Tips).
 */
import { todayLagos } from "./config";
import { db, selectAll, type OpportunityRow } from "./db";
import { compatibleNearMatch, sameOpportunity, siteKeys, type Listing } from "./dedupe";
import { platformIntake, type JobLike } from "./quotas";
import { normalizeUrl, sameProgramme, titleKeys } from "./normalize";

export const storeStats = {
  added: [] as { id: number; title: string; track: string; status: string }[],
  merged: 0,
  platformCapped: [] as { title: string; reason: string }[],
};

// In-memory dedupe index, loaded once. Matching follows the site's rule
// (pipeline/dedupe.ts, same as lib/classify.ts since 16 Dec 2026): a
// shared link or title key is only a candidate; it merges when the titles
// name the same opportunity and no language, level, audience, direction
// or brand alias tells them apart.
// Lead URLs are kept apart from listing URLs: one board page or roundup
// post (the lead) can carry many different listings, so two listings that
// share a lead are NOT the same listing. A lead only ever matches a
// listing's own link.
export const byFingerprint = new Map<string, number>(); // pipeline fingerprints (near-match candidates)
export const byUrl = new Map<string, number[]>(); // listing links (source_url), query kept
export const byLead = new Map<string, number[]>(); // lead pages (lead_url)
export const bySiteKey = new Map<string, number[]>(); // site keys: url / alias / title (lib/classify)
export const listings = new Map<number, Listing>(); // id → title and link, for the compatibility check
export const sourcePages = new Set<string>(); // board/feed pages we harvest: never a listing link

function push(m: Map<string, number[]>, k: string, id: number) {
  const ids = m.get(k);
  if (!ids) m.set(k, [id]);
  else if (!ids.includes(id)) ids.push(id);
}

/** Add one listing to the index (also used by tests and the feed check). */
export function indexListing(id: number, title: string, sourceUrl: string, leadUrl: string | null = null) {
  const l = { title, sourceUrl };
  listings.set(id, l);
  for (const fp of titleKeys(title)) if (!byFingerprint.has(fp)) byFingerprint.set(fp, id);
  push(byUrl, normalizeUrl(sourceUrl), id);
  if (leadUrl) push(byLead, normalizeUrl(leadUrl), id);
  for (const k of siteKeys(l)) push(bySiteKey, k.key, id);
}

export function resetIndex() {
  for (const m of [byFingerprint, byUrl, byLead, bySiteKey, listings]) m.clear();
  liveJobs.length = 0;
}

/** Live Jobs listings (active), for the platform caps on intake. */
export const liveJobs: JobLike[] = [];

export async function loadIndex() {
  const rows = await selectAll<Pick<OpportunityRow, "id" | "title" | "source_url" | "lead_url" | "track" | "status">>(
    "opportunities",
    "id,title,source_url,lead_url,track,status",
  );
  for (const r of rows) if (r.track === "jobs" && r.status === "active") liveJobs.push({ title: r.title, sourceUrl: r.source_url });
  // Recomputed from the title, so rows added by SQL or by hand dedupe
  // exactly like rows added by the pipeline.
  for (const r of rows) indexListing(r.id, r.title, r.source_url, r.lead_url);
}

export function findDuplicate(row: Pick<OpportunityRow, "title" | "source_url" | "lead_url" | "fingerprint">): number | undefined {
  const me: Listing = { title: row.title, sourceUrl: row.source_url };
  const link = normalizeUrl(row.source_url);
  const lead = row.lead_url ? normalizeUrl(row.lead_url) : null;
  const linkIsBoard = sourcePages.has(link);
  const tried = new Set<number>();
  const first = (ids: Iterable<number>, ok: (other: Listing) => boolean): number | undefined => {
    for (const id of ids) {
      if (tried.has(id)) continue;
      tried.add(id);
      const other = listings.get(id);
      if (other && ok(other)) return id;
    }
    return undefined;
  };
  // 1. The site's own keys: brand alias, link (host + path), title key.
  for (const k of siteKeys(me)) {
    if (k.kind === "url" && linkIsBoard) continue;
    const hit = first(bySiteKey.get(k.key) ?? [], (o) => sameOpportunity(me, o).same);
    if (hit !== undefined) return hit;
  }
  // 2. This find's link is another listing's lead page, or its lead is
  //    another listing's link, and the titles agree.
  const viaLead = [
    ...(linkIsBoard ? [] : (byLead.get(link) ?? [])),
    ...(lead && !sourcePages.has(lead) ? (byUrl.get(lead) ?? []) : []),
  ];
  const leadHit = first(viaLead, (o) => compatibleNearMatch(me, o));
  if (leadHit !== undefined) return leadHit;
  // 3. Near-identical titles by the pipeline's fingerprint (exact, then
  //    worded slightly differently), checked by the same rule.
  const keys = [row.fingerprint, ...titleKeys(row.title)].filter(Boolean);
  const exactFp = keys.map((k) => byFingerprint.get(k)).filter((id): id is number => id !== undefined);
  const fpHit = first(exactFp, (o) => compatibleNearMatch(me, o));
  if (fpHit !== undefined) return fpHit;
  for (const [fp, id] of byFingerprint) {
    if (!keys.some((k) => sameProgramme(fp, k))) continue;
    const hit = first([id], (o) => compatibleNearMatch(me, o));
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Insert a new listing, or refresh the one we already have. */
/**
 * The same programme's NEXT cycle, where the match is a listing whose
 * last cycle closed ("Loeb Fellowship 2028" vs the removed 2027 one):
 * not a duplicate, a new listing.
 */
export function isNewCycleOf(
  existing: Pick<OpportunityRow, "status" | "status_reason" | "expires_on">,
  row: Pick<OpportunityRow, "expires_on">,
  today: string,
): boolean {
  if (existing.status !== "removed" || !row.expires_on) return false;
  if (existing.expires_on && row.expires_on <= String(existing.expires_on).slice(0, 10)) return false;
  const why = existing.status_reason ?? "";
  if (/^(expired|closed per its page)/.test(why)) return true;
  // Dropped from Muse's feed after its date had passed.
  return why === "removed from Muse's feed" && Boolean(existing.expires_on) && String(existing.expires_on).slice(0, 10) < today;
}

export async function save(row: Omit<OpportunityRow, "id">): Promise<{ id: number; isNew: boolean }> {
  const dupe = findDuplicate(row);
  if (dupe !== undefined) {
    // Fill gaps only; never overwrite a listing that was checked by hand.
    const { data: existing } = await db().from("opportunities").select("*").eq("id", dupe).single();
    if (existing && isNewCycleOf(existing, row, todayLagos())) {
      const nowIso = new Date().toISOString();
      if (existing.origin === "pipeline") {
        // Our own listing comes back for its new cycle, under the same id.
        await db().from("opportunities").update({
          ...row, verification: "pending", last_verified_at: null, status_changed_at: nowIso,
          last_seen_at: nowIso, next_check_at: nowIso, page_hash: null, dead_checks: 0, check_note: null,
        }).eq("id", dupe);
        storeStats.added.push({ id: dupe, title: row.title, track: row.track, status: row.status });
        return { id: dupe, isNew: true };
      }
      // Muse's old listing stays as it was; the new cycle is a new pipeline listing.
      return insert(row);
    }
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
    storeStats.merged++;
    return { id: dupe, isNew: false };
  }
  return insert(row);
}

async function insert(rowIn: Omit<OpportunityRow, "id">): Promise<{ id: number; isNew: boolean }> {
  let row = rowIn;
  // Jobs balance (29 Dec 2026): a platform listing that would break the
  // caps (min(8, 10%) per platform, 30% for all platforms) is held, not live.
  if (row.track === "jobs" && row.status === "active") {
    const q = platformIntake({ title: row.title, sourceUrl: row.source_url }, liveJobs);
    if (!q.allowed) {
      row = { ...row, status: "quarantined", status_reason: q.reason ?? "platform cap" };
      storeStats.platformCapped.push({ title: row.title, reason: row.status_reason ?? "" });
    } else liveJobs.push({ title: row.title, sourceUrl: row.source_url });
  }
  const { data, error } = await db().from("opportunities").insert(row).select("id").single();
  if (error) throw new Error(`insert: ${error.message}`);
  const id = data.id as number;
  indexListing(id, row.title, row.source_url, row.lead_url ?? null);
  if (row.fingerprint && !byFingerprint.has(row.fingerprint)) byFingerprint.set(row.fingerprint, id);
  storeStats.added.push({ id, title: row.title, track: row.track, status: row.status });
  return { id, isNew: true };
}

