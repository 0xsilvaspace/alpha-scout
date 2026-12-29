/**
 * Shared dedupe fixture (fixtures/dedupe): the site (lib/classify.ts
 * dedupeDeals), the pipeline's store (Harvester, Scout, Calendar, Tips)
 * and the Guardian's duplicate report must all group the same rows.
 * The sync (sync-feed.py) reads the same JSON files.
 *
 * Run: npx tsx --test pipeline/test/dedupe.fixture.test.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { dedupeDeals } from "../../lib/classify";
import type { Deal } from "../../lib/deals";
import { fingerprint } from "../normalize";
import { duplicateGroups } from "../quality";
import { findDuplicate, indexListing, resetIndex } from "../store";

interface Row { id: number; title: string; sourceUrl: string; verification?: "verified" | "pending" }
const DIR = path.join(__dirname, "..", "..", "fixtures", "dedupe");
const cases: { name: string; rows: Row[]; partition: number[][]; todo?: string }[] = JSON.parse(fs.readFileSync(path.join(DIR, "cases.json"), "utf8")).cases;
const feed: { rows: Row[]; expect: { rows: number; visible: number; groups: number[][] } } = JSON.parse(
  fs.readFileSync(path.join(DIR, "feed-2026-12-16.json"), "utf8"),
);

function asDeal(r: Row): Deal {
  return {
    id: r.id, title: r.title, sourceUrl: r.sourceUrl, track: "jobs", estimatedValue: r.title, valueUsd: null,
    eligibility: "Open to Nigeria", costType: "truly-free", expiresOn: null, requirements: "Requirements.",
    actionSteps: "1. Apply.", verification: r.verification ?? "verified", riskNote: "", status: "active",
  } as Deal;
}

/** Canonical form of a partition: sorted groups of sorted ids. */
const canon = (p: number[][]) => p.map((g) => [...g].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
/** Only the groups of two or more. */
const multi = (p: number[][]) => canon(p.filter((g) => g.length > 1));

/** The site: each group shows exactly once, every lone row shows. */
function siteOk(rows: Row[], groups: number[][]): string | null {
  const kept = new Set(dedupeDeals(rows.map(asDeal)).map((d) => d.id));
  const grouped = new Set(groups.flat());
  for (const g of groups) if (g.filter((id) => kept.has(id)).length !== 1) return `group ${g} shows ${g.filter((id) => kept.has(id)).length} times`;
  for (const r of rows) if (!grouped.has(r.id) && !kept.has(r.id)) return `${r.id} hidden but should show`;
  return null;
}

/** The pipeline's store: rows arrive one by one; a duplicate joins the row it matched. */
function storeGroups(rows: Row[]): number[][] {
  resetIndex();
  const parent = new Map<number, number>();
  const find = (x: number): number => (parent.get(x) === x ? x : find(parent.get(x)!));
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    parent.set(r.id, r.id);
    const dup = findDuplicate({ title: r.title, source_url: r.sourceUrl, lead_url: null, fingerprint: fingerprint(r.title) });
    if (dup !== undefined) parent.set(find(r.id), find(dup));
    indexListing(r.id, r.title, r.sourceUrl);
  }
  const g = new Map<number, number[]>();
  for (const r of rows) g.set(find(r.id), [...(g.get(find(r.id)) ?? []), r.id]);
  resetIndex();
  return [...g.values()];
}

for (const c of cases) {
  // A case with "todo" records an agreed rule the site does not apply yet.
  test(`dedupe fixture: ${c.name}`, c.todo ? { todo: c.todo } : {}, () => {
    const expected = multi(c.partition);
    assert.equal(siteOk(c.rows, expected), null, "site (lib/classify.ts)");
    assert.deepEqual(multi(storeGroups(c.rows)), expected, "pipeline store");
    assert.deepEqual(multi(duplicateGroups(c.rows.map(asDeal)).filter((g) => g.key === "site").map((g) => g.ids)), expected, "Guardian report");
  });
}

test("dedupe fixture: frozen live feed of 16 Dec 2026 (731 rows, 713 visible)", () => {
  const expected = multi(feed.expect.groups);
  assert.equal(feed.rows.length, feed.expect.rows);
  assert.equal(feed.rows.length - expected.reduce((n, g) => n + g.length - 1, 0), feed.expect.visible);
  assert.equal(siteOk(feed.rows, expected), null, "site (lib/classify.ts)");
  assert.deepEqual(multi(storeGroups(feed.rows)), expected, "pipeline store");
  assert.deepEqual(multi(duplicateGroups(feed.rows.map(asDeal)).filter((g) => g.key === "site").map((g) => g.ids)), expected, "Guardian report");
});
