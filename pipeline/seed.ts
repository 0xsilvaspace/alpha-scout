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
import { requireEnv } from "./config";
import { db, selectAll } from "./db";
import { dealToRow } from "./normalize";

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

  for (let i = 0; i < toInsert.length; i += 200) {
    const { error } = await db().from("opportunities").insert(toInsert.slice(i, i + 200));
    if (error) throw new Error(`insert: ${error.message}`);
  }
  for (const d of toUpdate) {
    const r = dealToRow(d);
    const { error } = await db()
      .from("opportunities")
      .update({
        title: r.title,
        track: r.track,
        estimated_value: r.estimated_value,
        value_usd: r.value_usd,
        eligibility: r.eligibility,
        cost_type: r.cost_type,
        expires_on: r.expires_on,
        source_url: r.source_url,
        requirements: r.requirements,
        action_steps: r.action_steps,
        verification: r.verification,
        risk_note: r.risk_note,
        fingerprint: r.fingerprint,
        updated_at: new Date().toISOString(),
      })
      .eq("id", d.id)
      .eq("origin", "muse");
    if (error) throw new Error(`update ${d.id}: ${error.message}`);
  }
  await db().from("opportunities").update({ pinned: true }).in("id", PINNED_IDS);

  // Muse listings that are no longer in Muse's feed were removed by
  // Muse on purpose: archive them so they don't come back.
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
      .update({ status: "archived", status_reason: "removed from Muse's feed", status_changed_at: new Date().toISOString() })
      .in("id", gone);
  }

  const sources = JSON.parse(
    fs.readFileSync(path.join(__dirname, "sources.seed.json"), "utf8"),
  ) as Record<string, unknown>[];
  const { error: srcErr } = await db()
    .from("sources")
    .upsert(sources, { onConflict: "url", ignoreDuplicates: true });
  if (srcErr) throw new Error(`sources: ${srcErr.message}`);

  console.log(
    `Listings: ${toInsert.length} added, ${toUpdate.length} refreshed, ${gone.length} archived. Sources: ${sources.length} in the seed list.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
