import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_PROFILE,
  countMatchesByTrack,
  isProfileMatch,
  isThinProfile,
  matchedForProfile,
  matchesForTrack,
  resolveForYouMode,
  popularVerified,
  profileCompleteness,
  rankForProfile,
  sanitizeProfile,
  scoreDeal,
  summaryKeywords,
  toggleLocationPreference,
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
    profile({ locationPreferences: ["remote"], status: "job-seeker" }),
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

test("clear degree conflict is excluded from For You, kept in ranking", () => {
  const masters = deal("Research Fellowship, Nairobi", "fellowships", {
    requirements: "Applicants must hold a master's degree.",
  });
  const match = scoreDeal(
    masters,
    profile({ education: "bachelor", status: "working" }),
    NOW,
  );
  assert.equal(match.excluded, true);
  assert.ok(match.exclusionReason?.includes("master's degree"));
  const ranked = rankForProfile(
    [masters],
    profile({ education: "bachelor", status: "working" }),
    NOW,
  );
  // Still in the full catalogue ranking, out of the For You pool.
  assert.equal(ranked.length, 1);
  assert.equal(
    matchedForProfile(
      [masters],
      profile({ education: "bachelor", status: "working", interests: ["research"] }),
      NOW,
    ).length,
    0,
  );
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
  assert.equal(match.excluded, true);
  assert.ok(match.exclusionReason?.includes("5 or more years"));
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

test("For You mode keeps only substantive matches, ranked per tab", () => {
  const healthScholarship = deal("Nursing Scholarship, Lagos", "scholarships", {
    eligibility: "For nursing and health students in Nigeria.",
  });
  const lawScholarship = deal("Law Scholarship, Oxford", "scholarships", {
    eligibility: "For law graduates.",
  });
  const healthJob = deal("Nursing Officer, Lagos hospital", "jobs", {
    eligibility: "Registered nurse role based in Nigeria.",
  });
  const genericJob = deal("Operations Assistant, Abuja", "jobs", {
    eligibility: "Open to international applicants including Nigerians.",
  });
  const p = profile({ field: "health-medicine", status: "working" });
  const matched = matchedForProfile(
    [lawScholarship, genericJob, healthJob, healthScholarship],
    p,
    NOW,
  );
  assert.ok(matched.every(isProfileMatch));
  assert.deepEqual(
    matchesForTrack(matched, "scholarships").map((m) => m.deal.id),
    [healthScholarship.id],
  );
  assert.deepEqual(
    matchesForTrack(matched, "jobs").map((m) => m.deal.id),
    [healthJob.id],
  );
  const counts = countMatchesByTrack(matched);
  assert.equal(counts.scholarships, 1);
  assert.equal(counts.jobs, 1);
  assert.equal(counts.internships ?? 0, 0);
});

test("weak eligibility reasons alone are not a profile match", () => {
  const allFields = deal("General Scholarship for all disciplines", "scholarships", {
    eligibility: "Open to Nigerians from any field of study.",
  });
  const p = profile({ field: "health-medicine", nationality: "Nigeria" });
  const match = scoreDeal(allFields, p, NOW);
  assert.equal(isProfileMatch(match), false);
  assert.equal(matchedForProfile([allFields], p, NOW).length, 0);
});

test("interest-only beginner profile matches in mode", () => {
  const mint = deal("Free NFT Mint, open edition", "nfts");
  const p = profile({ interests: ["no-experience", "web3"] });
  const matched = matchedForProfile([mint], p, NOW);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].deal.id, mint.id);
});

test("For You mode state: signed-in and profile gates", () => {
  const ready = profile({ status: "student", field: "law" });
  assert.equal(
    resolveForYouMode({ signedIn: false, profile: ready, requested: true }),
    "off",
  );
  assert.equal(
    resolveForYouMode({ signedIn: true, profile: ready, requested: false }),
    "off",
  );
  assert.equal(
    resolveForYouMode({ signedIn: true, profile: null, requested: true }),
    "needs-profile",
  );
  assert.equal(
    resolveForYouMode({
      signedIn: true,
      profile: profile({ status: "student" }),
      requested: true,
    }),
    "needs-profile",
  );
  assert.equal(
    resolveForYouMode({ signedIn: true, profile: ready, requested: true }),
    "on",
  );
});

