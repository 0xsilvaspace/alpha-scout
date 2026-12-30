/**
 * Deterministic checks between the AI and the database. The AI proposes;
 * this code decides. Nothing here calls a model.
 */
import type { Deal } from "../lib/deals";
import type { Extracted } from "./extract";
import type { OpportunityRow } from "./db";

/* ---------------- fingerprints (dedupe) ---------------- */

const STOP = new Set([
  "the", "a", "an", "for", "of", "in", "and", "to", "at", "on", "by", "with", "&",
  "fully", "funded", "programme", "program", "call", "applications", "apply", "now", "open",
  "new", "edition", "cohort", "intake", "round", "hackathon", "international", "global", "annual",
]);

/** A loose key for "same opportunity": years, punctuation and filler removed. */
export function fingerprint(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(19|20)\d\d(\s*[/-]\s*(19|20)?\d\d)?\b/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .join(" ")
    .trim();
}

/**
 * Fingerprints a title can be matched by: the whole title, and the name
 * before a ":" / " – " / " — " / " | " / " - " when that name has at least
 * four words. Catches "GSMA Innovation Fund for AI-Enabled Financial
 * Health: £100,000 to £250,000 for AI Fintech Enterprises" against
 * "GSMA Innovation Fund Grant for AI-Enabled Financial Health".
 */
const VALUE_SUFFIX = /^\s*(up to\s+)?([£$€₦]|(usd|eur|gbp|ngn)\b|fully[- ]funded\b|\d)/i;
export function titleKeys(title: string): string[] {
  const keys = [fingerprint(title)];
  const m = title.match(/^(.*?)(?:\s*:\s+|\s+[–—|-]\s+)(.*)$/);
  const head = m?.[1];
  // Only when what follows STARTS with a value or amount: "… – EdTech
  // Startups", "… – Physics" or "… – C++ ($25 per task)" name a different
  // listing and must stay distinct.
  if (head && m && VALUE_SUFFIX.test(m[2])) {
    const h = fingerprint(head);
    if (h.split(" ").filter(Boolean).length >= 4 && !keys.includes(h)) keys.push(h);
  }
  return keys.filter(Boolean);
}

/**
 * Same programme, worded differently? Exact fingerprint match, or the
 * shorter title is the longer one minus at most four extra words (and
 * has at least four words itself). Different words on both sides
 * ("Welo Hausa" vs "Welo Igbo") never match.
 */
export function sameProgramme(a: string, b: string): boolean {
  if (a === b) return a.length > 0;
  const ta = new Set(a.split(" ").filter(Boolean));
  const tb = new Set(b.split(" ").filter(Boolean));
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  if (small.size < 4 || big.size - small.size > 4) return false;
  for (const t of small) if (!big.has(t)) return false;
  return true;
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|source$)/i.test(k)) u.searchParams.delete(k);
    }
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/* ---------------- cheap pre-filter (saves AI calls) ---------------- */

const OTHER_NATIONALITY =
  /\bfor (young |emerging |early[- ]career |aspiring )*(south africans?|kenyans?|ghanaians?|ugandans?|rwandans?|tanzanians?|zambians?|zimbabweans?|ethiopians?|egyptians?|moroccans?|indians?|pakistanis?|bangladeshis?|filipinos?|indonesians?|americans?|us citizens|u\.s\. citizens|canadians?|australians?|uk residents|europeans?|eu citizens)\b/i;
const OPEN_HINT = /nigeria|africa|worldwide|international|global|all countries|developing countries/i;
const NOT_AN_OPPORTUNITY =
  /^(\d+\s+)?(tips|ways|reasons|pieces of evidence|things|mistakes|steps)\b|^how to\b|^why\b|^what\b|\bwinners? announced\b|\bshortlist(ed)?\b|\bresults? (are )?out\b/i;

/** Returns a reason to skip without calling the AI, or null to send it on. */
/**
 * Remote-job feeds state where a role is open ("Region: USA Only").
 * Roles limited to places that exclude Nigeria are skipped without AI.
 */
const REGION_OPEN = /anywhere|worldwide|global|international|africa|nigeria|emea|europe, middle east|any (country|location)|all countries/i;
export function regionSkip(text: string): string | null {
  const m = text.match(/^Region: ([^.]+)\./);
  if (!m) return null;
  return REGION_OPEN.test(m[1]) ? null : `region limited: ${m[1].slice(0, 60)}`;
}

