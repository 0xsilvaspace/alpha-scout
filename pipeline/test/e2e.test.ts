/**
 * End to end, with no network and no real database: seed -> harvest ->
 * guardian -> harvest again -> guardian again, as separate processes
 * sharing a fake database file, with fetch and Gemini mocked.
 */
import { lintDeal } from "../normalize";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.join(__dirname, "..", "..");
const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");
const MOCK = path.join(__dirname, "mock-fetch.ts");

function run(script: string, cwd: string, env: Record<string, string>) {
  return execFileSync(TSX, ["--import", MOCK, path.join(ROOT, "pipeline", script)], {
    cwd,
    env: { ...process.env, ...env, GITHUB_STEP_SUMMARY: "", TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

test("full pipeline run, twice", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alpha-scout-e2e-"));
  fs.copyFileSync(path.join(ROOT, "deals.json"), path.join(dir, "deals.json"));
  const dbFile = path.join(dir, "db.json");
  const fetchLog = path.join(dir, "fetch.log");
  const env = {
    PIPELINE_FAKE_DB: dbFile,
    MOCK_FETCH_LOG: fetchLog,
    SUPABASE_URL: "http://fake",
    SUPABASE_SERVICE_ROLE_KEY: "fake",
    GEMINI_PIPELINE_KEY: "fake",
    TAVILY_API_KEY: "tvly-fake",
    PIPELINE_AI_GAP_MS: "1",
    PIPELINE_MODE: "shadow",
  };

  run("seed.ts", dir, env);
  const afterSeed = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const liveCount = JSON.parse(fs.readFileSync(path.join(dir, "deals.json"), "utf8")).deals.length;
  assert.equal(afterSeed.opportunities.length, liveCount);
  assert.ok(afterSeed.sources.length >= 15);

  run("harvest.ts", dir, env);
  const h1 = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "harvest-stats.json"), "utf8"));
  const addedTitles = h1.added.map((a: any) => a.title);
  assert.ok(addedTitles.includes("Africa Youth Innovation Grant 2027"), "grant added");
  assert.ok(addedTitles.includes("Global Climate Hackathon 2027"), "hackathon added");
  assert.ok(addedTitles.includes("John G. Bene Fellowship 2026"), "official page call added");
  assert.ok(addedTitles.includes("IDRC Doctoral Research Awards 2027"), "a second call on the same page is its own listing, not merged");
  assert.ok(addedTitles.includes("Open Online AI Hackathon"), "devpost added without AI");
  assert.ok(addedTitles.includes("US Mission Nigeria Public Diplomacy Grants 2027"), "grants.gov notice added");
  assert.ok(addedTitles.includes("EU Africa Test Call 2027"), "EU portal call added");
  assert.ok(!addedTitles.some((t: string) => /Invite Only|Boston|South Africans|Old Leaders|Paid Application|Erasmus/.test(t)));
  assert.equal(h1.merged >= 1, true, "Erasmus merged into the existing listing");
  assert.equal(h1.itemsPrefiltered, 3, "3 posts skipped without AI");
  assert.ok(h1.sourcesFailed.some((f: any) => f.name === "Opportunity Desk" && /robots/.test(f.error)));
  // RSS: 5 posts in one batch -> 1 call; one official page -> 1 call.
  assert.equal(h1.aiCalls, 3 + 2 + 1, "AI calls: 2 batches (5 + 1 posts), 1 page, 1 grants.gov notice per keyword source, 1 EU batch");

  const db1 = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const grant = db1.opportunities.find((o: any) => o.title === "Africa Youth Innovation Grant 2027");
  assert.equal(grant.track, "grants");
  assert.equal(grant.source_url, "https://funder.example.org/apply?utm_source=ofa");
  const hack = db1.opportunities.find((o: any) => o.title === "Global Climate Hackathon 2027");
  assert.match(hack.source_url, /opportunitiesforafricans\.com/, "invented official URL rejected");
  const unclear = db1.opportunities.find((o: any) => /Unclear Eligibility/.test(o.title));
  assert.equal(unclear.status, "quarantined");

  // Scout: one web search, the LinkedIn result skipped, the funder page read.
  run("scout.ts", dir, env);
  const sc = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "scout-stats.json"), "utf8"));
  assert.ok(sc.searches >= 1);
  assert.ok(sc.added.some((a: any) => a.title === "Scout Test Grant 2027"), "scout found the grant");
  const scoutRow = JSON.parse(fs.readFileSync(dbFile, "utf8")).opportunities.find((o: any) => o.title === "Scout Test Grant 2027");
  assert.equal(scoutRow.source_url, "https://scoutfunder.example.org/call");
  assert.equal(scoutRow.verification, "pending");
  // A second Scout run finds nothing new (same pages, same content).
  run("scout.ts", dir, env);
  const sc2 = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "scout-stats.json"), "utf8"));
  assert.equal(sc2.added.length, 0);

  // Verifier: point one Muse listing at a closed page, then verify.
  const dbv = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const closedRow = dbv.opportunities.find((o: any) => o.origin === "muse" && !o.expires_on && !o.pinned);
  closedRow.source_url = "https://closed.example.org/call";
  closedRow.title = "Closed Call Programme 2027";
  closedRow.last_checked_at = null;
  const others = dbv.opportunities.filter((o: any) => o.origin === "muse" && o.verification === "pending" && !o.expires_on && !o.pinned && o.id !== closedRow.id);
  const feedRow = others[0];
  feedRow.source_url = "https://blocked.example.org/grant/";
  feedRow.title = "Blocked Grant Scheme 2027";
  const smRow = others[1];
  smRow.source_url = "https://smblocked.example.org/call-2027/";
  fs.writeFileSync(dbFile, JSON.stringify(dbv));
  run("verify.ts", dir, { ...env, VERIFY_MAX_CHECKS: "5000" });
  const v1 = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "verify-stats.json"), "utf8"));
  assert.ok(v1.newlyVerified.some((n: any) => n.title === "Africa Youth Innovation Grant 2027"), "grant verified on funder page");
  assert.ok(v1.outcomes["dead-once"] > 100, "unknown pages are a first strike, not a removal");
  assert.equal(v1.removed.length, 0, "a closed reading is confirmed on a second run, not removed at once");
  assert.equal(v1.outcomes["closed-once"], 1);
  const dbv2 = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const g2 = dbv2.opportunities.find((o: any) => o.title === "Africa Youth Innovation Grant 2027");
  assert.equal(g2.verification, "verified");
  assert.doesNotMatch(g2.risk_note, /Found via/);
  assert.equal(dbv2.opportunities.find((o: any) => o.id === closedRow.id).closed_checks, 1);
  // Blocked page with a full-text RSS feed: read and verified through the feed.
  const fr = dbv2.opportunities.find((o: any) => o.id === feedRow.id);
  assert.equal(fr.verification, "verified");
  assert.match(fr.check_note ?? "", /RSS feed/);
  // Blocked page in the sitemap only: alive, not verified, no dead strike.
  const sr = dbv2.opportunities.find((o: any) => o.id === smRow.id);
  assert.notEqual(sr.verification, "verified");
  assert.equal(sr.dead_checks, 0);
  assert.match(sr.check_note, /sitemap \(updated 2026-11-20\)/);
  assert.equal(v1.viaFeed, 1);
  assert.equal(v1.viaSitemap, 1);
  // Nothing is due again straight away, so a second verify run reads nothing.
  run("verify.ts", dir, env);
  const v2 = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "verify-stats.json"), "utf8"));
  assert.equal(v2.checked, 0);
  assert.equal(v2.aiCalls, 0);

  run("guardian.ts", dir, env);
  const out = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "deals.json"), "utf8"));
  const live = JSON.parse(fs.readFileSync(path.join(dir, "deals.json"), "utf8"));
  assert.equal(live.deals.length, liveCount, "shadow mode leaves deals.json alone");
  assert.ok(out.deals.some((d: any) => d.title === "Africa Youth Innovation Grant 2027" && d.track === "grants"));
  assert.ok(!out.deals.some((d: any) => /Unclear Eligibility/.test(d.title)), "held-back listing not published");

  // Side by side: Muse adds a listing the pipeline already had -> counted, pipeline copy removed as duplicate.
  const liveFeed = JSON.parse(fs.readFileSync(path.join(dir, "deals.json"), "utf8"));
  // Template: a live listing that passes the publication checks.
  const tpl = liveFeed.deals.find((d: any) => !lintDeal(d).hold);
  const museCopy = { ...tpl, id: 99001, title: "Africa Youth Innovation Grant 2027", sourceUrl: "https://funder.example.org/apply" };
  const museOther = { ...tpl, id: 99002, title: "Completely Different Muse Find 2027", sourceUrl: "https://muse-only.example.org/x" };
  liveFeed.deals.push(museCopy, museOther);
  liveFeed.count = liveFeed.deals.length;
  fs.writeFileSync(path.join(dir, "deals.json"), JSON.stringify(liveFeed));
  run("seed.ts", dir, env);
  const seedStats = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "seed-stats.json"), "utf8"));
  assert.equal(seedStats.museNew, 2);
  assert.deepEqual(seedStats.alreadyFound.map((a: any) => a.museId), [99001]);
  assert.deepEqual(seedStats.museOnly.map((a: any) => a.museId), [99002]);
  const dbs = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const pcopy = dbs.opportunities.find((o: any) => o.origin === "pipeline" && o.title === "Africa Youth Innovation Grant 2027");
  assert.equal(pcopy.status, "removed");
  assert.equal(pcopy.status_reason, "duplicate of Muse #99001");

  // A Muse listing that drops out of the feed is removed, and comes back when Muse lists it again.
  const activeIds = new Set(JSON.parse(fs.readFileSync(dbFile, "utf8")).opportunities.filter((o: any) => o.origin === "muse" && o.status === "active").map((o: any) => o.id));
  const dropped = liveFeed.deals.find((d: any) => activeIds.has(d.id) && d.id < 99000);
  liveFeed.deals = liveFeed.deals.filter((d: any) => d.id !== dropped.id);
  fs.writeFileSync(path.join(dir, "deals.json"), JSON.stringify(liveFeed));
  run("seed.ts", dir, env);
  assert.equal(JSON.parse(fs.readFileSync(dbFile, "utf8")).opportunities.find((o: any) => o.id === dropped.id).status, "removed");
  liveFeed.deals.push(dropped);
  fs.writeFileSync(path.join(dir, "deals.json"), JSON.stringify(liveFeed));
  run("seed.ts", dir, env);
  const back = JSON.parse(fs.readFileSync(dbFile, "utf8")).opportunities.find((o: any) => o.id === dropped.id);
  assert.equal(back.status, "active", "back on Muse's feed -> restored");

  // Calendar: an expired listing on an organiser's page becomes a watch,
  // and the page's next cycle is found and saved as a new listing.
  const dbc = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const lastCycle = new Date(Date.now() - 300 * 86_400_000).toISOString().slice(0, 10);
  dbc.opportunities.push({
    ...dbc.opportunities.find((o: any) => o.origin === "muse"),
    id: 99700, title: "Calendar Test Fellowship 2027", track: "scholarships", fingerprint: "calendar test fellowship",
    source_url: "https://calfunder.example.org/fellowship", expires_on: lastCycle, status: "removed", status_reason: "expired",
  });
  fs.writeFileSync(dbFile, JSON.stringify(dbc));
  run("calendar.ts", dir, env);
  const cal = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "calendar-stats.json"), "utf8"));
  assert.ok(cal.synced.added > 0, "listings with organiser pages are on the calendar");
  assert.equal(cal.found.length, 1, JSON.stringify(cal));
  assert.equal(cal.found[0].title, "Calendar Test Fellowship 2028");
  const dbc2 = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const entry = dbc2.calendar.find((e: any) => e.official_url === "https://calfunder.example.org/fellowship");
  assert.equal(entry.status, "waiting", "the new cycle is listed; wait for it to close");
  assert.ok(dbc2.opportunities.some((o: any) => o.title === "Calendar Test Fellowship 2028" && o.status === "active"));
  // Run again: nothing due, no AI.
  run("calendar.ts", dir, env);
  const cal2 = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "calendar-stats.json"), "utf8"));
  assert.equal(cal2.found.length, 0);
  assert.equal(cal2.aiCalls, 0);

  // Tips inbox: only the owner's tip is read; social links are never opened; the issue is answered and closed.
  fs.writeFileSync(fetchLog, "");
  run("tips.ts", dir, { ...env, GITHUB_TOKEN: "fake", GITHUB_REPOSITORY: "owner/repo" });
  const tipStats = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "tips-stats.json"), "utf8"));
  assert.equal(tipStats.tips, 1, "only tips from the owner/collaborators");
  assert.equal(tipStats.outcomes[0].added[0]?.title, "Tip Test Grant 2027", JSON.stringify(tipStats));
  const tipLog = fs.readFileSync(fetchLog, "utf8");
  assert.doesNotMatch(tipLog, /linkedin\.com/, "never opens LinkedIn");
  assert.match(tipLog, /GITHUB POST \/repos\/owner\/repo\/issues\/7\/comments .*Added: \*\*Tip Test Grant 2027/);
  assert.match(tipLog, /GITHUB PATCH \/repos\/owner\/repo\/issues\/7 .*closed/);
  assert.doesNotMatch(tipLog, /issues\/8/);

  // The shared new-finds file lists the pipeline's listings that aren't in the live feed.
  run("guardian.ts", dir, env);
  const finds = JSON.parse(fs.readFileSync(path.join(dir, "finds", "new-finds.json"), "utf8"));
  assert.ok(finds.finds.some((f: any) => f.title === "Calendar Test Fellowship 2028" && f.isNew && f.foundBy?.startsWith("Calendar")), JSON.stringify(finds.counts));
  assert.ok(finds.finds.every((f: any) => !liveFeed.deals.some((d: any) => d.id === f.pipelineId)), "never repeats a live-feed listing");

  // Second run: nothing changed, so no AI calls at all.
  fs.writeFileSync(fetchLog, "");
  run("harvest.ts", dir, env);
  const h2 = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-output", "harvest-stats.json"), "utf8"));
  assert.equal(h2.aiCalls, 0, "unchanged sources cost no AI calls");
  assert.equal(h2.added.length, 0);
  assert.ok(h2.sourcesUnchanged >= 2);

  // Live mode writes the real deals.json.
  run("guardian.ts", dir, { ...env, PIPELINE_MODE: "live" });
  const published = JSON.parse(fs.readFileSync(path.join(dir, "deals.json"), "utf8"));
  assert.ok(published.deals.some((d: any) => d.title === "Africa Youth Innovation Grant 2027"));

  // Sources that 404 three runs in a row get retired (candidates) or paused (active).
  run("harvest.ts", dir, env);
  const db3 = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const wellcome = db3.sources.find((s: any) => s.name === "Wellcome funding schemes");
  assert.equal(wellcome.status, "paused");
  const smedan = db3.sources.find((s: any) => s.name === "SMEDAN");
  assert.equal(smedan.status, "retired");
  fs.rmSync(dir, { recursive: true, force: true });
});
