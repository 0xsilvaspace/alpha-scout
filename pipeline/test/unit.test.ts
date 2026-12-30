import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseFeed, htmlToText, extractLinks } from "../parse";
import { parseRobots, robotsAllows } from "../http";
import { decide, fingerprint, normalizeUrl, sameProgramme, prefilter, regionSkip, dealToRow, rowToDeal, lintDeal, isValidDeal } from "../normalize";
import { devpostEndDate, devpostPrize, mapDevpost } from "../adapters/devpost";
import { buildFeed } from "../guardian";
import type { Extracted } from "../extract";
import type { OpportunityRow } from "../db";

const ROOT = path.join(__dirname, "..", "..");
const fixture = (n: string) => fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8");

test("RSS parsing keeps title, link, text and outbound links", () => {
  const items = parseFeed(fixture("ofa-feed.xml").replaceAll("__RECENT__", new Date().toUTCString()));
  assert.equal(items.length, 9);
  assert.match(items[0].title, /Africa Youth Innovation Grant/);
  assert.match(items[0].text, /US\$10,000/);
  assert.deepEqual(items[0].links, ["https://funder.example.org/apply?utm_source=ofa"]); // facebook dropped
});

test("Atom parsing", () => {
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A Grant</title><link rel="alternate" href="https://x.org/a"/><updated>2026-11-01T00:00:00Z</updated><summary>Hi</summary></entry></feed>`;
  const items = parseFeed(atom);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, "https://x.org/a");
});

test("htmlToText strips scripts, nav and entities", () => {
  const t = htmlToText(`<nav>menu</nav><script>evil()</script><p>Fish &amp; chips&nbsp;&#8211; yes</p>`);
  assert.equal(t, "Fish & chips – yes");
  assert.deepEqual(extractLinks(`<a href="/x">in</a><a href="https://y.org/z">out</a>`, "https://a.org/"), ["https://y.org/z"]);
});

test("robots.txt rules", () => {
  const rules = parseRobots("User-agent: Googlebot\nDisallow: /g\n\nUser-agent: *\nDisallow: /feed/\nAllow: /\n");
  assert.deepEqual(rules.map((r) => r.pattern), ["/feed/", "/"]);
  assert.equal(robotsAllows(rules, "/feed/x"), false);
  assert.equal(robotsAllows(rules, "/en/funding"), true);
  // The bug from the first run: a wildcard rule must not block the whole site.
  const idrc = parseRobots("User-agent: *\nDisallow: /core/\nDisallow: /*/researcher-name/\nDisallow: /*?replytocom\nCrawl-delay: 5\n");
  assert.equal(robotsAllows(idrc, "/en/funding"), true);
  assert.equal(robotsAllows(idrc, "/en/researcher-name/bob"), false);
  assert.equal(robotsAllows(idrc, "/post/?replytocom=5"), false);
  // Bans aimed at other bots (AI crawlers, SEO crawlers) don't apply to us.
  const oy = parseRobots("User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n");
  assert.equal(robotsAllows(oy, "/feed/"), true);
  assert.equal(robotsAllows(oy, "/wp-admin/x"), false);
  assert.equal(robotsAllows(oy, "/wp-admin/admin-ajax.php"), true);
  // A ban that names us is honoured.
  assert.equal(robotsAllows(parseRobots("User-agent: AlphaScoutBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n"), "/x"), false);
  assert.equal(robotsAllows(parseRobots("User-agent: *\nDisallow: /*.pdf$\n"), "/a.pdf"), false);
  assert.equal(robotsAllows(parseRobots("User-agent: *\nDisallow: /*.pdf$\n"), "/a.pdf?x=1"), true);
});

test("fingerprints match the same programme across years and wording", () => {
  assert.equal(
    fingerprint("Erasmus Mundus Joint Masters 2027 - Fully Funded Masters in Europe"),
    fingerprint("Erasmus Mundus Joint Masters 2026 – Fully-Funded Masters in Europe"),
  );
  assert.notEqual(fingerprint("UNDP timbuktoo Launchpad Grant - AgriTech"), fingerprint("UNDP timbuktoo Launchpad Grant - EdTech"));
  assert.ok(sameProgramme(fingerprint("Erasmus Mundus Joint Masters 2027"), fingerprint("Erasmus Mundus Joint Masters 2027 - Fully Funded Masters in Europe")));
  assert.ok(!sameProgramme(fingerprint("Welo Hausa Transcription Project"), fingerprint("Welo Igbo Transcription Project")));
  assert.ok(!sameProgramme(fingerprint("Google Grant"), fingerprint("Google Cloud Grant")));
  assert.ok(sameProgramme(fingerprint("Kiroween 2026"), fingerprint("Kiroween 2026 Hackathon")));
  assert.ok(sameProgramme(fingerprint("IKI Small Grants 8th International Call for Proposals"), fingerprint("IKI Small Grants 2027: 8th Call for Proposals on Nature-based Solutions")));
  assert.ok(!sameProgramme(fingerprint("UNDP timbuktoo Launchpad Grant - AgriTech"), fingerprint("UNDP timbuktoo Launchpad Grant - EdTech")));
  assert.equal(normalizeUrl("https://www.x.org/a/?utm_source=z#top"), "x.org/a");
});

test("prefilter drops other-country posts, articles and old posts without AI", () => {
  assert.equal(prefilter("The Cell C Emerging Talent Programme 2027 for young South Africans.", null, 45), "limited to another country");
  assert.equal(prefilter("Mastercard Scholarship for Kenyans and other Africans", null, 45), null);
  assert.equal(prefilter("6 Pieces of Evidence Worth Saving From Day One", null, 45), "article, not an opportunity");
  assert.equal(prefilter("Some Grant", "2020-01-01T00:00:00Z", 45), "older than 45 days");
  assert.equal(prefilter("Africa Youth Innovation Grant 2027", new Date().toISOString(), 45), null);
});

const ex = (o: Partial<Extracted>): Extracted => ({
  ref: "p0", relevant: true, rejectReason: "", title: "Test Grant 2027", track: "grants",
  estimatedValue: "US$5,000", valueUsd: 5000, eligibility: "Nigerians", openToNigerians: "yes",
  costType: "truly-free", feeRequired: false, eligibilityEvidence: "Open to Nigerian citizens", deadline: "", officialUrl: "", requirements: "",
  actionSteps: ["Read", "Apply"], riskNote: "", ...o,
});
const ctx = {
  itemUrl: "https://blog.example.com/post", allowedLinks: ["https://funder.org/apply"],
  sourceRole: "lead" as const, sourceName: "Blog", sourceId: 1, today: "2026-11-30",
};

test("decide: only links seen in the post can become the official URL", () => {
  const real = decide(ex({ officialUrl: "https://funder.org/apply" }), ctx);
  assert.equal(real.row?.source_url, "https://funder.org/apply");
  assert.doesNotMatch(real.row!.risk_note, /Found via/);
  const root = decide(ex({ officialUrl: "https://funder.org/index.php/" }), { ...ctx, allowedLinks: ["https://funder.org/index.php/"] });
  assert.equal(root.row?.source_url, ctx.itemUrl, "a homepage is not an official page");
  const fake = decide(ex({ officialUrl: "https://invented.org/x" }), ctx);
  assert.equal(fake.row?.source_url, ctx.itemUrl);
  assert.match(fake.row!.risk_note, /Found via Blog/);
});

test("decide: fees, closed deadlines, other countries and unclear eligibility", () => {
  assert.equal(decide(ex({ feeRequired: true }), ctx).keep, false);
  assert.equal(decide(ex({ deadline: "2026-11-01" }), ctx).keep, false);
  assert.equal(decide(ex({ openToNigerians: "no" }), ctx).keep, false);
  const unclear = decide(ex({ openToNigerians: "unclear" }), ctx);
  assert.equal(unclear.keep, true);
  assert.equal(unclear.status, "quarantined");
  const ok = decide(ex({ deadline: "2027-01-15", actionSteps: ["1. Read the call", "Submit"] }), ctx);
  assert.equal(ok.row?.expires_on, "2027-01-15");
  assert.equal(ok.row?.action_steps, "1. Read the call. 2. Submit.");
  assert.equal(decide(ex({ deadline: "15 Jan 2027" }), ctx).row?.expires_on, null);
});

test("devpost mapping needs no AI", () => {
  assert.equal(devpostEndDate("Oct 01 - Dec 05, 2026"), "2026-12-05");
  assert.equal(devpostEndDate("Nov 10, 2026 - Jan 15, 2027"), "2027-01-15");
  assert.deepEqual(devpostPrize("$<span data-currency-value>50,000</span>"), { text: "$50,000", usd: 50000 });
  const base = { id: 1, title: "X Hack", url: "https://x.devpost.com/", open_state: "open", invite_only: false, submission_period_dates: "Nov 01 - Dec 30, 2026", prize_amount: "$5,000" };
  assert.equal(mapDevpost({ ...base, prize_amount: "$300", displayed_location: { location: "Online" } }, 1, "2026-11-30"), null, "tiny prize skipped");
  assert.equal(mapDevpost({ ...base, prize_amount: "", displayed_location: { location: "Online" } }, 1, "2026-11-30"), null, "no prize skipped");
  assert.equal(mapDevpost({ ...base, submission_period_dates: "Nov 01 - Dec 01, 2026", displayed_location: { location: "Online" } }, 1, "2026-11-30"), null, "closing tomorrow skipped");
  assert.ok(mapDevpost({ ...base, displayed_location: { location: "Online" } }, 1, "2026-11-30"));
  assert.equal(mapDevpost({ ...base, displayed_location: { location: "Boston" } }, 1, "2026-11-30"), null);
  assert.equal(mapDevpost({ ...base, invite_only: true, displayed_location: { location: "Online" } }, 1, "2026-11-30"), null);
  assert.equal(mapDevpost({ ...base, displayed_location: { location: "Online" } }, 1, "2027-01-01"), null);
});

