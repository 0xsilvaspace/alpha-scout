/**
 * Second ways to check a listing when its page turns us away (HTTP 403,
 * 429, 503) or shows no text without JavaScript. Both use doors that
 * sites publish for automated readers, and both respect robots.txt:
 *
 *   1. The site's own RSS/Atom feed. If the listing is a post in it, the
 *      feed usually carries the full text, which the Verifier reads like
 *      the page itself.
 *   2. The site's sitemap. If the listing's URL is in it, the page still
 *      exists (so it is not dead), even though we can't read it.
 *
 * No proxies, no disguised requests. If a site blocks these too, the
 * listing simply stays "pending".
 */
import { USER_AGENT } from "./config";
import { declaredSitemaps, robotsAllow } from "./http";
import { normalizeUrl } from "./normalize";
import { parseFeed, type RawItem } from "./parse";

const FEED_PATHS = ["/feed/", "/rss.xml", "/feed.xml", "/atom.xml", "/index.xml", "/rss/"];
const SITEMAP_NAME_HINT = /post|page|job|opportunit|scholar|grant|fellow|program|call|news|article/i;

async function get(url: string, accept: string, maxBytes = 8_000_000): Promise<string | null> {
  try {
    if (!(await robotsAllow(url))) return null;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: accept },
      redirect: "follow",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  } catch {
    return null;
  }
}

/* ---------------- RSS ---------------- */

const feedCache = new Map<string, Promise<RawItem[]>>();

async function siteFeed(origin: string): Promise<RawItem[]> {
  if (!feedCache.has(origin)) {
    feedCache.set(
      origin,
      (async () => {
        for (const p of FEED_PATHS) {
          const body = await get(origin + p, "application/rss+xml,application/atom+xml,application/xml,text/xml");
          if (!body || !/<(rss|feed)[\s>]/i.test(body.slice(0, 2000))) continue;
          try {
            const items = parseFeed(body);
            if (items.length) return items;
          } catch {
            // Not a parseable feed; try the next path.
          }
        }
        return [];
      })(),
    );
  }
  return feedCache.get(origin)!;
}

/** The listing's own post in the site's feed, if the feed has enough of its text. */
export async function findInFeed(url: string): Promise<RawItem | null> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  const want = normalizeUrl(url);
  const item = (await siteFeed(origin)).find((i) => normalizeUrl(i.url) === want);
  return item && item.text.length >= 200 ? item : null;
}

/* ---------------- sitemap ---------------- */

const sitemapCache = new Map<string, Promise<Map<string, string | null>>>();

export function sitemapEntries(xml: string): { locs: { loc: string; lastmod: string | null }[]; children: string[] } {
  const isIndex = /<sitemapindex[\s>]/i.test(xml.slice(0, 3000));
  const blocks = xml.match(isIndex ? /<sitemap>[\s\S]*?<\/sitemap>/gi : /<url>[\s\S]*?<\/url>/gi) ?? [];
  const read = (b: string, tag: string) =>
    b.match(new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?([^<\\]]+)`, "i"))?.[1].trim() ?? null;
  const entries = blocks.map((b) => ({ loc: read(b, "loc") ?? "", lastmod: read(b, "lastmod") })).filter((e) => e.loc);
  return isIndex ? { locs: [], children: entries.map((e) => e.loc) } : { locs: entries, children: [] };
}

async function siteSitemap(origin: string): Promise<Map<string, string | null>> {
  if (!sitemapCache.has(origin)) {
    sitemapCache.set(
      origin,
      (async () => {
        const out = new Map<string, string | null>();
        const roots = (await declaredSitemaps(origin)).slice(0, 3);
        if (!roots.length) roots.push(`${origin}/sitemap.xml`);
        const queue = [...roots];
        let fetched = 0;
        while (queue.length && fetched < 8) {
          const body = await get(queue.shift()!, "application/xml,text/xml");
          fetched++;
          if (!body) continue;
          const { locs, children } = sitemapEntries(body);
          for (const l of locs) out.set(normalizeUrl(l.loc), l.lastmod);
          // Most likely child sitemaps first (posts, pages, jobs…), newest last in most indexes.
          queue.push(...children.filter((c) => SITEMAP_NAME_HINT.test(c)).reverse(), ...children.filter((c) => !SITEMAP_NAME_HINT.test(c)).reverse());
        }
        return out;
      })(),
    );
  }
  return sitemapCache.get(origin)!;
}

/** Whether the URL is listed in the site's sitemap, and its last-modified date. */
export async function findInSitemap(url: string): Promise<{ lastmod: string | null } | null> {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  const map = await siteSitemap(origin);
  const key = normalizeUrl(url);
  return map.has(key) ? { lastmod: map.get(key) ?? null } : null;
}
