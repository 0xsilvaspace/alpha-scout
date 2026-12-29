import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodePreferences,
  encodePreferences,
  matchesSubChoices,
  SUB_OPTION_GROUPS,
} from "./preferences";
import { resolveDeal } from "./classify";
import type { Deal, Track } from "./deals";

function deal(title: string, track: Track = "jobs"): Deal {
  return {
    id: 1,
    title,
    track,
    estimatedValue: "",
    valueUsd: null,
    eligibility: "",
    costType: "truly-free",
    expiresOn: null,
    sourceUrl: "https://example.org/apply",
    requirements: "",
    actionSteps: "",
    verification: "verified",
    riskNote: "",
    status: "active",
  };
}

test("sub-choices encode into the stored array and decode back", () => {
  const stored = encodePreferences(["jobs", "crypto"], {
    jobs: ["field:law", "kind:direct"],
    crypto: ["web3:mints"],
  });
  assert.deepEqual(stored, [
    "jobs",
    "crypto",
    "sub:jobs:field:law",
    "sub:jobs:kind:direct",
    "sub:crypto:web3:mints",
  ]);
  const decoded = decodePreferences(stored);
  assert.deepEqual(decoded.interests, ["jobs", "crypto"]);
  assert.deepEqual(decoded.subChoices, {
    jobs: ["field:law", "kind:direct"],
    crypto: ["web3:mints"],
  });
});

test("existing users with plain track lists get everything in each tab", () => {
  const decoded = decodePreferences(["jobs", "scholarships"]);
  assert.deepEqual(decoded.interests, ["jobs", "scholarships"]);
  assert.deepEqual(decoded.subChoices, {});
  const job = resolveDeal(deal("Senior Software Engineer, Remote"));
  assert.equal(matchesSubChoices(job, decoded.subChoices), true);
});

test("unknown stored entries are ignored, never fatal", () => {
  const decoded = decodePreferences([
    "jobs",
    "sub:jobs:field:law",
    "sub:not-a-track:field:law",
    "garbage",
    42,
    null,
  ]);
  assert.deepEqual(decoded.interests, ["jobs"]);
  assert.deepEqual(decoded.subChoices, { jobs: ["field:law"] });
});

test("no sub-choices for a tab means the whole tab passes", () => {
  const mint = resolveDeal(deal("Free Mint for Agent ID Holders", "nfts"));
  assert.equal(matchesSubChoices(mint, {}), true);
  assert.equal(matchesSubChoices(mint, { crypto: [] }), true);
  assert.equal(matchesSubChoices(mint, { jobs: ["field:law"] }), true);
});

test("within a dimension options are alternatives", () => {
  const mint = resolveDeal(deal("Free Mint for Agent ID Holders", "nfts"));
  assert.equal(
    matchesSubChoices(mint, { crypto: ["web3:mints", "web3:testnets"] }),
    true,
  );
  assert.equal(
    matchesSubChoices(mint, { crypto: ["web3:testnets"] }),
    false,
  );
});

test("across dimensions choices combine", () => {
  const lawJob = resolveDeal(
    deal("Legal Counsel, Lagos Nigeria (On-site)", "jobs"),
  );
  assert.equal(
    matchesSubChoices(lawJob, {
      jobs: ["field:law", "kind:direct"],
    }),
    true,
  );
  assert.equal(
    matchesSubChoices(lawJob, {
      jobs: ["field:law", "kind:ai-training"],
    }),
    false,
  );
  assert.equal(
    matchesSubChoices(lawJob, { jobs: ["field:health-medicine"] }),
    false,
  );
});

test("marketplace gigs are a selectable Jobs type", () => {
  const kindGroup = SUB_OPTION_GROUPS.jobs?.find(
    (group) => group.dimension === "kind",
  );
  assert.deepEqual(
    kindGroup?.options.map((option) => option.id),
    ["kind:direct", "kind:ai-training", "kind:marketplace"],
  );
  const gig = resolveDeal({
    ...deal("Superprof Nigeria Tutor, Physics and Maths"),
    sourceUrl: "http://www.superprof.ng/tutor/",
  });
  assert.equal(gig.jobKind, "marketplace");
  assert.equal(
    matchesSubChoices(gig, { jobs: ["kind:marketplace"] }),
    true,
  );
  assert.equal(matchesSubChoices(gig, { jobs: ["kind:direct"] }), false);
});
