# Shared dedupe fixture

One set of cases that the site, the sync and the pipeline all test against,
so a dedupe change that drifts from the others fails a test instead of
reaching the site (16 Dec 2026, after the 692-vs-731 incident).

## Files

- `cases.json`: small regression cases. Each case has `rows` (id, title,
  sourceUrl, optional verification) and the expected `partition`: every
  inner list is one opportunity that must show exactly once; a list of one
  id must stay visible on its own.
- `feed-2026-12-16.json`: the frozen live feed (731 rows, id, title and
  sourceUrl only) with the expected `groups` (14 groups, 713 visible).
  `hiddenOn20261216` records which rows the site hid that day; which row of
  a group is kept depends on today's date (expiry), so tests assert the
  groups, not the kept id.

## Who runs it

| Consumer | Code under test | Test |
|---|---|---|
| Site | `lib/classify.ts` `dedupeDeals` | `pipeline/test/dedupe.fixture.test.ts` (site part); Muse may also read it from `lib/classify.dedupe.test.ts` |
| Pipeline store (Harvester, Scout, Calendar, Tips) | `pipeline/store.ts` `findDuplicate` via `pipeline/dedupe.ts` | `pipeline/test/dedupe.fixture.test.ts` |
| Guardian duplicate report | `pipeline/quality.ts` `duplicateGroups` | `pipeline/test/dedupe.fixture.test.ts` |
| Sync | `sync-feed.py` | to add on Muse's side, sketch below |

```python
import json, pathlib
FIX = pathlib.Path("fixtures/dedupe")

def check(rows, groups, dedupe):          # dedupe(rows) -> list of kept rows
    kept = {r["id"] for r in dedupe(rows)}
    grouped = {i for g in groups for i in g}
    for g in groups:
        assert sum(i in kept for i in g) == 1, f"group {g} not shown exactly once"
    for r in rows:
        assert r["id"] in grouped or r["id"] in kept, f"{r['id']} hidden"

for case in json.loads((FIX / "cases.json").read_text())["cases"]:
    check(case["rows"], [g for g in case["partition"] if len(g) > 1], dedupe_deals)
feed = json.loads((FIX / "feed-2026-12-16.json").read_text())
check(feed["rows"], feed["expect"]["groups"], dedupe_deals)
```

## Rules

Add a case to `cases.json` with every dedupe fix, on whichever side it was
found. Change an expected partition only when Kenneth agrees the old
expectation was wrong. Refresh the frozen feed only together with a new
dated file, never by editing the old one.

## 29 Dec 2026 additions (batch 2)

- Titles must carry distinguishing words (state, city, language, level, region) in the open, not in parentheses: the title key drops bracketed text, so "Growth Analyst (Delta State)" and "Growth Analyst (Oyo State)" merge, while "Business Relationship Manager, Borno" and "..., Edo" stay apart.
- Two posting ids on the same hiring host with identical titles are two roles (Muse's lesson). lib/classify.ts carries this rule since 29 Dec 2026, scoped to identical titles so the parentheses convention case above still merges as documented.
