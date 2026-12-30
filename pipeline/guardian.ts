/**
 * The Guardian: the only thing that decides what the website shows.
 *
 * It builds the feed from Supabase, compares it with the feed that is
 * live now (deals.json), and refuses to let a bad run hurt the site:
 *   - expired listings drop off (expected);
 *   - listings removed on purpose by a pipeline stage drop off (expected);
 *   - any other disappearance is "unexplained". A few are allowed; above
 *     MAX_SILENT_REMOVALS they are all carried over from the live feed
 *     and flagged in the report instead;
 *   - pinned listings are always carried over unless expired;
 *   - if the feed would shrink below MIN_FEED_RATIO of the live one, or
 *     any listing fails the site's validity check, nothing is written
 *     and the run fails (GitHub emails the repo owner).
 *
 * shadow mode: writes pipeline-output/deals.json only (the live site is
 *   untouched, Muse keeps running), so the two can be compared.
 * live mode: writes deals.json; the workflow commits it.
 */
import fs from "node:fs";
import type { Deal } from "../lib/deals";
import {
  MAX_SILENT_REMOVALS,
  MIN_FEED_RATIO,
  MODE,
  requireEnv,
  todayLagos,
} from "./config";
import { db, finishRun, selectAll, startRun, type OpportunityRow } from "./db";
import { categoryFixes, duplicateGroups, metrics, pastTextDeadline } from "./quality";
import { applyRouteIssue, hasEligibilityEvidence, hostOf, isBoardHome, isValidDeal, lintDeal, rowToDeal } from "./normalize";
import { isRepostHost } from "./verify";
import { compatibleNearMatch, sameOpportunity } from "./dedupe";
import { platformIntake, quotaState, type JobLike } from "./quotas";
import { sendReport } from "./report";

const LIVE_FEED_PATH = "deals.json";
const OUT_PATH = MODE === "live" ? "deals.json" : "pipeline-output/deals.json";

export interface GuardianResult {
  ok: boolean;
  mode: string;
  published: boolean;
  previousCount: number;
  count: number;
  added: Deal[];
  expiredRemoved: number;
  intentionalRemoved: number;
  unexplainedRemoved: Deal[];
  carriedOver: Deal[];
  held: boolean;
  invalid: { id: number; title: string }[];
  lintHeld?: { id: number; title: string; reason: string }[];
  scrubbed?: number;
  quarantined: number;
  byTrack: Record<string, number>;
  verified: number;
  error?: string;
}