test("location preferences: multi-select combinations and Anywhere exclusivity", () => {
  assert.deepEqual(toggleLocationPreference([], "remote"), ["remote"]);
  assert.deepEqual(toggleLocationPreference(["remote"], "nigeria"), [
    "remote",
    "nigeria",
  ]);
  assert.deepEqual(
    toggleLocationPreference(["remote", "nigeria"], "relocate"),
    ["remote", "nigeria", "relocate"],
  );
  // Tapping a selected option removes only it.
  assert.deepEqual(toggleLocationPreference(["remote", "nigeria"], "remote"), [
    "nigeria",
  ]);
  // Anywhere clears the others.
  assert.deepEqual(toggleLocationPreference(["remote", "nigeria"], "any"), [
    "any",
  ]);
  // Selecting any other clears Anywhere.
  assert.deepEqual(toggleLocationPreference(["any"], "remote"), ["remote"]);
  // Tapping Anywhere when selected clears to no preference.
  assert.deepEqual(toggleLocationPreference(["any"], "any"), []);
});

test("location preferences: saved single value migrates, anywhere stays anywhere", () => {
  assert.deepEqual(
    sanitizeProfile({ locationPreference: "remote" }).locationPreferences,
    ["remote"],
  );
  assert.deepEqual(
    sanitizeProfile({ locationPreference: "any" }).locationPreferences,
    ["any"],
  );
  assert.deepEqual(
    sanitizeProfile({ locationPreference: "" }).locationPreferences,
    [],
  );
  assert.deepEqual(
    sanitizeProfile({
      locationPreferences: ["nigeria", "remote", "junk", "remote"],
    }).locationPreferences,
    ["remote", "nigeria"],
  );
  // Stored mixes with Anywhere normalise to Anywhere alone.
  assert.deepEqual(
    sanitizeProfile({ locationPreferences: ["remote", "any"] })
      .locationPreferences,
    ["any"],
  );
  // Completeness counts the group once however many are picked.
  assert.equal(
    profileCompleteness(
      profile({ locationPreferences: ["remote", "nigeria", "relocate"] }),
    ).filled,
    1,
  );
});

test("location matching: any selected preference matches, note only when none fit", () => {
  const remote = deal("Remote Data Analyst, worldwide", "jobs");
  const nigeria = deal("Data Analyst, Ikeja office", "jobs", {
    placement: "nigeria",
  });
  const abroad = deal("Data Analyst, Berlin office", "jobs", {
    placement: "international",
  });
  const p = profile({
    locationPreferences: ["remote", "nigeria"],
    status: "job-seeker",
  });
  const remoteMatch = scoreDeal(remote, p, NOW);
  assert.ok(remoteMatch.reasons.includes("Remote"));
  assert.equal(remoteMatch.note, null);
  const nigeriaMatch = scoreDeal(nigeria, p, NOW);
  assert.ok(nigeriaMatch.reasons.includes("Based in Nigeria"));
  assert.equal(nigeriaMatch.note, null);
  const abroadMatch = scoreDeal(abroad, p, NOW);
  assert.ok(abroadMatch.note?.includes("outside your location choices"));
  assert.ok(abroadMatch.note?.includes("Remote, In Nigeria"));
  // Adding relocate makes the abroad listing fit, with its reason.
  const relocateMatch = scoreDeal(
    abroad,
    profile({ locationPreferences: ["remote", "relocate"] }),
    NOW,
  );
  assert.ok(relocateMatch.reasons.includes("Abroad, for relocation"));
  assert.equal(relocateMatch.note, null);
  // Anywhere and no preference never earn a location note.
  assert.equal(
    scoreDeal(abroad, profile({ locationPreferences: ["any"] }), NOW).note,
    null,
  );
  assert.equal(scoreDeal(abroad, profile(), NOW).note, null);
  // For You pool uses any-of logic: remote and Nigeria in, abroad out
  // on location alone.
  const matched = matchedForProfile(
    [abroad, nigeria, remote],
    profile({ locationPreferences: ["remote", "nigeria"] }),
    NOW,
  );
  assert.deepEqual(
    matched.map((m) => m.deal.id).sort(),
    [nigeria.id, remote.id].sort(),
  );
});

