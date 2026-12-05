/**
 * EU Funding & Tenders Portal: open and forthcoming EU calls (Horizon
 * Europe Africa Initiative, Global Health EDCTP3, Erasmus+ capacity
 * building, NDICI…). Public search API used by the portal itself.
 * Source URL form: eufunding://<search text> (e.g. eufunding://Africa).
 *
 * The API has no "eligible country" filter, so calls are searched by
 * text and every call's description then goes through the normal
 * Extractor and rules (quoted evidence that Nigerians/Africans can apply,
 * procurement tenders are not grants).
 */
import { USER_AGENT } from "../config";

const ENDPOINT = "https://api.tech.ec.europa.eu/search-api/prod/rest/search";
/** Status codes used by the portal: 31094501 forthcoming, 31094502 open. */
const OPEN_STATUSES = ["31094501", "31094502"];

export interface EuCall {
  id: string;
  title: string;
  url: string;
  deadline: string | null;
  text: string;
}

export function textFromUrl(url: string): string {
  return decodeURIComponent(url.replace(/^eufunding:\/\//, "")).trim() || "Africa";
}

const first = (v: unknown): string => {
  if (Array.isArray(v)) return v.length ? String(v[0] ?? "") : "";
  return v == null ? "" : String(v);
};

const strip = (s: string) =>
  s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** Turn one API result into a call, or null if it has no usable title/link. */
export function mapEuResult(r: any): EuCall | null {
  const md = r?.metadata ?? {};
  const id = first(md.identifier) || first(md.callIdentifier) || first(r?.reference);
  const title = strip(first(md.title) || first(r?.summary) || first(r?.content)).slice(0, 200);
  if (!title || !id) return null;
  const url =
    typeof r?.url === "string" && /^https?:\/\//.test(r.url) && !/\.json$/.test(r.url)
      ? r.url
      : `https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/topic-details/${encodeURIComponent(id.toLowerCase())}`;
  const deadlineRaw = first(md.deadlineDate) || first(md.endDate);
  const deadline = /^\d{4}-\d{2}-\d{2}/.test(deadlineRaw) ? deadlineRaw.slice(0, 10) : null;
  const desc = strip(first(md.descriptionByte) || first(md.description) || first(md.objective) || first(r?.content) || "");
  const extra = [first(md.callTitle), first(md.frameworkProgramme), first(md.typesOfAction)].map(strip).filter(Boolean);
  // Budget and conditions, when the API returns them, so the topic can be
  // verified without the JavaScript-only topic page.
  const more = ["budgetOverview", "topicConditions", "conditions", "eligibilityConditions", "supportInfo"]
    .map((k) => strip(first(md[k])))
    .filter((t) => t && t !== "[]" && t !== "{}")
    .map((t) => t.slice(0, 1500));
  return {
    id,
    title,
    url,
    deadline,
    text: [`Call: ${extra.join(" | ")}`, deadline ? `Deadline: ${deadline}` : "", desc, ...more].filter(Boolean).join("\n").slice(0, 7000),
  };
}

export async function searchEuCalls(text: string, pageSize = 50): Promise<EuCall[]> {
  const query = { bool: { must: [{ terms: { status: OPEN_STATUSES } }] } };
  const qs = `apiKey=SEDIA&text=${encodeURIComponent(text)}&pageSize=${pageSize}&pageNumber=1`;
  const headers = { Accept: "application/json", "User-Agent": USER_AGENT };

  // The portal sends its query as multipart parts; fall back to a JSON body.
  const form = new FormData();
  form.append("query", new Blob([JSON.stringify(query)], { type: "application/json" }));
  form.append("languages", new Blob([JSON.stringify(["en"])], { type: "application/json" }));
  let res = await fetch(`${ENDPOINT}?${qs}`, { method: "POST", headers, body: form, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    res = await fetch(`${ENDPOINT}?${qs}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(query),
      signal: AbortSignal.timeout(30_000),
    });
  }
  if (!res.ok) throw new Error(`EU portal search: HTTP ${res.status}`);
  const json = (await res.json()) as { results?: unknown[]; totalResults?: number };
  const calls = (json.results ?? []).map(mapEuResult).filter((c): c is EuCall => c !== null);
  console.log(`EU portal "${text}": ${json.totalResults ?? "?"} results, ${calls.length} usable`);
  // One call can appear once per language/version; keep the first per id.
  const seen = new Set<string>();
  return calls.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

/** The topic identifier in a portal topic-details link, e.g. ERASMUS-EDU-2027-CBHE-REGION-9. */
export function euTopicId(url: string): string | null {
  const m = url.match(/ec\.europa\.eu\/info\/funding-tenders\/opportunities\/portal\/screen\/opportunities\/topic-details\/([^/?#]+)/i);
  return m ? decodeURIComponent(m[1]).toUpperCase() : null;
}

/** One open or forthcoming topic by identifier, read from the portal's search API. */
export async function euTopic(id: string): Promise<EuCall | null> {
  const calls = await searchEuCalls(id, 20);
  return calls.find((c) => c.id.toUpperCase() === id.toUpperCase()) ?? null;
}
