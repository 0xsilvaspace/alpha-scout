/**
 * One-off (and safe to repeat) import:
 *   - every listing in deals.json goes into Supabase as origin "muse",
 *     keeping its id. Existing rows get their content refreshed, but
 *     their status, pins and pipeline fields are left alone;
 *   - the starting source list (sources.seed.json) is added; sources
 *     that already exist are left alone, so their health history stays.
 *
 * Run it once after creating the tables, and once more on the day the
 * site switches from Muse to the pipeline, to pick up Muse's last feed.
 *
 *   npm run pipeline:seed
 */
import fs from "node:fs";
import path from "node:path";
import type { Deal } from "../lib/deals";
import { requireEnv, todayLagos } from "./config";
import { db, selectAll } from "./db";
import { compatibleNearMatch, sameOpportunity } from "./dedupe";
import { dealToRow, fingerprint, normalizeUrl, sameProgramme } from "./normalize";

requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");

/** Listings protected under the old Muse rules. */
const PINNED_IDS = [1006, 1044];

async function main() {
  const feed = JSON.parse(fs.readFileSync("deals.json", "utf8")) as { deals: Deal[] };
  const existing = new Set(
    (await selectAll<{ id: number }>("opportunities", "id")).map((r) => Number(r.id)),
  );

  const toInsert = feed.deals.filter((d) => !existing.has(d.id)).map(dealToRow);
  const toUpdate = feed.deals.filter((d) => existing.has(d.id));

  // Side-by-side scorecard: for each listing Muse added since the last
  // import, did the pipeline already have it? If so, Muse's id stays the
  // canonical one and the pipeline's copy is removed as a duplicate.
  const pipelineRows = await selectAll<{ id: number; title: string; source_url: string; lead_url: string | null; status: string }>(
    "opportunities",
    "id,title,source_url,lead_url,status",
    (q) => q.eq("origin", "pipeline"),
  );
  const firstImport = existing.size === 0;
  const alreadyFound: { museId: number; pipelineId: number; title: string }[] = [];
  const museOnly: { museId: number; title: string }[] = [];
  if (!firstImport) {
    for (const r of toInsert) {
      // Same rule as the site and the store (pipeline/dedupe.ts): a shared
      // link or title key needs compatible titles; a near-identical title
      // needs one title's words inside the other's; languages, levels,
      // audiences, directions and brand aliases always keep rows apart.
      const fp = fingerprint(r.title);
      const muse = { title: r.title, sourceUrl: r.source_url };
      const hit = pipelineRows.find((p) => {
        if (p.status === "removed") return false;
        const mine = { title: p.title, sourceUrl: p.source_url };
        if (sameOpportunity(muse, mine).same) return true;
        const near =
          (p.lead_url && normalizeUrl(p.lead_url) === normalizeUrl(r.source_url)) ||
          sameProgramme(fingerprint(p.title), fp);
        return Boolean(near) && compatibleNearMatch(muse, mine);
      });
      if (hit) alreadyFound.push({ museId: r.id, pipelineId: hit.id, title: r.title });
      else museOnly.push({ museId: r.id, title: r.title });
    }
  }
  for (const a of alreadyFound) {
    await db()
      .from("opportunities")
      .update({ status: "removed", status_reason: `duplicate of Muse #${a.museId}`, status_changed_at: new Date().toISOString() })
      .eq("id", a.pipelineId);
  }
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync(
    "pipeline-output/seed-stats.json",
    JSON.stringify({ museNew: firstImport ? 0 : toInsert.length, alreadyFound, museOnly }, null, 2),
  );

  for (let i = 0; i < toInsert.length; i += 200) {
    const { error } = await db().from("opportunities").insert(toInsert.slice(i, i + 200));
    if (error) throw new Error(`insert: ${error.message}`);
  }
  // Refresh Muse's listings from its feed, without undoing the pipeline's
  // own work: a listing the Verifier confirmed keeps its verified status
  // and link even if Muse still has it as pending. When the link changes,
  // the stored page fingerprint is cleared so the Verifier re-reads it.
  const current = new Map(
    (await selectAll<{ id: number; verification: string; last_verified_at: string | null; source_url: string; status: string; status_reason: string | null }>(
      "opportunities",
      "id,verification,last_verified_at,source_url,status,status_reason",
      (q) => q.eq("origin", "muse"),
    )).map((r) => [Number(r.id), r]),
  );
  let upgraded = 0;
  let relinked = 0;
  const restored: number[] = [];
  for (const d of toUpdate) {
    const r = dealToRow(d);
    const mine = current.get(d.id);
    const keepOurs = mine && mine.last_verified_at && mine.verification === "verified" && r.verification !== "verified";
    const patch: Record<string, unknown> = {
      title: r.title,
      track: r.track,
      estimated_value: r.estimated_value,
      value_usd: r.value_usd,
      eligibility: r.eligibility,
      cost_type: r.cost_type,
      expires_on: r.expires_on,
      requirements: r.requirements,
      action_steps: r.action_steps,
      risk_note: r.risk_note,
      fingerprint: r.fingerprint,
      placement: r.placement,
      industry: r.industry,
      posted_on: r.posted_on,
      updated_at: new Date().toISOString(),
    };
    // A listing we removed only because it had left Muse's feed, or because
    // its old date had passed, comes back when Muse lists it again (or
    // moves its date forward). Removals for other reasons stay: they are
    // disagreements, queued for review.
    const today = todayLagos();
    if (
      mine?.status === "removed" &&
      (mine.status_reason === "removed from Muse's feed" ||
        (mine.status_reason === "expired" && r.expires_on !== null && r.expires_on >= today))
    ) {
      patch.status = "active";
      patch.status_reason = null;
      patch.status_changed_at = new Date().toISOString();
      patch.next_check_at = new Date().toISOString();
      restored.push(d.id);
    }
    if (!keepOurs) {
      patch.verification = r.verification;
      if (mine && mine.verification !== "verified" && r.verification === "verified") upgraded++;
      if (mine && mine.source_url !== r.source_url) {
        patch.source_url = r.source_url;
        patch.page_hash = null;
        relinked++;
      }
    }
    const { error } = await db().from("opportunities").update(patch).eq("id", d.id).eq("origin", "muse");
    if (error) throw new Error(`update ${d.id}: ${error.message}`);
  }
  await db().from("opportunities").update({ pinned: true }).in("id", PINNED_IDS);

  // Muse listings that are no longer in Muse's feed were removed by
  // Muse on purpose: remove them so they don't come back.
  const feedIds = new Set(feed.deals.map((d) => d.id));
  const museRows = await selectAll<{ id: number; status: string }>(
    "opportunities",
    "id,status",
    (q) => q.eq("origin", "muse"),
  );
  const gone = museRows.filter((r) => !feedIds.has(Number(r.id)) && r.status === "active").map((r) => r.id);
  if (gone.length) {
    await db()
      .from("opportunities")
      .update({ status: "removed", status_reason: "removed from Muse's feed", status_changed_at: new Date().toISOString() })
      .in("id", gone);
  }

  const sources = JSON.parse(
    fs.readFileSync(path.join(__dirname, "sources.seed.json"), "utf8"),
  ).map((src: Record<string, unknown>) => ({
    // Every row needs the same columns, or the database fills gaps with null.
    role: "lead",
    status: "candidate",
    track_hint: null,
    notes: null,
    cite_allowed: true,
    ...src,
  })) as Record<string, unknown>[];
  const { error: srcErr } = await db()
    .from("sources")
    .upsert(sources, { onConflict: "url", ignoreDuplicates: true });
  if (srcErr) throw new Error(`sources: ${srcErr.message}`);

  console.log(
    `Listings: ${toInsert.length} added, ${toUpdate.length} refreshed (${upgraded} newly verified by Muse, ${relinked} with a new link), ${restored.length} back on Muse's feed${restored.length ? ` (${restored.join(", ")})` : ""}, ${gone.length} removed. Sources: ${sources.length} in the seed list.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