test("opportunity type alone is never a match", () => {
  const scholarship = deal("General Scholarship Fund", "scholarships", {
    eligibility: "Open to international applicants including Nigerians.",
  });
  const p = profile({
    opportunityTypes: ["scholarships"],
    nationality: "Nigeria",
  });
  const match = scoreDeal(scholarship, p, NOW);
  assert.ok(match.reasons.some((r) => r.startsWith("You asked for")));
  assert.equal(match.alignments.length, 0);
  assert.equal(isProfileMatch(match), false);
  assert.equal(matchedForProfile([scholarship], p, NOW).length, 0);
});

test("field mismatch scholarship stays out despite type and location", () => {
  const nursing = deal("Nursing Scholarship, Lagos", "scholarships", {
    eligibility: "For nursing and health students based in Nigeria.",
    placement: "nigeria",
  });
  const robotics = deal("Robotics Scholarship, Lagos", "scholarships", {
    eligibility: "For robotics and engineering graduates based in Nigeria.",
    placement: "nigeria",
  });
  const p = profile({
    field: "tech-engineering",
    status: "recent-graduate",
    opportunityTypes: ["scholarships"],
    locationPreferences: ["nigeria"],
  });
  const matched = matchedForProfile([nursing, robotics], p, NOW);
  assert.deepEqual(matched.map((m) => m.deal.id), [robotics.id]);
  // A field interest in health brings the nursing scholarship in.
  const withInterest = matchedForProfile(
    [nursing],
    profile({ ...p, interests: ["field:health-medicine"] }),
    NOW,
  );
  assert.equal(withInterest.length, 1);
});

test("open to all fields needs another alignment", () => {
  const general = deal("General Scholarship for all disciplines", "scholarships", {
    eligibility: "Open to Nigerians from any field. For recent graduates.",
  });
  const fieldOnly = profile({ field: "tech-engineering" });
  assert.equal(matchedForProfile([general], fieldOnly, NOW).length, 0);
  const withStatus = profile({
    field: "tech-engineering",
    status: "recent-graduate",
  });
  const matched = matchedForProfile([general], withStatus, NOW);
  assert.equal(matched.length, 1);
  assert.ok(matched[0].alignments.includes("all-fields"));
});

test("profile summary keywords match and explain, stopwords dropped", () => {
  const summary =
    "Recent Applied Physics graduate looking for opportunities. I build robotics with ESP32 and computer vision.";
  const keywords = summaryKeywords(summary);
  assert.ok(keywords.includes("robotics"));
  assert.ok(keywords.includes("esp32"));
  assert.ok(!keywords.includes("looking"));
  assert.ok(!keywords.includes("graduate"));
  const listing = deal("Computer Vision Internship, remote", "internships", {
    eligibility: "Work on robotics perception with ESP32 boards.",
  });
  const p = profile({ summary, status: "recent-graduate" });
  const match = scoreDeal(listing, p, NOW);
  assert.ok(match.alignments.includes("summary"));
  assert.ok(
    match.reasons.some((r) => r.startsWith("Matches your summary:")),
  );
  assert.equal(matchedForProfile([listing], p, NOW).length, 1);
  // Summary counts toward completeness and survives sanitising.
  assert.equal(profileCompleteness(p).filled, 2);
  assert.equal(sanitizeProfile({ summary }).summary, summary);
  // Old saved profiles without a summary load with an empty one.
  assert.equal(sanitizeProfile({ status: "student" }).summary, "");
});

