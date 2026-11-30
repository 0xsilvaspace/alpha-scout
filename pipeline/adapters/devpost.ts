/**
 * Devpost's public hackathon list is already structured JSON, so it is
 * mapped by code with no AI call at all.
 */
import { USER_AGENT } from "../config";
import { fingerprint } from "../normalize";
import type { OpportunityRow } from "../db";

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** "Oct 01 - Dec 05, 2026" or "Nov 10, 2026 - Jan 15, 2027" -> "2026-12-05". */
export function devpostEndDate(range: string): string | null {
  const parts = range.split(/\s+-\s+/);
  const end = (parts[parts.length - 1] ?? "").trim();
  const m = end.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2})(?:,\s*(\d{4}))?$/);
  if (!m) return null;
  const year = m[3] ?? range.match(/(\d{4})\s*$/)?.[1];
  const month = MONTHS[m[1].toLowerCase()];
  if (!year || month === undefined) return null;
  return `${year}-${String(month + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

export function devpostPrize(html: string): { text: string; usd: number | null } {
  const text = String(html ?? "").replace(/<[^>]+>/g, "").trim();
  const usd = /^\$/.test(text) ? Number(text.replace(/[^0-9.]/g, "")) || null : null;
  return { text, usd };
}

/** Devpost hackathons below this total prize (US$) are skipped. */
export const MIN_PRIZE_USD = 1000;

function addDays(day: string, n: number): string {
  return new Date(new Date(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

export interface DevpostHackathon {
  id: number;
  title: string;
  url: string;
  open_state: string;
  invite_only: boolean;
  submission_period_dates: string;
  prize_amount: string;
  organization_name?: string | null;
  themes?: { name: string }[];
  displayed_location?: { location?: string };
}

export function mapDevpost(h: DevpostHackathon, sourceId: number, today: string): Omit<OpportunityRow, "id"> | null {
  if (h.open_state !== "open" || h.invite_only) return null;
  const location = h.displayed_location?.location ?? "";
  const online = /online/i.test(location);
  if (!online && !/nigeria|lagos|abuja/i.test(location)) return null;
  const expires = devpostEndDate(h.submission_period_dates ?? "");
  // Needs at least 2 days left to be worth listing.
  if (expires && expires < addDays(today, 2)) return null;
  const prize = devpostPrize(h.prize_amount);
  // Quality bar: Devpost lists many tiny local or practice events.
  if (!prize.usd || prize.usd < MIN_PRIZE_USD) return null;
  const themes = (h.themes ?? []).map((t) => t.name).slice(0, 3).join(", ");
  const title = h.title.replace(/\s+/g, " ").trim().slice(0, 140);
  return {
    title,
    track: "hackathons",
    estimated_value: prize.text && prize.text !== "$0" ? `${prize.text} in prizes` : "Prizes listed on the hackathon page",
    value_usd: prize.usd,
    eligibility: `${online ? "Online hackathon" : `In-person hackathon in ${location}`}${h.organization_name ? ` run by ${h.organization_name}` : ""}${themes ? ` (${themes})` : ""}. Most Devpost hackathons are open worldwide; check the rules for excluded countries.`,
    cost_type: "truly-free",
    expires_on: expires,
    source_url: h.url,
    requirements: "A Devpost account and a project submission that follows the hackathon rules.",
    action_steps:
      "1. Open the hackathon page and read the Rules tab, including country eligibility. 2. Register on Devpost for free. 3. Build your project during the submission period. 4. Submit the project with a demo video before the deadline.",
    verification: "pending",
    risk_note: "Some Devpost hackathons exclude certain countries; confirm Nigeria is eligible in the official rules.",
    status: "active",
    status_reason: null,
    pinned: false,
    fingerprint: fingerprint(title),
    origin: "pipeline",
    source_id: sourceId,
    lead_url: h.url,
  };
}

export async function fetchDevpost(baseUrl: string, maxPages = 6): Promise<DevpostHackathon[]> {
  const out: DevpostHackathon[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}page=${page}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { hackathons?: DevpostHackathon[] };
    const list = json.hackathons ?? [];
    out.push(...list);
    if (list.length === 0) break;
  }
  return out;
}