/** Pure decision logic, separated so it can be tested without a database. */
export function buildFeed(
  rows: OpportunityRow[],
  banned: Set<number>,
  previous: Deal[],
  today: string,
): GuardianResult & { deals: Deal[] } {
  const expired = (d: { expiresOn: string | null }) => d.expiresOn !== null && d.expiresOn < today;
  const rowById = new Map(rows.map((r) => [Number(r.id), r]));

  const fresh: Deal[] = [];
  const invalid: { id: number; title: string }[] = [];
  // Publication checks: held-back listings never reach the feed, and
  // private or internal sentences are removed from every field.
  const lintHeld: { id: number; title: string; reason: string }[] = [];
  let scrubbedCount = 0;
  for (const r of rows) {
    if (r.status !== "active" || banned.has(Number(r.id))) continue;
    const lint = lintDeal(rowToDeal(r));
    const d = lint.deal;
    if (expired(d)) continue;
    if (lint.hold) {
      lintHeld.push({ id: d.id, title: d.title, reason: lint.hold });
      continue;
    }
    const textDeadline = pastTextDeadline(d, today);
    if (textDeadline) {
      lintHeld.push({ id: d.id, title: d.title, reason: `deadline written in listing text has passed (${textDeadline})` });
      continue;
    }
    if (lint.scrubbed) scrubbedCount++;
    if (!isValidDeal(d)) {
      invalid.push({ id: d.id, title: d.title });
      continue;
    }
    // Direct-apply rule: never publish verified on an announcement,
    // index, docs or document link. Hold as pending (hidden on site)
    // until the direct application page is linked.
    const routeIssue = applyRouteIssue(d.sourceUrl);
    fresh.push(routeIssue && d.verification === "verified"
      ? { ...d, verification: "pending" as const, riskNote: [d.riskNote, `Held pending: ${routeIssue}.`].filter(Boolean).join(" ") }
      : d);
  }
  const lintHeldIds = new Set(lintHeld.map((h) => h.id));
  const freshIds = new Set(fresh.map((d) => d.id));
  const prevIds = new Set(previous.map((d) => d.id));

  let expiredRemoved = 0;
  let intentionalRemoved = 0;
  const unexplained: Deal[] = [];
  const pinnedCarry: Deal[] = [];
  for (const p of previous) {
    if (freshIds.has(p.id)) continue;
    if (banned.has(p.id) || lintHeldIds.has(p.id)) {
      intentionalRemoved++;
      continue;
    }
    if (expired(p)) {
      expiredRemoved++;
      continue;
    }
    const row = rowById.get(p.id);
    if (row?.pinned && !invalid.some((i) => i.id === p.id)) {
      pinnedCarry.push(p);
      continue;
    }
    // Removed or held back on purpose by a pipeline stage: expected.
    if (row && (row.status === "removed" || row.status === "quarantined") && row.status_reason) {
      intentionalRemoved++;
      continue;
    }
    unexplained.push(p);
  }

  const threshold = Math.max(MAX_SILENT_REMOVALS, Math.ceil(previous.length * 0.03));
  const held = unexplained.length > threshold;
  const carriedOver = [...pinnedCarry, ...(held ? unexplained : [])]
    .map((d) => lintDeal(d))
    .filter((l) => !l.hold && !pastTextDeadline(l.deal, today))
    .map((l) => l.deal)
    .filter(isValidDeal)
    .map((d) => {
      const routeIssue = applyRouteIssue(d.sourceUrl);
      return routeIssue && d.verification === "verified"
        ? { ...d, verification: "pending" as const, riskNote: [d.riskNote, `Held pending: ${routeIssue}.`].filter(Boolean).join(" ") }
        : d;
    });
  const deals = [...fresh, ...carriedOver].sort((a, b) => a.id - b.id);

  const byTrack: Record<string, number> = {};
  for (const d of deals) byTrack[d.track] = (byTrack[d.track] ?? 0) + 1;

  return {
    ok: true,
    mode: MODE,
    published: false,
    previousCount: previous.length,
    count: deals.length,
    added: fresh.filter((d) => !prevIds.has(d.id)),
    expiredRemoved,
    intentionalRemoved,
    unexplainedRemoved: unexplained,
    carriedOver,
    held,
    invalid,
    quarantined: rows.filter((r) => r.status === "quarantined").length,
    byTrack,
    verified: deals.filter((d) => d.verification === "verified").length,
    lintHeld,
    scrubbed: scrubbedCount,
    deals,
  };
}

function readPrevious(): Deal[] {
  try {
    const json = JSON.parse(fs.readFileSync(LIVE_FEED_PATH, "utf8"));
    return Array.isArray(json?.deals) ? json.deals : [];
  } catch {
    return [];
  }
}

/** Writes finds/new-finds.json. Newest first, then closest deadline. */
/**
 * Ready to add: confirmed on the funder's own page, link is that page (not
 * a blog), who-can-apply settled with the page's words (or it happens in
 * Nigeria), and every field the card needs filled. Otherwise the reason.
 */