test("uncertain eligibility stays in as check-fit, after likely matches", () => {
  const likely = deal("Robotics Engineer, Lagos", "jobs", {
    eligibility: "Robotics role based in Nigeria.",
    placement: "nigeria",
  });
  const uncertain = deal("Robotics Lead, Lagos", "jobs", {
    eligibility: "Robotics role based in Nigeria.",
    requirements: "A master's degree preferred. Robotics experience.",
    placement: "nigeria",
  });
  const p = profile({
    field: "tech-engineering",
    education: "bachelor",
    status: "working",
  });
  const matched = matchedForProfile([uncertain, likely], p, NOW);
  assert.equal(matched.length, 2);
  assert.equal(matched[0].deal.id, likely.id);
  assert.equal(matched[0].tier, "likely");
  assert.equal(matched[1].deal.id, uncertain.id);
  assert.equal(matched[1].tier, "check-fit");
  assert.ok(matched[1].note?.includes("preferred"));
});

test("enrolment and graduation-year conflicts are excluded", () => {
  const undergrad = deal("Undergraduate Scholarship", "scholarships", {
    eligibility: "For currently enrolled undergraduate students only.",
  });
  const p = profile({
    status: "recent-graduate",
    education: "bachelor",
    field: "tech-engineering",
    graduationYear: 2026,
  });
  assert.equal(scoreDeal(undergrad, p, NOW).excluded, true);
  const recentOnly = deal("Young Researchers Grant", "grants", {
    eligibility: "For researchers within 2 years of graduating.",
  });
  const older = profile({ ...p, graduationYear: 2020 });
  assert.equal(scoreDeal(recentOnly, older, NOW).excluded, true);
  assert.equal(scoreDeal(recentOnly, p, NOW).excluded, false);
});

test("women-only listings screen by gender, topics do not", () => {
  const womenOnly = deal("Women in STEM Scholarship", "scholarships", {
    eligibility: "Women from eligible countries including Nigeria.",
    requirements: "Woman applicant with a STEM degree.",
  });
  const topic = deal("Research Fellowship on Violence Against Women", "fellowships", {
    eligibility: "Open to all genders working on violence against women.",
  });
  const encouraged = deal("Journalism Fellowship", "fellowships", {
    eligibility: "Journalists in Nigeria. Women are highly encouraged to apply.",
  });
  const male = scoreDeal(womenOnly, profile({ gender: "male" }), NOW);
  assert.equal(male.excluded, true);
  assert.equal(isProfileMatch({ ...male, alignments: ["field"] }), false);
  const female = scoreDeal(womenOnly, profile({ gender: "female" }), NOW);
  assert.equal(female.excluded, false);
  assert.ok(female.reasons.includes("Open to women"));
  for (const gender of ["non-binary", "prefer-not-to-say", ""] as const) {
    const m = scoreDeal(womenOnly, profile({ gender }), NOW);
    assert.equal(m.excluded, false);
    assert.equal(m.tier, "check-fit");
    assert.match(m.note ?? "", /aimed at women/);
  }
  // Women and non-binary wording includes non-binary profiles.
  const both = deal("Fellowship for Women and Nonbinary Journalists", "fellowships", {
    eligibility: "Open to women and nonbinary journalists of all nationalities.",
  });
  const nb = scoreDeal(both, profile({ gender: "non-binary" }), NOW);
  assert.equal(nb.excluded, false);
  assert.ok(nb.reasons.some((r) => r.includes("non-binary")));
  assert.equal(scoreDeal(both, profile({ gender: "male" }), NOW).excluded, true);
  // Topic and encouragement wording never screen a male profile.
  assert.equal(scoreDeal(topic, profile({ gender: "male" }), NOW).excluded, false);
  const enc = scoreDeal(encouraged, profile({ gender: "male" }), NOW);
  assert.equal(enc.excluded, false);
  assert.equal(enc.note, null);
});

