/**
 * Accuracy plan (approved 5 Dec 2026), pure checks run by the Guardian
 * on the feed it would publish:
 *   A6  category: lib/classify.ts decides the tab; a raw track that
 *       disagrees is flagged (and moved, for the pipeline's own listings).
 *   A7  duplicates already in the feed: same link or same title key.
 *   §9  metrics for the morning report and the 9 Dec review.
 */
import type { Deal } from "../lib/deals";
import { normalizeUrl as siteUrlKey, resolveDeal, titleKey } from "../lib/classify";
import { EXTRACT_TRACKS } from "./extract";
import { AGGREGATOR_HOST, hostOf, isSiteRoot, sameProgramme, titleKeys } from "./normalize";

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

/** A7: groups of listings in the feed that share a link or a title key. */
export function duplicateGroups(deals: Deal[]): { key: string; ids: number[]; titles: string[] }[] {
  const groups = new Map<string, Deal[]>();
  for (const d of deals) {
    const keys = [
      `url:${siteUrlKey(d.sourceUrl)}`,
      ...(titleKey(d.title) ? [`title:${titleKey(d.title)}`] : []),
      // The name before ":" or a dash, when it is at least four words.
      ...titleKeys(d.title).slice(1).map((k) => `name:${k}`),
    ];
    for (const k of keys) (groups.get(k) ?? groups.set(k, []).get(k)!).push(d);
  }
  const seen = new Set<string>();
  const out: { key: string; ids: number[]; titles: string[] }[] = [];
  for (const [key, ds] of groups) {
    if (ds.length < 2 || isSiteRoot(ds[0].sourceUrl) && key.startsWith("url:")) continue;
    const ids = [...new Set(ds.map((d) => d.id))].sort((a, b) => a - b);
    if (ids.length < 2) continue;
    const sig = ids.join(",");
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ key, ids, titles: ds.map((d) => d.title.slice(0, 70)) });
  }
  // Same programme worded differently (the pipeline's own dedupe rule):
  // "GSMA Innovation Fund Grant for AI-Enabled Financial Health" vs
  // "GSMA Innovation Fund for AI-Enabled Financial Health: £100,000 to …".
  const keyed = deals.map((d) => ({ d, keys: titleKeys(d.title) }));
  for (let i = 0; i < keyed.length; i++) {
    for (let j = i + 1; j < keyed.length; j++) {
      const a = keyed[i], b = keyed[j];
      if (a.d.id === b.d.id || !a.keys.some((x) => b.keys.some((y) => sameProgramme(x, y)))) continue;
      const ids = [a.d.id, b.d.id].sort((x, y) => x - y);
      const sig = ids.join(",");
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push({ key: "similar-title", ids, titles: [a.d.title.slice(0, 70), b.d.title.slice(0, 70)] });
    }
  }
  return out;
}

/** A1: the listing links to the organiser's own page (not an aggregator, short link or homepage). */
export function isDirectLink(d: Pick<Deal, "sourceUrl">): boolean {
  return !AGGREGATOR_HOST.test(hostOf(d.sourceUrl)) && !isSiteRoot(d.sourceUrl);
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
    duplicateGroups: duplicateGroups(deals).length,
    deadLinkRate: checked ? Math.round((1000 * dead) / checked) / 10 : null,
  };
}