/* ---------------- Guardian ---------------- */

// Guardian tests use the live feed's listings that pass the publication
// checks unchanged (the checks themselves are tested separately).
const live = JSON.parse(fs.readFileSync(path.join(ROOT, "deals.json"), "utf8")).deals.filter((d: any) => {
  const l = lintDeal(d);
  return !l.hold && !l.scrubbed;
});
const asRows = (): OpportunityRow[] =>
  live.map((d: any) => ({ ...dealToRow(d), source_id: null, lead_url: null }) as OpportunityRow);

test("guardian: rows imported from the live feed reproduce it exactly", () => {
  const today = "2026-11-30";
  const r = buildFeed(asRows(), new Set(), live, today);
  const stillOpen = live.filter((d: any) => !d.expiresOn || d.expiresOn >= today);
  assert.equal(r.count, stillOpen.length);
  assert.equal(r.unexplainedRemoved.length, 0);
  assert.equal(r.held, false);
  assert.deepEqual(r.deals.map((d) => d.id), stillOpen.map((d: any) => d.id).sort((a: number, b: number) => a - b));
  // The output round-trips to the same listings the site shows now.
  const sample = r.deals.find((d) => d.id === live[0].id)!;
  assert.deepEqual(sample, { ...live[0] });
  assert.deepEqual(rowToDeal(asRows()[0]), live[0]);
});

test("guardian: a few unexplained removals pass, a mass deletion is held", () => {
  const today = "2026-11-30";
  const rows = asRows().filter((r) => !r.expires_on || r.expires_on >= today);
  const few = buildFeed(rows.slice(3), new Set(), live, today);
  assert.equal(few.held, false);
  assert.equal(few.unexplainedRemoved.length, 3);
  const many = buildFeed(rows.slice(60), new Set(), live, today);
  assert.equal(many.held, true);
  assert.equal(many.count, few.count + 3); // everything carried over
});

test("guardian: intentional remove, bans and pins", () => {
  const today = "2026-11-30";
  const rows = asRows().filter((r) => !r.expires_on || r.expires_on >= today);
  for (const r of rows.slice(0, 40)) Object.assign(r, { status: "removed", status_reason: "dead link" });
  const r = buildFeed(rows, new Set([rows[50].id]), live, today);
  assert.equal(r.held, false);
  assert.equal(r.intentionalRemoved, 41);
  assert.ok(!r.deals.some((d) => d.id === rows[50].id));
  // A pinned listing missing from the database is kept.
  const pinnedRows = asRows().filter((x) => !x.expires_on || x.expires_on >= today);
  const victim = pinnedRows[5];
  Object.assign(victim, { status: "removed", status_reason: null, pinned: true });
  const p = buildFeed(pinnedRows, new Set(), live, today);
  assert.ok(p.deals.some((d) => d.id === victim.id));
});

/* ---------------- Verifier ---------------- */
import { judge, nextCheck, priority, type Reading, type Row } from "../verify";

const vrow = (o: Partial<Row> = {}): Row => ({
  ...(asRows()[0] as any), id: 1, title: "Some Grant 2027", status: "active", verification: "pending",
  expires_on: null, pinned: false, origin: "pipeline", source_url: "https://blog.example.com/p",
  lead_url: null, last_checked_at: null, next_check_at: null, page_hash: null, dead_checks: 0,
  check_note: null, last_verified_at: null,
  risk_note: "Partial funding. Found via Blog; check the funder's own page before applying.", ...o,
});
const reading = (o: Partial<Reading> = {}): Reading => ({
  ref: "l0", pageMatches: true, isOfficialPage: true, state: "open", deadline: "", openToNigerians: "yes",
  feeRequired: false, officialUrl: "", note: "", eligibilityEvidence: "applicants from all African countries", ...o,
});
const ok = { kind: "ok" as const, html: "", finalUrl: "" };
const T = "2026-11-30";
const NOW = new Date("2026-11-30T00:00:00Z").getTime();

test("verifier: official open page verifies and cleans the lead note", () => {
  const j = judge(vrow({ status: "quarantined" }), ok, reading({ deadline: "2027-02-01" }), "h", [], T, NOW);
  assert.equal(j.outcome, "verified");
  assert.equal(j.patch.verification, "verified");
  assert.equal(j.patch.expires_on, "2027-02-01");
  assert.equal(j.patch.status, "active");
  assert.equal(j.patch.risk_note, "Partial funding.");
});

test("verifier: closed, fee and not-eligible remove; blogs are not trusted for eligibility", () => {
  // A "closed" reading is confirmed on a second run; a past closing date removes at once.
  const once = judge(vrow(), ok, reading({ state: "closed", closedEvidence: "This giveaway has ended" }), "h", [], T, NOW);
  assert.equal(once.remove, false);
  assert.equal(once.outcome, "closed-once");
  assert.equal(once.patch.closed_checks, 1);
  assert.equal(once.patch.page_hash, null, "re-read next run");
  const twice = judge(vrow({ closed_checks: 1 }), ok, reading({ state: "closed", closedEvidence: "This giveaway has ended" }), "h", [], T, NOW);
  assert.equal(twice.remove, true);
  assert.match(String(twice.patch.check_note), /This giveaway has ended/, "evidence quoted");
  assert.equal(judge(vrow({ closed_checks: 1 }), ok, reading({ state: "open" }), "h", [], T, NOW).patch.closed_checks, 0, "an open reading resets the count");
  assert.equal(judge(vrow(), ok, reading({ state: "unclear", deadline: "2026-10-01" }), "h", [], T, NOW).remove, true);
  assert.equal(judge(vrow(), ok, reading({ feeRequired: true }), "h", [], T, NOW).reason, "asks applicants for a fee");
  assert.equal(judge(vrow(), ok, reading({ openToNigerians: "no" }), "h", [], T, NOW).outcome, "not-eligible");
  assert.equal(judge(vrow(), ok, reading({ openToNigerians: "no", isOfficialPage: false }), "h", [], T, NOW).remove, false);
});

test("verifier: moves to the funder link only if the link is on the page", () => {
  const moved = judge(vrow(), ok, reading({ isOfficialPage: false, state: "unclear", officialUrl: "https://funder.org/apply" }), "h", ["https://funder.org/apply"], T, NOW);
  assert.equal(moved.outcome, "moved-to-official");
  assert.equal(moved.patch.source_url, "https://funder.org/apply");
  assert.equal(moved.patch.lead_url, "https://blog.example.com/p");
  const invented = judge(vrow(), ok, reading({ isOfficialPage: false, state: "unclear", officialUrl: "https://made-up.org" }), "h", [], T, NOW);
  assert.equal(invented.outcome, "unclear");
});

test("verifier: dead links need two strikes; flaky sites never remove", () => {
  const first = judge(vrow(), { kind: "dead", detail: "HTTP 404" }, null, null, [], T, NOW);
  assert.equal(first.remove, false);
  assert.equal(first.patch.dead_checks, 1);
  assert.equal(judge(vrow({ dead_checks: 1 }), { kind: "dead", detail: "HTTP 404" }, null, null, [], T, NOW).remove, true);
  for (const kind of ["transient", "blocked"] as const) {
    assert.equal(judge(vrow({ dead_checks: 5 }), { kind, detail: "HTTP 403" }, null, null, [], T, NOW).remove, false);
  }
  const back = judge(vrow({ dead_checks: 1 }), ok, null, "h", [], T, NOW);
  assert.equal(back.patch.dead_checks, 0);
});

test("verifier: schedule and priority", () => {
  const days = (iso: string) => Math.round((new Date(iso).getTime() - NOW) / 86_400_000);
  assert.equal(days(nextCheck({ expires_on: "2026-12-03", verification: "verified" }, T, NOW)), 1);
  assert.equal(days(nextCheck({ expires_on: null, verification: "pending" }, T, NOW)), 3);
  assert.equal(days(nextCheck({ expires_on: "2027-06-01", verification: "verified" }, T, NOW)), 7);
  assert.ok(priority(vrow(), T) < priority(vrow({ origin: "muse" }), T));
  assert.ok(priority(vrow({ origin: "muse", expires_on: "2026-12-02" }), T) < priority(vrow({ origin: "muse", verification: "verified", last_checked_at: "x" }), T));
});

/* ---------------- second ways to check, and the badge ---------------- */
import { parseSitemaps } from "../http";
import { sitemapEntries } from "../alt-source";
import { isUnconfirmed } from "../normalize";
import { existsInSitemap } from "../verify";