test("age limits screen by age range band, straddle stays check-fit", () => {
  const youth = deal("Youth Leaders Programme", "fellowships", {
    eligibility: "Young people aged 18-29 in Nigeria.",
  });
  // Whole band outside the limit: excluded, above and below.
  const older = scoreDeal(youth, profile({ ageRange: "30-35" }), NOW);
  assert.equal(older.excluded, true);
  assert.match(older.exclusionReason ?? "", /aged 18 to 29/);
  assert.match(older.exclusionReason ?? "", /age range/);
  assert.equal(
    scoreDeal(youth, profile({ ageRange: "under-18" }), NOW).excluded,
    true,
  );
  // Whole band inside: reason, no note.
  const inside = scoreDeal(youth, profile({ ageRange: "18-24" }), NOW);
  assert.equal(inside.excluded, false);
  assert.ok(inside.reasons.includes("Within the age range"));
  // Band straddling the limit: note, not out, either side.
  // 25 to 29 straddles an 18-28 cap; 18 to 24 straddles a
  // 20-25 floor. The 25 to 29 band sits fully inside 18-29.
  assert.ok(
    scoreDeal(youth, profile({ ageRange: "25-29" }), NOW).reasons.includes(
      "Within the age range",
    ),
  );
  const cap28 = deal("Youth Advisory Board", "fellowships", {
    eligibility: "Young people aged 18-28 in Nigeria.",
  });
  const floor20 = deal("Leadership Institute", "scholarships", {
    eligibility: "Applicants aged 20-25.",
  });
  for (const straddle of [
    scoreDeal(cap28, profile({ ageRange: "25-29" }), NOW),
    scoreDeal(floor20, profile({ ageRange: "18-24" }), NOW),
  ]) {
    assert.equal(straddle.excluded, false);
    assert.equal(straddle.tier, "check-fit");
    assert.match(straddle.note ?? "", /close to your age range/);
  }
  // Unanswered: no screening at all.
  const unanswered = scoreDeal(youth, profile({}), NOW);
  assert.equal(unanswered.excluded, false);
  assert.equal(unanswered.note, null);
  // Born-after wording converts to a cap the band logic reads:
  // born after 1992 means aged 34 or younger in 2026.
  const bornAfter = deal("PhD Scholarship", "scholarships", {
    eligibility: "PhD applicants born after 1 Jan 1992.",
  });
  assert.equal(
    scoreDeal(bornAfter, profile({ ageRange: "36-plus" }), NOW).excluded,
    true,
  );
  assert.equal(
    scoreDeal(bornAfter, profile({ ageRange: "30-35" }), NOW).excluded,
    false,
  );
  // Widest reading of several limits: max 35 keeps 30 to 35 in.
  const levels = deal("Eiffel-style Scholarship", "scholarships", {
    requirements: "Master's age max 29, PhD max 35.",
  });
  const levelsResult = scoreDeal(levels, profile({ ageRange: "30-35" }), NOW);
  assert.equal(levelsResult.excluded, false);
  assert.ok(levelsResult.reasons.includes("Within the age range"));
});

test("gender and age range: migration, backward compat, completeness", () => {
  const old = sanitizeProfile({ status: "student", field: "law" });
  assert.equal(old.gender, "");
  assert.equal(old.ageRange, "");
  const junk = sanitizeProfile({ gender: "x", ageRange: "x", birthYear: 1800 });
  assert.equal(junk.gender, "");
  assert.equal(junk.ageRange, "");
  const kept = sanitizeProfile({ gender: "female", ageRange: "18-24" });
  assert.equal(kept.gender, "female");
  assert.equal(kept.ageRange, "18-24");
  // A saved year of birth migrates to its band and is not kept.
  const migrated = sanitizeProfile({
    birthYear: new Date().getFullYear() - 23,
  });
  assert.equal(migrated.ageRange, "18-24");
  assert.equal("birthYear" in migrated, false);
  // An explicit band wins over a stale saved birth year.
  const explicit = sanitizeProfile({
    ageRange: "30-35",
    birthYear: new Date().getFullYear() - 23,
  });
  assert.equal(explicit.ageRange, "30-35");
  // Bands from the first finer scheme migrate to current bands.
  assert.equal(sanitizeProfile({ ageRange: "under-16" }).ageRange, "under-18");
  assert.equal(sanitizeProfile({ ageRange: "21-25" }).ageRange, "18-24");
  assert.equal(sanitizeProfile({ ageRange: "26-30" }).ageRange, "25-29");
  assert.equal(sanitizeProfile({ ageRange: "41-50" }).ageRange, "36-plus");
  // Sensitive answers do not change completeness either way.
  const base = profile({ status: "student", field: "law" });
  const withSensitive = profile({
    status: "student",
    field: "law",
    gender: "female",
    ageRange: "18-24",
  });
  assert.deepEqual(
    profileCompleteness(withSensitive),
    profileCompleteness(base),
  );
});

