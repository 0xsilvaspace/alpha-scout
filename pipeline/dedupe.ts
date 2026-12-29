/**
 * The pipeline's duplicate rule, the same as the site's (lib/classify.ts,
 * commit 813bd04, 16 Dec 2026).
 *
 * Two listings are the same opportunity when:
 *   - they share a single-offer brand alias (FLOP airdrop, Speechmatics
 *     credit, Figma Starter, Gemini API free tier …), or
 *   - they share a link (host + path) or a title key, AND their titles are
 *     compatible (identity tokens equal, one containing the other without
 *     a general board absorbing a specific role, or Jaccard 0.5+).
 * They are never the same when their brand aliases differ, or when their
 * distinguishing categories conflict: language (Welo Hausa / Igbo /
 * Yoruba), programme level (Aradel graduate / undergraduate), audience
 * (Tavily student / researcher plans) or service direction
 * (Speech-to-Text / Text-to-Speech).
 *
 * The four root causes fixed on 16 Dec, and how this file avoids them:
 *   1. Shared generic URLs (Mercor /explore, ASCOMP /fullversion,
 *      pricing pages): a shared link only counts with compatible titles.
 *   2. Title key cut before the dash ("Welo Data"): titleKey() from
 *      lib/classify keeps the detail after the dash.
 *   3. Word-bag keys (Speech-to-Text = Text-to-Speech): titleKey() keeps
 *      direction phrases ordered, and direction conflicts never merge.
 *   4. Input drift: the pipeline imports the published deals.json, the
 *      same rows the site dedupes, and uses these same functions.
 *
 * The pipeline also looks a little wider when a NEW find comes in
 * (the extractor words titles differently from Muse): a near-identical
 * title by the pipeline's fingerprint is a candidate too, but it must
 * pass the same compatibility and conflict checks before it merges.
 */
import {
  aliasKey,
  hasDistinguishingConflict,
  normalizeUrl as siteUrlKey,
  sameSupplyDuplicate,
  titleKey,
  titlesCompatible,
} from "../lib/classify";
import { titleKeys } from "./normalize";

export interface Listing {
  title: string;
  sourceUrl: string;
}

/** The keys a listing is grouped by on the site: link, brand alias, title key. */
export function siteKeys(l: Listing): { kind: "url" | "alias" | "title"; key: string }[] {
  const out: { kind: "url" | "alias" | "title"; key: string }[] = [{ kind: "url", key: `url:${siteUrlKey(l.sourceUrl)}` }];
  const alias = aliasKey(l.title);
  if (alias) out.push({ kind: "alias", key: `alias:${alias}` });
  const tk = titleKey(l.title);
  if (tk) out.push({ kind: "title", key: `title:${tk}` });
  return out;
}

/**
 * Would the site merge these two listings? `via` is the shared key kind
 * that would merge them, or null when they stay separate.
 */
export function sameOpportunity(a: Listing, b: Listing): { same: boolean; via: "alias" | "url" | "title" | null } {
  const aa = aliasKey(a.title);
  const ab = aliasKey(b.title);
  if (aa && ab && aa !== ab) return { same: false, via: null };
  if (hasDistinguishingConflict(a.title, b.title)) return { same: false, via: null };
  // Identical titles at two different posting URLs on the same hiring
  // host are two distinct roles, matching lib/classify.ts (shared
  // fixture, 29 Dec 2026).
  const urlA = siteUrlKey(a.sourceUrl);
  const urlB = siteUrlKey(b.sourceUrl);
  const HIRING_HOST = /(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|smartrecruiters\.com|workdayjobs\.com|bamboohr\.com|recruitee\.com|teamtailor\.com)$/;
  if (
    a.title.trim().toLowerCase() === b.title.trim().toLowerCase() &&
    urlA !== urlB &&
    urlA.split("/")[0] === urlB.split("/")[0] &&
    HIRING_HOST.test(urlA.split("/")[0])
  )
    return { same: false, via: null };
  if (aa && aa === ab) return { same: true, via: "alias" };
  if (sameSupplyDuplicate(a, b)) return { same: true, via: "url" };
  const kb = new Set(siteKeys(b).map((k) => k.key));
  const shared = siteKeys(a).find((k) => k.kind !== "alias" && kb.has(k.key));
  if (!shared) return { same: false, via: null };
  return titlesCompatible(a.title, b.title) ? { same: true, via: shared.kind } : { same: false, via: null };
}

/**
 * A near-identical title found by the pipeline's own fingerprint (not a
 * shared site key) is only a duplicate when the site rules would also
 * allow the merge: no alias or category conflict, compatible titles.
 */
export function compatibleNearMatch(a: Listing, b: Listing): boolean {
  const aa = aliasKey(a.title);
  const ab = aliasKey(b.title);
  if (aa && ab && aa !== ab) return false;
  if (hasDistinguishingConflict(a.title, b.title)) return false;
  if (aa !== null && aa === ab) return true;
  if (!titlesCompatible(a.title, b.title)) return false;
  // Two different posting URLs on the same hiring host are two distinct
  // roles, even when one title sits inside the other: GiveDirectly's
  // Senior Software Engineer, Fundraising (job 4738257005) is not its
  // general Senior Software Engineer (job 4558349005). A repost under a
  // new id is a human call, not a near-match merge. The site already
  // keeps both visible; the pipeline must agree (shared fixture,
  // 29 Dec 2026).
  const urlA = siteUrlKey(a.sourceUrl);
  const urlB = siteUrlKey(b.sourceUrl);
  const HIRING_HOST = /(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|smartrecruiters\.com|workdayjobs\.com|bamboohr\.com|recruitee\.com|teamtailor\.com)$/;
  if (
    urlA !== urlB &&
    urlA.split("/")[0] === urlB.split("/")[0] &&
    HIRING_HOST.test(urlA.split("/")[0])
  )
    return false;
  // Without a shared site key, one title's words must sit inside the
  // other's: "Turing SWE Bench Engineer - C++" and "- Java" each have a
  // word the other lacks, so they stay apart; "GSMA Innovation Fund for
  // AI-Enabled Financial Health" sits inside the longer live title.
  const ka = titleKeys(a.title).map((k) => new Set(k.split(" ")));
  const kb = titleKeys(b.title).map((k) => new Set(k.split(" ")));
  const inside = (x: Set<string>, y: Set<string>) => [...x].every((t) => y.has(t));
  return ka.some((x) => kb.some((y) => inside(x, y) || inside(y, x)));
}