export function readiness(
  d: Deal,
  row: OpportunityRow | undefined,
  ctx: { today?: string; live?: Deal[]; liveJobs?: JobLike[] } = {},
): { readyToAdd: boolean; notReadyBecause: string[] } {
  const why: string[] = [];
  if (d.verification !== "verified") why.push("not yet confirmed on the organiser's page");
  if (isRepostHost(hostOf(d.sourceUrl))) why.push("link is a blog or aggregator, not the funder's page");
  const placedHere = (d as any).placement === "nigeria";
  if (!placedHere && !hasEligibilityEvidence(d.eligibility)) why.push("who can apply not settled (no words naming Nigeria, Africa, developing countries or worldwide)");
  if (!d.estimatedValue?.trim() || !d.actionSteps?.trim() || !d.eligibility?.trim()) why.push("a card field is empty");
  if (/not confirmed on the official page/i.test(String((row as any)?.check_note ?? ""))) why.push("deadline not confirmed on the official page");
  // Pre-share checks (29 Dec 2026).
  if ((d.track === "jobs" || d.track === "internships") && isBoardHome(d.sourceUrl)) why.push("links to a board or careers home page, not the role's own posting");
  const routeIssue = applyRouteIssue(d.sourceUrl);
  if (routeIssue) why.push(`no direct application page: ${routeIssue}`);
  if (UMBRELLA_TITLE.test(d.title)) why.push("an umbrella page covering several programmes: split it into one row per university or role");
  const today = ctx.today ?? new Date().toISOString().slice(0, 10);
  if (d.expiresOn && d.expiresOn < today) why.push("expired");
  const lastOk = row?.last_verified_at ? String(row.last_verified_at).slice(0, 10) : null;
  if (d.verification === "verified" && lastOk && daysApart(lastOk, today) > 3) why.push(`last confirmed open on ${lastOk}: re-check before sending`);
  if (d.track === "jobs" && ctx.liveJobs) {
    const q = platformIntake(d, ctx.liveJobs);
    if (!q.allowed) why.push(q.reason ?? "platform cap");
  }
  if (ctx.live) {
    const dupe = ctx.live.find((l) => l.id !== d.id && (sameOpportunity(d, l).same || compatibleNearMatch(d, l)));
    if (dupe) why.push(`possible duplicate of live #${dupe.id} (${dupe.title.slice(0, 60)})`);
  }
  return { readyToAdd: why.length === 0, notReadyBecause: why };
}

const UMBRELLA_TITLE = /\b(\d{2,}|several|multiple|various)\s+(uk\s+|us\s+)?(universities|institutions|programmes|programs|roles|positions|vacancies)\b|\bGREAT Scholarships\b(?!.*\b(university|college|school)\b)/i;
function daysApart(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000);
}

