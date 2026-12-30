/**
 * The Verifier and Re-checker. Run daily between the Harvester and the
 * Guardian.
 *
 * Every live (or held-back) listing has a next_check_at. Each run takes
 * the listings that are due, most urgent first, and opens their page:
 *
 *   - dead link (404/410 or unknown domain) twice in a row -> removed;
 *   - blocked, rate-limited or slow sites are NOT treated as dead, just
 *     retried later;
 *   - page unchanged since the last check -> no AI call, rescheduled;
 *   - page new or changed -> the AI reads it, then judge() decides:
 *       official page, open, open to Nigerians, no fee -> verified
 *       closed / deadline passed / fee / not for Nigerians -> removed
 *       a blog page that links to the funder -> listing moves to the
 *         funder's link and is checked again next run
 *       anything unclear -> left as it is, checked again in a week.
 *
 * Schedule: closing within 7 days -> daily; pending -> every 3 days;
 * verified -> weekly. Pinned listings are checked but never removed.
 * A run never removes more than REMOVAL_CAP listings; the rest wait.
 */
import fs from "node:fs";
import { requireEnv, todayLagos, USER_AGENT } from "./config";
import { db, finishRun, selectAll, startRun, type OpportunityRow } from "./db";
import { AiBudgetExhausted, AiUnavailable, aiCallsUsed, callGemini, setAiBudget } from "./extract";
import { robotsAllow, sha256 } from "./http";
import { findInFeed, findInSitemap } from "./alt-source";
import { AGGREGATOR_HOST, hasEligibilityEvidence, hostOf, isSiteRoot, normalizeUrl, pageNamesListing, staleOn } from "./normalize";
import { SearchUnavailable, tavilySearch, type SearchHit } from "./adapters/tavily";
import { euTopic, euTopicId } from "./adapters/eufunding";
import { extractAllLinks, htmlToText, mainHtml } from "./parse";

function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
export const MAX_CHECKS = int("VERIFY_MAX_CHECKS", 150);
export const MAX_VERIFY_AI_CALLS = int("VERIFY_MAX_AI_CALLS", 60);
export const VERIFY_BATCH = int("VERIFY_AI_BATCH", 3);
/** Listings per run that may try the site's RSS feed / sitemap when the page itself is blocked. */
export const MAX_ALT = int("VERIFY_MAX_ALT", 60);
/** Checks a night kept for re-reading listings hidden as closed in the last 28 days. */
export const REOPEN_SLOTS = int("VERIFY_REOPEN_SLOTS", 20);
/** Web searches a night for the funder's own page of listings that only have a blog/aggregator link (Tavily credits). */
export const MAX_FUNDER_SEARCH = int("VERIFY_MAX_FUNDER_SEARCH", 12);
/** Funder pages silent on who can apply: linked eligibility/guidelines pages read a night. */
export const MAX_ELIG_FOLLOW = int("VERIFY_MAX_ELIG_FOLLOW", 15);

export type Row = OpportunityRow & {
  last_checked_at: string | null;
  next_check_at: string | null;
  page_hash: string | null;
  dead_checks: number;
  closed_checks?: number;
  status_changed_at?: string | null;
  check_note: string | null;
  last_verified_at: string | null;
};

/* ---------------- fetching ---------------- */

export type PageCheck =
  | { kind: "ok"; html: string; finalUrl: string }
  | { kind: "dead"; detail: string }
  | { kind: "transient"; detail: string }
  | { kind: "blocked"; detail: string };

export async function checkPage(url: string): Promise<PageCheck> {
  try {
    if (!(await robotsAllow(url))) return { kind: "blocked", detail: "robots.txt" };
  } catch {
    // robots.txt unreachable: carry on, the page fetch decides.
  }
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404 || res.status === 410) return { kind: "dead", detail: `HTTP ${res.status}` };
    if (!res.ok) return { kind: "transient", detail: `HTTP ${res.status}` };
    const type = res.headers.get("content-type") ?? "";
    if (type && !/html|xml|text/i.test(type)) return { kind: "transient", detail: `not a web page (${type.split(";")[0]})` };
    return { kind: "ok", html: (await res.text()).slice(0, 1_500_000), finalUrl: res.url || url };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    const code = err.cause?.code ?? "";
    if (code === "ENOTFOUND") return { kind: "dead", detail: "domain not found" };
    return { kind: "transient", detail: err.name === "TimeoutError" ? "timed out" : code || err.message.slice(0, 80) };
  }
}

/* ---------------- AI reading ---------------- */

export interface Reading {
  ref: string;
  pageMatches: boolean;
  isOfficialPage: boolean;
  state: "open" | "upcoming" | "closed" | "unclear";
  deadline: string;
  openToNigerians: "yes" | "no" | "unclear";
  feeRequired: boolean;
  officialUrl: string;
  note: string;
  eligibilityEvidence?: string;
  /** "no" only when the page itself says there is no money, funded place or prize. */
  noValue?: boolean;
  /** The page's own words that THIS opportunity closed, when state is "closed". */
  closedEvidence?: string;
  /** A3: what access costs, per the page. */
  costOnPage?: "truly-free" | "free-tier" | "free-trial-card" | "paid" | "unclear";
  /** A4: the main amount exactly as the page states it ("" if none), and in US dollars (0 if none). */
  valueOnPage?: string;
  valueUsdOnPage?: number;
  /** True only when this page itself shows a visible apply, register, submit, claim or signup route for THIS opportunity. */
  hasApplyRoute?: boolean;
}

const SCHEMA = {
  type: "OBJECT",
  properties: {
    checks: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          ref: { type: "STRING" },
          pageMatches: { type: "BOOLEAN" },
          isOfficialPage: { type: "BOOLEAN" },
          state: { type: "STRING", enum: ["open", "upcoming", "closed", "unclear"] },
          deadline: { type: "STRING" },
          openToNigerians: { type: "STRING", enum: ["yes", "no", "unclear"] },
          feeRequired: { type: "BOOLEAN" },
          officialUrl: { type: "STRING" },
          note: { type: "STRING" },
          eligibilityEvidence: { type: "STRING" },
          noValue: { type: "BOOLEAN" },
          closedEvidence: { type: "STRING" },
          costOnPage: { type: "STRING", enum: ["truly-free", "free-tier", "free-trial-card", "paid", "unclear"] },
          valueOnPage: { type: "STRING" },
          valueUsdOnPage: { type: "NUMBER" },
          hasApplyRoute: { type: "BOOLEAN" },
        },
        required: ["ref", "pageMatches", "isOfficialPage", "state", "deadline", "openToNigerians", "feeRequired", "officialUrl", "note", "eligibilityEvidence", "noValue", "closedEvidence", "costOnPage", "valueOnPage", "valueUsdOnPage", "hasApplyRoute"],
      },
    },
  },
  required: ["checks"],
};