test("secondary school profile excludes postgraduate programmes", () => {
  const cases = [
    deal("GLOBE Erasmus Mundus Joint Master 2027-2029", "scholarships", {
      eligibility: "Up to 25 students from all over the world including Nigerians; English B2",
      requirements: "Bachelor's degree; English B2; motivation video",
    }),
    deal("Erasmus Mundus EMLE Scholarship 2027 - European Master in Law and Economics", "scholarships", {
      eligibility: "International students incl. Nigerians",
      requirements: "Bachelor's in law/economics; Erasmus Mundus application",
    }),
    deal("E-JUST TICAD9 African Scholarship for STI 2027 (MSc & PhD)", "scholarships", {
      eligibility: "African students incl. Nigeria",
      requirements: "African nationality; STI field",
    }),
    deal("INTERACT-Africa Postgraduate Mobility Scholarships", "scholarships", {
      eligibility: "Enrolled in an accredited Master's or PhD at an African university",
      requirements: "Currently enrolled MSc/PhD; transcripts and proof of enrolment",
    }),
    deal("UN Internship Programme, New York", "internships", {
      eligibility: "Enrolled in a university degree programme",
      requirements: "Currently enrolled in a master's programme",
    }),
  ];
  const secondary = profile({ status: "student", education: "secondary", field: "law" });
  for (const listing of cases) {
    const match = scoreDeal(listing, secondary, NOW);
    assert.equal(match.excluded, true, listing.title);
    assert.equal(isProfileMatch(match), false, listing.title);
  }
  assert.equal(matchedForProfile(cases, secondary, NOW).length, 0);
});

test("undergraduate in progress sees postgraduate programmes as check-fit", () => {
  const masters = deal("Joint Master Scholarship 2027", "scholarships", {
    eligibility: "International students including Nigerians",
    requirements: "Bachelor's degree; English B2",
  });
  const undergrad = profile({ status: "student", education: "undergraduate", field: "law" });
  const match = scoreDeal(masters, undergrad, NOW);
  assert.equal(match.excluded, false);
  assert.equal(match.tier, "check-fit");
  assert.match(match.note ?? "", /final-year/);
  // A bare bachelor's requirement outside a postgraduate
  // programme still excludes an undergraduate.
  const noDegreeYet = deal("Research Grant for Graduates", "grants", {
    eligibility: "Open to recent graduates",
    requirements: "Bachelor's degree; research proposal",
  });
  assert.equal(scoreDeal(noDegreeYet, undergrad, NOW).excluded, true);
  // A postgraduate programme without a stated bachelor's
  // requirement stays in as check-fit for a final-year student.
  const openMasters = deal("Master's Scholarship for International Students", "scholarships", {
    eligibility: "For students starting a master's degree, including Nigerians",
    requirements: "Transcripts and motivation letter",
  });
  const open = scoreDeal(openMasters, undergrad, NOW);
  assert.equal(open.excluded, false);
  assert.equal(open.tier, "check-fit");
  assert.match(open.note ?? "", /postgraduate/);
});