test("sitemaps: robots.txt declarations, indexes and url sets", () => {
  assert.deepEqual(parseSitemaps("User-agent: *\nSitemap: https://a.org/s1.xml\nsitemap:https://a.org/s2.xml\n"), ["https://a.org/s1.xml", "https://a.org/s2.xml"]);
  const idx = sitemapEntries(`<sitemapindex><sitemap><loc>https://a.org/post-sitemap.xml</loc></sitemap></sitemapindex>`);
  assert.deepEqual(idx.children, ["https://a.org/post-sitemap.xml"]);
  const set = sitemapEntries(`<urlset><url><loc><![CDATA[https://a.org/x/]]></loc><lastmod>2026-11-01</lastmod></url><url><loc>https://a.org/y</loc></url></urlset>`);
  assert.deepEqual(set.locs, [{ loc: "https://a.org/x/", lastmod: "2026-11-01" }, { loc: "https://a.org/y", lastmod: null }]);
  const j = existsInSitemap(vrow({ dead_checks: 1 }), "2026-11-01", "HTTP 403", NOW);
  assert.equal(j.remove, false);
  assert.equal(j.patch.dead_checks, 0);
});

test("badge: 'couldn't confirm' only after 30 days of failed checks", () => {
  const now = new Date("2027-01-15T00:00:00Z").getTime();
  const base = { ...asRows()[0], verification: "pending", last_verified_at: null, last_checked_at: "2027-01-10T00:00:00Z" } as any;
  assert.equal(isUnconfirmed({ ...base, first_seen_at: "2026-12-01T00:00:00Z" }, now), true);
  assert.equal(isUnconfirmed({ ...base, first_seen_at: "2027-01-01T00:00:00Z" }, now), false);
  assert.equal(isUnconfirmed({ ...base, first_seen_at: "2026-12-01T00:00:00Z", last_checked_at: null }, now), false);
  assert.equal(isUnconfirmed({ ...base, first_seen_at: "2026-12-01T00:00:00Z", verification: "verified" }, now), false);
  assert.equal(rowToDeal({ ...base, first_seen_at: "2026-12-01T00:00:00Z" }, now).unconfirmed, true);
  assert.equal("unconfirmed" in rowToDeal({ ...base, first_seen_at: "2027-01-01T00:00:00Z" }, now), false);
});

/* ---------------- Muse's rules (2026-12-01) ---------------- */

test("scholarships cover Nigeria and International (5 Dec 2026)", () => {
  const kpmg = decide(ex({ track: "scholarships", nigeriaStudyOnly: true, title: "KPMG Nigeria University Scholarship 2026" }), ctx);
  assert.equal(kpmg.keep, true);
  assert.equal(kpmg.row?.placement, "nigeria");
  assert.equal(decide(ex({ track: "scholarships", nigeriaStudyOnly: false, title: "Chevening Scholarship 2027" }), ctx).row?.placement, "international");
  assert.equal(decide(ex({ track: "grants", nigeriaStudyOnly: true }), ctx).keep, true, "e.g. FATE, SMEDAN");
});

test("discovery-only sources are never cited", () => {
  const lead = { ...ctx, itemUrl: "https://www.studentoffers.co/tools", citeAllowed: false };
  assert.equal(decide(ex({ officialUrl: "" }), lead).keep, false);
  const internal = decide(ex({ officialUrl: "https://www.studentoffers.co/offer/x" }), { ...lead, allowedLinks: ["https://www.studentoffers.co/offer/x"] });
  assert.equal(internal.keep, false);
  const vendor = decide(ex({ officialUrl: "https://vendor.com/students" }), { ...lead, allowedLinks: ["https://vendor.com/students"] });
  assert.equal(vendor.row?.source_url, "https://vendor.com/students");
});

test("verifier: never removes as closed while the deadline is today or later", () => {
  // "Applications closed on December 8" misread on 30 Nov; deadline today; listing's own future deadline.
  assert.equal(judge(vrow(), ok, reading({ state: "closed", deadline: "2026-12-08" }), "h", [], T, NOW).remove, false);
  assert.equal(judge(vrow(), ok, reading({ state: "closed", deadline: T }), "h", [], T, NOW).remove, false);
  const own = judge(vrow({ expires_on: "2027-02-15" }), ok, reading({ state: "closed", deadline: "" }), "h", [], T, NOW);
  assert.equal(own.remove, false);
  assert.equal(own.patch.page_hash, null, "re-read tomorrow");
  // The listing's own later deadline beats an earlier date on the page (priority deadline / stale date).
  assert.equal(judge(vrow({ expires_on: "2026-12-04" }), ok, reading({ state: "closed", deadline: "2026-11-23" }), "h", [], T, NOW).remove, false);
  // A deadline that has really passed, with no later listing date, still removes.
  assert.equal(judge(vrow(), ok, reading({ state: "closed", deadline: "2026-11-27" }), "h", [], T, NOW).remove, true);
  assert.equal(judge(vrow({ closed_checks: 1 }), ok, reading({ state: "closed", deadline: "" }), "h", [], T, NOW).remove, true);
});

/* ---------------- 2026-12-01: eligibility evidence, value guard ---------------- */
import { hasEligibilityEvidence } from "../normalize";

test("open to Nigerians needs words that say so", () => {
  assert.ok(!hasEligibilityEvidence("available to global users"), "bare 'global' is not evidence");
  for (const yes of ["Nigerian citizens", "open to applicants from all African countries", "worldwide", "nationals of low- and middle-income countries", "sub-Saharan Africa", "West Africa", "Africans aged 18-35"])
    assert.ok(hasEligibilityEvidence(yes), yes);
  for (const no of ["", "Emerging and mid-career creatives", "Young changemakers interested in tech", "residents of South Africa", "East African youth", "held in Accra, Ghana"])
    assert.ok(!hasEligibilityEvidence(no), no);
  // Sankofa / Changemakers: AI says yes but gives no evidence -> held back.
  const sankofa = decide(ex({ title: "Sankofa Fusion Residency II 2027", openToNigerians: "yes", eligibilityEvidence: "" }), ctx);
  assert.equal(sankofa.status, "quarantined");
  // The Verifier won't verify without evidence either.
  assert.notEqual(judge(vrow(), ok, reading({ eligibilityEvidence: "" }), "h", [], T, NOW).outcome, "verified");
});

test("value guard: a pinned value is always what the site shows", () => {
  const r = { ...asRows()[0], value_usd: 12345, pinned: true, pinned_value_usd: 39000 } as any;
  assert.equal(rowToDeal(r).valueUsd, 39000);
  assert.equal(rowToDeal({ ...r, pinned_value_usd: null }).valueUsd, 12345);
});

/* ---------------- Scout ---------------- */
import { skipHost, todaysQueries } from "../scout";

test("scout: rotating queries, social sites skipped", () => {
  const all = ["a", "b", "c", "d", "e", "f"];
  const d1 = todaysQueries(all, "2026-12-01", 4);
  const d2 = todaysQueries(all, "2026-12-02", 4);
  assert.equal(d1.length, 4);
  assert.notDeepEqual(d1, d2);
  assert.ok(skipHost("https://www.linkedin.com/posts/x"));
  assert.ok(skipHost("https://x.com/someone"));
  assert.ok(!skipHost("https://www.gatesfoundation.org/grants"));
});

/* ---------------- Grants.gov ---------------- */
import { detailUrl, keywordFromUrl } from "../adapters/grantsgov";

test("grants.gov: keyword from source URL and detail links", () => {
  assert.equal(keywordFromUrl("grantsgov://Nigeria"), "Nigeria");
  assert.equal(keywordFromUrl("grantsgov://West%20Africa"), "West Africa");
  assert.equal(detailUrl("358123"), "https://www.grants.gov/search-results-detail/358123");
});

test("Nigerian-based internships count as open to Nigerians", () => {
  for (const yes of ["Location: Lagos (on-site)", "NYSC members only", "SIWES students", "Port Harcourt, Rivers State"])
    assert.ok(hasEligibilityEvidence(yes), yes);
  assert.ok(!hasEligibilityEvidence("Location: Accra"));
});

import { pageNamesListing } from "../normalize";
test("verifier: a page must name the listing (ASCOMP shared-form case)", () => {
  assert.ok(!pageNamesListing("ASCOMP Secure-PDF Professional, Free Lifetime Licence", "Get your free full version. Enter your email and name."));
  assert.ok(pageNamesListing("ASCOMP Secure-PDF Professional, Free Lifetime Licence", "Secure-PDF Professional: free full version registration"));
  assert.ok(pageNamesListing("Aradel Undergraduate and Graduate Internship Program 2027", "The Aradel internship is open"));
  assert.ok(pageNamesListing("Free Grant 2027", "anything"), "no distinctive words: not checked");
});

/* ---------------- 2026-12-02: internships, Tavily ---------------- */
import { tavilySearch } from "../adapters/tavily";