function system(): string {
  return `You check listings for Alpha Scout, a free directory of opportunities for Nigerians. Today is ${todayLagos()} (Africa/Lagos).
For each listing you get what Alpha Scout says about it and the text of the web page it links to. Return one object per listing, with its ref.
- pageMatches: true only if the page is clearly about this same opportunity.
- isOfficialPage: true only if the page is published by the organisation that runs or funds the opportunity (not a blog, aggregator or news site).
- deadline: the FINAL closing date. Priority, early-bird or first-round deadlines are not final. If the page mentions an extension, use the extended date.
- Banners, sidebars and lists about OTHER items ("Today's giveaway", "More giveaways", related posts, "ended" badges on other offers) say nothing about this opportunity: ignore them when deciding state.
- closedEvidence: when state is "closed", copy the exact words from the page that say THIS opportunity has closed or ended (or its past closing date); otherwise "".
- state: "open" only if the page says applications for THIS opportunity are open now or gives a closing date that is today or later; "upcoming" if it says they will open; "closed" only if it says applications have closed, gives a closing date BEFORE today, or says the programme ended; otherwise "unclear". A deadline of today means still open. A general page (an education fair, a newsletter sign-up, "applications usually open in…") is "unclear". A page that shows no dates and no closed wording is "unclear", not "closed".
- deadline: the closing date as YYYY-MM-DD if the page states one, otherwise "".
- openToNigerians: "yes" ONLY if the page itself says who can apply and that includes Nigerians (Nigeria, all of Africa, sub-Saharan Africa, developing/low- and middle-income countries, worldwide, all countries, any nationality, international applicants); copy those exact words into eligibilityEvidence. "no" if it limits applicants to other named countries, citizens, residents or regions. "unclear" otherwise, including when it is simply held in some country. Leave eligibilityEvidence "" unless "yes".
- feeRequired: true if applicants must pay to take part: application, processing, activation, registration, entry or team fees. Adding a card or payment method that is not charged is NOT a fee, and neither is an optional paid upgrade.
- For free tools, credits, plans and accounts: state "open" only if the page itself shows the free offer available now (a free plan, $0 price, or the credit amount). If the free offer is gone or only a paid plan is shown, state "closed".
- hasApplyRoute: true ONLY if this page itself shows a clearly visible way to apply, register, submit, claim or sign up for THIS opportunity (an Apply button or link, an application form, a signup or claim button). An announcement or call page with no visible apply route is false, even if the opportunity is real. A URL printed only inside an image or poster is false.
- officialUrl: if this is not the official page, or it is a generic or shared page that does not name this listing, or hasApplyRoute is false, the URL of the direct application, claim or signup page for this opportunity (chosen ONLY from the links listed); otherwise "".
- noValue: true ONLY if the page itself says there is no money, funded place or prize for this opportunity ("no awards", "recognition only", "unpaid", "self-funded", "no stipend"), or if the listing claims a cash amount, grant or prize that the page plainly contradicts. Otherwise false, including when the page simply does not mention money.
- costOnPage: what getting it costs, per the page: "truly-free" (free with no card and no trial, e.g. a giveaway, free credits, a free product), "free-tier" (a free plan of a paid product, no card needed), "free-trial-card" (a free trial that needs a card), "paid" (payment or subscription before access), "unclear" if the page doesn't say. For scholarships, fellowships, grants, jobs and similar, "truly-free" unless applicants must pay.
- valueOnPage: the main amount the page states for this opportunity, copied as written ("EUR 1,400 a month", "$50,000 in prizes", "$300 in credits"), or "" if it states none. valueUsdOnPage: that amount in US dollars (largest single cash figure), 0 if none.
- note: a few words on anything important, or "".
Judge only from the page text. If the page is empty, a login wall, or about something else, set pageMatches=false and state="unclear".`;
}

export async function readPages(
  items: { ref: string; row: Row; text: string; links: string[] }[],
): Promise<Reading[]> {
  const user = items
    .map((it) =>
      [
        `### ref: ${it.ref}`,
        `listing title: ${it.row.title}`,
        `listing says: ${it.row.estimated_value} (≈US$${it.row.value_usd ?? 0}) | cost: ${it.row.cost_type} | eligibility: ${it.row.eligibility} | deadline: ${it.row.expires_on ?? "none given"}`,
        `page url: ${it.row.source_url}`,
        it.links.length ? `links:\n${it.links.map((l) => `- ${l}`).join("\n")}` : "links: (none)",
        `page text:\n${it.text}`,
      ].join("\n"),
    )
    .join("\n\n");
  const out = await callGemini<{ checks?: Reading[] }>(system(), user, SCHEMA);
  return Array.isArray(out.checks) ? out.checks : [];
}

/* ---------------- funder pages and eligibility pages (pure, tested) ---------------- */

const FUNDER_TRACKS = new Set(["grants", "scholarships", "fellowships", "competitions", "hackathons"]);
const SOCIAL_HOST = /(^|\.)(linkedin|facebook|instagram|x|twitter|tiktok|youtube|reddit|medium|quora|t|telegram|whatsapp)\.(com|me|org)$/i;
/** Repost blogs and listing sites that are not in AGGREGATOR_HOST: never a funder's own page. */
const REPOST_HOST =
  /(^|\.)(scholarshipbob|afri-carrieres|developmentaid|menterprise|opportunitiesradar|scholarshipunion|scholarshipsads|scholarshiptab|ukscholarships|uscholarships|scholarshipair|myschoolgist|schoolnews|legit|nigerianbulletin|allschool|crispng|primeprogressng|fellowshipsguide|opportunitiesfeed|grantable|instrumentl|startupgrantsindia|eufundingportal|euagenda|nextbillion|vc4a|impactpool|untalent|devex|gksscholarship|daadscholarship|globalscholarships|scholyhub|scholarshipsforafricans|pathlins|mabumbe|zabursaries|tuitionfreetrek)\.[a-z.]+$/i;

export function isRepostHost(host: string): boolean {
  return AGGREGATOR_HOST.test(host) || SOCIAL_HOST.test(host) || REPOST_HOST.test(host);
}

