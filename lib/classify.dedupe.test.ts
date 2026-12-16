/**
 * Regression test for the 2026-12-16 dedupe false positives.
 *
 * The app hid 39 feed rows: 22 distinct listings wrongly merged (Welo
 * Hausa and Igbo behind Yoruba, Aradel graduate behind undergraduate,
 * IBM and Google Speech-to-Text behind Text-to-Speech, Mercor and
 * ASCOMP roles and products sharing a generic page URL) and 17 true
 * duplicates, while FLOP showed twice.
 *
 * Rows below copy the real titles and URLs of the affected listings.
 * Distinct variants must all stay visible; true duplicates must show
 * exactly once. The Python port has the full case list in
 * hidden_files/test_dedupe_distinct_20261216.py in the goal workspace.
 *
 * Run: npx tsx --test lib/classify.dedupe.test.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { dedupeDeals } from "./classify";
import type { Deal } from "./deals";

function deal(
  id: number,
  title: string,
  sourceUrl: string,
  valueUsd: number | null = null,
  verification: Deal["verification"] = "verified",
  expiresOn: string | null = null,
): Deal {
  return {
    id,
    title,
    track: "jobs",
    estimatedValue: title,
    valueUsd,
    eligibility: "Open to Nigeria",
    costType: "truly-free",
    expiresOn,
    sourceUrl,
    requirements: "Requirements text for completeness scoring.",
    actionSteps: "1. Apply on the official page.",
    verification,
    riskNote: "",
    status: "active",
  };
}

function keptIds(rows: Deal[]): Set<number> {
  return new Set(dedupeDeals(rows).map((d) => d.id));
}

test("Welo Hausa, Igbo and Yoruba all show", () => {
  const kept = keptIds([
    deal(962, "Welo Data — AI Trainers Network, Hausa (Nigeria)",
      "https://jobs.lever.co/weloglobal/8c05c2f5-4df1-4310-99f5-11dc8531d73c"),
    deal(1044, "Welo Data — AI Trainers Network, Igbo (Nigeria)",
      "https://jobs.lever.co/weloglobal?location=Nigeria"),
    deal(1054, "Welo Data — AI Trainers Network, Yoruba (Nigeria)",
      "https://jobs.lever.co/weloglobal/05ee9513-d7fe-4b20-b179-9ae8b3dc08cb"),
  ]);
  assert.deepEqual(kept, new Set([962, 1044, 1054]));
});

test("Aradel graduate and undergraduate both show", () => {
  const kept = keptIds([
    deal(1251, "Graduate Internship at Aradel Holdings Plc",
      "https://careers.aradel.com/content/2027-internship-program", null, "pending"),
    deal(1252, "Undergraduate Internship (SIWES/IT) at Aradel Holdings Plc 2027",
      "https://careers.aradel.com/content/2027-internship-program"),
  ]);
  assert.deepEqual(kept, new Set([1251, 1252]));
});

test("IBM and Google Speech-to-Text and Text-to-Speech all show", () => {
  const kept = keptIds([
    deal(1196, "IBM Watson Speech-to-Text Lite — 500 Min/Month",
      "https://lanmao.ai/zh/o/ibm-watson-speech-to-text-lite-500-min/", null, "pending"),
    deal(1197, "IBM Watson Text-to-Speech Lite — 10,000 Chars/Month",
      "https://www.ibm.com/cloud/watson-text-to-speech"),
    deal(1238, "Google Cloud Text-to-Speech — Free Monthly Tier",
      "https://cloud.google.com/text-to-speech/pricing"),
    deal(1240, "Google Cloud Speech-to-Text — Free Monthly Tier, 60 Min",
      "https://cloud.google.com/speech-to-text/pricing", null, "pending"),
  ]);
  assert.deepEqual(kept, new Set([1196, 1197, 1238, 1240]));
});

test("Mercor roles sharing the explore board all show", () => {
  const kept = keptIds([
    deal(45, "Mercor – Software Developers (Must Own MacBook), $50–$60/hr (remote)",
      "https://work.mercor.com/explore", 55, "pending"),
    deal(441, "Mercor - Systems and Integration Engineering Experts, $100-120/hr Remote",
      "https://work.mercor.com/explore", 110),
    deal(457, "Mercor — Chip Design Expert (RTL Design & Verification), $100/hr Remote",
      "https://work.mercor.com/explore", 100),
    deal(671, "Mercor – Remote AI Expert Contracts ($30-$175/hr)",
      "https://work.mercor.com/explore", 80),
    deal(1080, "Mercor — LLM Red Team Specialist (Failure Modes & Edge Cases), $60–$90/hr, Remote",
      "https://www.talent.com/view?id=631822006113607449"),
    deal(1081, "Mercor — Senior Software Engineering Experts, $120–$180/hr, Remote",
      "https://www.talent.com/view?id=643707474828861415", null, "pending"),
  ]);
  assert.deepEqual(kept, new Set([45, 441, 457, 671, 1080, 1081]));
});

test("ASCOMP products sharing the giveaway page all show", () => {
  const kept = keptIds([
    deal(385, "ASCOMP Secure-PDF Professional, Free Lifetime Licence Giveaway",
      "https://www.ascompsoftware.com/fullversion/?ref=a39&l=QS3NG", 20),
    deal(470, "ASCOMP PDF Imager Pro — Free Lifetime Licence (Normally $13.90)",
      "https://www.ascompsoftware.com/fullversion/?ref=a143&l=9BV4H", 14),
    deal(509, "ASCOMP Cleaning Suite Professional, Free Lifetime Licence, Normally $19.90",
      "https://www.ascompsoftware.com/fullversion/?l=AM67N", 20),
    deal(905, "ASCOMP Screencapt Professional - Free lifetime licence (normally $24.90)",
      "https://www.ascompsoftware.com/fullversion/", 25),
    deal(1150, "ASCOMP BackUp Maker Professional",
      "https://www.ascompsoftware.com/fullversion/?ref=a143&l=TDLEB", 40),
    deal(1153, "ASCOMP Synchredible Professional",
      "https://www.ascompsoftware.com/fullversion/?ref=a39&l=R5EK8", 40),
    deal(1154, "ASCOMP F-Rename Professional",
      "https://www.ascompsoftware.com/fullversion/?ref=a39&l=S117Z", 20),
  ]);
  assert.deepEqual(kept, new Set([385, 470, 509, 905, 1150, 1153, 1154]));
});

test("Tavily plans, Databricks products and OpenTrain role stay separate", () => {
  const kept = keptIds([
    deal(378, "Tavily Student Plan — 4 Months of Project Plan Free (4,000 Credits/Month)",
      "https://tavily.com/pricing", 120),
    deal(529, "Tavily — Researcher Plan (1,000 free credits/month)",
      "https://www.tavily.com/pricing", 8),
    deal(1232, "Databricks Trial — Up to $400 Usage, 14 Days, No Card",
      "https://docs.databricks.com/aws/en/getting-started/free-trial-vs-free-edition", 400),
    deal(1315, "Databricks Free Edition — Forever-Free Serverless Workspace",
      "https://docs.databricks.com/aws/en/getting-started/free-trial-vs-free-edition"),
    deal(1029, "OpenTrain AI — Remote AI/Data Jobs in Nigeria (labelling, transcription, evaluation)",
      "https://www.opentrain.ai/jobs/country/nigeria"),
    deal(1188, "OpenTrain AI — Audio Annotation Language Expert (Nigeria), $15-$45/hr",
      "https://www.opentrain.ai/jobs/category/audio-speech"),
  ]);
  assert.deepEqual(kept, new Set([378, 529, 1029, 1188, 1232, 1315]));
});

test("Speechmatics shows once", () => {
  const kept = keptIds([
    deal(31, "Speechmatics: $100 free transcription credit, no card required",
      "https://www.speechmatics.com/pricing", 100),
    deal(617, "Speechmatics — $100 free speech-to-text credit, no card required",
      "https://www.speechmatics.com/pricing", 100),
    deal(1393, "Speechmatics — $100 free speech-to-text credit, no card required",
      "https://www.speechmatics.com/pricing", 100, "pending"),
  ]);
  assert.equal(kept.size, 1);
});

test("FLOP shows once across testnet and airdrop URLs", () => {
  const kept = keptIds([
    deal(379, "FLOP Network Genesis Airdrop — 4.4B $FLOP Proposed for Testnet Miners, Validators and Agents",
      "https://flop.finance/testnet/", null, "verified", "2027-02-22"),
    deal(444, "FLOP Network Public Testnet + Airdrop — Starts 24 Nov 2026",
      "https://flop.finance/testnet", null, "verified", "2027-02-22"),
    deal(626, "FLOP Network public testnet: genesis airdrop farming from 24 Nov 2026",
      "https://flop.finance/airdrop", null, "verified", "2027-02-22"),
    deal(662, "Flop Labs Testnet and Airdrop (starts 24 Nov 2026)",
      "https://flop.finance/testnet", null, "verified", "2027-02-22"),
    deal(1001, "FLOP Network Launches Testnet with 4.4B Token Airdrop Cap",
      "https://flop.finance/airdrop", null, "verified", "2027-02-22"),
  ]);
  assert.equal(kept.size, 1);
});

test("Gemini free tier and Figma Starter each show once", () => {
  const gemini = keptIds([
    deal(75, "Google Gemini API Free Tier — free input and output tokens on Flash models",
      "https://ai.google.dev/gemini-api/docs/pricing"),
    deal(732, "Gemini API Free Tier (Google AI Studio)",
      "https://ai.google.dev/gemini-api/docs/pricing"),
  ]);
  assert.equal(gemini.size, 1);
  const figma = keptIds([
    deal(592, "Figma Starter, Free Design Plan", "https://www.figma.com/pricing", 192),
    deal(1225, "Figma Starter — 500 AI Credits/Month", "https://www.figma.com/pricing/"),
  ]);
  assert.equal(figma.size, 1);
});


// Shared dedupe fixture (fixtures/dedupe/): the site, the sync and the
// pipeline all test against the same cases, so a dedupe change on any
// side that drifts fails here instead of reaching the site. Add a case
// to cases.json with every dedupe fix, whichever side finds it.
const fixtureDir =
  [join(process.cwd(), "fixtures/dedupe"), join(process.cwd(), "../fixtures/dedupe")].find(
    (dir) => existsSync(join(dir, "cases.json")),
  ) ?? join(process.cwd(), "fixtures/dedupe");

type FixtureRow = {
  id: number;
  title: string;
  sourceUrl: string;
  verification?: Deal["verification"];
};

function fixtureDeal(row: FixtureRow): Deal {
  return deal(row.id, row.title, row.sourceUrl, null, row.verification ?? "verified");
}

function assertGrouping(rows: FixtureRow[], groups: number[][], label: string) {
  const kept = keptIds(rows.map(fixtureDeal));
  const grouped = new Set(groups.flat());
  for (const group of groups) {
    assert.equal(
      group.filter((id) => kept.has(id)).length,
      1,
      `${label}: group ${group.join(",")} must show exactly once`,
    );
  }
  for (const row of rows) {
    assert.ok(
      grouped.has(row.id) || kept.has(row.id),
      `${label}: row ${row.id} must stay visible`,
    );
  }
  return kept;
}

test("shared fixture cases group as expected", () => {
  const fixture = JSON.parse(readFileSync(join(fixtureDir, "cases.json"), "utf8"));
  for (const fixtureCase of fixture.cases) {
    const groups = fixtureCase.partition.filter((g: number[]) => g.length > 1);
    assertGrouping(fixtureCase.rows, groups, fixtureCase.name);
  }
});

test("shared fixture frozen feed shows 713 with the expected groups", () => {
  const feed = JSON.parse(readFileSync(join(fixtureDir, "feed-2026-12-16.json"), "utf8"));
  const kept = assertGrouping(feed.rows, feed.expect.groups, "frozen feed 2026-12-16");
  assert.equal(kept.size, feed.expect.visible);
});
