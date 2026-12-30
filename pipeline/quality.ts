/**
 * Accuracy plan (approved 5 Dec 2026), pure checks run by the Guardian
 * on the feed it would publish:
 *   A6  category: lib/classify.ts decides the tab; a raw track that
 *       disagrees is flagged (and moved, for the pipeline's own listings).
 *   A7  duplicates already in the feed: same link or same title key.
 *   §9  metrics for the morning report and the 9 Dec review.
 */
import type { Deal } from "../lib/deals";
import { resolveDeal } from "../lib/classify";
import { compatibleNearMatch, sameOpportunity, siteKeys } from "./dedupe";
import { EXTRACT_TRACKS } from "./extract";
import { AGGREGATOR_HOST, applyRouteIssue, hostOf, isSiteRoot, sameProgramme, titleKeys } from "./normalize";
export { applyRouteIssue };

export interface CategoryFix {
  id: number;
  title: string;
  raw: string;
  classify: string;
}

/** A6: listings whose raw track disagrees with the tab lib/classify.ts gives them. */
export function categoryFixes(deals: Deal[]): CategoryFix[] {
  const raws = new Set<string>(EXTRACT_TRACKS);
  const out: CategoryFix[] = [];
  for (const d of deals) {
    const shown = resolveDeal(d).track as string;
    if (shown !== d.track && raws.has(shown)) out.push({ id: d.id, title: d.title, raw: d.track, classify: shown });
  }
  return out;
}

/**
 * A7: duplicate groups in the feed, by the site's rule (pipeline/dedupe.ts
 * = lib/classify.ts since 16 Dec 2026).
 *   key "site": rows the site groups and shows once (the best one kept).
 *   key "near-match": two rows the site shows separately that the
 *     pipeline's wider near-title check thinks may be one opportunity,
 *     for review only.
 */
export function duplicateGroups(deals: Deal[]): { key: string; ids: number[]; titles: string[] }[] {
  const parent = deals.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const members = new Map<string, number[]>();
  deals.forEach((d, i) => {
    for (const k of siteKeys(d)) {
      for (const j of members.get(k.key) ?? []) {
        if (sameOpportunity(d, deals[j]).same) parent[find(i)] = find(j);
      }
      members.set(k.key, [...(members.get(k.key) ?? []), i]);
    }
  });
  const groups = new Map<number, number[]>();
  deals.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  const out: { key: string; ids: number[]; titles: string[] }[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    out.push({ key: "site", ids: g.map((i) => deals[i].id).sort((a, b) => a - b), titles: g.map((i) => deals[i].title.slice(0, 70)) });
  }
  const keyed = deals.map((d) => titleKeys(d.title));
  for (let i = 0; i < deals.length; i++) {
    for (let j = i + 1; j < deals.length; j++) {
      if (find(i) === find(j) || !keyed[i].some((x) => keyed[j].some((y) => sameProgramme(x, y)))) continue;
      if (!compatibleNearMatch(deals[i], deals[j])) continue;
      out.push({ key: "near-match", ids: [deals[i].id, deals[j].id].sort((a, b) => a - b), titles: [deals[i].title.slice(0, 70), deals[j].title.slice(0, 70)] });
    }
  }
  return out;
}

/** A1: the listing links to the organiser's own page (not an aggregator, short link or homepage). */
export function isDirectLink(d: Pick<Deal, "sourceUrl">): boolean {
  return !AGGREGATOR_HOST.test(hostOf(d.sourceUrl)) && !isSiteRoot(d.sourceUrl) && !applyRouteIssue(d.sourceUrl);
}

/**
 * Deadlines written in listing text that have already passed,
 * including prerequisite deadlines (admission or offer deadlines
 * before the scholarship deadline itself). The expiry sweep only
 * reads expiresOn, so a passed date in eligibility or
 * requirements must hold the listing for review instead of
 * showing it as open (Claude review 29 Dec 2026: Aradel,
 * Reach Oxford, Maastricht, Mastercard AUC).
 */
export function pastTextDeadline(
  d: Pick<Deal, "eligibility" | "requirements">,
  today: string,
): string | null {
  const months: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
  };
  const re =
    /\b(?:apply before|apply by|application deadline|deadline|closing date|applications close|closes? on|submitted by|submit by|complete application[^.]{0,40}?before|admission[^.]{0,30}?deadline|regular admission deadline)\b[^.]{0,60}?(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(20\d{2})/gi;
  for (const m of `${d.eligibility} ${d.requirements}`.matchAll(re)) {
    const iso = `${m[3]}-${months[m[2].toLowerCase().slice(0, 3)]}-${m[1].padStart(2, "0")}`;
    if (iso < today) return iso;
  }
  return null;
}

export interface Metrics {
  published: number;
  directLinkShare: number;
  verifiedWithin7DaysShare: number;
  pending: number;
  pendingMedianAgeDays: number | null;
  pendingOldestDays: number | null;
  miscategorised: number;
  duplicateGroups: number;
  deadLinkRate: number | null;
}

/** §9 metrics. `rows` gives last_verified_at and first_seen_at per id. */
export function metrics(
  deals: Deal[],
  rows: Map<number, { last_verified_at?: string | null; first_seen_at?: string | null }>,
  verify: { checked?: number; outcomes?: Record<string, number> } | null,
  nowIso: string,
): Metrics {
  const now = new Date(nowIso).getTime();
  const days = (iso: string) => Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  const pct = (n: number) => (deals.length ? Math.round((1000 * n) / deals.length) / 10 : 0);
  const pendingAges = deals
    .filter((d) => d.verification === "pending")
    .map((d) => rows.get(d.id)?.first_seen_at)
    .filter((x): x is string => Boolean(x))
    .map(days)
    .sort((a, b) => a - b);
  const checked = verify?.checked ?? 0;
  const dead = (verify?.outcomes?.dead ?? 0) + (verify?.outcomes?.["dead-once"] ?? 0);
  return {
    published: deals.length,
    directLinkShare: pct(deals.filter(isDirectLink).length),
    verifiedWithin7DaysShare: pct(deals.filter((d) => {
      const v = rows.get(d.id)?.last_verified_at;
      return v ? days(v) <= 7 : false;
    }).length),
    pending: deals.filter((d) => d.verification === "pending").length,
    pendingMedianAgeDays: pendingAges.length ? pendingAges[Math.floor(pendingAges.length / 2)] : null,
    pendingOldestDays: pendingAges.length ? pendingAges[pendingAges.length - 1] : null,
    miscategorised: categoryFixes(deals).length,
    duplicateGroups: duplicateGroups(deals).filter((g) => g.key === "site").length,
    deadLinkRate: checked ? Math.round((1000 * dead) / checked) / 10 : null,
  };
}
