import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_PROFILE,
  isThinProfile,
  popularVerified,
  profileCompleteness,
  rankForProfile,
  sanitizeProfile,
  scoreDeal,
  type UserProfile,
} from "./profile";
import { resolveDeal, type ResolvedDeal } from "./classify";
import type { Deal, Track } from "./deals";

let nextId = 1;
function deal(
  title: string,
  track: Track = "jobs",
  extra: Partial<Deal> = {},
): ResolvedDeal {
  const base: Deal = {
    id: nextId++,
    title,
    track,
    estimatedValue: "",
    valueUsd: null,
    eligibility: "Open to international applicants including Nigerians.",
    costType: "truly-free",
    expiresOn: null,
    sourceUrl: "https://example.org/apply",
    requirements: "",
    actionSteps: "",
    verification: "verified",
    riskNote: "",
    status: "active",
    ...extra,
  };
  return resolveDeal(base);
}

function profile(extra: Partial<UserProfile> = {}): UserProfile {
  return { ...EMPTY_PROFILE, ...extra };
}

const NOW = new Date("2026-12-29T12:00:00Z");

test("field match ranks first and explains itself", () => {
  const health = deal("Nursing Officer, Lagos hospital", "jobs", {
    eligibility: "Registered nurse role based in Nigeria.",
  });
  const law = deal("Legal Counsel, Lagos firm", "jobs");
  const ranked = rankForProfile(
    [law, health],
    profile({ field: "health-medicine", status: "working" }),
    NOW,
  );
  assert.equal(ranked[0].deal.id, health.id);
  assert.ok(
    ranked[0].reasons.some((r) =>
      r.includes("Matches your field: Health and Medicine"),
    ),
  );
});

test("status match: recent graduate wording boosts graduate roles", () => {
  const trainee = deal("Graduate Trainee Programme, Abuja", "jobs", {
    eligibility: "For recent graduates. Entry level.",
  });
  const senior = deal("Senior Finance Manager, Lagos", "jobs", {
    eligibility: "Experienced hire.",
  });
  const ranked = rankForProfile(
    [senior, trainee],
    profile({ status: "recent-graduate", experience: "0-1" }),
    NOW,
  );
  assert.equal(ranked[0].deal.id, trainee.id);
  assert.ok(ranked[0].reasons.includes("Open to recent graduates"));
});

test("location preference: remote profile lifts remote jobs", () => {
  const remote = deal("Remote Data Analyst, worldwide", "jobs");
  const onsite = deal("Data Analyst, Ikeja office", "jobs", {
    placement: "nigeria",
  });
  const ranked = rankForProfile(
    [onsite, remote],
    profile({ locationPreference: "remote", status: "job-seeker" }),
    NOW,
  );
  assert.equal(ranked[0].deal.id, remote.id);
  assert.ok(ranked[0].reasons.includes("Remote"));
});

test("interest-only beginner profile still ranks beginner listings", () => {
  const mint = deal("Free NFT Mint, open edition", "nfts");
  const senior = deal("Head of Engineering, Lagos", "jobs", {
    requirements: "10+ years experience required.",
  });
  const p = profile({ interests: ["no-experience", "web3"] });
  const ranked = rankForProfile([senior, mint], p, NOW);
  assert.equal(ranked[0].deal.id, mint.id);
  assert.ok(
    ranked[0].reasons.some((r) => r.includes("Starting with no experience")),
  );
});

test("empty profile is thin and popular verified fills the view", () => {
  assert.equal(isThinProfile(null), true);
  assert.equal(isThinProfile(profile()), true);
  assert.equal(
    isThinProfile(profile({ status: "student", field: "law" })),
    false,
  );
  const soon = deal("Scholarship closing soon", "scholarships", {
    expiresOn: "2027-01-05",
  });
  const later = deal("Scholarship closing later", "scholarships", {
    expiresOn: "2027-06-01",
  });
  const pending = deal("Unverified thing", "scholarships", {
    verification: "pending",
    expiresOn: "2027-01-01",
  });
  const popular = popularVerified([later, pending, soon], NOW);
  assert.deepEqual(
    popular.map((m) => m.deal.id),
    [soon.id, later.id],
  );
});

test("possible misfit is noted and penalised, never hidden", () => {
  const masters = deal("Research Fellowship, Nairobi", "fellowships", {
    requirements: "Applicants must hold a master's degree.",
  });
  const match = scoreDeal(
    masters,
    profile({ education: "bachelor", status: "working" }),
    NOW,
  );
  assert.ok(match.note?.includes("master's degree"));
  const ranked = rankForProfile(
    [masters],
    profile({ education: "bachelor", status: "working" }),
    NOW,
  );
  assert.equal(ranked.length, 1);
});

test("a master's scholarship is a fit for a bachelor's holder", () => {
  const scholarship = deal(
    "Master's Scholarship for international students",
    "scholarships",
    { eligibility: "For students starting a master's degree." },
  );
  const match = scoreDeal(
    scholarship,
    profile({ education: "bachelor", status: "recent-graduate" }),
    NOW,
  );
  assert.equal(match.note, null);
});

test("experience misfit is noted for beginners", () => {
  const senior = deal("Operations Manager, Lagos", "jobs", {
    requirements: "Minimum 5 years experience in operations.",
  });
  const match = scoreDeal(senior, profile({ experience: "none" }), NOW);
  assert.ok(match.note?.includes("5 or more years"));
});

test("expired listings leave the ranking, weak matches sink", () => {
  const expired = deal("Expired health role", "jobs", {
    expiresOn: "2026-12-01",
  });
  const weak = deal("Legal Counsel", "jobs");
  const ranked = rankForProfile(
    [expired, weak],
    profile({ field: "health-medicine", status: "working" }),
    NOW,
  );
  assert.deepEqual(
    ranked.map((m) => m.deal.id),
    [weak.id],
  );
});

test("completeness counts filled groups and sanitize drops junk", () => {
  const p = profile({
    status: "student",
    interests: ["web3"],
    skills: "python",
  });
  assert.equal(profileCompleteness(p).filled, 3);
  const clean = sanitizeProfile({
    status: "student",
    education: "wizard",
    graduationYear: 1200,
    interests: ["web3", "not-a-thing"],
    opportunityTypes: ["jobs", "nope"],
    skills: "x".repeat(500),
  });
  assert.equal(clean.status, "student");
  assert.equal(clean.education, "");
  assert.equal(clean.graduationYear, null);
  assert.deepEqual(clean.interests, ["web3"]);
  assert.deepEqual(clean.opportunityTypes, ["jobs"]);
  assert.equal(clean.skills.length, 300);
});