export function prefilter(title: string, published: string | null, maxAgeDays: number): string | null {
  if (published) {
    const ageDays = (Date.now() - new Date(published).getTime()) / 86_400_000;
    if (ageDays > maxAgeDays) return `older than ${maxAgeDays} days`;
  }
  if (OTHER_NATIONALITY.test(title) && !OPEN_HINT.test(title.replace(OTHER_NATIONALITY, " ")))
    return "limited to another country";
  if (NOT_AN_OPPORTUNITY.test(title.trim())) return "article, not an opportunity";
  return null;
}

/* ---------------- eligibility evidence ---------------- */

/**
 * "Open to Nigerians" needs words from the listing that say so: Nigeria
 * (or a Nigerian city, NYSC, SIWES — for jobs and internships based here),
 * Africa-wide, developing/low- and middle-income countries, or
 * worldwide/all countries. Being posted on an "opportunities for
 * Africans" blog, or being hosted in an African country, is not enough.
 */
const ELIGIBILITY_EVIDENCE =
  /nigeria|\b(lagos|abuja|ibadan|port[- ]harcourt|kano|enugu|kaduna|benin city|abeokuta|uyo|jos|ilorin|owerri|warri)\b|\bnysc\b|\bsiwes\b|\ball (african )?countries\b|(?<!(south|southern|east|eastern|north|northern|central) )\bafrica(n countries| ?-?wide|n nationals|n citizens|ns)?\b|sub-saharan|developing (countries|nations|economies)|low[- ]*(and|to)[- ]*middle[- ]income|\blmics?\b|global south|worldwide|international (applicants|students|candidates)|any (country|nationality)|all nationalities|open to (everyone|all)|anywhere in the world|commonwealth countries/i;

export function hasEligibilityEvidence(evidence: string | undefined): boolean {
  return Boolean(evidence && evidence.trim().length >= 6 && ELIGIBILITY_EVIDENCE.test(evidence));
}

/* ---------------- does the page name the listing? ---------------- */

const GENERIC = new Set([
  "free", "grant", "grants", "program", "programme", "scholarship", "scholarships", "internship", "internships",
  "fellowship", "fellowships", "award", "awards", "license", "licence", "lifetime", "remote", "apply", "online",
  "fund", "funding", "challenge", "competition", "hackathon", "prize", "graduate", "trainee", "full", "fully",
  "funded", "expert", "experts", "giveaway", "version", "edition", "call", "calls", "proposals", "credit", "credits",
  "plan", "tier", "account", "nigeria", "nigerian", "africa", "african", "global", "international", "world",
]);

/**
 * The words that make a listing's title specific ("ASCOMP", "Secure-PDF",
 * "Aradel"…). A page that contains none of them is not about the listing,
 * whatever the AI says (e.g. a shared form that names no product).
 */
export function distinctiveWords(title: string): string[] {
  return fingerprint(title)
    .split(" ")
    .filter((w) => w.length >= 4 && !GENERIC.has(w) && !/^\d+$/.test(w));
}

export function pageNamesListing(title: string, pageText: string): boolean {
  const words = distinctiveWords(title);
  if (!words.length) return true; // nothing specific to check
  const text = pageText.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return words.some((w) => text.includes(w));
}

/* ---------------- internships ---------------- */

/** Graduate trainee schemes and trainee roles: Jobs, not Internships (5 Dec 2026). */
export const TRAINEE_TITLE = /\b(graduate (trainee|programme|program|scheme|academy)|(management|graduate|technical|sales|engineering) trainees?|trainee)\b/i;
/** A placement with a start and end: Internships, even if "trainee" is in the name. */
export const PLACEMENT_TITLE = /\bintern(s|ship|ships)?\b|\bsiwes\b|\bnysc\b|\bcorps members?\b|\bindustrial (training|attachment)\b/i;
/** Entry-level roles a graduate board may list under Jobs. */
export const GRADUATE_ROLE = /\b(graduate|trainee|entry[- ]level|fresh graduates?|freshers?|nysc|0-?[12] years?|no experience|junior)\b/i;

/** Titles that really are internships / trainee schemes. */
export const INTERNSHIP_TITLE =
  /\bintern(s|ship|ships)?\b|\bsiwes\b|\bnysc\b|\bcorps members?\b|\bindustrial (training|attachment)\b|\bgraduate (trainee|programme|program|scheme|academy)\b|\b(management|graduate|technical) trainees?\b|\btrainee\b|\bapprentice(ship)?\b|\bfellows? programme\b|\bplacement\b|\bearly[- ]career programme\b/i;

/* ---------------- deciding what to keep ---------------- */