/** A listing whose only link is a blog, aggregator or social post: worth a search for the funder's own page. */
export function needsFunderSearch(row: Pick<Row, "track" | "source_url">): boolean {
  return FUNDER_TRACKS.has(row.track) && isRepostHost(hostOf(row.source_url));
}

/** Search results that could be the funder's own page: no blogs, social posts, site roots or PDFs; one per site. */
export function funderCandidates(row: Pick<Row, "source_url">, hits: SearchHit[], max = 2): string[] {
  const own = hostOf(row.source_url);
  const out: string[] = [];
  for (const h of hits) {
    const host = hostOf(h.url);
    if (!host || host === own || isRepostHost(host) || isSiteRoot(h.url) || /\.pdf($|[?#])/i.test(h.url)) continue;
    if (out.some((u) => hostOf(u) === host)) continue;
    out.push(h.url);
    if (out.length >= max) break;
  }
  return out;
}

const ELIG_LINK = /eligib|criteria|who-can-apply|who-should-apply|who-may-apply|guideline|faq|how-to-apply|call-for|terms-and-conditions|requirements/i;
/** Links on the funder's own site that usually say who can apply. */
export function eligibilityLinks(links: string[], pageUrl: string, max = 2): string[] {
  const host = hostOf(pageUrl);
  const page = normalizeUrl(pageUrl);
  const out: string[] = [];
  for (const l of links) {
    if (hostOf(l) !== host || normalizeUrl(l) === page || /\.(pdf|docx?|xlsx?)($|[?#])/i.test(l)) continue;
    if (!ELIG_LINK.test(l)) continue;
    if (!out.includes(l)) out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

/** An EU Funding & Tenders topic read through the portal's search API (the topic page itself needs JavaScript). */
async function euTopicCheck(url: string): Promise<PageCheck> {
  const id = euTopicId(url);
  if (!id) return checkPage(url);
  try {
    const call = await euTopic(id);
    if (!call) return { kind: "transient", detail: `topic ${id} not among open or forthcoming EU calls` };
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const html = `<main><h1>${esc(call.title)}</h1><p>Topic ${esc(call.id)} on the EU Funding &amp; Tenders Portal (official).</p>${call.text.split("\n").map((p) => `<p>${esc(p)}</p>`).join("")}</main>`;
    return { kind: "ok", html, finalUrl: url };
  } catch (e) {
    return { kind: "transient", detail: `EU search API: ${(e as Error).message.slice(0, 80)}` };
  }
}

/* ---------------- decisions (pure, tested) ---------------- */

const PARTNERS: [RegExp, string][] = [
  [/(^|\.)winningpc\.com$/i, "WinningPC"],
  [/(^|\.)giveawayoftheday\.com$/i, "Giveaway of the Day"],
  [/(^|\.)ashampoo\.com$/i, "Ashampoo"],
];
export function partnerName(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return PARTNERS.find(([re]) => re.test(host))?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * A3/A4/A9 corrections from an official reading: cost type and the dollar
 * value when the page proves them, and flags (never silent changes) when
 * the page doesn't state the value or the deadline.
 */
export function corrections(row: Row, reading: Reading, deadline: string | null): { patch: Record<string, unknown>; notes: string[]; flags: string[] } {
  const patch: Record<string, unknown> = {};
  const notes: string[] = [];
  const flags: string[] = [];
  const cost = reading.costOnPage;
  if (cost && cost !== "unclear" && cost !== "paid" && cost !== row.cost_type) {
    patch.cost_type = cost;
    notes.push(`cost type ${row.cost_type} → ${cost} per its page`);
  }
  const pageUsd = Number(reading.valueUsdOnPage ?? 0);
  const rowUsd = Number(row.value_usd ?? 0);
  if (pageUsd > 0 && rowUsd > 0 && Math.abs(pageUsd - rowUsd) / Math.max(pageUsd, rowUsd) > 0.25) {
    // Correct the dollar figure; the headline text stays for Kenneth/Muse unless only the number moved.
    patch.value_usd = Math.round(pageUsd);
    notes.push(`value ≈US$${rowUsd} → ≈US$${Math.round(pageUsd)} per its page ("${(reading.valueOnPage ?? "").slice(0, 60)}")`);
    flags.push("value-corrected");
  } else if (rowUsd > 0 && pageUsd === 0 && !reading.valueOnPage) {
    flags.push("value-not-on-page");
  }
  if (row.expires_on && !deadline) flags.push("deadline-not-on-page");
  return { patch, notes, flags };
}

/** Held back (not removed): the Verifier lets it through once the organiser's page confirms it open. */
export const NOT_OPEN_YET = "not open yet (watched on the calendar)";
const HOLD_UNTIL_OPEN = { status: "quarantined" as const, status_reason: "a third-party page says closed" };

export function isFormUrl(url: string): boolean {
  return /^https?:\/\/(docs\.google\.com\/forms|forms\.gle|forms\.office\.com|forms\.cloud\.microsoft|[^/]*typeform\.com|[^/]*jotform\.com|tally\.so|airtable\.com)/i.test(url);
}

/** A form that has stopped taking applications (Google Forms and similar show this server-side). */
export const FORM_CLOSED = /no longer accepting responses|is not accepting responses|this form (is|has been) closed|form is no longer (open|available)|applications? (are|is) (now )?closed|we are no longer accepting applications/i;

/** Tracks whose whole point is money, a funded place or a prize. */
const MONEY_TRACKS = new Set(["grants", "scholarships", "fellowships", "competitions", "hackathons"]);

export type Outcome =
  | "verified"
  | "not-open-yet"
  | "value-and-deadline-not-on-page"
  | "still-verified"
  | "closed"
  | "fee"
  | "not-eligible"
  | "moved-to-official"
  | "unclear"
  | "dead"
  | "dead-once"
  | "transient"
  | "blocked"
  | "unchanged"
  | "exists"
  | "no-value"
  | "closed-once"
  | "deadline-unconfirmed"
  | "form-closed"
  | "reopened";

export interface Judgement {
  outcome: Outcome;
  remove: boolean;
  reason: string;
  patch: Record<string, unknown>;
  /** A3/A4/A9 flags for the report (value-corrected, value-not-on-page, deadline-not-on-page). */
  flags?: string[];
}

const DAY = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function nextCheck(row: Pick<Row, "expires_on" | "verification">, today: string, now = Date.now()): string {
  const soon =
    row.expires_on !== null &&
    (new Date(row.expires_on).getTime() - new Date(today).getTime()) / DAY <= 7;
  const days = soon ? 1 : row.verification === "verified" ? 7 : 3;
  return new Date(now + days * DAY - 3_600_000).toISOString(); // an hour early, so a daily run never just misses it
}

function stripLeadNotes(note: string): string {
  return note
    .replace(/\s*Found via [^;]+; check the funder's own page before applying\./g, "")
    .replace(/\s*Eligibility for Nigerians is not stated clearly\./g, "")
    .trim();
}

export function judge(
  row: Row,
  check: PageCheck,
  readingIn: Reading | null,
  pageHash: string | null,
  links: string[],
  today: string,
  now = Date.now(),
): Judgement {
  const checkedAt = new Date(now).toISOString();
  const base = { last_checked_at: checkedAt };
  let reading = readingIn;

  if (check.kind === "dead") {
    const dead = row.dead_checks + 1;
    if (dead >= 2) {
      return { outcome: "dead", remove: true, reason: `dead link (${check.detail}, twice)`, patch: { ...base, dead_checks: dead, check_note: check.detail } };
    }
    return {
      outcome: "dead-once", remove: false, reason: check.detail,
      patch: { ...base, dead_checks: dead, check_note: `${check.detail}; rechecking`, next_check_at: new Date(now + 2 * DAY - 3_600_000).toISOString() },
    };
  }
  if (check.kind === "transient" || check.kind === "blocked") {
    return {
      outcome: check.kind, remove: false, reason: check.detail,
      patch: { ...base, check_note: check.detail, next_check_at: new Date(now + 3 * DAY - 3_600_000).toISOString() },
    };
  }

  const schedule = { ...base, dead_checks: 0, closed_checks: 0, page_hash: pageHash };
  if (!reading) {
    return { outcome: "unchanged", remove: false, reason: "page unchanged", patch: { ...schedule, next_check_at: nextCheck(row, today, now) } };
  }

  const deadline = DATE_RE.test(reading.deadline) && !Number.isNaN(new Date(reading.deadline).getTime()) ? reading.deadline : null;

  // A1 partner exception: giveaways claimed through a named partner site
  // (WinningPC, Giveaway of the Day, Ashampoo) — the partner's page is the
  // claim route, so it can confirm or close the offer.
  const partner = partnerName(row.source_url);
  if (partner && reading.pageMatches && !reading.isOfficialPage) reading = { ...reading, isOfficialPage: true, note: `claimed through ${partner}${reading.note ? `; ${reading.note}` : ""}` };

  if (reading.pageMatches) {
    // "Closed" must agree with the dates: the AI sometimes calls a future
    // deadline closed ("closes 8 Dec" read as "closed on 8 Dec"). A stated
    // deadline of today or later (on the page or on the listing) means the
    // page is re-read tomorrow, never removed today.
    // The listing's own later deadline also wins over an earlier date on the
    // page: that date is often a priority deadline or a stale date the
    // organiser has since extended elsewhere (Obama Leaders, People Powered).
    const futureDeadline =
      (deadline !== null && deadline >= today) || (row.expires_on !== null && row.expires_on >= today);
    const saysClosed = reading.state === "closed" || (deadline !== null && deadline < today && reading.state !== "open" && reading.state !== "upcoming");
    // Only the organiser's own page can close a listing: a giveaway site or
    // blog saying "ended" may only mean that channel ended.
    if (saysClosed && !reading.isOfficialPage && !futureDeadline) {
      const allowed = new Set(links.map(normalizeUrl));
      if (reading.officialUrl && allowed.has(normalizeUrl(reading.officialUrl)) && !isSiteRoot(reading.officialUrl) && normalizeUrl(reading.officialUrl) !== normalizeUrl(row.source_url)) {
        return {
          outcome: "moved-to-official", remove: false, reason: "a third-party page says closed; checking the organiser's page",
          patch: { ...schedule, ...HOLD_UNTIL_OPEN, page_hash: null, source_url: reading.officialUrl, lead_url: row.lead_url ?? row.source_url, check_note: "third-party page says closed; moved to the organiser's link and held back until it shows the call open", next_check_at: checkedAt },
        };
      }
      // Not removed (only the organiser can close it), but not shown either
      // until the organiser's page shows it open.
      return {
        outcome: "unclear", remove: false, reason: "only a third-party page says closed",
        patch: { ...schedule, ...HOLD_UNTIL_OPEN, check_note: `a third-party page says closed (${reading.note || "no detail"}); held back until the organiser's page shows it open`, next_check_at: new Date(now + 3 * DAY - 3_600_000).toISOString() },
      };
    }
    if (saysClosed && !futureDeadline) {
      const datePassed = deadline !== null && deadline < today;
      const evidence = (reading.closedEvidence ?? "").trim().slice(0, 160);
      // A "closed" reading with no past date is confirmed on a second night
      // before the listing goes: one misread (a sidebar's "ended" badge for
      // another giveaway) must not remove a live offer.
      if (!datePassed && (row.closed_checks ?? 0) < 1) {
        return {
          outcome: "closed-once", remove: false, reason: "page read as closed; confirming next run",
          patch: { ...schedule, page_hash: null, closed_checks: 1, check_note: `page says closed${evidence ? ` ("${evidence}")` : ""}; confirming next run`, next_check_at: new Date(now + DAY - 3_600_000).toISOString() },
        };
      }
      return {
        outcome: "closed", remove: true, reason: "closed per its page",
        patch: { ...schedule, closed_checks: (row.closed_checks ?? 0) + 1, check_note: evidence ? `"${evidence}"` : reading.note || "closed" },
      };
    }
    if (saysClosed && futureDeadline) {
      return {
        outcome: "unclear", remove: false, reason: "page read as closed but the deadline has not passed",
        patch: { ...schedule, page_hash: null, check_note: `read as closed, but deadline ${deadline ?? row.expires_on} has not passed; rechecking`, next_check_at: new Date(now + DAY - 3_600_000).toISOString() },
      };
    }
    if (reading.feeRequired) {
      return { outcome: "fee", remove: true, reason: "asks applicants for a fee", patch: { ...schedule, check_note: reading.note || "fee" } };
    }
    if (reading.isOfficialPage && reading.noValue && MONEY_TRACKS.has(row.track)) {
      return { outcome: "no-value", remove: true, reason: "the official page offers no money, funded place or prize", patch: { ...schedule, check_note: reading.note || "no money, funded place or prize" } };
    }
    if (reading.isOfficialPage && reading.openToNigerians === "no") {
      return { outcome: "not-eligible", remove: true, reason: "not open to Nigerians per the official page", patch: { ...schedule, check_note: reading.note || "not eligible" } };
    }
    if (
      row.status === "quarantined" && row.status_reason === HOLD_UNTIL_OPEN.status_reason &&
      reading.isOfficialPage && (reading.state === "open" || reading.state === "upcoming") && reading.openToNigerians !== "no"
    ) {
      // Held only because a third party said closed: the organiser says open.
      return {
        outcome: "reopened", remove: false, reason: "the organiser's page shows it open",
        patch: { ...schedule, status: "active", status_reason: null, status_changed_at: checkedAt, check_note: "the organiser's page shows it open; released", next_check_at: nextCheck(row, today, now) },
      };
    }
    // Direct-apply rule (Kenneth, 30 Dec 2026, CODESRIA): an official
    // announcement page with no visible apply route never verifies.
    // Move to the direct application page when the page links to it,
    // otherwise hold pending with the gap named.
    if (reading.isOfficialPage && reading.hasApplyRoute === false && reading.state === "open") {
      const allowed = new Set(links.map(normalizeUrl));
      if (reading.officialUrl && allowed.has(normalizeUrl(reading.officialUrl)) && !isSiteRoot(reading.officialUrl) && normalizeUrl(reading.officialUrl) !== normalizeUrl(row.source_url)) {
        return {
          outcome: "moved-to-official", remove: false, reason: "announcement page has no visible apply route; moved to the direct application page",
          patch: { ...schedule, page_hash: null, source_url: reading.officialUrl, lead_url: row.lead_url ?? row.source_url, verification: "pending", check_note: "moved to the direct application page; confirming there", next_check_at: checkedAt },
        };
      }
      return {
        outcome: "unclear", remove: false, reason: "official page shows no visible apply route and no direct application page was linked",
        patch: { ...schedule, verification: "pending", check_note: "no visible apply route on the official page; direct application page not found yet", next_check_at: new Date(now + 3 * DAY - 3_600_000).toISOString() },
      };
    }
    // Not open yet (29 Dec 2026): never live. Held and watched on the
    // calendar; the calendar brings it back as a listing when it opens.
    if (reading.isOfficialPage && reading.pageMatches && reading.state === "upcoming" && row.status !== "removed") {
      return {
        outcome: "not-open-yet", remove: false, reason: "the official page says applications are not open yet",
        patch: { ...schedule, status: "quarantined", status_reason: NOT_OPEN_YET, status_changed_at: row.status === "quarantined" && row.status_reason === NOT_OPEN_YET ? row.status_changed_at : checkedAt, verification: "pending", check_note: reading.note || "not open yet", next_check_at: new Date(now + 7 * DAY - 3_600_000).toISOString() },
      };
    }
    if (
      reading.isOfficialPage &&
      reading.state === "open" &&
      ((reading.openToNigerians === "yes" && hasEligibilityEvidence(reading.eligibilityEvidence)) ||
        (row.placement === "nigeria" && reading.openToNigerians !== "no"))
    ) {
      const expires = deadline && deadline >= today ? deadline : row.expires_on;
      const fix = corrections(row, reading, deadline);
      // 29 Dec 2026 (AYFN Japan Spring Culture Camp): a funding listing is
      // not verified while its official page states neither an amount nor
      // a deadline. It stays pending with the gap named.
      if (row.verification !== "verified" && MONEY_TRACKS.has(row.track) && !reading.valueOnPage && !deadline) {
        return {
          outcome: "value-and-deadline-not-on-page", remove: false, reason: "the official page states no amount and no deadline",
          flags: [...fix.flags, "no-amount-or-deadline-on-page"],
          patch: { ...schedule, check_note: "official page states no funding amount and no deadline; not verified", next_check_at: nextCheck(row, today, now) },
        };
      }
      // A9: a deadline the official page doesn't show keeps a new listing
      // pending ("not confirmed on the official page"); the date is kept.
      if (row.verification !== "verified" && fix.flags.includes("deadline-not-on-page")) {
        return {
          outcome: "deadline-unconfirmed", remove: false, reason: "deadline not confirmed on the official page",
          flags: fix.flags,
          patch: { ...schedule, ...fix.patch, ...(row.status === "quarantined" ? { status: "active", status_reason: null, status_changed_at: checkedAt } : {}), check_note: [`deadline ${row.expires_on} not confirmed on the official page`, ...fix.notes].join("; "), next_check_at: nextCheck(row, today, now) },
        };
      }
      const patched = { ...row, expires_on: expires, verification: "verified" as const };
      return {
        outcome: row.verification === "verified" ? "still-verified" : "verified",
        remove: false,
        reason: "confirmed on the official page",
        flags: fix.flags,
        patch: {
          ...schedule,
          ...fix.patch,
          verification: "verified",
          last_verified_at: checkedAt,
          expires_on: expires,
          risk_note: stripLeadNotes(row.risk_note),
          check_note: [reading.note, ...fix.notes].filter(Boolean).join("; ") || null,
          ...(row.status === "quarantined" ? { status: "active", status_reason: null, status_changed_at: checkedAt } : {}),
          next_check_at: nextCheck(patched, today, now),
        },
      };
    }
  }

  if ((!reading.isOfficialPage || !reading.pageMatches) && reading.officialUrl) {
    const allowed = new Set(links.map(normalizeUrl));
    if (
      allowed.has(normalizeUrl(reading.officialUrl)) &&
      !isSiteRoot(reading.officialUrl) &&
      normalizeUrl(reading.officialUrl) !== normalizeUrl(row.source_url)
    ) {
      return {
        outcome: "moved-to-official", remove: false, reason: "points to the funder's page",
        patch: {
          ...schedule, page_hash: null, source_url: reading.officialUrl,
          lead_url: row.lead_url ?? row.source_url, check_note: "moved to the official link",
          next_check_at: checkedAt, // check the funder's page on the next run
        },
      };
    }
  }

  return {
    outcome: "unclear", remove: false, reason: reading.note || "could not confirm",
    patch: { ...schedule, check_note: reading.note || "could not confirm", next_check_at: new Date(now + 7 * DAY - 3_600_000).toISOString() },
  };
}

/** The page turned us away, but the site's sitemap still lists it: alive, not confirmed. */
export function existsInSitemap(row: Row, lastmod: string, why: string, now = Date.now()): Judgement {
  return {
    outcome: "exists",
    remove: false,
    reason: "listed in the site's sitemap",
    patch: {
      last_checked_at: new Date(now).toISOString(),
      dead_checks: 0,
      check_note: `${why}; listed in the site's sitemap (updated ${lastmod})`,
      next_check_at: new Date(now + 7 * DAY - 3_600_000).toISOString(),
    },
  };
}

/** Most urgent first: never checked, closing soon, held back, pending, verified. */
export function priority(r: Row, today: string): number {
  const soon = r.expires_on !== null && (new Date(r.expires_on).getTime() - new Date(today).getTime()) / DAY <= 7;
  if (!r.last_checked_at && r.origin === "pipeline") return 0;
  if (soon) return 1;
  if (r.status === "quarantined") return 2;
  if (r.verification === "pending") return r.last_checked_at ? 4 : 3;
  return 5;
}

/* ---------------- main ---------------- */

interface Stats {
  due: number;
  checked: number;
  aiRead: number;
  aiCalls: number;
  aiBudgetHit: boolean;
  outcomes: Record<string, number>;
  removed: { id: number; title: string; reason: string }[];
  newlyVerified: { id: number; title: string }[];
  removalsDeferred: number;
  expiredRemoved: number;
  staleRemoved: number;
  reopened: { id: number; title: string }[];
  flags: Record<string, number[]>;
  costTypeFixed: { id: number; from: string; to: string }[];
  hides: { id: number; title: string; reason: string; evidence: string }[];
  altTried: number;
  viaFeed: number;
  viaSitemap: number;
  aiErrors: number;
  funderSearched: number;
  funderFound: { id: number; title: string; url: string }[];
  funderSearchError?: string;
  eligFollowed: number;
  notOpenYet: { id: number; title: string; url: string }[];
  eligSettled: { id: number; answer: string }[];
}

async function main() {
  requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_PIPELINE_KEY");
  setAiBudget(MAX_VERIFY_AI_CALLS);
  const runId = await startRun("verify");
  const today = todayLagos();
  const nowIso = new Date().toISOString();
  const stats: Stats = {
    due: 0, checked: 0, aiRead: 0, aiCalls: 0, aiBudgetHit: false, outcomes: {},
    removed: [], newlyVerified: [], removalsDeferred: 0, expiredRemoved: 0,
    altTried: 0, viaFeed: 0, viaSitemap: 0, aiErrors: 0, staleRemoved: 0, reopened: [], flags: {}, costTypeFixed: [], hides: [],
    funderSearched: 0, funderFound: [], eligFollowed: 0, eligSettled: [], notOpenYet: [],
  };

  const rows = await selectAll<Row>("opportunities", "*", (q) => q.in("status", ["active", "quarantined"]));
  // Listings removed as closed in the last 28 days are looked at again
  // weekly: a page that shows the offer open again brings it back.
  const reopenSince = new Date(Date.now() - 28 * DAY).toISOString();
  const closedRecently = (await selectAll<Row>("opportunities", "*", (q) =>
    q.eq("status", "removed").in("status_reason", ["closed per its page", "its application form is no longer accepting responses"]),
  )).filter((r) => (r.status_changed_at ?? "") >= reopenSince && (!r.expires_on || r.expires_on >= today));

  // Expired listings: remove without fetching anything.
  const expired = rows.filter((r) => r.expires_on !== null && r.expires_on < today);
  for (let i = 0; i < expired.length; i += 100) {
    const ids = expired.slice(i, i + 100).map((r) => r.id);
    await db().from("opportunities")
      .update({ status: "removed", status_reason: "expired", status_changed_at: nowIso })
      .in("id", ids);
  }
  stats.expiredRemoved = expired.length;

  // 30-day rule: job-board internships with no deadline, posted (or last
  // re-confirmed) more than 30 days ago, drop off without a fetch.
  const stale = rows.filter((r) => {
    if (r.expires_on !== null && r.expires_on < today) return false;
    const until = staleOn(r);
    return until !== null && until < today;
  });
  for (const r of stale) {
    await db().from("opportunities")
      .update({ status: "removed", status_reason: `job-board internship with no deadline, posted ${r.posted_on ?? r.first_seen_at?.slice(0, 10)} (30-day rule)`, status_changed_at: nowIso })
      .eq("id", r.id);
  }
  stats.staleRemoved = stale.length;
  const staleIds = new Set(stale.map((r) => r.id));

  const live = [
    ...rows.filter((r) => !(r.expires_on !== null && r.expires_on < today) && !staleIds.has(r.id)),
    ...closedRecently,
  ];
  const order = (a: Row, b: Row) => priority(a, today) - priority(b, today) || (a.last_checked_at ?? "").localeCompare(b.last_checked_at ?? "") || a.id - b.id;
  const dueAll = live.filter((r) => !r.next_check_at || r.next_check_at <= nowIso).sort(order);
  // Re-reads of listings hidden as closed get reserved slots, so a busy
  // night of new finds can't keep a reopened offer hidden (384 and 987,
  // 5 Dec 2026).
  const reopenDue = dueAll.filter((r) => r.status === "removed").slice(0, REOPEN_SLOTS);
  const due = [...reopenDue, ...dueAll.filter((r) => r.status !== "removed")].slice(0, MAX_CHECKS);
  stats.due = due.length;
  const removalCap = Math.max(10, Math.floor(live.length * 0.08));

  // 1. Fetch pages, four at a time.
  const fetched: {
    row: Row;
    check: PageCheck;
    hash: string | null;
    text: string;
    links: string[];
    via?: "rss";
    inSitemap?: string;
    /** Set when a web search found what looks like the funder's own page; kept only if the reading confirms it. */
    candidate?: { from: string; leadUrl: string | null; url: string };
  }[] = [];
  for (let i = 0; i < due.length; i += 4) {
    const group = due.slice(i, i + 4);
    const results = await Promise.all(group.map((r) => (euTopicId(r.source_url) ? euTopicCheck(r.source_url) : checkPage(r.source_url))));
    group.forEach((row, j) => {
      const check = results[j];
      if (check.kind !== "ok") return fetched.push({ row, check, hash: null, text: "", links: [] });
      const main = mainHtml(check.html);
      const text = htmlToText(main).slice(0, 5000);
      fetched.push({ row, check, hash: sha256(text), text, links: extractAllLinks(main, check.finalUrl).slice(0, 40) });
    });
  }

  // 1b. Page blocked (403/429/503) or empty without JavaScript: try the
  // site's own RSS feed, then its sitemap. Not for robots.txt blocks.
  for (const f of fetched) {
    if (stats.altTried >= MAX_ALT) break;
    const blockedPage = f.check.kind === "transient" && /^HTTP (403|429|503)$/.test(f.check.detail);
    const thin = f.check.kind === "ok" && f.text.length < 200;
    if (!blockedPage && !thin) continue;
    stats.altTried++;
    const item = await findInFeed(f.row.source_url);
    if (item) {
      f.text = item.text.slice(0, 5000);
      f.links = item.links.slice(0, 40);
      f.hash = sha256(f.text);
      f.check = { kind: "ok", html: "", finalUrl: f.row.source_url };
      f.via = "rss";
      stats.viaFeed++;
      continue;
    }
    const sm = await findInSitemap(f.row.source_url);
    if (sm) {
      f.inSitemap = sm.lastmod ? sm.lastmod.slice(0, 10) : "date not given";
      stats.viaSitemap++;
    }
  }

  // 1c. Listings whose only link is a blog, aggregator or social post:
  // search the web for the funder's own page. A candidate replaces the
  // link only if the AI reading below confirms it is the official page
  // for this same opportunity.
  for (const f of fetched) {
    if (stats.funderSearched >= MAX_FUNDER_SEARCH || stats.funderSearchError) break;
    if (!needsFunderSearch(f.row)) continue;
    stats.funderSearched++;
    let hits: SearchHit[] = [];
    try {
      hits = await tavilySearch(`${f.row.title} official call apply`, process.env.TAVILY_API_KEY, { maxResults: 8 });
    } catch (e) {
      if (!(e instanceof SearchUnavailable)) throw e;
      stats.funderSearchError = e.message.slice(0, 160);
      break;
    }
    for (const url of funderCandidates(f.row, hits)) {
      const c = await checkPage(url);
      if (c.kind !== "ok") continue;
      const main = mainHtml(c.html);
      const text = htmlToText(main).slice(0, 5000);
      if (text.length < 200 || !pageNamesListing(f.row.title, text)) continue;
      f.candidate = { from: f.row.source_url, leadUrl: f.row.lead_url ?? null, url: c.finalUrl };
      f.row = { ...f.row, source_url: c.finalUrl, page_hash: null };
      f.check = c;
      f.text = text;
      f.hash = sha256(text);
      f.links = extractAllLinks(main, c.finalUrl).slice(0, 40);
      f.via = undefined;
      f.inSitemap = undefined;
      break;
    }
  }

  // 2. AI-read only pages that are new or changed since the last check.
  const readings = new Map<number, Reading>();
  const toRead = fetched.filter((f) => f.check.kind === "ok" && f.hash !== f.row.page_hash && f.text.length >= 200);
  try {
    for (let i = 0; i < toRead.length; i += VERIFY_BATCH) {
      const batch = toRead.slice(i, i + VERIFY_BATCH);
      let out: Reading[];
      try {
        out = await readPages(batch.map((f, j) => ({ ref: `l${j}`, row: f.row, text: f.text, links: f.links })));
      } catch (e) {
        if (!(e instanceof AiUnavailable)) throw e;
        stats.aiErrors++;
        if (stats.aiErrors >= 3) break; // Gemini is down: the rest stay due for next run
        continue;
      }
      batch.forEach((f, j) => {
        const r = out.find((o) => o.ref === `l${j}`);
        if (!r) return;
        // The AI's "same opportunity" must agree with the text: a page that
        // names none of the listing's distinctive words is not about it.
        if (r.pageMatches && !pageNamesListing(f.row.title, f.text)) {
          r.pageMatches = false;
          r.note = `page does not name this listing${r.note ? `; ${r.note}` : ""}`;
        }
        readings.set(f.row.id, r);
      });
      stats.aiRead += batch.length;
    }
  } catch (e) {
    if (!(e instanceof AiBudgetExhausted)) throw e;
    stats.aiBudgetHit = true;
  }

  // 2b. Funder's page is open but silent on who can apply: read its own
  // eligibility / guidelines / FAQ page as well, so the question gets
  // settled instead of staying open.
  const eligQueue: { f: (typeof fetched)[number]; url: string; text: string }[] = [];
  for (const f of fetched) {
    if (eligQueue.length >= MAX_ELIG_FOLLOW || f.check.kind !== "ok") continue;
    const r = readings.get(f.row.id);
    if (!r || !r.isOfficialPage || !r.pageMatches || r.openToNigerians !== "unclear" || f.row.placement === "nigeria") continue;
    if (r.state !== "open" && r.state !== "upcoming") continue;
    for (const url of eligibilityLinks(f.links, f.check.finalUrl)) {
      const c = await checkPage(url);
      if (c.kind !== "ok") continue;
      const text = htmlToText(mainHtml(c.html)).slice(0, 3500);
      if (text.length < 200) continue;
      eligQueue.push({ f, url, text });
      break;
    }
  }
  stats.eligFollowed = eligQueue.length;
  try {
    for (let i = 0; i < eligQueue.length; i += VERIFY_BATCH) {
      const batch = eligQueue.slice(i, i + VERIFY_BATCH);
      let out: Reading[];
      try {
        out = await readPages(batch.map((e, j) => ({
          ref: `e${j}`, row: e.f.row, links: e.f.links,
          text: `${e.f.text.slice(0, 2500)}\n\n--- the organiser's linked page ${e.url} ---\n${e.text}`,
        })));
      } catch (e) {
        if (!(e instanceof AiUnavailable)) throw e;
        stats.aiErrors++;
        break;
      }
      batch.forEach((e, j) => {
        const r = out.find((o) => o.ref === `e${j}`);
        const orig = readings.get(e.f.row.id);
        if (!r || !orig || r.openToNigerians === "unclear") return;
        readings.set(e.f.row.id, {
          ...orig,
          openToNigerians: r.openToNigerians,
          eligibilityEvidence: r.eligibilityEvidence,
          note: [orig.note, `who can apply read on ${e.url}`].filter(Boolean).join("; "),
        });
        stats.eligSettled.push({ id: e.f.row.id, answer: r.openToNigerians });
      });
    }
  } catch (e) {
    if (!(e instanceof AiBudgetExhausted)) throw e;
    stats.aiBudgetHit = true;
  }

  // 3. Decide and write.
  for (const f of fetched) {
    const needsReading = f.check.kind === "ok" && f.hash !== f.row.page_hash && f.text.length >= 200;
    const reading = readings.get(f.row.id) ?? null;
    if (needsReading && !reading) continue; // AI budget ran out; stays due for the next run
    const tooThin = f.check.kind === "ok" && f.text.length < 200;
    const formClosed = f.check.kind === "ok" && f.text.length < 4000 && FORM_CLOSED.test(f.text) && isFormUrl(f.row.source_url);
    let j: Judgement = formClosed
      ? { outcome: "form-closed", remove: true, reason: "its application form is no longer accepting responses", patch: { last_checked_at: new Date().toISOString(), dead_checks: 0, page_hash: f.hash, check_note: (f.text.match(FORM_CLOSED)?.[0] ?? "form closed") } }
      : f.inSitemap
      ? existsInSitemap(f.row, f.inSitemap, f.check.kind === "ok" ? "page shows no text without JavaScript" : (f.check as { detail: string }).detail)
      : tooThin
      ? { outcome: "unclear" as Outcome, remove: false, reason: "page has almost no text (JavaScript site?)", patch: { last_checked_at: new Date().toISOString(), dead_checks: 0, check_note: "page has almost no readable text", next_check_at: new Date(Date.now() + 7 * DAY).toISOString() } }
      : judge(f.row, f.check, reading, f.hash, f.links, today);
    if (f.candidate) {
      if (reading && reading.isOfficialPage && reading.pageMatches) {
        // The search found the funder's own page: keep it as the link.
        j = { ...j, patch: { source_url: f.candidate.url, lead_url: f.candidate.leadUrl ?? f.candidate.from, ...j.patch } };
        stats.funderFound.push({ id: f.row.id, title: f.row.title, url: f.candidate.url });
      } else {
        // Not the funder's page after all: nothing changes but the next look.
        j = { outcome: "unclear", remove: false, reason: "web search found no funder page", patch: { last_checked_at: new Date().toISOString(), check_note: `searched for the funder's own page; ${f.candidate.url} was not it`, next_check_at: new Date(Date.now() + 7 * DAY - 3_600_000).toISOString() } };
      }
    }
    if (reading && reading.isOfficialPage && reading.pageMatches && reading.openToNigerians === "unclear" && !j.remove && f.row.placement !== "nigeria") {
      // Settled as far as the funder's pages go: they never say who can apply. Kenneth's call.
      j = { ...j, flags: [...(j.flags ?? []), "eligibility-not-stated"] };
    }
    stats.checked++;
    if (f.row.status === "removed") {
      // A recently closed listing, looked at again.
      const r = readings.get(f.row.id);
      const open = r && r.pageMatches && (r.state === "open" || r.state === "upcoming") && !j.remove;
      j = open
        ? { outcome: "reopened", remove: false, reason: "open again per its page", patch: { ...j.patch, status: "active", status_reason: null, status_changed_at: new Date().toISOString(), closed_checks: 0, check_note: "its page shows it open again; restored" } }
        : { outcome: "unchanged", remove: false, reason: "still closed", patch: { last_checked_at: new Date().toISOString(), page_hash: f.hash ?? f.row.page_hash, next_check_at: new Date(Date.now() + 7 * DAY - 3_600_000).toISOString() } };
      if (open) stats.reopened.push({ id: f.row.id, title: f.row.title });
    }
    let patch = j.patch;
    if (f.via === "rss" && typeof patch.check_note !== "undefined") {
      patch = { ...patch, check_note: `${patch.check_note ?? "checked"} (read via the site's RSS feed)` };
    } else if (f.via === "rss") {
      patch = { ...patch, check_note: "read via the site's RSS feed" };
    }
    let outcome = j.outcome;
    if (j.remove) {
      if (f.row.pinned) {
        outcome = "unclear";
        patch = { ...patch, check_note: `pinned; would remove: ${j.reason}` };
      } else if (stats.removed.length >= removalCap) {
        stats.removalsDeferred++;
        patch = { last_checked_at: patch.last_checked_at, check_note: `remove deferred (run limit): ${j.reason}` };
        outcome = "unclear";
      } else {
        patch = { ...patch, status: "removed", status_reason: j.reason, status_changed_at: new Date().toISOString() };
        stats.removed.push({ id: f.row.id, title: f.row.title, reason: j.reason });
      }
    }
    if (outcome === "verified") stats.newlyVerified.push({ id: f.row.id, title: f.row.title });
    for (const fl of j.flags ?? []) (stats.flags[fl] ??= []).push(f.row.id);
    if (typeof patch.cost_type === "string") stats.costTypeFixed.push({ id: f.row.id, from: f.row.cost_type, to: patch.cost_type });
    if (patch.status === "removed") stats.hides.push({ id: f.row.id, title: f.row.title, reason: j.reason, evidence: String(patch.check_note ?? "") });
    stats.outcomes[outcome] = (stats.outcomes[outcome] ?? 0) + 1;
    const { error } = await db().from("opportunities").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", f.row.id);
    if (error) throw new Error(`update ${f.row.id}: ${error.message}`);
    if (outcome === "not-open-yet" && f.row.status_reason !== NOT_OPEN_YET) {
      // Watch it on the calendar (weekly), from the official page.
      const url = String(patch.source_url ?? f.row.source_url);
      const { error: cErr } = await db().from("calendar").upsert(
        {
          url_key: normalizeUrl(url), official_url: url, programme: f.row.title, track: f.row.track, last_title: f.row.title,
          last_deadline: f.row.expires_on ?? today, status: "watching", next_check_at: new Date(Date.now() + 7 * DAY).toISOString(),
          added_by: "verifier", listing_id: f.row.id, notes: `Not open yet per the official page on ${today}; held from the live list until it opens.`,
        },
        { onConflict: "url_key", ignoreDuplicates: true },
      );
      if (!cErr) stats.notOpenYet.push({ id: f.row.id, title: f.row.title, url });
    }
  }

  stats.aiCalls = aiCallsUsed();
  await finishRun(runId, true, stats);
  fs.mkdirSync("pipeline-output", { recursive: true });
  fs.writeFileSync("pipeline-output/verify-stats.json", JSON.stringify(stats, null, 2));
  console.log(JSON.stringify({ ...stats, removed: stats.removed.length, newlyVerified: stats.newlyVerified.length }, null, 2));
}

if (process.argv[1]?.endsWith("verify.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
