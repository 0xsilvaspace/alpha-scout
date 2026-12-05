/**
 * The pipeline's store of listings: one in-memory dedupe index and save(),
 * shared by every stage that adds listings (Harvester, Calendar, Tips).
 */
import { todayLagos } from "./config";
import { db, selectAll, type OpportunityRow } from "./db";
import { fingerprint, normalizeUrl, sameProgramme, titleKeys } from "./normalize";

export const storeStats = {
  added: [] as { id: number; title: string; track: string; status: string }[],
  merged: 0,
};

// In-memory dedupe index, loaded once.
// Lead URLs are kept apart from listing URLs: one board page or roundup
// post (the lead) can carry many different listings, so two listings that
// share a lead are NOT the same listing. A lead only ever matches a
// listing's own link.
export const byFingerprint = new Map<string, number>();
export const byUrl = new Map<string, number>(); // listing links (source_url)
export const byLead = new Map<string, number>(); // lead pages (lead_url)
export const sourcePages = new Set<string>(); // board/feed pages we harvest: never a listing link

export async function loadIndex() {
  const rows = await selectAll<Pick<OpportunityRow, "id" | "title" | "source_url" | "lead_url">>(
    "opportunities",
    "id,title,source_url,lead_url",
  );
  for (const r of rows) {
    // Recomputed from the title, so rows added by SQL or by hand dedupe
    // exactly like rows added by the pipeline.
    // Whole title and the name before a ":" or dash (live-feed titles often
    // add the value and audience after it).
    for (const fp of titleKeys(r.title)) if (!byFingerprint.has(fp)) byFingerprint.set(fp, r.id);
    byUrl.set(normalizeUrl(r.source_url), r.id);
    if (r.lead_url) byLead.set(normalizeUrl(r.lead_url), r.id);
  }
}

export function findDuplicate(row: Omit<OpportunityRow, "id">): number | undefined {
  const link = normalizeUrl(row.source_url);
  const lead = row.lead_url ? normalizeUrl(row.lead_url) : null;
  const keys = [row.fingerprint, ...titleKeys(row.title)].filter(Boolean);
  const exact =
    keys.map((k) => byFingerprint.get(k)).find((id) => id !== undefined) ??
    (sourcePages.has(link) ? undefined : (byUrl.get(link) ?? byLead.get(link))) ??
    (lead && !sourcePages.has(lead) ? byUrl.get(lead) : undefined);
  if (exact !== undefined) return exact;
  for (const [fp, id] of byFingerprint) if (keys.some((k) => sameProgramme(fp, k))) return id;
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

async function insert(row: Omit<OpportunityRow, "id">): Promise<{ id: number; isNew: boolean }> {
  const { data, error } = await db().from("opportunities").insert(row).select("id").single();
  if (error) throw new Error(`insert: ${error.message}`);
  const id = data.id as number;
  for (const fp of [row.fingerprint, ...titleKeys(row.title)]) if (fp && !byFingerprint.has(fp)) byFingerprint.set(fp, id);
  byUrl.set(normalizeUrl(row.source_url), id);
  if (row.lead_url) byLead.set(normalizeUrl(row.lead_url), id);
  storeStats.added.push({ id, title: row.title, track: row.track, status: row.status });
  return { id, isNew: true };
}

