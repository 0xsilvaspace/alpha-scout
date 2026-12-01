/**
 * Polite fetching: our own user agent, a timeout, robots.txt respected,
 * and conditional requests (ETag / Last-Modified) so a page that has not
 * changed costs one tiny 304 response and nothing else.
 */
import { createHash } from "node:crypto";
import { USER_AGENT } from "./config";

const TIMEOUT_MS = 20_000;

export interface FetchResult {
  status: number;
  notModified: boolean;
  body: string;
  etag: string | null;
  lastModified: string | null;
  finalUrl: string;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function politeFetch(
  url: string,
  opts: { etag?: string | null; lastModified?: string | null; accept?: string } = {},
): Promise<FetchResult> {
  if (!(await robotsAllow(url))) {
    throw new Error("blocked by robots.txt");
  }
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };
  if (opts.etag) headers["If-None-Match"] = opts.etag;
  if (opts.lastModified) headers["If-Modified-Since"] = opts.lastModified;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, redirect: "follow", signal: controller.signal });
    if (res.status === 304) {
      return { status: 304, notModified: true, body: "", etag: opts.etag ?? null, lastModified: opts.lastModified ?? null, finalUrl: url };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    return {
      status: res.status,
      notModified: false,
      body,
      etag: res.headers.get("etag"),
      lastModified: res.headers.get("last-modified"),
      finalUrl: res.url || url,
    };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error("timed out");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- robots.txt ---------------- */

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

/**
 * Rules that apply to us: the most specific group naming AlphaScoutBot,
 * otherwise the "*" group. Groups for other bots (GPTBot, AhrefsBot…)
 * are ignored, as the standard says.
 */
export function parseRobots(text: string): RobotsRule[] {
  const groups: { agents: string[]; rules: RobotsRule[] }[] = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if ((key === "allow" || key === "disallow") && current) {
      if (value) current.rules.push({ allow: key === "allow", pattern: value });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a.includes("alphascoutbot")));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

/** Google-style matching: * is any run of characters, $ anchors the end; longest rule wins, Allow wins ties. */
export function robotsAllows(rules: RobotsRule[], path: string): boolean {
  let best: RobotsRule | null = null;
  for (const r of rules) {
    const anchored = r.pattern.endsWith("$");
    const body = anchored ? r.pattern.slice(0, -1) : r.pattern;
    const re = new RegExp(
      "^" + body.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""),
    );
    if (!re.test(path)) continue;
    if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

/** Sitemap URLs a robots.txt declares. */
export function parseSitemaps(text: string): string[] {
  return [...text.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]);
}

const robotsCache = new Map<string, { rules: RobotsRule[]; sitemaps: string[] }>();

async function loadRobots(origin: string) {
  if (!robotsCache.has(origin)) {
    let entry = { rules: [] as RobotsRule[], sitemaps: [] as string[] };
    try {
      const res = await fetch(`${origin}/robots.txt`, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const text = await res.text();
        entry = { rules: parseRobots(text), sitemaps: parseSitemaps(text) };
      }
    } catch {
      // No robots.txt reachable: everything allowed, no sitemaps known.
    }
    robotsCache.set(origin, entry);
  }
  return robotsCache.get(origin)!;
}

export async function robotsAllow(url: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const { rules } = await loadRobots(u.origin);
  return robotsAllows(rules, u.pathname + u.search);
}

export async function declaredSitemaps(origin: string): Promise<string[]> {
  return (await loadRobots(origin)).sitemaps;
}