export function newFindsFile(
  finds: Deal[],
  rowById: Map<number, OpportunityRow>,
  sourceNames: Map<number, string>,
  today: string,
  nowIso = new Date().toISOString(),
  live: Deal[] = [],
) {
  const liveJobs = live.filter((d) => d.track === "jobs");
  const recent = new Date(new Date(nowIso).getTime() - 36 * 3_600_000).toISOString();
  // Closing within 3 days: too late to add by the next sync.
  const soon = new Date(new Date(today).getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
  const items = finds.filter((d) => !d.expiresOn || d.expiresOn >= soon).map((d) => {
    const row = rowById.get(d.id);
    const firstSeen = row?.first_seen_at ? String(row.first_seen_at) : null;
    return {
      pipelineId: d.id,
      isNew: Boolean(firstSeen && firstSeen >= recent),
      firstSeen: firstSeen?.slice(0, 10) ?? null,
      foundBy: row?.source_id ? sourceNames.get(Number(row.source_id)) ?? null : null,
      leadUrl: row?.lead_url ?? null,
      ...readiness(d, row, { today, live, liveJobs }),
      checkNote: (row as any)?.check_note ?? null,
      lastVerifiedAt: row?.last_verified_at ? String(row.last_verified_at).slice(0, 10) : null,
      ...d,
    };
  });
  items.sort(
    (a, b) =>
      Number(b.readyToAdd) - Number(a.readyToAdd) ||
      Number(b.isNew) - Number(a.isNew) ||
      (a.expiresOn ?? "9999").localeCompare(b.expiresOn ?? "9999") ||
      a.pipelineId - b.pipelineId,
  );
  const byTrack = items.reduce((m: Record<string, number>, d) => ((m[d.track] = (m[d.track] ?? 0) + 1), m), {});
  return {
    date: today,
    about:
      "Listings the pipeline has found that are not in the live feed. Each passed the pipeline's checks; " +
      "'verification: verified' means confirmed on the organiser's page, 'pending' means not yet. " +
      "'readyToAdd: true' items (listed first) are confirmed on the funder's own page with who-can-apply settled and every card field filled; " +
      "the others say why in notReadyBecause. " +
      "Check the official page before adding. pipelineId is the pipeline's id, not a site id. Never read by the site.",
    counts: {
      total: items.length,
      new: items.filter((i) => i.isNew).length,
      readyToAdd: items.filter((i) => i.readyToAdd).length,
      readyByTrack: items.filter((i) => i.readyToAdd).reduce((m: Record<string, number>, d) => ((m[d.track] = (m[d.track] ?? 0) + 1), m), {}),
      byTrack,
    },
    finds: items,
  };
}

function writeNewFinds(finds: Deal[], rowById: Map<number, OpportunityRow>, sourceNames: Map<number, string>, today: string, live: Deal[]) {
  fs.mkdirSync("finds", { recursive: true });
  const body = newFindsFile(finds, rowById, sourceNames, today, new Date().toISOString(), live);
  fs.writeFileSync("finds/new-finds.json", JSON.stringify(body, null, 2) + "\n");
  fs.writeFileSync("pipeline-output/new-finds.json", JSON.stringify(body, null, 2));
}

async function main() {
  requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  const runId = await startRun("guardian");
  const today = todayLagos();
  const rows = await selectAll<OpportunityRow>("opportunities");
  const banned = new Set((await selectAll<{ id: number }>("banned_ids", "id")).map((b) => Number(b.id)));
  const previous = readPrevious();

  const result = buildFeed(rows, banned, previous, today);
  const rowById = new Map(rows.map((r) => [Number(r.id), r]));
  const prevIds = new Set(previous.map((d) => d.id));
  const { deals } = result;

  if (previous.length > 0 && deals.length < previous.length * MIN_FEED_RATIO) {
    result.ok = false;
    result.error = `feed would shrink from ${previous.length} to ${deals.length} listings; nothing was published`;
  } else if (deals.length === 0) {
    result.ok = false;
    result.error = "feed would be empty; nothing was published";
  }

  if (result.ok) {
    fs.mkdirSync("pipeline-output", { recursive: true });
    fs.writeFileSync(
      OUT_PATH,
      JSON.stringify({ generatedAt: new Date().toISOString(), count: deals.length, deals }, null, 2) + "\n",
    );
    result.published = MODE === "live";
  }

  const readStats = (name: string) => {
    try {
      return JSON.parse(fs.readFileSync(`pipeline-output/${name}`, "utf8"));
    } catch {
      return null;
    }
  };
  const harvest = readStats("harvest-stats.json");
  const verify = readStats("verify-stats.json");
  const scout = readStats("scout-stats.json");
  const seed = readStats("seed-stats.json");
  (result as any).calendar = readStats("calendar-stats.json");
  (result as any).tips = readStats("tips-stats.json");
  // Pipeline-only: live in the pipeline's feed, not in the live (Muse) feed.
  const pipelineOnly = deals.filter((d) => !prevIds.has(d.id) && rowById.get(d.id)?.origin === "pipeline");
  // Accuracy plan A6 / A7 / §9.
  const catFixes = categoryFixes(deals);
  const moves = catFixes.filter((c) => rowById.get(c.id)?.origin === "pipeline");
  for (const m of moves) {
    // The pipeline's own listings move to the tab lib/classify.ts gives them.
    await db().from("opportunities").update({ track: m.classify, check_note: `category ${m.raw} → ${m.classify} (lib/classify.ts)` }).eq("id", m.id);
  }
  const dupes = duplicateGroups(deals);
  const m9 = metrics(deals, rowById as any, verify, new Date().toISOString());
  (result as any).quality = {
    metrics: m9,
    categoryMoves: moves.map((c) => `${c.id} ${c.raw}→${c.classify}`),
    categoryFlags: catFixes.filter((c) => rowById.get(c.id)?.origin !== "pipeline"),
    duplicates: dupes,
    hides: verify?.hides ?? [],
    flags: verify?.flags ?? {},
    costTypeFixed: verify?.costTypeFixed ?? [],
    funderSearched: verify?.funderSearched ?? 0,
    funderFound: verify?.funderFound ?? [],
    funderSearchError: verify?.funderSearchError,
    eligFollowed: verify?.eligFollowed ?? 0,
    eligSettled: verify?.eligSettled ?? [],
    reopened: verify?.reopened ?? [],
  };
  (result as any).scorecard = {
    metrics: m9,
    museNew: seed?.museNew ?? null,
    alreadyFoundByPipeline: seed?.alreadyFound?.length ?? null,
    museOnly: seed?.museOnly?.length ?? null,
    pipelineOnlyLive: pipelineOnly.length,
    jobsBalance: quotaState(previous.filter((d) => d.track === "jobs")),
    pipelineOnlyByTrack: pipelineOnly.reduce((m: Record<string, number>, d) => ((m[d.track] = (m[d.track] ?? 0) + 1), m), {}),
  };
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync(
    "pipeline-output/scorecard.json",
    JSON.stringify({ date: today, ...(result as any).scorecard, seed, pipelineOnly: pipelineOnly.map((d) => ({ id: d.id, track: d.track, title: d.title, sourceUrl: d.sourceUrl, verification: d.verification })) }, null, 2),
  );

  // Shared new-finds file (idea 4): the pipeline's listings that are not
  // in the live feed, for Muse to check before adding anything. A separate
  // file in the repo, never deals.json.
  const sourceNames = new Map(
    (await selectAll<{ id: number; name: string }>("sources", "id,name")).map((s) => [Number(s.id), s.name]),
  );
  writeNewFinds(pipelineOnly, rowById, sourceNames, today, previous);

  // Disagreements with the live feed (Muse's, while in shadow mode) are
  // listed for review, never applied to it.
  const prevById = new Map(previous.map((d) => [d.id, d]));
  const disagreements = {
    removedByPipeline: previous
      // Agreed removals (banned_ids) waiting for Muse's feed to catch up are not disagreements.
      .filter((d) => rowById.get(d.id)?.status === "removed" && !banned.has(d.id) && !(d.expiresOn && d.expiresOn < today))
      .map((d) => ({ id: d.id, title: d.title, reason: rowById.get(d.id)?.status_reason ?? "" })),
    verifiedByPipelineOnly: deals
      .filter((d) => d.verification === "verified" && prevById.get(d.id)?.verification === "pending")
      .map((d) => ({ id: d.id, title: d.title })),
    pendingInPipelineOnly: deals
      .filter((d) => d.verification === "pending" && prevById.get(d.id)?.verification === "verified")
      .map((d) => ({ id: d.id, title: d.title })),
    // Live listings the pipeline's copy leaves out without removing them:
    // never a quiet gap, always with the reason.
    heldBackByPipeline: (() => {
      const outIds = new Set(deals.map((d) => d.id));
      const lintReason = new Map((result.lintHeld ?? []).map((h) => [h.id, h.reason]));
      return previous
        .filter((d) => !outIds.has(d.id) && !banned.has(d.id) && !(d.expiresOn && d.expiresOn < today) && rowById.get(d.id)?.status !== "removed")
        .map((d) => {
          const row = rowById.get(d.id);
          const reason =
            lintReason.get(d.id) ??
            (!row ? "not in the pipeline's copy yet" : row.status === "quarantined" ? `held back: ${row.status_reason ?? "awaiting checks"}` : "left out by the feed checks (invalid or expired)");
          return { id: d.id, title: d.title, reason };
        });
    })(),
  };
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync("pipeline-output/disagreements.json", JSON.stringify(disagreements, null, 2));
  (result as any).disagreements = {
    removedByPipeline: disagreements.removedByPipeline.length,
    verifiedByPipelineOnly: disagreements.verifiedByPipelineOnly.length,
    pendingInPipelineOnly: disagreements.pendingInPipelineOnly.length,
    removedIds: disagreements.removedByPipeline.map((d) => d.id),
    verifiedIds: disagreements.verifiedByPipelineOnly.map((d) => d.id),
    heldBack: disagreements.heldBackByPipeline.map((d) => `${d.id} (${d.reason})`),
  };
  fs.writeFileSync(
    "pipeline-output/disagreements.json",
    JSON.stringify({ ...disagreements, categoryFlags: (result as any).quality.categoryFlags, duplicates: (result as any).quality.duplicates }, null, 2),
  );

  const { deals: _omit, ...summary } = result;
  await finishRun(runId, result.ok, {
    ...summary,
    added: result.added.map((d) => d.id),
    unexplainedRemoved: result.unexplainedRemoved.map((d) => d.id),
    carriedOver: result.carriedOver.map((d) => d.id),
  });
  await sendReport(result, harvest, verify, scout);

  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith("guardian.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