test("internships are placements; trainee programmes are jobs (5 Dec 2026)", () => {
  const board = { ...ctx, internshipsOnly: true };
  assert.equal(decide(ex({ title: "Technology Telemarketer", track: "internships", eligibility: "3 years of sales experience" }), board).keep, false);
  assert.equal(decide(ex({ title: "Technology Telemarketer", track: "internships" }), ctx).row?.track, "jobs");
  for (const t of ["Graduate Intern (NYSC) - HR Intern at Starsight Energy", "SIWES Industrial Training Placement 2027"])
    assert.equal(decide(ex({ title: t, track: "internships" }), board).row?.track, "internships", t);
  for (const t of ["Diageo Business Support Coordinator Graduate Trainee Programme 2027", "Sundry Foods Restaurant Management Trainee Program 2026", "9PSB Graduate Trainee Programme"]) {
    const d = decide(ex({ title: t, track: "internships", eligibility: "Young Nigerian graduates in Lagos" }), board);
    assert.equal(d.row?.track, "jobs", t);
    assert.equal(d.row?.placement, "nigeria", t);
  }
  assert.equal(decide(ex({ title: "Customer Support Specialist (Remote)", track: "jobs", placement: "remote" }), ctx).row?.placement, "remote");
});

test("tavily: no key means the Scout skips, not fails", async () => {
  await assert.rejects(tavilySearch("x", undefined), /TAVILY_API_KEY is not set/);
});

import { mapEuResult, textFromUrl } from "../adapters/eufunding";
test("EU portal results map to calls", () => {
  assert.equal(textFromUrl("eufunding://Africa"), "Africa");
  const c = mapEuResult({ metadata: { identifier: ["HORIZON-CL6-2027-01-AFRICA-03"], title: ["Food systems in Africa"], deadlineDate: ["2027-02-18T17:00:00.000+0100"], descriptionByte: ["<p>Consortia must include partners from African Union member states.</p>"] } });
  assert.equal(c?.deadline, "2027-02-18");
  assert.match(c!.url, /topic-details\/horizon-cl6-2027-01-africa-03$/);
  assert.match(c!.text, /African Union member states/);
  assert.equal(mapEuResult({ metadata: {} }), null);
});

test("verifier: only the organiser's own page can close a listing", () => {
  const blog = reading({ state: "closed", isOfficialPage: false, note: "giveaway has ended" });
  assert.equal(judge(vrow(), ok, blog, "h", [], T, NOW).remove, false);
  const moved = judge(vrow(), ok, { ...blog, officialUrl: "https://vendor.com/giveaway" }, "h", ["https://vendor.com/giveaway"], T, NOW);
  assert.equal(moved.outcome, "moved-to-official");
  assert.equal(judge(vrow({ closed_checks: 1 }), ok, reading({ state: "closed" }), "h", [], T, NOW).remove, true, "official page saying closed still removes (second reading)");
  // A third party saying closed holds the listing back (not removed) until the organiser shows it open.
  const held = judge(vrow(), ok, blog, "h", [], T, NOW);
  assert.equal(held.patch.status, "quarantined");
  assert.equal(moved.patch.status, "quarantined");
  const back = judge(vrow({ status: "quarantined", status_reason: "a third-party page says closed" }), ok, reading({ state: "open", openToNigerians: "unclear", eligibilityEvidence: "" }), "h", [], T, NOW);
  assert.equal(back.outcome, "reopened");
  assert.equal(back.patch.status, "active");
});

/* ---------------- publication checks ---------------- */
test("publication checks: private details, closed/unusable, Nigeria-based scholarships", () => {
  const base = { ...live[0], track: "jobs", riskNote: "", eligibility: "Open worldwide" };
  const p = lintDeal({ ...base, riskNote: "Pays $50/hr. Mercor generalist hold applies to Kenneth personally. Re-delivered from the prior scan." });
  assert.equal(p.hold, null);
  assert.equal(p.deal.riskNote, "Pays $50/hr.");
  assert.ok(p.scrubbed);
  assert.doesNotMatch(JSON.stringify(lintDeal({ ...base, eligibility: "Open worldwide. Kenneth applied already." }).deal), /kenneth/i);
  assert.equal(lintDeal({ ...base, title: "Kenneth's Mercor role" }).hold, "private details in the title");
  for (const note of ["CLOSED / NO — Nigeria-excluded.", "NOT open to Nigerians for new sign-ups.", "Official page: no longer accepting applications.", "CLOSED as a free offer — free pool gone."])
    assert.match(lintDeal({ ...base, riskNote: note }).hold ?? "", /closed, paid or not open/, note);
  for (const ok of ["Nigeria not excluded.", "Closes 4 Dec 2026.", "Applications close on 8 December."])
    assert.equal(lintDeal({ ...base, riskNote: ok }).hold, null, ok);
  // A correction blocks only while the wrong figure is still on show; once fixed, the note is dropped.
  assert.match(lintDeal({ ...base, title: "Token Lab free API key (10 points)", riskNote: "CORRECTION: official T&Cs say 5 points, not 10 as listed." }).hold ?? "", /details are wrong/);
  const fixed = lintDeal({ ...base, title: "Token Lab free API key (5 points)", riskNote: "Free API key. CORRECTION: official T&Cs say 5 points, not 10 as listed." });
  assert.equal(fixed.hold, null);
  assert.equal(fixed.deal.riskNote, "Free API key.");
  assert.match(lintDeal({ ...base, title: "Swarm Agent Pass — Free Soulbound NFT", riskNote: "CORRECTION: the listing says 'soulbound' — tradeable." }).hold ?? "", /details are wrong/);
  const sch = { ...base, track: "scholarships" };
  for (const t of ["LALS Nigerian Law School Scholarship 2027", "KPMG Nigeria University Scholarship Programme 2026"])
    assert.equal(lintDeal({ ...sch, title: t }).hold, null, `${t}: Nigeria-based scholarships are in scope since 5 Dec`);
  assert.equal(lintDeal({ ...sch, title: "NNPC / TotalEnergies International Scholarship 2027", eligibility: "Nigerians to study abroad" }).hold, null);
  assert.equal(lintDeal({ ...base, track: "internships", title: "SIWES internship in Lagos" }).hold, null, "Nigeria-based internships are fine");
});

/* ---------------- internship placement ---------------- */
import { placementFor } from "../normalize";
test("internship placement: where the work happens, not who may apply", () => {
  const ex = (o: any) => ({ placement: "international", title: "Graduate Trainee", eligibility: "", officialUrl: "https://x.example.com/job", ...o });
  assert.equal(placementFor(ex({ placement: "nigeria" })), "nigeria");
  assert.equal(placementFor(ex({ title: "Graduate Intern (NYSC) - HR Intern at Starsight Energy" })), "nigeria");
  assert.equal(placementFor(ex({ eligibility: "Students seeking SIWES placements" })), "nigeria");
  assert.equal(placementFor(ex({ officialUrl: "https://careers.firm.com.ng/apply" })), "nigeria");
  assert.equal(placementFor(ex({ title: "CERN Summer Student Programme 2027" , eligibility: "Open to Nigerians" })), "international");
  assert.equal(placementFor(ex({ title: "Google Internship for Nigerians" })), "international");
});

test("decide: organiser link, loans, no funding, homepages", () => {
  // Grant found on a blog without the organiser's link: kept but held back until the Verifier finds it.
  const lead = decide(ex({}), ctx);
  assert.equal(lead.keep, true);
  assert.equal(lead.status, "quarantined");
  assert.equal(lead.row?.status_reason, "waiting for the organiser's link");
  assert.equal(decide(ex({ officialUrl: "https://funder.org/apply" }), ctx).status, "active");
  // Internships from a job board may link the board.
  assert.equal(decide(ex({ track: "internships", title: "Graduate Trainee Programme 2027" }), ctx).status, "active");
  // Loans and programmes without money are not listed.
  assert.equal(decide(ex({ title: "Lagos SME Access to Finance", estimatedValue: "Loans up to NGN 10m at 9% per annum", valueUsd: 0 }), ctx).reason, "a loan, not free money");
  assert.equal(decide(ex({ title: "Insurance Professionals Programme 2027", estimatedValue: "Free online training programme", valueUsd: 0 }), ctx).keep, false);
  assert.equal(decide(ex({ title: "Policy Fellowship 2027", estimatedValue: "Fully funded", valueUsd: 0 }), ctx).keep, true);
  // A homepage is never where you apply, even on an official source.
  assert.equal(decide(ex({}), { ...ctx, sourceRole: "official", itemUrl: "https://www.aecfafrica.org/index.php/" }).keep, false);
});

test("publication checks: aggregator and short links", () => {
  const d = { ...live[0], track: "grants", riskNote: "", sourceUrl: "https://www2.fundsforngos.org/fellowships/x" };
  assert.match(lintDeal(d).hold ?? "", /aggregator/);
  assert.match(lintDeal({ ...d, sourceUrl: "https://lnkd.in/eC3FKGiH" }).hold ?? "", /aggregator/);
  assert.equal(lintDeal({ ...d, sourceUrl: "https://www.hfg.org/african-fellows/" }).hold, null);
  assert.equal(lintDeal({ ...d, track: "internships", sourceUrl: "https://www.afterschoolafrica.com/x" }).hold, null);
});