test("student status needs real student wording, not any mention", () => {
  const cohort = deal("Global Leaders Programme", "fellowships", {
    eligibility: "Up to 25 students from all over the world including Nigerians",
  });
  const student = profile({ status: "student", education: "undergraduate" });
  const match = scoreDeal(cohort, student, NOW);
  assert.ok(!match.reasons.includes("Open to students"));
  assert.ok(!match.alignments.includes("status"));
  const real = deal("Student Scholarship Fund", "scholarships", {
    eligibility: "Open to undergraduate students in Nigeria",
  });
  const realMatch = scoreDeal(real, student, NOW);
  assert.ok(realMatch.reasons.includes("Open to students"));
  assert.ok(realMatch.alignments.includes("status"));
});

test("residence outside Nigeria makes Nigeria listings check-fit", () => {
  const nigeriaRole = deal("Operations Manager, Lagos Nigeria", "jobs", {
    eligibility: "Nigeria listed, open to Nigerians",
    placement: "nigeria",
  });
  const ghana = profile({
    status: "working",
    field: "business-finance",
    residenceCountry: "Ghana",
    nationality: "Ghana",
  });
  const match = scoreDeal(nigeriaRole, ghana, NOW);
  assert.equal(match.tier, "check-fit");
  assert.match(match.note ?? "", /live in Ghana/);
  const remoteNigeria = deal("Remote Analyst, Nigeria listed", "jobs", {
    eligibility: "Remote role, open to Nigerians",
  });
  const remoteMatch = scoreDeal(remoteNigeria, ghana, NOW);
  assert.equal(remoteMatch.tier, "check-fit");
  assert.match(remoteMatch.note ?? "", /listed for Nigeria/);
});

test("interests alone open For You with two interests", () => {
  assert.equal(isThinProfile(profile({ interests: ["web3"] })), true);
  assert.equal(isThinProfile(profile({ interests: ["web3", "ai-tools"] })), false);
  assert.equal(
    isThinProfile(profile({ interests: ["web3"], status: "student" })),
    false,
  );
  assert.equal(
    resolveForYouMode({
      signedIn: true,
      profile: profile({ interests: ["web3", "no-experience"] }),
      requested: true,
    }),
    "on",
  );
});

test("postdoctoral and PhD-obtained listings exclude bachelor's graduates", () => {
  const bachelor = profile({
    status: "recent-graduate",
    education: "bachelor",
    field: "tech-engineering",
    experience: "1-3",
  });
  const excludedCases = [
    deal("TWAS-FAPESP Postdoctoral Fellowship Programme", "scholarships", {
      eligibility: "PhD obtained within the last 7 years",
      requirements: "PhD in natural sciences within 7 years",
    }),
    deal("ICLA Postdoctoral Fellowship 2027", "scholarships", {
      eligibility: "Doctorate in law obtained within the preceding five years",
      requirements: "Doctoral degree in law obtained within the preceding five years",
    }),
    deal("Jacobs CIFAR Research Fellowship", "scholarships", {
      requirements: "PhD or equivalent obtained in or after November 2016, completed by end of August 2027",
    }),
    deal("Yale Visiting African Scholars Fellowship", "scholarships", {
      eligibility: "Mid-career academics, PhD earned at least 7 years ago",
      requirements: "PhD earned at least 7 years ago",
    }),
  ];
  for (const listing of excludedCases) {
    const match = scoreDeal(listing, bachelor, NOW);
    assert.equal(match.excluded, true, listing.title);
    assert.equal(isProfileMatch(match), false, listing.title);
  }
  // A PhD-or-equivalent route with an experience alternative is
  // check-fit, never likely, for a bachelor's graduate.
  const wellcome = deal("Wellcome Early-Career Awards", "scholarships", {
    eligibility: "Early-career researcher with a PhD or equivalent (or 4+ years research experience); no more than 3 years postdoctoral experience",
    requirements: "PhD or equivalent higher research degree or at least 4 years research experience equivalent to a PhD",
  });
  const wellcomeMatch = scoreDeal(wellcome, bachelor, NOW);
  assert.equal(wellcomeMatch.excluded, false);
  assert.equal(wellcomeMatch.tier, "check-fit");
  // PhD admission is a separate step: check-fit, not excluded.
  const ucl = deal("UCL Research Excellence Scholarship, Fully Funded PhD", "scholarships", {
    eligibility: "International PhD applicants",
    requirements: "PhD admission at UCL",
  });
  const uclMatch = scoreDeal(ucl, bachelor, NOW);
  assert.equal(uclMatch.excluded, false);
  assert.equal(uclMatch.tier, "check-fit");
  assert.match(uclMatch.note ?? "", /PhD admission/);
});