export interface Decision {
  keep: boolean;
  status: "active" | "quarantined";
  reason: string;
  row?: Omit<OpportunityRow, "id">;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A homepage is not a useful "official page" for a listing. */
export function isSiteRoot(url: string): boolean {
  try {
    const p = new URL(url).pathname.replace(/\/+$/, "");
    return p === "" || /^\/(index\.(php|html?)|home|en|fr)$/i.test(p);
  } catch {
    return true;
  }
}

function cleanText(s: unknown, max: number): string {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .trim()
    .slice(0, max);
}

const MONEY_TRACKS = new Set(["grants", "scholarships", "fellowships", "competitions", "hackathons"]);
const MONEY_SIGNAL =
  /[$€£₦]|\b(usd|eur|gbp|ngn|chf|cad|kes|zar|aud)\b|\d[\d,.]*\s*(k|m|million|bn)\b|fully[- ]funded|\bfunded\b|stipend|scholarships?|tuition|\bgrants?\b|prizes?|\bawards?\b|funding|allowance|fellowships?|salary|\bpaid\b|travel|accommodation|cash|bursar/i;

/** Board home pages and generic careers pages: never a role's own link. */
/**
 * Direct-apply rule (Kenneth, 30 Dec 2026, CODESRIA): the published
 * link must open where the user can see how to apply, claim or sign
 * up for that specific opportunity. Announcement, news, blog, FAQ,
 * help, docs, category and index pages, and PDFs, are not that page,
 * even when official. Returns the reason, or null when the URL shape
 * is a direct route. A URL that itself names the apply, register,
 * claim or signup route is exempt, as are apply and form hosts.
 */
const APPLY_ROUTE_SEGMENT = /(^|\/)(apply|apply-now|how-to-apply|application-form|register|registration|sign-?up|claim|join-now|submit|enrol|enroll|open-account|create-account|get-started|start-free|try-free|download|install)(\/|$)/i;
const NON_APPLY_SEGMENT = /(^|\/)(news|blog|announcements?|press|faq|help|support|category|tag|docs?|resources?|articles?|stories|insights)(\/|$)/i;
const INDEX_PATH = /^\/?(opportunities|scholarships|grants|fellowships|internships|jobs|careers|vacancies|openings|programmes?|calls?|explore|browse)\/?$/i;
export function applyRouteIssue(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return "link is not a valid URL"; }
  const host = u.hostname.replace(/^www\./, "");
  const path = u.pathname;
  if (/^(apply|forms?|app|portal|my)\./.test(host)) return null;
  if (/\.pdf($|[?#])/i.test(url) || /\/file-download\//i.test(path)) return "links to a document, not the application page";
  if (APPLY_ROUTE_SEGMENT.test(path)) return null;
  if (NON_APPLY_SEGMENT.test(path)) return "links to an announcement, news, blog, FAQ, help, docs or category page, not the direct application page";
  if (INDEX_PATH.test(path)) return "links to a listing index page, not the specific application page";
  return null;
}

export function isBoardHome(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  const p = u.pathname.replace(/\/+$/, "");
  const host = u.hostname.replace(/^www\./, "");
  if (/(^|\.)greenhouse\.io$/.test(host)) return !/\/jobs\/\d+/.test(p) && !u.searchParams.get("gh_jid");
  if (host === "jobs.lever.co") return p.split("/").filter(Boolean).length < 2;
  if (host === "jobs.ashbyhq.com") return p.split("/").filter(Boolean).length < 2;
  if (host === "apply.workable.com") return !/\/j\/[A-Z0-9]+/i.test(p);
  if (host === "jobs.smartrecruiters.com") return p.split("/").filter(Boolean).length < 2;
  if (/\.recruitee\.com$/.test(host)) return !/\/o\//.test(p);
  if (u.searchParams.get("gh_jid")) return false;
  return p === "" || /^\/?(careers?|jobs|join(-us)?|work-with-us|open-positions|vacancies|opportunities|hiring|explore)$/i.test(p);
}

export function decide(
  exIn: Extracted,
  ctx: {
    itemUrl: string;
    allowedLinks: string[];
    sourceRole: "official" | "lead";
    sourceName: string;
    sourceId: number;
    today: string;
    /** false for discovery-only sources: never cite them; need an off-site official link. */
    citeAllowed?: boolean;
    /** Source is an internship board: keep internships only, not other jobs. */
    internshipsOnly?: boolean;
    /** The feed item's own publish date, when the source is a feed. */
    published?: string | null;
  },
): Decision {
  let ex = exIn;
  if (!ex.relevant) return { keep: false, status: "quarantined", reason: ex.rejectReason || "not relevant" };
  if (ex.feeRequired) return { keep: false, status: "quarantined", reason: "requires a fee" };
  if (ex.openToNigerians === "no") return { keep: false, status: "quarantined", reason: "not open to Nigerians" };
  // An internship whose work happens in Nigeria (Lagos office, NYSC,
  // SIWES…) is open to Nigerians by its nature; it needs no wording that says so.
  const nigerianPlacement = (ex.track === "internships" || ex.track === "jobs") && placementFor({ ...ex, track: ex.track }) === "nigeria";
  const eligibleOpen =
    (ex.openToNigerians === "yes" && hasEligibilityEvidence(ex.eligibilityEvidence)) ||
    nigerianPlacement; // "no" was rejected above
  // Since 5 Dec 2026 scholarships cover Nigeria and International (two
  // sub-sections); the international-only rule no longer stands.

  const title = cleanText(ex.title, 140);
  if (title.length < 8) return { keep: false, status: "quarantined", reason: "no usable title" };
  // Category contract (5 Dec 2026): Internships are placements with a start
  // and end (internships, SIWES, NYSC); structured graduate trainee
  // programmes and other full-time roles are Jobs. Graduate/entry boards
  // keep internships and entry-level graduate roles only.
  const isInternship = INTERNSHIP_TITLE.test(title);
  const isTrainee = TRAINEE_TITLE.test(title) && !PLACEMENT_TITLE.test(title);
  if (ctx.internshipsOnly && !isInternship && !GRADUATE_ROLE.test(`${title} ${ex.eligibility}`))
    return { keep: false, status: "quarantined", reason: "not an internship or graduate role (graduate board)" };
  if (ex.track === "internships" && (!isInternship || isTrainee)) ex = { ...ex, track: "jobs" };
  if (ctx.internshipsOnly && ex.track !== "internships") ex = { ...ex, track: "jobs" };

  // Loans are not grants: they have to be paid back.
  if (/\bloans?\b|per annum|interest rate/i.test(`${title} ${ex.estimatedValue}`))
    return { keep: false, status: "quarantined", reason: "a loan, not free money" };
  // Grants, scholarships, competitions and hackathons must offer money,
  // a funded place or a prize; training, showcases and "support" alone don't count.
  if (MONEY_TRACKS.has(ex.track) && !(ex.valueUsd > 0) && !MONEY_SIGNAL.test(`${title} ${ex.estimatedValue}`))
    return { keep: false, status: "quarantined", reason: "no funding, funded place or prize stated" };

  if (ex.applicationsClosed) return { keep: false, status: "quarantined", reason: "applications already closed" };

  let expires: string | null = null;
  if (ex.deadline && DATE_RE.test(ex.deadline) && !Number.isNaN(new Date(ex.deadline).getTime())) {
    expires = ex.deadline;
    if (expires < ctx.today) return { keep: false, status: "quarantined", reason: "deadline passed" };
  }

  const feedDate = ctx.published ? String(ctx.published).slice(0, 10) : "";
  const posted =
    ex.postedOn && DATE_RE.test(ex.postedOn) && ex.postedOn <= ctx.today
      ? ex.postedOn
      : DATE_RE.test(feedDate) && feedDate <= ctx.today
        ? feedDate
        : null;

  // The official link must be one we actually saw in the content; this
  // stops the AI from making a URL up.
  const allowed = new Set(ctx.allowedLinks.map(normalizeUrl));
  const official =
    ex.officialUrl &&
    /^https?:\/\//.test(ex.officialUrl) &&
    allowed.has(normalizeUrl(ex.officialUrl)) &&
    !isSiteRoot(ex.officialUrl)
      ? ex.officialUrl
      : "";
  if (ctx.citeAllowed === false) {
    let offSite = false;
    try {
      offSite = Boolean(official) && new URL(official).hostname !== new URL(ctx.itemUrl).hostname;
    } catch {}
    if (!offSite) return { keep: false, status: "quarantined", reason: "no official link (discovery-only source)" };
  }
  const sourceUrl = official || ctx.itemUrl;
  if (
    !expires && posted && daysBetween(posted, ctx.today) > STALE_AFTER_DAYS &&
    isJobBoardInternship({ track: ex.track, source_url: sourceUrl, lead_url: ctx.itemUrl })
  )
    return { keep: false, status: "quarantined", reason: `job-board internship posted ${posted} with no deadline (30-day rule)` };
  // 29 Dec 2026 (Moniepoint, 26 Dec): a job or internship links to that
  // one role's posting, never a board home page or a generic careers page.
  if ((ex.track === "jobs" || ex.track === "internships") && isBoardHome(sourceUrl))
    return { keep: false, status: "quarantined", reason: "links to a board or careers home page, not the role's own posting" };
  // 29 Dec 2026: months-old job-board postings were coming in as new
  // because the board showed no date. A job-board job or internship with
  // neither a deadline nor a posting date is held until the official page
  // confirms it is still open.
  if (!expires && !posted && isJobBoardInternship({ track: ex.track, source_url: sourceUrl, lead_url: ctx.itemUrl }))
    return { keep: false, status: "quarantined", reason: "job-board posting with no date and no deadline (could be months old)" };
  const confirmedOfficial = ctx.sourceRole === "official" || Boolean(official);
  const routeIssue = applyRouteIssue(sourceUrl);
  // A homepage is never the place to apply.
  if (isSiteRoot(sourceUrl)) return { keep: false, status: "quarantined", reason: "no programme page (only a homepage)" };
  // Outside jobs and internships (where a job board's page is often the
  // only place to apply), a listing waits until it links to the organiser:
  // the Verifier moves it to the organiser's page and then lets it through.
  const needsOrganiser = !confirmedOfficial && ex.track !== "internships" && ex.track !== "jobs";

  const steps = (ex.actionSteps ?? []).map((s) => cleanText(s, 200)).filter(Boolean).slice(0, 5);
  if (steps.length === 0) steps.push("Open the official page and read the full terms.", "Apply before the deadline.");

  const notes: string[] = [];
  if (ex.riskNote) notes.push(cleanText(ex.riskNote, 220));
  if (!confirmedOfficial) notes.push(`Found via ${ctx.sourceName}; check the funder's own page before applying.`);
  if (!eligibleOpen) notes.push("Eligibility for Nigerians is not stated clearly.");

  // Unclear eligibility: keep it, but hold it back from the site until
  // the Verifier (next stage) confirms it on the funder's page.
  const status: Decision["status"] = eligibleOpen && !needsOrganiser && !routeIssue ? "active" : "quarantined";
  const heldFor = routeIssue ? `no direct application page: ${routeIssue}` : !eligibleOpen ? "eligibility unclear" : "waiting for the organiser's link";

  return {
    keep: true,
    status,
    reason: status === "active" ? "ok" : heldFor,
    row: {
      title,
      track: ex.track,
      estimated_value: cleanText(ex.estimatedValue, 200) || title,
      value_usd: ex.valueUsd > 0 ? Math.round(ex.valueUsd) : null,
      eligibility: cleanText(ex.eligibility, 400) || "Check the official page for eligibility.",
      cost_type: ex.costType ?? "truly-free",
      expires_on: expires,
      source_url: sourceUrl,
      requirements: cleanText(ex.requirements, 400) || "See the official page for what to prepare.",
      action_steps: steps.map((s, i) => `${i + 1}. ${s.replace(/^\d+[.)]\s*/, "").replace(/\.?$/, ".")}`).join(" "),
      verification: "pending",
      risk_note: notes.join(" "),
      status,
      status_reason: status === "active" ? null : heldFor,
      pinned: false,
      fingerprint: fingerprint(title),
      origin: "pipeline",
      source_id: ctx.sourceId,
      lead_url: ctx.itemUrl,
      posted_on: posted,
      placement: PLACED_TRACKS.has(ex.track) ? placementFor({ ...ex, track: ex.track }) : null,
      industry: ex.track === "internships" || ex.track === "jobs" ? (ex.industry ?? "other") : null,
    },
  };
}

/* ---------------- 30-day rule for job-board internships ---------------- */

/** Job boards and job aggregators: postings there go stale fast. */
export const JOB_BOARD_HOST =
  /(^|\.)(myjobmag|jobberman|jobgurus|myschoolgist|hotnigerianjobs|jobnow|ngcareers|smartyacad|jobsregion|jooble|profolio|jobgether|careers24|fuzu|brightermonday|indeed|glassdoor|weworkremotely|remotive|remoteok|himalayas|jobicy|workingnomads)\.(com|ng|org|net|co|io|app|com\.ng)$/i;

export const STALE_AFTER_DAYS = 30;

function hostIs(url: string | null | undefined, re: RegExp): boolean {
  if (!url) return false;
  try {
    return re.test(new URL(url).hostname.replace(/^www\d?\./, ""));
  } catch {
    return false;
  }
}

/**
 * An internship found on (or linking to) a job board, or found through any
 * third party (the page we found it on is not the employer's own site).
 */
export function isJobBoardInternship(r: { track: string; source_url: string; lead_url?: string | null }): boolean {
  // Jobs too: trainee programmes moved from Internships to Jobs on 5 Dec.
  if (r.track !== "internships" && r.track !== "jobs") return false;
  if (hostIs(r.source_url, JOB_BOARD_HOST) || hostIs(r.lead_url, JOB_BOARD_HOST)) return true;
  const site = (u: string | null | undefined) => {
    try {
      return u ? new URL(u).hostname.replace(/^www\d?\./, "").split(".").slice(-2).join(".") : "";
    } catch {
      return "";
    }
  };
  return Boolean(r.lead_url) && site(r.lead_url) !== site(r.source_url);
}

function daysBetween(a: string, b: string): number {
  return Math.floor((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000);
}

/**
 * Agreed rule (2026-12-03): a job-board internship with no stated deadline
 * drops off 30 days after it was posted, unless it was re-confirmed in the
 * last 30 days (confirmed on its page, or posted again). Returns the date
 * it drops off, or null when the rule doesn't apply.
 */
export function staleOn(r: {
  track: string; source_url: string; lead_url?: string | null; expires_on: string | null;
  posted_on?: string | null; first_seen_at?: string | null; last_verified_at?: string | null;
}): string | null {
  if (r.expires_on || !isJobBoardInternship(r)) return null;
  const dates = [r.posted_on, r.last_verified_at?.slice(0, 10), r.posted_on ? null : r.first_seen_at?.slice(0, 10)].filter(
    (d): d is string => Boolean(d),
  );
  if (!dates.length) return null;
  const latest = dates.sort().at(-1)!;
  return new Date(new Date(latest).getTime() + STALE_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** Tracks that show a Nigeria / International (or Remote) split on the site. */
export const PLACED_TRACKS = new Set(["internships", "jobs", "scholarships"]);

/**
 * Where it happens. Internships and scholarships: "nigeria" or
 * "international"; jobs: "nigeria" (on site in Nigeria) or "remote".
 * The AI's answer, backed by plain signals it may have missed.
 */
const NIGERIA_PLACE = /\b(NYSC|SIWES|corps members?|industrial (training|attachment)|Lagos|Abuja|Port Harcourt|Ibadan|Kano|Enugu|Benin City|Warri|Kaduna|Onitsha|Nigeria)\b/;
export function placementFor(
  ex: Pick<Extracted, "placement" | "title" | "eligibility" | "officialUrl"> & { track?: string; nigeriaStudyOnly?: boolean },
): "nigeria" | "international" | "remote" {
  if (ex.track === "scholarships") {
    return ex.nigeriaStudyOnly || ex.placement === "nigeria" || NIGERIA_STUDY.test(`${ex.title} ${ex.eligibility}`) ? "nigeria" : "international";
  }
  if (ex.track === "jobs") {
    if (ex.placement === "remote") return "remote";
    if (ex.placement === "international") return "international"; // on site abroad
    if (ex.placement === "nigeria" || (NIGERIA_PLACE.test(ex.title) && !/\b(for|open to) Nigerians\b/i.test(ex.title))) return "nigeria";
    if (/\b(NYSC|corps members?|Lagos|Abuja|Port Harcourt|Ibadan|Kano|Enugu|Benin City|Warri|Kaduna|Onitsha)\b/.test(ex.eligibility)) return "nigeria";
    try {
      if (new URL(ex.officialUrl).hostname.endsWith(".ng")) return "nigeria";
    } catch {}
    return "remote";
  }
  if (ex.placement === "nigeria") return "nigeria";
  // Only the role itself counts, not "open to Nigerians".
  if (NIGERIA_PLACE.test(ex.title) && !/\b(for|open to) Nigerians\b/i.test(ex.title)) return "nigeria";
  if (/\b(NYSC|SIWES|corps members?|industrial training)\b/i.test(ex.eligibility)) return "nigeria";
  try {
    if (new URL(ex.officialUrl).hostname.endsWith(".ng")) return "nigeria";
  } catch {}
  return ex.placement === "remote" ? "international" : (ex.placement ?? "international");
}

/* ---------------- DB row <-> site Deal ---------------- */

/** Live 30+ days, checked at least once, never confirmed. */
export function isUnconfirmed(r: OpportunityRow, now = Date.now()): boolean {
  if (r.verification === "verified" || r.last_verified_at || !r.last_checked_at || !r.first_seen_at) return false;
  return now - new Date(r.first_seen_at).getTime() >= 30 * 86_400_000;
}

export function rowToDeal(r: OpportunityRow, now = Date.now()): Deal {
  const deal: Deal = {
    id: Number(r.id),
    title: r.title,
    track: r.track as Deal["track"],
    estimatedValue: r.estimated_value,
    valueUsd: r.value_usd == null ? null : Number(r.value_usd),
    eligibility: r.eligibility,
    costType: r.cost_type,
    expiresOn: r.expires_on,
    sourceUrl: r.source_url,
    requirements: r.requirements,
    actionSteps: r.action_steps,
    verification: r.verification,
    riskNote: r.risk_note,
    status: "active",
  };
  // Value guard: a pinned listing's value is locked.
  if (r.pinned_value_usd !== null && r.pinned_value_usd !== undefined) deal.valueUsd = Number(r.pinned_value_usd);
  if (isUnconfirmed(r, now)) deal.unconfirmed = true;
  if (PLACED_TRACKS.has(r.track)) {
    if (r.placement) deal.placement = r.placement;
    if (r.industry) deal.industry = r.industry;
    if (r.posted_on) deal.postedOn = String(r.posted_on).slice(0, 10);
  }
  return deal;
}

export function dealToRow(d: Deal): Omit<OpportunityRow, "source_id" | "lead_url"> {
  return {
    id: d.id,
    title: d.title,
    track: d.track,
    estimated_value: d.estimatedValue,
    value_usd: d.valueUsd,
    eligibility: d.eligibility,
    cost_type: d.costType,
    expires_on: d.expiresOn,
    source_url: d.sourceUrl,
    requirements: d.requirements,
    action_steps: d.actionSteps,
    verification: d.verification,
    risk_note: d.riskNote,
    status: "active",
    status_reason: null,
    pinned: false,
    fingerprint: fingerprint(d.title),
    origin: "muse",
    placement: d.placement ?? null,
    industry: d.industry ?? null,
    posted_on: d.postedOn ?? null,
  };
}

/** Same checks the site runs on the live feed (lib/feed.ts isValidDeal). */
export function isValidDeal(o: any): boolean {
  return (
    typeof o === "object" && o !== null &&
    typeof o.id === "number" &&
    typeof o.title === "string" && o.title.length > 0 &&
    typeof o.track === "string" &&
    typeof o.sourceUrl === "string" && /^https?:\/\//.test(o.sourceUrl) &&
    typeof o.estimatedValue === "string" &&
    typeof o.eligibility === "string" &&
    typeof o.costType === "string" &&
    typeof o.actionSteps === "string" &&
    typeof o.verification === "string" &&
    (o.valueUsd === null || typeof o.valueUsd === "number") &&
    (o.expiresOn === null || typeof o.expiresOn === "string")
  );
}

/* ---------------- publication checks (last line of defence) ---------------- */

/**
 * Words that must never reach the public feed: the owner's identity and
 * account details. Extra terms can be added with PIPELINE_PRIVATE_TERMS
 * (comma-separated). deals.json is public on GitHub even for fields the
 * site doesn't display, so these are checked in every field.
 */
const PRIVATE_DEFAULT = ["kenneth", "silva", "0xsilvaspace", "kennethsilva483"];
function privateTerms(): RegExp {
  const extra = (process.env.PIPELINE_PRIVATE_TERMS ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const terms = [...PRIVATE_DEFAULT, ...extra].map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`\\b(${terms.join("|")})\\b|\\bpersonally\\b`, "i");
}

/** Internal working notes (verification logs, instructions to the system). */
const INTERNAL_NOTE =
  /\b(muse|the pipeline|verifier|the space)\b|re-?delivered from the prior scan|\bwave \d+\b|\bsame (finding|shutdown|campaign) as (id )?\d|\bid \d{2,5}\b|do not present|flag for recheck|\b(the )?\d\d:\d\d sync\b|^CORRECTION:/i;

/**
 * A listing whose own text says it can't be used: closed, ended, sold out,
 * paid, or not open to Nigerians. Upper-case CLOSED / "NO —" are the
 * markers verification notes use; the rest are plain phrases.
 */
const UNUSABLE =
  /\bCLOSED\b|\bNO —|NOT open to Nigerians|Nigeria NOT accepted|Nigeria-excluded|\bexcludes? Nigeria\b|Do not present as|no longer accepting|giveaway (has )?ended|campaign has concluded|allocation exhausted|free pool gone|\bsold out\b|shut down entirely/;

/** Scholarships for study in Nigeria (Alpha Scout lists international scholarships only). */
export const NIGERIA_STUDY =
  /law school|nigerian (law school|universit\w*|institutions?|students? (in|at) nigeria)|nigeria university|national university scholarship|universit\w* in nigeria|study(ing)? in nigeria|undergraduates? (in|at|of) nigeri\w*|nigerian( (first|second|final)-year)? undergraduates?|\b(unilag|uniben|unilorin|oau|abu zaria|university of (lagos|ibadan|nigeria|benin))\b/i;

/** Opportunity aggregators and link shorteners: fine for finding listings, never the link we publish. */
export const AGGREGATOR_HOST =
  /(^|\.)(opportunitiesforyouth|opportunitiesforafricans|opportunitydesk|opportunitiescircle|opportunitiescorners|fundsforngos|globalsouthopportunities|terravivagrants|scholarwing|msmeafricaonline|afterschoolafrica|scholarshipregion|scholars4dev|worldscholarshipforum|youthopportunitieshub)\.(com|org|net|info)$|^funding\.unima\.ac\.mw$|^(lnkd\.in|bit\.ly|tinyurl\.com|t\.co|rebrand\.ly|buff\.ly|ow\.ly)$/i;
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\d?\./, "");
  } catch {
    return "";
  }
}

/**
 * A note saying "CORRECTION: … not 10 as listed" / "the listing says
 * 'soulbound'" only blocks the listing while the wrong words are still on
 * show. Once the title and summary are fixed, the note is just removed.
 * A correction we can't tie to a phrase ("the listing conflates…") blocks.
 */
function correctionStillShown(d: Deal): boolean {
  const note = d.riskNote ?? "";
  if (!/\bcorrection:|\bthe listing (says|conflates)\b/i.test(note)) return false;
  const visible = `${d.title} ${d.estimatedValue} ${d.eligibility} ${d.requirements}`.toLowerCase();
  const wrong = [
    ...[...note.matchAll(/listing(?:'s)? (?:says )?'([^']{2,60})'/g)].map((m) => m[1]),
    ...[...note.matchAll(/not ([^,;.]{1,30}?) as listed/g)].map((m) => m[1]),
    ...[...note.matchAll(/CORRECTION:[^.;]*?\bnot (?:a |an )?([^,;.—-]{2,40}?)(?:[,;.]| —)/gi)].map((m) => m[1]),
  ].map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (!wrong.length) return /\bthe listing conflates\b/.test(note);
  return wrong.some((w) => visible.includes(w.replace(/^~/, "")));
}

export interface LintResult {
  deal: Deal;
  hold: string | null;
  scrubbed: boolean;
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
}

export function lintDeal(d: Deal): LintResult {
  const priv = privateTerms();
  const fields = ["title", "estimatedValue", "eligibility", "requirements", "actionSteps"] as const;
  if (priv.test(d.title)) return { deal: d, hold: "private details in the title", scrubbed: false };
  const all = [d.title, d.estimatedValue, d.eligibility, d.requirements, d.actionSteps, d.riskNote].join(" \n ");
  if (UNUSABLE.test(all)) return { deal: d, hold: "its own text says closed, paid or not open to Nigerians", scrubbed: false };
  if (AGGREGATOR_HOST.test(hostOf(d.sourceUrl)) && d.track !== "internships" && d.track !== "jobs")
    return { deal: d, hold: "links to an aggregator or short link, not the organiser", scrubbed: false };
  if ((d.track === "grants" || d.track === "scholarships" || d.track === "fellowships") && /\bloans?\b|per annum|interest rate/i.test(`${d.title} ${d.estimatedValue}`))
    return { deal: d, hold: "a loan, not free money", scrubbed: false };
  if (correctionStillShown(d))
    return { deal: d, hold: "its own note says the listed details are wrong", scrubbed: false };

  // Remove sentences with private details or internal notes; never publish them.
  let scrubbed = false;
  const clean = (text: string, internalToo: boolean) => {
    const kept = sentences(text).filter((s) => !priv.test(s) && !(internalToo && INTERNAL_NOTE.test(s)));
    if (kept.length !== sentences(text).length) scrubbed = true;
    return kept.join(" ").trim();
  };
  const out: Deal = { ...d };
  for (const f of fields) {
    if (f === "title") continue;
    const v = clean(String(out[f] ?? ""), false);
    (out as any)[f] = v || (f === "actionSteps" ? "1. Open the official page and read the full terms." : "See the official page.");
  }
  out.riskNote = clean(out.riskNote ?? "", true).slice(0, 400);
  return { deal: out, hold: null, scrubbed };
}