test("verify: an official page that offers no money removes a grant/prize listing", () => {
  const T2 = "2026-12-03";
  const r = judge(vrow({ track: "competitions" }), { kind: "ok", detail: "" } as any, reading({ noValue: true }), "h", [], T2, NOW);
  assert.equal(r.outcome, "no-value");
  assert.equal(r.remove, true);
  // Free tools have no prize by nature; noValue doesn't apply to them.
  assert.notEqual(judge(vrow({ track: "software" }), { kind: "ok", detail: "" } as any, reading({ noValue: true }), "h", [], T2, NOW).outcome, "no-value");
  // A page that just doesn't mention money changes nothing.
  assert.notEqual(judge(vrow({ track: "grants" }), { kind: "ok", detail: "" } as any, reading({}), "h", [], T2, NOW).outcome, "no-value");
});

test("Nigerian-placement internships need no 'open to Nigerians' wording", () => {
  const ng = decide(ex({ track: "internships", title: "Customer Service Intern (NYSC)", openToNigerians: "unclear", eligibilityEvidence: "" }), ctx);
  assert.equal(ng.status, "active");
  assert.equal(ng.row?.placement, "nigeria");
  const abroad = decide(ex({ track: "internships", title: "WTO Internship 2027", openToNigerians: "unclear", eligibilityEvidence: "" }), ctx);
  assert.equal(abroad.status, "quarantined");
  const v = judge(vrow({ track: "internships", placement: "nigeria", status: "quarantined" }), ok, reading({ openToNigerians: "unclear", eligibilityEvidence: "" }), "h", [], T, NOW);
  assert.equal(v.outcome, "verified");
});

/* ---------------- 30-day rule ---------------- */
import { staleOn } from "../normalize";
test("30-day rule: job-board internships with no deadline drop 30 days after posting unless re-confirmed", () => {
  const board = { track: "internships", source_url: "https://www.myjobmag.com/job/x", lead_url: null, expires_on: null };
  assert.equal(staleOn({ ...board, posted_on: "2026-11-02" }), "2026-12-02");
  assert.equal(staleOn({ ...board, posted_on: "2026-11-02", last_verified_at: "2026-11-25T10:00:00Z" }), "2026-12-25", "re-confirmed");
  assert.equal(staleOn({ ...board, posted_on: null, first_seen_at: "2026-12-01T00:00:00Z" }), "2026-12-31", "no post date: first seen");
  assert.equal(staleOn({ ...board, expires_on: "2026-12-19", posted_on: "2026-09-01" }), null, "has a deadline");
  assert.equal(staleOn({ ...board, track: "scholarships", posted_on: "2026-09-01" }), null);
  // Employer link found via a job board counts as a job-board internship.
  assert.equal(staleOn({ track: "internships", source_url: "https://careers.firm.com/x", lead_url: "https://www.myjobmag.com/cp/x", expires_on: null, posted_on: "2026-10-01" }), "2026-10-31");
  assert.equal(staleOn({ track: "internships", source_url: "https://careers.firm.com/x", lead_url: null, expires_on: null, posted_on: "2026-10-01" }), null, "employer page found directly");
  // At extraction, an old posting with no deadline is not added.
  const ctxBoard = { ...ctx, itemUrl: "https://www.myjobmag.com/jobs-by-title/nysc-graduate-interns", allowedLinks: [] };
  const old = decide(ex({ track: "internships", title: "Graduate Intern at Stockgap Fuels", postedOn: "2026-09-10" }), { ...ctxBoard, today: "2026-12-03" });
  assert.equal(old.keep, false);
  assert.match(old.reason, /30-day rule/);
  const fresh = decide(ex({ track: "internships", title: "Graduate Trainee at Autogig", postedOn: "2026-11-28" }), { ...ctxBoard, today: "2026-12-03" });
  assert.equal(fresh.keep, true);
  assert.equal(fresh.row?.posted_on, "2026-11-28");
});

/* ---------------- deadline calendar ---------------- */
import { programmeName, isCalendarCandidate, schedule, syncPlan, isNextCycle } from "../calendar";
test("calendar: programme names, candidates, schedule, sync and next cycle", () => {
  assert.equal(programmeName("Amgen Scholars Program 2027 — Kyoto University"), "Amgen Scholars Program — Kyoto University");
  assert.equal(programmeName("Erasmus Mundus GLODEP Joint Master 2027-2029"), "Erasmus Mundus GLODEP Joint Master");
  assert.equal(programmeName("Harvard Loeb Fellowship 2027-28"), "Harvard Loeb Fellowship");

  const r = (o: any) => ({ track: "scholarships", title: "Loeb Fellowship 2027", source_url: "https://www.gsd.harvard.edu/loeb-fellowship/apply/", expires_on: "2027-01-05", status: "active", status_reason: null, id: 1, ...o });
  assert.equal(isCalendarCandidate(r({})), true);
  assert.equal(isCalendarCandidate(r({ source_url: "https://www.opportunitiesforafricans.com/loeb/" })), false, "aggregator");
  assert.equal(isCalendarCandidate(r({ source_url: "https://www.myjobmag.com/job/x" , track: "internships"})), false, "job board");
  assert.equal(isCalendarCandidate(r({ expires_on: null })), false, "rolling");
  for (const u of ["https://careeraidhub.com/erasmus-mundus/", "https://pontly.africa/blog/x", "https://globalscholarshippoint.com/x/", "https://schoolcrib.com/richmond-scholars/", "https://gabata.com.ng/2027-x/", "https://www.facebook.com/UNDPNigeria/posts/1", "https://shorturl.at/HOzh5"])
    assert.equal(isCalendarCandidate(r({ source_url: u })), false, u);
  assert.equal(isCalendarCandidate(r({ source_url: "https://www.scholarships.gov.ng/x" })), true, "a government scholarship site is the organiser");
  assert.equal(isCalendarCandidate(r({ title: "NNPC/SNEPCo National University Scholarship 2026" })), true, "Nigeria-based study is in scope since 5 Dec");
  assert.equal(isCalendarCandidate(r({ track: "software" })), false);
  assert.equal(isCalendarCandidate(r({ status: "removed", status_reason: "expired" })), true);
  assert.equal(isCalendarCandidate(r({ status: "removed", status_reason: "not open to Nigerians" })), false);

  // Deadline 15 Dec 2026 -> next expected 15 Dec 2027: first look 150 days before, weekly, then every 2 days.
  assert.equal(schedule("2026-12-15", "2026-12-20").nextCheck, "2027-07-18");
  assert.equal(schedule("2026-12-15", "2027-08-01").nextCheck, "2027-08-08");
  assert.equal(schedule("2026-12-15", "2027-11-20").nextCheck, "2027-11-22");
  const missed = schedule("2025-01-10", "2026-12-03");
  assert.equal(missed.rolled, true);
  assert.equal(missed.lastDeadline, "2026-01-10");

  const rows: any[] = [r({ id: 10 }), r({ id: 11, title: "Old Grant 2026", source_url: "https://funder.org/old-grant", expires_on: "2026-11-01", status: "removed", status_reason: "expired" })];
  const plan = syncPlan(rows, [], new Set(), "2026-12-03");
  assert.equal(plan.inserts.length, 2);
  const loeb = plan.inserts.find((e) => e.url_key.includes("loeb"))!;
  assert.equal(loeb.status, "waiting");
  assert.equal(loeb.programme, "Loeb Fellowship");
  assert.equal(plan.inserts.find((e) => e.url_key.includes("old-grant"))!.status, "watching");
  // When the Loeb deadline passes, it becomes a watch for its next cycle.
  const later = syncPlan([r({ id: 10, status: "removed", status_reason: "expired" })], [{ ...loeb, id: 1 }], new Set(), "2027-01-06");
  assert.equal(later.updates[0].patch.status, "watching");
  assert.equal(later.updates[0].patch.next_check_at, "2027-08-08");
  // Banned listings never go on the calendar.
  assert.equal(syncPlan(rows, [], new Set([10]), "2026-12-03").inserts.length, 1);

  const e = { last_title: "Loeb Fellowship 2027", programme: "Loeb Fellowship", last_deadline: "2027-01-05" };
  assert.equal(isNextCycle(e, "Loeb Fellowship 2028-29", "2028-01-06"), true);
  assert.equal(isNextCycle(e, "Loeb Fellowship 2027", "2027-01-05"), false, "same cycle");
  assert.equal(isNextCycle(e, "Some Other Prize", "2028-01-06"), false);
});

import { isNewCycleOf } from "../store";
test("next cycle of a closed listing is a new listing, not a duplicate", () => {
  const T3 = "2026-12-03";
  assert.equal(isNewCycleOf({ status: "removed", status_reason: "expired", expires_on: "2026-01-05" }, { expires_on: "2027-01-05" }, T3), true);
  assert.equal(isNewCycleOf({ status: "removed", status_reason: "closed per its page", expires_on: null }, { expires_on: "2027-01-05" }, T3), true);
  assert.equal(isNewCycleOf({ status: "removed", status_reason: "expired", expires_on: "2027-01-05" }, { expires_on: "2027-01-05" }, T3), false, "same cycle");
  assert.equal(isNewCycleOf({ status: "removed", status_reason: "not open to Nigerians", expires_on: "2026-01-05" }, { expires_on: "2027-01-05" }, T3), false);
  assert.equal(isNewCycleOf({ status: "active", status_reason: null, expires_on: "2026-12-20" }, { expires_on: "2027-01-05" }, T3), false);
  assert.equal(isNewCycleOf({ status: "removed", status_reason: "removed from Muse's feed", expires_on: "2026-11-01" }, { expires_on: "2027-11-01" }, T3), true);
  assert.equal(isNewCycleOf({ status: "removed", status_reason: "removed from Muse's feed", expires_on: "2027-01-01" }, { expires_on: "2027-11-01" }, T3), false, "Muse removed it while still open: a decision, not a closed cycle");
});