test("secondary school excludes university, graduate and mid-career schemes", () => {
  const secondary = profile({
    status: "student",
    education: "secondary",
    field: "tech-engineering",
    interests: ["no-experience", "research"],
  });
  const cases = [
    deal("CERN Summer Student Programme 2027", "internships", {
      eligibility: "Students worldwide",
      requirements: "Undergraduate student in physics, engineering or computing",
    }),
    deal("Stowers Summer Scholars Program 2027", "internships", {
      eligibility: "Domestic and international undergraduates in biology",
      requirements: "Undergraduate student (not starting a master's, medical or PhD programme in Fall 2027)",
    }),
    deal("HZDR Summer Student Program 2027 Internship", "internships", {
      eligibility: "International students",
      requirements: "Science/engineering student",
    }),
    deal("FAO Internship Programme for Africa", "internships", {
      eligibility: "Aged 21-30, enrolled in undergraduate or graduate degree or recent graduate",
      requirements: "Evidence of attendance at a recognised university",
    }),
    deal("UN Joint Inspection Unit Research Intern", "internships", {
      eligibility: "Enrolled in or recently completed a graduate programme, or final year of a first degree",
      requirements: "Enrolled in or recently completed a graduate programme",
    }),
    deal("First IBAM Group Graduate Trainee Programme", "internships", {
      eligibility: "Graduates who have completed NYSC",
      requirements: "A degree and an NYSC discharge certificate",
    }),
    deal("Harvard Loeb Fellowship 2027-2028", "fellowships", {
      eligibility: "Mid-career practitioners with at least 8 years of experience",
      requirements: "Not for students",
    }),
  ];
  for (const listing of cases) {
    const match = scoreDeal(listing, secondary, NOW);
    assert.equal(match.excluded, true, listing.title);
    assert.equal(isProfileMatch(match), false, listing.title);
  }
  // Amgen Scholars is an undergraduate programme, not
  // postgraduate, despite the PhD aspiration wording.
  const amgen = deal("Amgen Scholars Program 2027, Kyoto University", "scholarships", {
    eligibility: "Undergraduates enrolled at a university in Asia, interested in science research and a PhD.",
    requirements: "Not for masters or doctoral students, and not for students who will graduate before the programme.",
  });
  const undergrad = profile({ status: "student", education: "undergraduate" });
  const amgenMatch = scoreDeal(amgen, undergrad, NOW);
  assert.equal(amgenMatch.excluded, false);
  assert.ok(!(amgenMatch.note ?? "").includes("postgraduate"));
  assert.equal(scoreDeal(amgen, secondary, NOW).excluded, true);
});

test("any Nigeria mention is check-fit for non-residents, diaspora exempt", () => {
  const ghana = profile({
    status: "working",
    field: "business-finance",
    residenceCountry: "Ghana",
    nationality: "Ghana",
  });
  for (const eligibility of [
    "Remote role, Nigeria explicitly listed among eligible countries",
    "Remote from anywhere in Nigeria",
    "Open to Nigeria and other African countries",
  ]) {
    const match = scoreDeal(
      deal("Remote Operations Role", "jobs", { eligibility }),
      ghana,
      NOW,
    );
    assert.equal(match.tier, "check-fit", eligibility);
    assert.match(match.note ?? "", /live in Ghana/);
  }
  const diaspora = scoreDeal(
    deal("Diaspora Investment Fellowship", "fellowships", {
      eligibility: "For Nigerians in the diaspora living abroad",
    }),
    ghana,
    NOW,
  );
  assert.ok(!(diaspora.note ?? "").includes("live in Ghana"));
});
