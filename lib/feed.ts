/**
 * ALPHA SCOUT: GitHub deals feed, resolved per deployment.
 *
 * Production fetches deals.json at runtime from the main branch of the
 * public `0xsilvaspace/alpha-scout` GitHub repo
 * (raw.githubusercontent.com). The repo's deals.json is refreshed by a
 * scheduled sync (daily, around midnight WAT) from the daily listings
 * scan, so the live site updates without a redeploy.
 *
 * A preview deployment must NOT read main: that would show production
 * data under the preview's new UI and hide every feed change on the
 * branch under review (found 2026-12-29, preview showed main's 728
 * deals instead of the branch's 778). Preview therefore fetches
 * deals.json pinned to the exact commit being previewed, or, when no
 * commit is known, skips the fetch and keeps the baked-in snapshot in
 * lib/deals.ts, which is generated from the same commit's feed.
 * Local development also keeps the snapshot, so branch feed edits are
 * what a developer sees. Any fetch failure falls back silently to the
 * snapshot. Either way, page.tsx runs the deals through prepareDeals
 * (lib/classify.ts), which dedupes them and re-classifies them into
 * the display tracks.
 */

import type { Deal } from "./deals";

const FEED_REPO_RAW =
  "https://raw.githubusercontent.com/0xsilvaspace/alpha-scout";

/** The production live feed: main branch, refreshed by the nightly sync. */
export const LIVE_FEED_URL = `${FEED_REPO_RAW}/main/deals.json`;

/** Back-compat alias for the production feed URL. Prefer resolveFeedUrl. */
export const FEED_URL = LIVE_FEED_URL;

/**
 * Hostnames that serve production. Used only when the deployment
 * environment is unknown (system env vars not exposed), so production
 * keeps its live feed even then, while any other host (a preview
 * deployment URL, localhost) keeps this build's bundled snapshot.
 */
const PRODUCTION_HOSTS = new Set([
  "alphascout.silvaspace.me",
  "alpha-scout-vercel.vercel.app",
]);

export interface FeedEnvironment {
  /** Vercel deployment environment: "production", "preview" or "development". */
  vercelEnv?: string | null;
  /** Commit SHA this deployment was built from, when known. */
  commitSha?: string | null;
  /** Hostname serving this deployment, when known. */
  hostname?: string | null;
}

/**
 * Decide which feed this deployment reads. Returns null to mean "use
 * the bundled snapshot in lib/deals.ts, do not fetch".
 */
export function resolveFeedUrl(env: FeedEnvironment = {}): string | null {
  if (env.vercelEnv === "production") return LIVE_FEED_URL;
  if (env.vercelEnv === "preview") {
    return env.commitSha
      ? `${FEED_REPO_RAW}/${env.commitSha}/deals.json`
      : null;
  }
  if (env.vercelEnv === "development") return null;
  const hostname = env.hostname?.toLowerCase();
  if (hostname) {
    return PRODUCTION_HOSTS.has(hostname) ? LIVE_FEED_URL : null;
  }
  // No signal at all (server-side outside Vercel): keep the historic
  // live-feed behaviour rather than freezing on the snapshot.
  return LIVE_FEED_URL;
}

/** Feed URL for the browser, from the public system env vars Vercel sets. */
export function clientFeedUrl(): string | null {
  return resolveFeedUrl({
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV,
    commitSha: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
    hostname:
      typeof window !== "undefined" ? window.location.hostname : null,
  });
}

/** How long to wait for the live feed before falling back to the snapshot. */
const FEED_TIMEOUT_MS = 8000;

export interface LiveFeed {
  deals: Deal[];
  generatedAt: string;
}

function isValidDeal(d: unknown): d is Deal {
  if (typeof d !== "object" || d === null) return false;
  const o = d as Record<string, unknown>;
  return (
    typeof o.id === "number" &&
    typeof o.title === "string" &&
    typeof o.track === "string" &&
    typeof o.sourceUrl === "string" &&
    typeof o.estimatedValue === "string" &&
    typeof o.eligibility === "string" &&
    typeof o.costType === "string" &&
    typeof o.actionSteps === "string" &&
    typeof o.verification === "string" &&
    (o.valueUsd === null || typeof o.valueUsd === "number") &&
    (o.expiresOn === null || typeof o.expiresOn === "string") &&
    // Optional internship fields: absent, null, or one of the allowed
    // values. Anything else fails the whole feed, so null is accepted
    // here and treated as absent by the classifier. "remote" is allowed
    // because the pipeline now sets placement for jobs too.
    (o.placement === undefined ||
      o.placement === null ||
      o.placement === "nigeria" ||
      o.placement === "international" ||
      o.placement === "remote") &&
    (o.industry === undefined ||
      o.industry === null ||
      (typeof o.industry === "string" &&
        ["oil-gas", "engineering", "ai-tech", "banking-finance", "other"].includes(
          o.industry,
        )))
  );
}

/**
 * Fetch this deployment's feed (see resolveFeedUrl). Returns null when
 * the deployment should use the bundled snapshot, and on ANY failure
 * (network, timeout, non-200, malformed JSON, empty/invalid deals),
 * so the caller can fall back silently to the baked-in snapshot.
 */
export async function fetchLiveFeed(
  url: string | null = clientFeedUrl(),
): Promise<LiveFeed | null> {
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    if (typeof json !== "object" || json === null) return null;
    const { deals, generatedAt } = json as {
      deals?: unknown;
      generatedAt?: unknown;
    };
    if (!Array.isArray(deals) || deals.length === 0) return null;
    if (!deals.every(isValidDeal)) return null;
    return {
      deals: deals as Deal[],
      generatedAt:
        typeof generatedAt === "string"
          ? generatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