/* ---------------- tips inbox ---------------- */
import { isTip, tipLinks, tipQuery, triesSoFar } from "../tips";
test("tips inbox: who can tip, which links are read, what is searched", () => {
  const i = (o: any) => ({ number: 1, title: "Tip: Loeb Fellowship", body: "", labels: [], author_association: "OWNER", comments: 0, ...o });
  assert.equal(isTip(i({})), true);
  assert.equal(isTip(i({ title: "Bug in card", labels: [{ name: "tip" }] })), true);
  assert.equal(isTip(i({ author_association: "NONE" })), false, "strangers can't feed the pipeline");
  assert.equal(isTip(i({ title: "Tipping point" })), false);
  assert.equal(isTip(i({ pull_request: {} })), false);
  const l = tipLinks("See https://www.linkedin.com/posts/abc and https://lnkd.in/xyz, apply at https://www.gsd.harvard.edu/loeb/.");
  assert.deepEqual(l.pages, ["https://www.gsd.harvard.edu/loeb/"]);
  assert.equal(l.social.length, 2);
  assert.match(tipQuery(i({ body: "Harvard Loeb Fellowship 2027 #opportunity https://lnkd.in/x" })), /^Loeb Fellowship Harvard Loeb Fellowship 2027 official application$/);
  assert.equal(triesSoFar([{ body: "<!-- alpha-scout-tip-try --> x" }, { body: "thanks" }]), 1);
});

import { newFindsFile } from "../guardian";
test("new-finds file: newest first, skips listings closing within 3 days", () => {
  const d = (id: number, expiresOn: string | null) => ({ ...live[0], id, expiresOn, title: `Find ${id}` });
  const rows = new Map<number, any>([
    [1, { id: 1, first_seen_at: "2026-12-03T10:00:00Z", source_id: 9 }],
    [2, { id: 2, first_seen_at: "2026-11-20T10:00:00Z", source_id: 9 }],
    [3, { id: 3, first_seen_at: "2026-12-03T10:00:00Z", source_id: 9 }],
  ]);
  const f = newFindsFile([d(2, "2027-01-10"), d(1, null), d(3, "2026-12-04")], rows, new Map([[9, "MyJobMag"]]), "2026-12-03", "2026-12-03T20:00:00Z");
  assert.deepEqual(f.finds.map((x) => x.pipelineId), [1, 2], "3 closes tomorrow");
  assert.equal(f.finds[0].isNew, true);
  assert.equal(f.finds[0].foundBy, "MyJobMag");
  assert.equal(f.counts.new, 1);
});

import { nightWindow } from "../already-ran";
test("gate: a night runs from 22:00 WAT the evening before", () => {
  // The early 23:08 WAT run on 3 Dec belongs to the night of 4 Dec.
  assert.deepEqual(nightWindow(new Date("2026-12-03T22:08:00Z")), { night: "2026-12-04", since: "2026-12-03T21:00:00.000Z" });
  // The 02:47 WAT backup on 4 Dec: same night, so it skips after a 23:08 success.
  assert.equal(nightWindow(new Date("2026-12-04T01:47:00Z")).since, "2026-12-03T21:00:00.000Z");
  // A manual run at 19:38 WAT on 3 Dec is before that window, so it doesn't make the night's run skip.
  assert.ok("2026-12-03T18:38:00.000Z" < nightWindow(new Date("2026-12-03T23:17:00Z")).since);
});

import { FORM_CLOSED, isFormUrl } from "../verify";
test("closed application forms and closed listings at extraction", () => {
  assert.ok(FORM_CLOSED.test("The form Egbin PowerUp Internship is no longer accepting responses."));
  assert.ok(isFormUrl("https://docs.google.com/forms/d/e/abc/viewform"));
  assert.ok(isFormUrl("https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=x"));
  assert.ok(!isFormUrl("https://careers.chevron.com/job/x"));
  assert.equal(decide(ex({ applicationsClosed: true }), ctx).reason, "applications already closed");
  // Internships found through any third party (not only job boards) fall under the 30-day rule.
  assert.equal(staleOn({ track: "internships", source_url: "https://careers.chevron.com/job/x", lead_url: "https://www.scholarshipbob.com/internship", expires_on: null, posted_on: "2026-11-25" }), "2026-12-25");
});

/* ---------------- accuracy plan (5 Dec 2026): A1 partners, A3, A4, A9, A6, A7, §9 ---------------- */
import { corrections, partnerName } from "../verify";
import { categoryFixes, duplicateGroups, metrics, isDirectLink, pastTextDeadline } from "../quality";
test("accuracy plan: partner claim routes, cost type, value and deadline checks", () => {
  assert.equal(partnerName("https://winningpc.com/erupt-dm-license-code-free-download-review/"), "WinningPC");
  assert.equal(partnerName("https://www.giveawayoftheday.com/x/"), "Giveaway of the Day");
  assert.equal(partnerName("https://blog.example.com/x"), null);
  // A WinningPC page counts as the claim route: an open reading verifies (with the partner named).
  const w = judge(vrow({ source_url: "https://winningpc.com/x/", track: "software" }), ok, reading({ isOfficialPage: false, state: "open", openToNigerians: "yes", eligibilityEvidence: "worldwide" }), "h", [], T, NOW);
  assert.equal(w.outcome, "verified");
  assert.match(String(w.patch.check_note), /claimed through WinningPC/);

  const r = (o: any) => reading({ ...o });
  const c1 = corrections(vrow({ cost_type: "free-trial-card", value_usd: 100 }), r({ costOnPage: "free-tier", valueOnPage: "$1.58 credit", valueUsdOnPage: 1.58 }), "2026-12-20");
  assert.equal(c1.patch.cost_type, "free-tier");
  assert.equal(c1.patch.value_usd, 2);
  assert.ok(c1.flags.includes("value-corrected"));
  const c2 = corrections(vrow({ value_usd: 5000, expires_on: "2027-01-10" }), r({ costOnPage: "unclear", valueOnPage: "", valueUsdOnPage: 0 }), null);
  assert.deepEqual(c2.patch, {}, "nothing changed without proof");
  assert.ok(c2.flags.includes("value-not-on-page") && c2.flags.includes("deadline-not-on-page"));
  assert.equal(corrections(vrow({ cost_type: "truly-free" }), r({ costOnPage: "paid" }), null).patch.cost_type, undefined, "paid is a closure question, not a cost-type fix");

  // A9: a new verification whose deadline the official page doesn't show stays pending; the date is kept.
  const a9 = judge(vrow({ expires_on: "2027-01-10", verification: "pending" }), ok, reading({ state: "open", deadline: "" }), "h", [], T, NOW);
  assert.equal(a9.outcome, "deadline-unconfirmed");
  assert.equal(a9.patch.verification, undefined);
  assert.equal(a9.patch.expires_on, undefined);
  assert.equal(judge(vrow({ expires_on: "2027-01-10", verification: "pending" }), ok, reading({ state: "open", deadline: "2027-01-10" }), "h", [], T, NOW).outcome, "verified");
});

test("accuracy plan: category (lib/classify.ts), duplicates and metrics", () => {
  const d = (o: any) => ({ ...live[0], riskNote: "", ...o });
  const fixes = categoryFixes([d({ id: 1, track: "software", title: "Codegeist 2026 Hackathon" }), d({ id: 2, track: "hackathons", title: "Codegeist 2026 Hackathon" })]);
  assert.deepEqual(fixes.map((f) => [f.id, f.classify]), [[1, "hackathons"]]);
  const groups = duplicateGroups([
    d({ id: 10, title: "Figma for Education", sourceUrl: "https://www.figma.com/education/" }),
    d({ id: 11, title: "Figma Education plan", sourceUrl: "https://www.figma.com/education/" }),
    d({ id: 12, title: "Something else", sourceUrl: "https://other.org/x" }),
  ]);
  assert.deepEqual(groups.map((g) => g.ids), [[10, 11]]);
  assert.equal(isDirectLink({ sourceUrl: "https://www2.fundsforngos.org/fellowships/x" }), false);
  assert.equal(isDirectLink({ sourceUrl: "https://www.hfg.org/african-fellows/" }), true);
  const m = metrics(
    [d({ id: 1, verification: "verified", sourceUrl: "https://funder.org/call/apply" }), d({ id: 2, verification: "pending", sourceUrl: "https://www.opportunitydesk.org/x" })],
    new Map([[1, { last_verified_at: "2026-12-04T00:00:00Z" }], [2, { first_seen_at: "2026-11-25T00:00:00Z" }]]),
    { checked: 10, outcomes: { "dead-once": 1 } },
    "2026-12-05T12:00:00Z",
  );
  assert.equal(m.directLinkShare, 50);
  assert.equal(m.verifiedWithin7DaysShare, 50);
  assert.equal(m.pendingOldestDays, 10);
  assert.equal(m.deadLinkRate, 10);
  // Deadlines written in text, including prerequisite deadlines.
  assert.equal(pastTextDeadline({ eligibility: "", requirements: "Complete application to a master's programme before 10 December 2026" }, "2026-12-29"), "2026-12-10");
  assert.equal(pastTextDeadline({ eligibility: "Must hold an offer (UCAS deadline 15 Oct 2026 has passed)", requirements: "" }, "2026-12-29"), "2026-10-15");
  assert.equal(pastTextDeadline({ eligibility: "", requirements: "Apply by 15 January 2027" }, "2026-12-29"), null);
  assert.equal(pastTextDeadline({ eligibility: "Graduated in June 2026", requirements: "" }, "2026-12-29"), null);
});

