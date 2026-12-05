/** Turning feeds and pages into plain items, with no AI involved. */
import { XMLParser } from "fast-xml-parser";

export interface RawItem {
  key: string; // stable id: the post URL
  title: string;
  url: string;
  published: string | null; // ISO
  text: string; // plain text, trimmed
  links: string[]; // outbound links found in the post body
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  cdataPropName: "#cdata",
  processEntities: true,
  htmlEntities: true,
});

function str(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("#cdata" in o) return str(o["#cdata"]);
    if ("#text" in o) return str(o["#text"]);
    if ("@_href" in o) return str(o["@_href"]);
  }
  return "";
}

function asArray<T>(v: T | T[] | undefined): T[] {
  return v == null ? [] : Array.isArray(v) ? v : [v];
}

/** RSS 2.0 and Atom. */
export function parseFeed(xml: string): RawItem[] {
  const doc = parser.parse(xml);
  const items: RawItem[] = [];
  const rssItems = asArray(doc?.rss?.channel?.item);
  for (const it of rssItems) {
    const url = str(it.link).trim() || str(it.guid).trim();
    const html = str(it["content:encoded"]) || str(it.description);
    if (!url) continue;
    items.push({
      key: url,
      title: htmlToText(str(it.title)).slice(0, 300),
      url,
      published: toIso(str(it.pubDate) || str(it["dc:date"])),
      // Job feeds (We Work Remotely) carry where the role is open and when the post expires.
      text: [
        str(it.region) ? `Region: ${htmlToText(str(it.region))}.` : "",
        str(it.expires_at) ? `Post expires: ${str(it.expires_at).slice(0, 10)}.` : "",
        htmlToText(html),
      ].filter(Boolean).join(" ").slice(0, 6000),
      links: extractLinks(html, url),
    });
  }
  const atomEntries = asArray(doc?.feed?.entry);
  for (const it of atomEntries) {
    const linkEl = asArray(it.link).find((l: any) => !l?.["@_rel"] || l["@_rel"] === "alternate");
    const url = str(linkEl).trim();
    const html = str(it.content) || str(it.summary);
    if (!url) continue;
    items.push({
      key: url,
      title: htmlToText(str(it.title)).slice(0, 300),
      url,
      published: toIso(str(it.updated) || str(it.published)),
      text: htmlToText(html).slice(0, 6000),
      links: extractLinks(html, url),
    });
  }
  return items;
}

function toIso(s: string): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…",
};

/** Strip a page down to readable text. Scripts, styles and nav chrome go. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const SKIP_LINK_HOSTS =
  /(facebook|twitter|x|linkedin|instagram|youtube|whatsapp|t|telegram|pinterest|reddit|tiktok)\.(com|me|org)$|wa\.me$|bit\.ly$/i;

/** Absolute outbound links in a post body (where the official page usually is). */
export function extractLinks(html: string, base: string): string[] {
  const out = new Set<string>();
  let baseHost = "";
  try {
    baseHost = new URL(base).hostname;
  } catch {}
  for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, "&"), base);
      if (!/^https?:$/.test(u.protocol)) continue;
      if (SKIP_LINK_HOSTS.test(u.hostname.replace(/^www\./, ""))) continue;
      if (u.hostname === baseHost) continue;
      out.add(u.toString());
    } catch {}
    if (out.size >= 25) break;
  }
  return [...out];
}

/** The page's own links, kept for official listing pages. */
export function extractAllLinks(html: string, base: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, "&"), base);
      if (/^https?:$/.test(u.protocol)) out.add(u.toString());
    } catch {}
    if (out.size >= 150) break;
  }
  return [...out];
}

/** The main readable part of a page: <main> or <article> if present. */
export function mainHtml(html: string): string {
  const m = html.match(/<main[\s\S]*?<\/main>/i) ?? html.match(/<article[\s\S]*?<\/article>/i);
  return m ? m[0] : html;
}
