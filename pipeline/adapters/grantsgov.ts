/**
 * Grants.gov (US federal grants), through its public, keyless API.
 * Useful for US Mission Nigeria / Embassy Abuja calls and US grants open
 * to foreign organisations. Source URL form: grantsgov://<keyword>
 * (e.g. grantsgov://Nigeria).
 *
 * The search only gives titles and dates, so each new notice's details
 * are fetched and then read by the normal Extractor, with all the usual
 * rules (open now, free, quoted evidence that Nigerians can apply).
 */
import { USER_AGENT } from "../config";

const API = "https://api.grants.gov/v1/api";

export interface GrantsGovHit {
  id: string;
  number?: string;
  title: string;
  agencyName?: string;
  openDate?: string;
  closeDate?: string;
  oppStatus?: string;
}

export function keywordFromUrl(url: string): string {
  return decodeURIComponent(url.replace(/^grantsgov:\/\//, "")).trim() || "Nigeria";
}

export function detailUrl(id: string): string {
  return `https://www.grants.gov/search-results-detail/${encodeURIComponent(id)}`;
}

async function post(path: string, body: object): Promise<any> {
  const res = await fetch(`${API}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`grants.gov ${path}: HTTP ${res.status}`);
  const json = await res.json();
  if (json?.errorcode && Number(json.errorcode) !== 0) throw new Error(`grants.gov ${path}: ${json.msg ?? json.errorcode}`);
  return json;
}

export async function searchGrantsGov(keyword: string, rows = 50): Promise<GrantsGovHit[]> {
  const json = await post("search2", { keyword, oppStatuses: "forecasted|posted", rows });
  const hits: any[] = json?.data?.oppHits ?? [];
  return hits.map((h) => ({ ...h, id: String(h.id) })).filter((h) => h.id && h.title);
}

/** All the readable text of one notice (synopsis, eligibility, award, dates). */
export async function fetchGrantsGovText(id: string): Promise<string> {
  const json = await post("fetchOpportunity", { opportunityId: Number(id) });
  const data = json?.data ?? {};
  const parts: string[] = [];
  const walk = (v: unknown, key = "") => {
    if (v == null) return;
    if (typeof v === "string" || typeof v === "number") {
      const s = String(v).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (s && s.length < 4000 && !/^(true|false)$/.test(s)) parts.push(key ? `${key}: ${s}` : s);
      return;
    }
    if (Array.isArray(v)) return v.slice(0, 20).forEach((x) => walk(x, key));
    if (typeof v === "object") for (const [k, x] of Object.entries(v as object)) walk(x, k);
  };
  walk(data.synopsis ?? data);
  return parts.join("\n").slice(0, 6000);
}