test("remote-job feeds: region is read and limited regions are skipped", () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title>Acme: Support Specialist</title><link>https://weworkremotely.com/remote-jobs/acme-support</link>
      <region>Anywhere in the World</region><expires_at>2027-01-04</expires_at><description>Help customers.</description></item>
    <item><title>Beta: Sales Rep</title><link>https://weworkremotely.com/remote-jobs/beta-sales</link>
      <region>USA Only</region><description>Sell.</description></item>
  </channel></rss>`;
  const items = parseFeed(xml);
  assert.equal(items.length, 2);
  assert.match(items[0].text, /^Region: Anywhere in the World\. Post expires: 2027-01-04\./);
  assert.equal(regionSkip(items[0].text), null);
  assert.match(regionSkip(items[1].text) ?? "", /region limited: USA Only/);
  assert.equal(regionSkip("Region: Africa, Europe."), null);
  assert.equal(regionSkip("No region line here."), null);
});

test("fellowships are a raw track of their own (5 Dec 2026)", async () => {
  const { resolveDeal } = await import("../../lib/classify");
  const fellow = decide(ex({ track: "fellowships" as any, title: "Knight-Wallace Fellowship 2027-28", estimatedValue: "$85,000 stipend" }), ctx);
  assert.equal(fellow.keep, true);
  assert.equal(fellow.row?.track, "fellowships");
  assert.equal(fellow.row?.placement, null, "the Fellowships tab has no location subsections");
  // A Muse retag survives the import (dealToRow) and the write back (rowToDeal).
  const retagged = JSON.parse(fs.readFileSync(path.join(ROOT, "deals.json"), "utf8")).deals.filter((d: any) => d.track === "fellowships");
  assert.ok(retagged.length > 0, "the live feed carries fellowships");
  for (const d of retagged) {
    assert.ok(isValidDeal(d));
    const back = rowToDeal({ ...dealToRow(d), id: d.id, status: "active" } as any);
    assert.equal(back.track, "fellowships");
    assert.equal(resolveDeal(back).track, "fellowships");
  }
  const kw = retagged.find((d: any) => /fellowship/i.test(d.title) && d.expiresOn);
  if (kw) assert.equal(isCalendarCandidate({ ...dealToRow(kw), status: "active" } as any), true, "fellowships come round every year");
});

import { needsFunderSearch, funderCandidates, eligibilityLinks } from "../verify";
import { euTopicId } from "../adapters/eufunding";
import { readiness } from "../guardian";
test("grants push (5 Dec 2026): funder-page search, eligibility pages, EU topics, ready-to-add", () => {
  // Blog-only grants get a search; funder pages and jobs don't.
  assert.equal(needsFunderSearch({ track: "grants", source_url: "https://www2.fundsforngos.org/fellowships/x/" }), true);
  assert.equal(needsFunderSearch({ track: "grants", source_url: "https://lnkd.in/p/abc" }), true);
  assert.equal(needsFunderSearch({ track: "grants", source_url: "https://www.globalsouthopportunities.com/2026/12/03/grants-17/" }), true);
  assert.equal(needsFunderSearch({ track: "grants", source_url: "https://wellcome.org/research-funding/schemes/x" }), false);
  assert.equal(needsFunderSearch({ track: "jobs", source_url: "https://opportunitydesk.org/x" }), false);
  // Candidates: no blogs, social, site roots or PDFs; one per site.
  const hits = [
    { url: "https://opportunitydesk.org/2026/x", title: "" },
    { url: "https://www.linkedin.com/posts/x", title: "" },
    { url: "https://funder.org/", title: "" },
    { url: "https://funder.org/grants/2027-call", title: "" },
    { url: "https://funder.org/grants/faq", title: "" },
    { url: "https://other.org/call.pdf", title: "" },
    { url: "https://partner.org/news/call", title: "" },
  ];
  assert.deepEqual(funderCandidates({ source_url: "https://www2.fundsforngos.org/x" }, hits), ["https://funder.org/grants/2027-call", "https://partner.org/news/call"]);
  // Eligibility pages: same site, eligibility-like path, no documents.
  const links = ["https://funder.org/grants/2027-call", "https://funder.org/grants/eligibility", "https://other.org/eligibility", "https://funder.org/faq", "https://funder.org/guidelines.pdf", "https://funder.org/about"];
  assert.deepEqual(eligibilityLinks(links, "https://funder.org/grants/2027-call"), ["https://funder.org/grants/eligibility", "https://funder.org/faq"]);
  // EU topic ids from portal links.
  assert.equal(euTopicId("https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/topic-details/ERASMUS-YOUTH-2027-CB-SSA"), "ERASMUS-YOUTH-2027-CB-SSA");
  assert.equal(euTopicId("https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/competitive-calls-cs/44087099"), null);
  // Ready to add only when verified on the funder's page with eligibility settled.
  const base = { ...live[0], track: "grants", verification: "verified", sourceUrl: "https://funder.org/grants/2027-call", eligibility: "Open to researchers based in Africa", estimatedValue: "$10,000", actionSteps: "1. Apply" } as any;
  assert.deepEqual(readiness(base, undefined), { readyToAdd: true, notReadyBecause: [] });
  assert.equal(readiness({ ...base, verification: "pending" }, undefined).readyToAdd, false);
  assert.equal(readiness({ ...base, sourceUrl: "https://opportunitydesk.org/x" }, undefined).readyToAdd, false);
  assert.match(readiness({ ...base, eligibility: "Open to eligible applicants" }, undefined).notReadyBecause.join(), /who can apply/);
  assert.equal(readiness({ ...base, eligibility: "Lagos-based startups", placement: "nigeria" }, undefined).readyToAdd, true);
});

import { titleKeys } from "../normalize";
test("dedupe covers live-feed titles with a value suffix (GSMA 250 vs 1340, 5 Dec 2026)", () => {
  const live1340 = "GSMA Innovation Fund for AI-Enabled Financial Health: £100,000 to £250,000 for AI Fintech Enterprises in Africa and Asia";
  const old250 = "GSMA Innovation Fund Grant for AI-Enabled Financial Health";
  const keys = titleKeys(live1340);
  assert.equal(keys.length, 2);
  for (const find of ["GSMA Innovation Fund for AI-Enabled Financial Health", "The GSMA Innovation Fund for AI-Enabled Financial Health 2026"]) {
    assert.ok(titleKeys(find).some((k) => keys.some((x) => sameProgramme(x, k))), find);
  }
  assert.ok(!titleKeys("GSMA Innovation Fund for Green Transition for Mobile").some((k) => keys.some((x) => sameProgramme(x, k))), "a different GSMA round is not a duplicate");
  const groups = duplicateGroups([
    { ...live[0], id: 250, title: old250, sourceUrl: "https://www.gsma.com/x/gsma-innovation-fund/the-gsma-innovation-fund-for-ai-enabled-financial-health/" },
    { ...live[0], id: 1340, title: live1340, sourceUrl: "https://www.gsma.com/x/blog/announcing-the-launch/" },
  ] as any);
  assert.ok(groups.some((g) => g.ids.join() === "250,1340"));
  // A suffix that names a different listing keeps it distinct.
  assert.equal(titleKeys("UNDP timbuktoo Launchpad Grant - EdTech Startups").length, 1);
});

/* ---------------- Pre-share sprint, 29 Dec 2026 ---------------- */
import { caps, platformIntake, platformOf, quotaState } from "../quotas";
import { isBoardHome } from "../normalize";
test("jobs balance: platform caps min(8, 10%) per platform and 30% overall", () => {
  assert.equal(platformOf({ title: "Mercor – Remote AI Expert Contracts", sourceUrl: "https://work.mercor.com/explore" }), "Mercor");
  assert.equal(platformOf({ title: "Welo Data — AI Trainers Network, Igbo", sourceUrl: "https://jobs.lever.co/weloglobal/x" }), "Welo Data");
  assert.equal(platformOf({ title: "SabiRecruit — Data Annotator (Remote, Nigeria)", sourceUrl: "https://www.jobberman.com/listings/x" }), "annotation");
  assert.equal(platformOf({ title: "Canonical — Graduate Software Engineer", sourceUrl: "https://job-boards.greenhouse.io/canonical/jobs/8379825" }), null);
  assert.deepEqual(caps(101), { perPlatform: 8, total: 30 });
  assert.deepEqual(caps(40), { perPlatform: 4, total: 12 });
  const direct = (i: number) => ({ title: `Accountant ${i} at Acme`, sourceUrl: `https://acme.com/jobs/${i}` });
  const merc = (i: number) => ({ title: `Mercor - Role ${i}`, sourceUrl: "https://work.mercor.com/explore" });
  // 100 direct + 7 Mercor: an 8th Mercor fits (8 <= min(8, 10)), a 9th does not.
  const live = [...Array.from({ length: 100 }, (_, i) => direct(i)), ...Array.from({ length: 7 }, (_, i) => merc(i))];
  assert.equal(platformIntake(merc(7), live).allowed, true);
  assert.match(platformIntake(merc(8), [...live, merc(7)]).reason ?? "", /Mercor would have 9/);
  // Direct roles are never capped.
  assert.equal(platformIntake(direct(999), [...live, merc(7), merc(8)]).allowed, true);
  // 30% overall: 10 Jobs with 3 platform listings (different platforms) -> a 4th is held.
  const small = [...Array.from({ length: 7 }, (_, i) => direct(i)), { title: "Turing SWE", sourceUrl: "https://turing.com/x" }, { title: "micro1 trainer", sourceUrl: "https://jobs.micro1.ai" }, { title: "Appen projects", sourceUrl: "https://appen.com" }];
  assert.match(platformIntake({ title: "Outlier AI tasks", sourceUrl: "https://outlier.ai" }, small).reason ?? "", /30%|cap 1\b|would have/);
  // The live feed of 29 Dec is over cap and says so.
  const q = quotaState(JSON.parse(fs.readFileSync(path.join(ROOT, "deals.json"), "utf8")).deals.filter((d: any) => d.track === "jobs"));
  assert.ok(q.overCap.some((o) => o.platform === "Turing"));
});

