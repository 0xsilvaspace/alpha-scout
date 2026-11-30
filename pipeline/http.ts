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

const robotsCache = new Map<string, string[]>();

/** Disallow rules that apply to us (User-agent: * or AlphaScoutBot). */
export function parseRobots(text: string): string[] {
  const rules: string[] = [];
  let applies = false;
  let sawRuleInGroup = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (sawRuleInGroup) {
        applies = false;
        sawRuleInGroup = false;
      }
      const ua = value.toLowerCase();
      if (ua === "*" || ua.includes("alphascoutbot")) applies = true;
    } else if (key === "disallow" || key === "allow") {
      sawRuleInGroup = true;
      if (applies && key === "disallow" && value) rules.push(value);
    }
  }
  return rules;
}

export async function robotsAllow(url: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const origin = u.origin;
  if (!robotsCache.has(origin)) {
    let rules: string[] = [];
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${origin}/robots.txt`, {
        headers: { "User-Agent": USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(t);
      if (res.ok) rules = parseRobots(await res.text());
    } catch {
      rules = [];
    }
    robotsCache.set(origin, rules);
  }
  const path = u.pathname + u.search;
  return !robotsCache.get(origin)!.some((rule) => {
    const prefix = rule.replace(/\*.*$/, "").replace(/\$$/, "");
    return prefix === "/" ? true : prefix.length > 0 && path.startsWith(prefix);
  });
}