test("pre-share: board home pages are never a job link (Moniepoint, 26 Dec)", () => {
  for (const u of ["https://moniepoint.com/careers", "https://jobs.lever.co/moniepoint", "https://jobs.ashbyhq.com/moniepoint/", "https://boards.greenhouse.io/moniepoint", "https://apply.workable.com/moniepoint/", "https://work.mercor.com/explore", "https://moniepoint.com/"])
    assert.equal(isBoardHome(u), true, u);
  for (const u of ["https://jobs.lever.co/moniepoint/4c2f-uuid", "https://jobs.ashbyhq.com/moniepoint/0b1e-uuid", "https://job-boards.greenhouse.io/canonical/jobs/8379825", "https://apply.workable.com/moniepoint/j/AB12CD34EF/", "https://moniepoint.com/careers/senior-accountant"])
    assert.equal(isBoardHome(u), false, u);
  const job = decide(ex({ track: "jobs", title: "Senior Product Designer at Moniepoint", officialUrl: "https://moniepoint.com/careers" }), { ...ctx, allowedLinks: ["https://moniepoint.com/careers"] });
  assert.equal(job.keep, false);
  assert.match(job.reason, /board or careers home page/);
});

test("pre-share: job-board postings with no date and no deadline are held; feed dates count", () => {
  const board = { ...ctx, itemUrl: "https://www.jobberman.com/listings/graduate-trainee-x1" };
  const undated = decide(ex({ track: "jobs", title: "Graduate Trainee Programme at Acme Nigeria", placement: "nigeria", officialUrl: "" } as any), board);
  assert.equal(undated.keep, false);
  assert.match(undated.reason, /no date and no deadline/);
  const old = decide(ex({ track: "jobs", title: "Graduate Trainee Programme at Acme Nigeria", placement: "nigeria", postedOn: "2026-08-01" } as any), board);
  assert.equal(old.keep, false, "months old");
  const fresh = decide(ex({ track: "jobs", title: "Graduate Trainee Programme at Acme Nigeria", placement: "nigeria" } as any), { ...board, published: "2026-11-28T10:00:00Z" });
  assert.equal(fresh.keep, true, "the feed's own date is used");
});

test("pre-share: not-yet-open goes to the calendar, never live; no verified without amount or deadline", () => {
  const up = judge(vrow({ track: "grants" }), ok, reading({ state: "upcoming", valueOnPage: "$5,000" } as any), "h", [], T, NOW);
  assert.equal(up.outcome, "not-open-yet");
  assert.equal(up.patch.status, "quarantined");
  assert.notEqual(up.patch.verification, "verified");
  // AYFN Japan Spring Culture Camp (27 Dec): open, eligible, but no amount and no deadline on the page.
  const ayfn = judge(vrow({ track: "scholarships", title: "AYFN Japan Spring Culture Camp 2027" }), ok, reading({ deadline: "", valueOnPage: "" } as any), "h", [], T, NOW);
  assert.equal(ayfn.outcome, "value-and-deadline-not-on-page");
  assert.notEqual(ayfn.patch.verification, "verified");
  // With an amount on the page it verifies.
  const withValue = judge(vrow({ track: "scholarships" }), ok, reading({ deadline: "", valueOnPage: "JPY 100,000 stipend" } as any), "h", [], T, NOW);
  assert.equal(withValue.patch.verification, "verified");
});

test("pre-share: ready flags re-check umbrellas, expiry, staleness, duplicates and platform caps", () => {
  const base = { ...live[0], track: "scholarships", verification: "verified", sourceUrl: "https://study-uk.britishcouncil.org/scholarships/great-scholarships", eligibility: "Open to students from Nigeria", estimatedValue: "£10,000", actionSteps: "1. Apply", expiresOn: "2027-03-01" } as any;
  const row = { last_verified_at: "2026-12-28T23:00:00Z" } as any;
  assert.match(readiness({ ...base, title: "GREAT Scholarships 2027 at 10 UK universities" }, row, { today: "2026-12-29" }).notReadyBecause.join(), /umbrella/);
  assert.equal(readiness({ ...base, title: "GREAT Scholarship 2027, University of Bristol" }, row, { today: "2026-12-29" }).readyToAdd, true);
  assert.match(readiness({ ...base, title: "Some Scholarship", expiresOn: "2026-12-20" }, row, { today: "2026-12-29" }).notReadyBecause.join(), /expired/);
  assert.match(readiness({ ...base, title: "Some Scholarship" }, { last_verified_at: "2026-12-20T00:00:00Z" } as any, { today: "2026-12-29" }).notReadyBecause.join(), /re-check/);
  const liveRow = { ...base, id: 77, title: "Some Scholarship 2027 for Nigerians" };
  assert.match(readiness({ ...base, id: 5001, title: "Some Scholarship 2027 for Nigerians" }, row, { today: "2026-12-29", live: [liveRow] }).notReadyBecause.join(), /duplicate of live #77/);
  const jobs = Array.from({ length: 20 }, (_, i) => ({ ...base, id: 900 + i, track: "jobs", title: `Turing role ${i}`, sourceUrl: "https://turing.com/x" }));
  assert.match(readiness({ ...base, id: 5002, track: "jobs", title: "Turing - Python Engineer", sourceUrl: "https://work.turing.com/r/abc" }, row, { today: "2026-12-29", liveJobs: jobs }).notReadyBecause.join(), /platform cap/);
});

import { applyRouteIssue } from "../normalize";
test("direct-apply rule: announcement, index, docs and document links are held (CODESRIA, 30 Dec 2026)", () => {
  for (const u of [
    "https://www.undp.org/kenya/news/call-applications-join-timbuktoo",
    "https://example.org/blog/free-credits",
    "https://example.org/faq/",
    "https://docs.example.com/docs/rate-limits",
    "https://nigeria.assp.org/category/news/",
    "https://example.org/scholarships",
    "https://example.org/guidelines.pdf",
    "https://www.adeanet.org/en/file-download/download/public/1770",
  ]) assert.ok(applyRouteIssue(u), u);
  for (const u of [
    "https://apply.codesria.org/grants-subventions/",
    "https://example.org/scholarships/apply-now",
    "https://example.org/register",
    "https://jobs.lever.co/acme/4c2f-uuid",
    "https://example.org/pricing",
    "https://example.org/opportunities/expert-role-20-hr",
  ]) assert.equal(applyRouteIssue(u), null, u);
  // Extraction holds an announcement link quarantined, never active.
  const held = decide(ex({ track: "grants", title: "Example Research Grant 2027", estimatedValue: "$10,000 grant", officialUrl: "https://example.org/news/call-for-applications" }), { ...ctx, allowedLinks: ["https://example.org/news/call-for-applications"] });
  assert.equal(held.keep, true);
  assert.equal(held.status, "quarantined");
  assert.match(held.reason, /no direct application page/);
  // Verifier: official announcement with no visible apply route moves
  // to the direct page when linked, else holds pending, never verified.
  const moved = judge(vrow({ source_url: "https://codesria.org/call-for-proposals-x/", verification: "verified" }), ok,
    reading({ hasApplyRoute: false, officialUrl: "https://apply.codesria.org/grants-subventions/" }),
    "h", ["https://apply.codesria.org/grants-subventions/"], T, NOW);
  assert.equal(moved.outcome, "moved-to-official");
  assert.equal(moved.patch.source_url, "https://apply.codesria.org/grants-subventions/");
  assert.equal(moved.patch.verification, "pending");
  const noRoute = judge(vrow({ source_url: "https://codesria.org/call-for-proposals-x/", verification: "verified" }), ok,
    reading({ hasApplyRoute: false, officialUrl: "" }), "h", [], T, NOW);
  assert.equal(noRoute.outcome, "unclear");
  assert.equal(noRoute.patch.verification, "pending");
});
