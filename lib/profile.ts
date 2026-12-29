import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FIELD_LABELS,
  type DisplayTrack,
  type FieldKind,
  type ResolvedDeal,
} from "./classify";

/**
 * My Profile and For You matching (Kenneth, 29 Dec 2026).
 *
 * A separate, optional profile, distinct from Edit your choices.
 * The user answers a short questionnaire, and listings are ranked
 * for them with plain match reasons. Questionnaire first, no
 * resume upload in v1: structured answers match eligibility
 * reliably, while resume parsing is error-prone and raises
 * privacy handling. Resume autofill can come later.
 *
 * Storage: Supabase `user_profiles` when signed in and the table
 * exists (run supabase/user_profile.sql once), with localStorage
 * as the fallback on the same device, so the preview works before
 * that step and guests can try it locally. Every Supabase call
 * fails open to localStorage. Profile data is never written to
 * public fields or feedback.
 *
 * Matching limits, honestly: the engine reads the listing text
 * Alpha Scout already holds (title, eligibility, requirements)
 * plus classification (field, location scope, track). It cannot
 * know requirements that only appear on the official page.
 * For You is strict (Kenneth, 29 Dec 2026): an opportunity type
 * the user picked is a preference, never a match by itself, and
 * clear ineligibility leaves For You while staying in the full
 * catalogue. Uncertain eligibility stays in with a check-fit
 * note, ranked after likely-qualify matches.
 */

export type ProfileStatus =
  | "student"
  | "recent-graduate"
  | "working"
  | "job-seeker"
  | "other";

export type EducationLevel =
  | "secondary"
  | "undergraduate"
  | "bachelor"
  | "master"
  | "phd"
  | "other";

export type ExperienceBand = "none" | "0-1" | "1-3" | "3-5" | "5-plus";

export type LocationPreference = "remote" | "nigeria" | "relocate" | "any";

export type ProfileGender =
  | "female"
  | "male"
  | "non-binary"
  | "prefer-not-to-say";

/**
 * Age range band. Ranges only, never an exact age or birth year.
 * Boundaries follow the age limits actually stated in the
 * catalogue (checked 29 Dec 2026: 47 of 809 listings state one,
 * the common cutoffs are 18 minimum, 25, 29 to 30, and 35
 * maximum, with only 42 and 45 above that) and a student-majority
 * audience, so bands are finer under 30 and one wide band covers
 * everything above 35 (Kenneth, 29 Dec 2026).
 */
export type AgeRange =
  | "under-18"
  | "18-24"
  | "25-29"
  | "30-35"
  | "36-plus";

export interface UserProfile {
  status: ProfileStatus | "";
  education: EducationLevel | "";
  /** Field of study or work: a field category, "other", or unset. */
  field: FieldKind | "other" | "";
  graduationYear: number | null;
  experience: ExperienceBand | "";
  residenceCountry: string;
  nationality: string;
  /** Multi-select. "any" is exclusive and stands alone. */
  locationPreferences: LocationPreference[];
  opportunityTypes: DisplayTrack[];
  /** Free text skills or keywords, comma separated. */
  skills: string;
  /**
   * Optional free-text profile summary in the user's own words.
   * Meaningful keywords are matched against listing text.
   */
  summary: string;
  interests: string[];
  /**
   * Optional gender, used only to screen clearly gender-specific
   * listings (for example women-only) in For You.
   */
  gender: ProfileGender | "";
  /**
   * Optional age range band, used only to screen clearly stated
   * age limits in For You. A range only: no exact age and no
   * year of birth is stored (Kenneth, 29 Dec 2026).
   */
  ageRange: AgeRange | "";
}

export const EMPTY_PROFILE: UserProfile = {
  status: "",
  education: "",
  field: "",
  graduationYear: null,
  experience: "",
  residenceCountry: "",
  nationality: "",
  locationPreferences: [],
  opportunityTypes: [],
  skills: "",
  summary: "",
  interests: [],
  gender: "",
  ageRange: "",
};

export const STATUS_OPTIONS: { id: ProfileStatus; label: string }[] = [
  { id: "student", label: "Student" },
  { id: "recent-graduate", label: "Recent graduate" },
  { id: "working", label: "Working professional" },
  { id: "job-seeker", label: "Job seeker" },
  { id: "other", label: "Other" },
];

export const EDUCATION_OPTIONS: { id: EducationLevel; label: string }[] = [
  { id: "secondary", label: "Secondary school" },
  { id: "undergraduate", label: "Undergraduate (in progress)" },
  { id: "bachelor", label: "Bachelor's degree" },
  { id: "master", label: "Master's degree" },
  { id: "phd", label: "PhD" },
  { id: "other", label: "Other" },
];

export const EXPERIENCE_OPTIONS: { id: ExperienceBand; label: string }[] = [
  { id: "none", label: "No experience yet" },
  { id: "0-1", label: "Under 1 year" },
  { id: "1-3", label: "1 to 3 years" },
  { id: "3-5", label: "3 to 5 years" },
  { id: "5-plus", label: "5 or more years" },
];

export const LOCATION_OPTIONS: { id: LocationPreference; label: string }[] =
  [
    { id: "remote", label: "Remote" },
    { id: "nigeria", label: "In Nigeria" },
    { id: "relocate", label: "Willing to relocate abroad" },
    { id: "any", label: "Anywhere" },
  ];

/**
 * Toggle one location preference (Kenneth, 29 Dec 2026: multiple
 * options selectable). Remote, In Nigeria and Willing to relocate
 * abroad combine freely. Anywhere is exclusive: selecting it
 * clears the others, selecting any other clears Anywhere.
 * Tapping a selected option removes it. None selected means no
 * location preference.
 */
export function toggleLocationPreference(
  current: LocationPreference[],
  id: LocationPreference,
): LocationPreference[] {
  if (current.includes(id)) return current.filter((x) => x !== id);
  if (id === "any") return ["any"];
  return LOCATION_OPTIONS.map((o) => o.id).filter(
    (option) => option !== "any" && (current.includes(option) || option === id),
  );
}

/** Normalise stored location values, enforcing Anywhere exclusivity. */
function normalizeLocationPreferences(
  values: unknown[],
): LocationPreference[] {
  const picked = LOCATION_OPTIONS.map((o) => o.id).filter((id) =>
    values.includes(id),
  );
  return picked.includes("any") ? ["any"] : picked;
}

export const GENDER_OPTIONS: { id: ProfileGender; label: string }[] = [
  { id: "female", label: "Female" },
  { id: "male", label: "Male" },
  { id: "non-binary", label: "Non-binary" },
  { id: "prefer-not-to-say", label: "Prefer not to say" },
];

export const AGE_RANGE_OPTIONS: {
  id: AgeRange;
  label: string;
  min: number;
  max: number;
}[] = [
  { id: "under-18", label: "Under 18", min: 0, max: 17 },
  { id: "18-24", label: "18 to 24", min: 18, max: 24 },
  { id: "25-29", label: "25 to 29", min: 25, max: 29 },
  { id: "30-35", label: "30 to 35", min: 30, max: 35 },
  { id: "36-plus", label: "36 or over", min: 36, max: Infinity },
];

/**
 * Bands from the first, finer scheme (29 Dec 2026, preview only)
 * mapped to the current bands. Clean subsets map exactly; the
 * three bands that straddle a new boundary map to the band
 * holding most of their ages. The mapped band shows in the
 * profile form, so the user can correct it in one tap.
 */
const LEGACY_AGE_RANGES: Record<string, AgeRange> = {
  "under-16": "under-18",
  "16-20": "18-24",
  "21-25": "18-24",
  "26-30": "25-29",
  "31-35": "30-35",
  "36-40": "36-plus",
  "41-50": "36-plus",
  "51-plus": "36-plus",
};

/** Band for an exact age, used only to migrate saved birth years. */
function ageRangeForAge(age: number): AgeRange | "" {
  return (
    AGE_RANGE_OPTIONS.find((o) => age >= o.min && age <= o.max)?.id ?? ""
  );
}

export const COUNTRY_OPTIONS: string[] = [
  "Nigeria",
  "Ghana",
  "Kenya",
  "South Africa",
  "Cameroon",
  "Uganda",
  "Rwanda",
  "Ethiopia",
  "United Kingdom",
  "United States",
  "Canada",
  "Germany",
  "Other",
];

export const OPPORTUNITY_TYPE_OPTIONS: { id: DisplayTrack; label: string }[] =
  [
    { id: "scholarships", label: "Scholarships" },
    { id: "jobs", label: "Jobs" },
    { id: "internships", label: "Internships" },
    { id: "fellowships", label: "Fellowships" },
    { id: "competitions", label: "Competitions" },
    { id: "ai-tools", label: "AI Tools" },
    { id: "crypto", label: "Crypto & Web3" },
    { id: "grants", label: "Grants" },
  ];

export interface ProfileInterest {
  id: string;
  label: string;
  /** One plain line: what it entails and who it suits. */
  explanation: string;
  /** Field category this interest maps to, when it is a field. */
  field?: FieldKind;
  /** Tracks this interest boosts. */
  tracks?: DisplayTrack[];
  /** Keywords matched against listing text. */
  keywords?: string[];
}

const FIELD_INTEREST_EXPLANATIONS: Record<string, string> = {
  "tech-engineering":
    "Software, hardware, data and engineering.",
  "health-medicine":
    "Medicine, nursing, public health and lab work.",
  "business-finance":
    "Banking, accounting, sales, marketing and startups.",
  law: "Legal practice, policy and compliance.",
  education:
    "Teaching, training and education programmes.",
  "agriculture-environment":
    "Farming, food, climate and conservation.",
  "arts-media":
    "Film, journalism, design and writing.",
  "social-sciences":
    "Economics, psychology, politics and development.",
  "public-ngo":
    "Government, UN agencies and charities.",
};

export const PROFILE_INTERESTS: ProfileInterest[] = [
  ...(Object.keys(FIELD_LABELS) as FieldKind[])
    .filter((field) => field !== "all-fields")
    .map((field) => ({
      id: `field:${field}`,
      label: FIELD_LABELS[field],
      explanation: FIELD_INTEREST_EXPLANATIONS[field],
      field,
    })),
  {
    id: "web3",
    label: "Crypto & Web3",
    explanation:
      "Blockchains, tokens, NFT mints and testnets.",
    tracks: ["crypto"],
    keywords: ["web3", "blockchain", "crypto", "nft", "testnet", "airdrop"],
  },
  {
    id: "ai-tools",
    label: "AI tools",
    explanation:
      "Free AI assistants, credits and student offers.",
    tracks: ["ai-tools"],
    keywords: ["ai tool", "artificial intelligence", "chatbot", "credits"],
  },
  {
    id: "research",
    label: "Research",
    explanation:
      "Labs, studies and academic programmes.",
    tracks: ["fellowships", "scholarships", "internships"],
    keywords: ["research", "laboratory", "postdoctoral", "researcher"],
  },
  {
    id: "remote-work",
    label: "Remote work",
    explanation:
      "Work from home, for employers anywhere.",
    tracks: ["jobs"],
    keywords: ["remote", "work from home", "distributed"],
  },
  {
    id: "no-experience",
    label: "Starting with no experience",
    explanation:
      "Trainee roles, free tools and learning offers for beginners.",
    keywords: [
      "entry level",
      "entry-level",
      "no experience",
      "beginner",
      "trainee",
      "graduate programme",
      "graduate program",
    ],
  },
];

const INTEREST_BY_ID = new Map(PROFILE_INTERESTS.map((i) => [i.id, i]));

/**
 * How many answer groups are filled, out of the total groups.
 * Gender and age range are deliberately not counted: they are
 * sensitive, optional screening answers, and skipping them must
 * never make a profile look less complete.
 */
export function profileCompleteness(profile: UserProfile): {
  filled: number;
  total: number;
} {
  const groups = [
    profile.status !== "",
    profile.education !== "",
    profile.field !== "",
    profile.graduationYear !== null,
    profile.experience !== "",
    profile.residenceCountry !== "" || profile.nationality !== "",
    profile.locationPreferences.length > 0,
    profile.opportunityTypes.length > 0,
    profile.skills.trim() !== "",
    profile.summary.trim() !== "",
    profile.interests.length > 0,
  ];
  return { filled: groups.filter(Boolean).length, total: groups.length };
}

/**
 * A profile needs enough signal to rank meaningfully. Rule: two
 * answer groups, or interests alone when at least two interests
 * are picked, or one interest plus any other answer. Interests
 * alone were promised as enough, so two interests open For You
 * without forcing the rest of the questionnaire.
 */
export function isThinProfile(profile: UserProfile | null): boolean {
  if (!profile) return true;
  if (profile.interests.length >= 2) return false;
  return profileCompleteness(profile).filled < 2;
}

/** Keep only known, well-typed values from stored or remote data. */
export function sanitizeProfile(raw: unknown): UserProfile {
  if (!raw || typeof raw !== "object") return { ...EMPTY_PROFILE };
  const r = raw as Record<string, unknown>;
  const pick = <T extends string>(value: unknown, allowed: readonly T[]): T | "" =>
    typeof value === "string" && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : "";
  const year =
    typeof r.graduationYear === "number" &&
    Number.isInteger(r.graduationYear) &&
    r.graduationYear >= 1950 &&
    r.graduationYear <= 2100
      ? r.graduationYear
      : null;
  const text = (value: unknown, max: number) =>
    typeof value === "string" ? value.slice(0, max) : "";
  return {
    status: pick(r.status, STATUS_OPTIONS.map((o) => o.id)),
    education: pick(r.education, EDUCATION_OPTIONS.map((o) => o.id)),
    field: pick(r.field, [
      ...(Object.keys(FIELD_LABELS) as FieldKind[]),
      "other",
    ]),
    graduationYear: year,
    experience: pick(r.experience, EXPERIENCE_OPTIONS.map((o) => o.id)),
    residenceCountry: text(r.residenceCountry, 60),
    nationality: text(r.nationality, 60),
    // Backward compatibility: profiles saved before multi-select
    // hold a single string in locationPreference. It migrates to a
    // one-item selection, and "any" stays anywhere.
    locationPreferences: normalizeLocationPreferences(
      Array.isArray(r.locationPreferences)
        ? r.locationPreferences
        : Array.isArray(r.locationPreference)
          ? r.locationPreference
          : typeof r.locationPreference === "string" &&
              r.locationPreference !== ""
            ? [r.locationPreference]
            : [],
    ),
    opportunityTypes: Array.isArray(r.opportunityTypes)
      ? OPPORTUNITY_TYPE_OPTIONS.map((o) => o.id).filter((id) =>
          (r.opportunityTypes as unknown[]).includes(id),
        )
      : [],
    skills: text(r.skills, 300),
    // Profiles saved before the summary field have no summary key;
    // they load with an empty summary, nothing else changes.
    summary: text(r.summary, 1000),
    // Profiles saved before gender and age range have neither
    // key; they load unanswered, so nothing is screened.
    gender: pick(r.gender, GENDER_OPTIONS.map((o) => o.id)),
    // Age is a range band only. A saved year of birth from the
    // brief earlier version migrates to its band on load, and
    // the year itself is never stored again.
    ageRange:
      pick(r.ageRange, AGE_RANGE_OPTIONS.map((o) => o.id)) ||
      (typeof r.ageRange === "string"
        ? (LEGACY_AGE_RANGES[r.ageRange] ?? "")
        : "") ||
      (typeof r.birthYear === "number" &&
      Number.isInteger(r.birthYear) &&
      r.birthYear >= 1900 &&
      r.birthYear <= new Date().getFullYear()
        ? ageRangeForAge(new Date().getFullYear() - r.birthYear)
        : ""),
    interests: Array.isArray(r.interests)
      ? r.interests.filter(
          (id): id is string =>
            typeof id === "string" && INTEREST_BY_ID.has(id),
        )
      : [],
  };
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

function localKey(userId: string | null): string {
  return userId ? `alpha-scout-profile:${userId}` : "alpha-scout-profile";
}

function readLocal(userId: string | null): UserProfile | null {
  try {
    const raw = window.localStorage.getItem(localKey(userId));
    if (!raw) return null;
    return sanitizeProfile(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocal(userId: string | null, profile: UserProfile): void {
  try {
    window.localStorage.setItem(localKey(userId), JSON.stringify(profile));
  } catch {
    // Storage full or unavailable: keep the in-memory profile.
  }
}

function removeLocal(userId: string | null): void {
  try {
    window.localStorage.removeItem(localKey(userId));
  } catch {
    // Nothing to clear.
  }
}

/**
 * Load the profile. Signed in: Supabase row first, then this
 * device's copy for the account, then a guest profile filled on
 * this device before signing in. Guests: the local copy only.
 * Null means no profile saved yet.
 */
export async function loadProfile(
  supabase: SupabaseClient | null,
  userId: string | null,
): Promise<UserProfile | null> {
  if (supabase && userId) {
    try {
      const { data, error } = await supabase
        .from("user_profiles")
        .select("profile")
        .eq("user_id", userId)
        .maybeSingle();
      if (!error && data && data.profile) {
        const profile = sanitizeProfile(data.profile);
        writeLocal(userId, profile);
        return profile;
      }
      // No row, or the table is missing: fall through to local.
    } catch {
      // Fall through to localStorage.
    }
  }
  return readLocal(userId) ?? (userId ? readLocal(null) : null);
}

/** Save locally always; mirror to Supabase when signed in. */
export async function saveProfile(
  supabase: SupabaseClient | null,
  userId: string | null,
  profile: UserProfile,
): Promise<{ savedToAccount: boolean }> {
  writeLocal(userId, profile);
  if (!supabase || !userId) return { savedToAccount: false };
  try {
    const { error } = await supabase.from("user_profiles").upsert(
      {
        user_id: userId,
        profile,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    return { savedToAccount: !error };
  } catch {
    return { savedToAccount: false };
  }
}

/** Clear this device's profile copies. Used on sign out, so a
 * shared or cafe computer keeps nothing. The account copy in
 * Supabase is untouched and returns on next sign in. A guest
 * profile filled before ever signing in is also cleared here:
 * privacy on shared devices wins over that pickup. */
export function clearLocalProfile(userId: string | null): void {
  removeLocal(userId);
  if (userId) removeLocal(null);
}

/** Delete the profile everywhere it is stored. Reports whether
 * the account copy was really deleted, never fakes success. */
export async function deleteProfile(
  supabase: SupabaseClient | null,
  userId: string | null,
): Promise<{ deletedFromAccount: boolean }> {
  clearLocalProfile(userId);
  if (!supabase || !userId) return { deletedFromAccount: true };
  try {
    const { error } = await supabase
      .from("user_profiles")
      .delete()
      .eq("user_id", userId);
    return { deletedFromAccount: !error };
  } catch {
    return { deletedFromAccount: false };
  }
}

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

export interface ProfileMatch {
  deal: ResolvedDeal;
  score: number;
  /** Plain reasons this listing ranks here, best first. */
  reasons: string[];
  /** A possible misfit worth checking, or null. */
  note: string | null;
  /**
   * Real alignments with the user's own answers: field, status,
   * location, skill, summary keyword or interest. Opportunity
   * type, Nigerian eligibility and verified status are never
   * alignments on their own.
   */
  alignments: string[];
  /** Likely-qualify matches rank before check-fit matches. */
  tier: "likely" | "check-fit";
  /** Clear ineligibility: leaves For You, stays in the catalogue. */
  excluded: boolean;
  exclusionReason: string | null;
  /** Listing field is specific and differs from the profile field. */
  fieldMismatch: boolean;
}

const EDUCATION_RANK: Record<string, number> = {
  secondary: 1,
  undergraduate: 2,
  bachelor: 3,
  master: 4,
  phd: 5,
};

function dealText(deal: ResolvedDeal): string {
  // Public listing text only. riskNote is internal and never used.
  return [deal.title, deal.eligibility, deal.requirements, deal.estimatedValue]
    .join(" ")
    .toLowerCase();
}

function locationOf(deal: ResolvedDeal): "remote" | "nigeria" | "international" | null {
  if (deal.jobScope === "remote" || deal.placement === "remote") return "remote";
  if (
    deal.jobScope === "nigerian" ||
    deal.scholarshipScope === "nigerian" ||
    deal.internshipScope === "nigerian" ||
    deal.placement === "nigeria"
  )
    return "nigeria";
  if (
    deal.jobScope === "international" ||
    deal.scholarshipScope === "international" ||
    deal.internshipScope === "international" ||
    deal.placement === "international"
  )
    return "international";
  return null;
}

const SUMMARY_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "has",
  "had", "was", "were", "are", "been", "being", "will", "would", "can",
  "could", "should", "about", "into", "over", "under", "more", "most",
  "very", "just", "also", "than", "then", "them", "they", "their",
  "there", "where", "when", "what", "who", "how", "all", "any", "not",
  "but", "you", "your", "our", "out", "who", "looking", "look", "seek",
  "seeking", "interested", "interest", "opportunities", "opportunity",
  "experience", "experienced", "years", "year", "background", "built",
  "build", "building", "studied", "studying", "study", "degree",
  "university", "graduate", "graduated", "student", "recent", "work",
  "working", "worked", "field", "area", "areas", "want", "wants",
  "help", "using", "used", "use", "skills", "skill", "nigeria",
  "nigerian", "lagos", "based", "currently", "including", "include",
  "includes", "such", "like", "well", "good", "strong", "passion",
  "passionate", "myself", "summary", "profile", "person", "scholarship",
  "scholarships", "role", "roles", "system", "systems", "applied",
  "edge", "programme", "programmes", "program", "programs",
  "fellowship", "fellowships", "grant", "grants", "internship",
  "internships", "job", "jobs", "training", "development", "global",
  "international", "africa", "african", "young", "youth", "future",
]);

/**
 * Meaningful keywords from the free-text profile summary, in the
 * order written, stopwords and generic profile words removed.
 * Short technical tokens such as esp32 and ai are kept when they
 * contain a digit or are known abbreviations, so a robotics
 * summary matches robotics listings, not every listing that says
 * "graduate".
 */
export function summaryKeywords(summary: string): string[] {
  const tokens = summary.toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g) ?? [];
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const raw of tokens) {
    const token = raw.replace(/^[.-]+|[.-]+$/g, "");
    if (!token || seen.has(token)) continue;
    const keepShort =
      /\d/.test(token) || ["ai", "ml", "iot", "cv", "ui", "ux"].includes(token);
    if (token.length < 3 && !keepShort) continue;
    if (SUMMARY_STOPWORDS.has(token)) continue;
    seen.add(token);
    keywords.push(token);
    if (keywords.length >= 24) break;
  }
  return keywords;
}

export function scoreDeal(
  deal: ResolvedDeal,
  profile: UserProfile,
  now: Date = new Date(),
): ProfileMatch {
  const text = dealText(deal);
  const reasons: string[] = [];
  const alignments = new Set<string>();
  let note: string | null = null;
  let score = 0;
  let openToAllFields = false;

  if (deal.verification === "verified") score += 6;

  // Deadline: closing soon is worth surfacing, never a reason to hide.
  if (deal.expiresOn) {
    const days = Math.ceil(
      (new Date(`${deal.expiresOn}T00:00:00`).getTime() - now.getTime()) /
        86400000,
    );
    if (days >= 0 && days <= 14) {
      score += 4;
      reasons.push("Closes soon");
    }
  }

  // Opportunity types the user asked for. A preference that lifts
  // ranking inside For You, never a match by itself: picking
  // Scholarships must not pull in all 165 scholarships.
  if (profile.opportunityTypes.includes(deal.track)) {
    score += 8;
    const label = OPPORTUNITY_TYPE_OPTIONS.find(
      (o) => o.id === deal.track,
    )?.label;
    if (label) reasons.push(`You asked for ${label}`);
  }

  // Field of study or work.
  if (profile.field && profile.field !== "other" && deal.field) {
    if (deal.field === profile.field) {
      score += 30;
      alignments.add("field");
      reasons.push(
        `Matches your field: ${FIELD_LABELS[profile.field as FieldKind]}`,
      );
    } else if (deal.field === "all-fields") {
      score += 8;
      openToAllFields = true;
      reasons.push("Open to all fields");
    }
  }

  // Status wording in the listing.
  if (
    profile.status === "student" &&
    // A secondary-school student is not a university student:
    // generic "students" wording aligns only when the listing
    // actually names school-level students.
    (profile.education !== "secondary" ||
      /\b(secondary|high school|school students?|grade \d+|ages? 1[3-8])\b/.test(
        text,
      )) &&
    /\b(open to|for|aimed at) (current |undergraduate |university |college )?students?\b|\bstudent (scholarship|internship|programme|program|opportunit\w*|placement)\b|\bundergraduate students?\b|\bcurrently enrolled\b|\bpenultimate\b|\benrolled (in|at) (a |an )?(university|college|degree|undergraduate)/.test(
      text,
    )
  ) {
    score += 20;
    alignments.add("status");
    reasons.push("Open to students");
  }
  if (
    profile.status === "recent-graduate" &&
    /recent graduate|graduate trainee|graduate programme|graduate program|entry.level|new graduate|fresh graduate/.test(
      text,
    )
  ) {
    score += 20;
    alignments.add("status");
    reasons.push("Open to recent graduates");
  }
  if (
    profile.status === "working" &&
    /mid.career|professional|experienced|senior/.test(text) &&
    (deal.track === "fellowships" || deal.track === "jobs")
  ) {
    score += 12;
    alignments.add("status");
    reasons.push("Suits working professionals");
  }
  // Job seeker plus Jobs track is a type preference, not an
  // alignment: it must not pull in every job.
  if (profile.status === "job-seeker" && deal.track === "jobs") {
    score += 6;
    reasons.push("A job you can apply for now");
  }

  // Location preferences, multi-select: a listing matches if it
  // fits any selected preference, and the reason names the match.
  // Location is a real alignment for jobs and internships, where
  // place decides whether the user can take it. For scholarships
  // and the like, international scope is the default, so location
  // lifts ranking but never makes a match alone.
  const location = locationOf(deal);
  const locationPrefs = profile.locationPreferences;
  let locationFit = false;
  if (locationPrefs.includes("remote") && location === "remote") {
    score += 18;
    if (deal.track === "jobs" || deal.track === "internships")
      alignments.add("location");
    reasons.push("Remote");
    locationFit = true;
  }
  if (locationPrefs.includes("nigeria") && location === "nigeria") {
    score += 18;
    if (deal.track === "jobs" || deal.track === "internships")
      alignments.add("location");
    reasons.push("Based in Nigeria");
    locationFit = true;
  }
  if (locationPrefs.includes("relocate") && location === "international") {
    score += 14;
    if (deal.track === "jobs" || deal.track === "internships")
      alignments.add("location");
    reasons.push("Abroad, for relocation");
    locationFit = true;
  }
  if (locationPrefs.includes("any") && location) {
    score += 4;
    locationFit = true;
  }
  // Check-fit note only when a known location fits none of the
  // selected preferences. Unknown location is weak evidence, so
  // it earns no note, and Anywhere or no preference never notes.
  if (
    location &&
    locationPrefs.length > 0 &&
    !locationPrefs.includes("any") &&
    !locationFit
  ) {
    const where =
      location === "remote"
        ? "remote"
        : location === "nigeria"
          ? "based in Nigeria"
          : "based abroad";
    const wanted = locationPrefs
      .map((id) => LOCATION_OPTIONS.find((o) => o.id === id)?.label)
      .filter(Boolean)
      .join(", ");
    note =
      note ??
      `This listing is ${where}, outside your location choices (${wanted}). Check the official page.`;
    score -= 10;
  }

  // Nigeria eligibility is feed-wide; name it when it is explicit
  // and the user is Nigerian or living in Nigeria.
  const nigerianUser =
    profile.nationality === "Nigeria" ||
    profile.residenceCountry === "Nigeria";
  if (nigerianUser && /nigeria|nigerian/.test(text)) {
    score += 10;
    reasons.push("Open to Nigerians");
  }
  if (
    profile.residenceCountry &&
    profile.residenceCountry !== "Nigeria" &&
    /resident in nigeria|based in nigeria|living in nigeria/.test(text)
  ) {
    note = `This may require living in Nigeria. Your profile says you live in ${profile.residenceCountry}. Check the official page.`;
    score -= 15;
  }
  // Residence outside Nigeria: any Nigeria mention is check-fit,
  // never likely, because eligibility may turn on residence or
  // nationality the listing text leaves open. Phrasings like
  // "Nigeria explicitly listed", "remote from anywhere in
  // Nigeria" and "open to Nigeria" all count. Diaspora wording
  // is exempt, since it is aimed at Nigerians living abroad.
  if (
    profile.residenceCountry &&
    profile.residenceCountry !== "Nigeria" &&
    (location === "nigeria" || /\bnigeria\b|\bnigerians?\b/.test(text)) &&
    !/nigerians? (abroad|in the diaspora)|diaspora/.test(text)
  ) {
    if (!note) {
      note = `This is listed for Nigeria. Your profile says you live in ${profile.residenceCountry}. Check residence and nationality rules on the official page.`;
      score -= 15;
    }
  }

  // Skills and keywords, free text.
  const skills = profile.skills
    .split(/[,\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 3)
    .slice(0, 12);
  let skillScore = 0;
  for (const skill of skills) {
    if (text.includes(skill) && skillScore < 24) {
      skillScore += 8;
      alignments.add("skill");
      reasons.push(`Matches your skill: ${skill}`);
    }
  }
  score += skillScore;

  // Profile summary keywords: the user's own words, matched
  // against listing text. Reasons name at most two keywords so
  // cards stay readable.
  let summaryScore = 0;
  let summaryReasons = 0;
  for (const keyword of summaryKeywords(profile.summary)) {
    const hit = new RegExp(
      `\\b${keyword.replace(/[+.]/g, "\\$&")}(s|es)?\\b`,
    ).test(text);
    if (hit && summaryScore < 24) {
      summaryScore += 8;
      alignments.add("summary");
      if (summaryReasons < 2) {
        reasons.push(`Matches your summary: ${keyword}`);
        summaryReasons += 1;
      }
    }
  }
  score += summaryScore;

  // Interests, including beginner-friendly starting points.
  let interestScore = 0;
  for (const id of profile.interests) {
    const interest = INTEREST_BY_ID.get(id);
    if (!interest || interestScore >= 42) continue;
    let hit = false;
    let alignment = "interest";
    if (interest.field && deal.field === interest.field) {
      hit = true;
      alignment = "interest-field";
    }
    // Subject interests (Web3, AI tools) align by track: picking
    // them is a real subject choice. Research and remote work do
    // not align by track alone, or every scholarship and job
    // would enter For You; they need keyword or location evidence.
    if (
      (id === "web3" || id === "ai-tools") &&
      interest.tracks?.includes(deal.track)
    )
      hit = true;
    if (interest.keywords?.some((k) => text.includes(k))) hit = true;
    if (
      id === "remote-work" &&
      location === "remote" &&
      deal.track === "jobs"
    )
      hit = true;
    if (
      id === "no-experience" &&
      /no experience|beginner|entry.level|trainee|free (nft )?mint/.test(text) &&
      // Starting out does not make a secondary-school student
      // eligible for university, graduate or mid-career schemes.
      !(
        profile.education === "secondary" &&
        /\b(undergraduates?|university|graduate trainee|recent graduates?|mid-career|not for students)\b/.test(
          text,
        )
      )
    )
      hit = true;
    if (hit) {
      interestScore += 14;
      alignments.add(alignment);
      reasons.push(`Matches your interest: ${interest.label}`);
    }
  }
  score += interestScore;

  // Clear ineligibility leaves For You (Kenneth, 29 Dec 2026:
  // only what he will qualify for), while staying in the full
  // catalogue. Uncertain eligibility stays in with a check-fit
  // note, ranked after likely-qualify matches. Only clear
  // wording counts; a master's scholarship a bachelor's holder
  // applies for is a fit, not a misfit.
  const rank = EDUCATION_RANK[profile.education] ?? 0;
  let exclusionReason: string | null = null;
  const exclude = (reason: string) => {
    if (!exclusionReason) exclusionReason = reason;
  };
  const educationLabel =
    EDUCATION_OPTIONS.find((o) => o.id === profile.education)?.label.toLowerCase() ??
    "your education level";

  if (rank > 0 && rank < 4) {
    if (
      /(must|required to|applicants? (must )?hold|holders? of|with) (a |an )?(master'?s|msc|m\.?sc)/.test(
        text,
      ) ||
      /master'?s degree (is )?required/.test(text)
    ) {
      exclude(
        `This asks applicants to hold a master's degree. Your profile says ${educationLabel}.`,
      );
    } else if (/master'?s (degree )?(preferred|an advantage|desirable)/.test(text)) {
      note =
        note ??
        "A master's degree is preferred here. Check the official page against your profile.";
      score -= 10;
    }
  }
  if (rank > 0 && rank < 5) {
    // A PhD-or-equivalent route with a stated experience
    // alternative is uncertain, not clear ineligibility.
    const phdAlternative =
      /equivalent[^.]{0,60}\d+\+? years|or (at least )?\d+\+? years[^.]{0,40}(research )?experience equivalent|or \d+\+? years (of )?(research )?experience/.test(
        text,
      );
    const phdRequired =
      /phd (is )?required|must hold a phd|doctoral degree required|phd holders? only/.test(
        text,
      ) ||
      // Postdoctoral roles presuppose a completed doctorate.
      /\bpostdoctoral (fellowship|programme|program|research|researcher|position|appointment|scholar)/.test(
        text,
      ) ||
      /\bpostdoc\b/.test(deal.title.toLowerCase()) ||
      // Degree already obtained, in any common phrasing.
      /\b(phd|doctorate|doctoral degree) (obtained|awarded|earned|completed|conferred)\b/.test(
        text,
      ) ||
      /\b(phd|doctorate) or equivalent (obtained|awarded|earned|completed)\b/.test(
        text,
      ) ||
      /\bwith a (phd|doctorate) or equivalent\b/.test(text) ||
      /\b(hold|holds|holding|holders? of) (a |an )?(phd|doctorate|doctoral degree)\b/.test(
        text,
      ) ||
      /\bphd (in|within|earned|obtained)\b[^.]{0,60}\b(years?|ago)\b/.test(
        text,
      ) ||
      /\bdoctorate in [a-z ]+ obtained\b/.test(text) ||
      /\bphd dissertation or postdoctoral\b/.test(text);
    if (phdRequired && phdAlternative) {
      note =
        note ??
        "This asks for a PhD or equivalent experience. Check the official page against your profile.";
      score -= 12;
    } else if (phdRequired) {
      exclude("This asks applicants to hold a PhD.");
    } else if (
      // Applying for PhD admission is open to bachelor's holders,
      // but the separate admission step makes it check-fit.
      /\bphd (admission|applicants?)\b/.test(text)
    ) {
      note =
        note ??
        "This needs PhD admission as a separate step. Check the official page against your profile.";
      score -= 8;
    }
  }
  // Negated and aspirational mentions do not make a listing
  // postgraduate: an undergraduate programme "not for masters or
  // doctoral students" whose applicants are "interested in a
  // PhD" is an undergraduate programme (Amgen Scholars).
  const postgraduateText =
    `${deal.title} ${deal.eligibility} ${deal.estimatedValue}`
      .toLowerCase()
      .replace(/not for (masters?|doctoral|phd)[^.]*\.?/g, "")
      .replace(/not starting a (master'?s|medical|phd)[^.]*\.?/g, "")
      .replace(/interested in[^.]*\bphd\b/g, "");
  const undergraduateProgramme =
    /\bundergraduates? (enrolled|students?|programme|program)\b|\bundergraduate (programme|program|scholarship|internship)\b/.test(
      `${deal.title} ${deal.eligibility}`.toLowerCase(),
    );
  const postgraduateListing =
    (/\b(master'?s|masters?|msc|m\.?sc|phd|doctoral|postgraduate|post-graduate|graduate students?|erasmus mundus)\b/.test(
      postgraduateText,
    ) &&
      !undergraduateProgramme) ||
    /\b(enrolled in|currently enrolled in) (a |an )?(master|msc|phd|doctoral|postgraduate)/.test(
      text,
    );
  if (rank > 0 && rank < 3) {
    const requirements = deal.requirements.toLowerCase();
    if (
      /(must|required to|applicants? (must )?hold|holders? of|with) (a |an )?(bachelor'?s|bsc|b\.?sc|first degree)/.test(
        text,
      ) ||
      /bachelor'?s degree (is )?required/.test(text) ||
      // Requirements lists often state the degree bare, first:
      // "Bachelor's degree; English B2" or "Bachelor's in law".
      /(^|[.;]\s*)(a\s+)?(bachelor'?s( degree)?|bsc|b\.?sc|first degree)\b|honours degree|degree in [a-z]|enrolled in or graduated[^.]{0,60}degree|highest degree is an undergraduate degree[^.]{0,30}not eligible/.test(
        requirements,
      )
    ) {
      if (profile.education === "undergraduate" && postgraduateListing) {
        // Final-year undergraduates can often apply for a
        // postgraduate place before graduating: check-fit.
        note =
          note ??
          "This postgraduate programme asks for a bachelor's degree. Check whether final-year undergraduates can apply on the official page.";
        score -= 12;
      } else {
        exclude("This asks applicants to hold a bachelor's degree.");
      }
    }
  }
  // Postgraduate programmes: a secondary-school profile cannot
  // take a master's, PhD or postgraduate place, so those leave
  // For You. An undergraduate in progress may be in the final
  // year and able to apply, so those stay as check-fit with a
  // note, never likely.
  if (postgraduateListing && profile.education === "secondary") {
    exclude(
      "This is a postgraduate programme. Your profile says secondary school.",
    );
  } else if (postgraduateListing && profile.education === "undergraduate") {
    note =
      note ??
      "This is a postgraduate programme. Check whether final-year undergraduates can apply on the official page.";
    score -= 12;
  }
  // University enrolment requirements exclude secondary school.
  if (
    profile.education === "secondary" &&
    /\b(enrolled in|currently enrolled in|enrolled at) (a |an )?(university|college|degree programme|degree program|bachelor|master|phd|doctoral|postgraduate)/.test(
      text,
    )
  ) {
    exclude("This asks applicants to be enrolled at a university.");
  }
  // University, graduate and mid-career schemes exclude
  // secondary school even when they never say "enrolled":
  // summer student programmes for undergraduates, graduate
  // trainee schemes, and mid-career fellowships are not school
  // opportunities. Listings that name school-level students are
  // exempt, since they may genuinely include them.
  if (
    profile.education === "secondary" &&
    !/\b(secondary|high school|school students?)\b/.test(text) &&
    (/\bundergraduates?\b|\b(university|college) students?\b|\bsummer student (programme|program)\b/.test(
      text,
    ) ||
      /\bgraduate (trainee|programme|program)\b|\bgraduates who\b|\brecent graduates?\b|\bcompleted nysc\b|\bfinal year of a first degree\b|\bfinal-year undergraduate\b/.test(
        text,
      ) ||
      /\bmid-career\b|\bnot for students\b|\bsenior academics?\b|\bfull-time post at (a|an) [^.]{0,40}university\b/.test(
        text,
      ) ||
      /\bat least ([3-9]|\d{2,}) years of (relevant )?experience\b/.test(
        text,
      ))
  ) {
    exclude(
      "This is for university students, graduates or experienced professionals. Your profile says secondary school.",
    );
  }
  // Current enrolment conflicts: a graduate cannot be a current
  // undergraduate, and a bachelor's holder is not a PhD candidate.
  if (
    (profile.status === "recent-graduate" ||
      profile.status === "working" ||
      profile.status === "job-seeker" ||
      rank >= 3) &&
    /currently enrolled (in )?(an? )?(undergraduate|bachelor)|undergraduate students? only|penultimate[- ]year (undergraduate )?students? only|must be (a )?current undergraduate/.test(
      text,
    )
  ) {
    exclude("This is for current undergraduate students.");
  }
  if (
    (rank >= 3 ||
      profile.status === "recent-graduate" ||
      profile.status === "working") &&
    /\bundergraduate (internship|scholarship|programme|program|students?)\b/.test(
      text,
    )
  ) {
    exclude("This is an undergraduate programme.");
  }
  if (
    rank > 0 &&
    rank < 4 &&
    /currently enrolled in (a )?(phd|doctoral)|phd (students?|candidates?) only|must be (a )?(phd|doctoral) (student|candidate)|enrolled in a doctoral programme|enrolled in a doctoral program/.test(
      text,
    )
  ) {
    exclude("This is for current PhD candidates.");
  }
  if (
    (profile.status === "recent-graduate" ||
      profile.status === "working" ||
      profile.status === "job-seeker") &&
    /current students? only|must be currently enrolled(?! in a (phd|doctoral))/.test(
      text,
    )
  ) {
    exclude("This is for current students only.");
  }
  // Years since degree and graduation-year thresholds, where the
  // listing states them and the profile gives a graduation year.
  if (profile.graduationYear) {
    const yearsSince = now.getFullYear() - profile.graduationYear;
    const within = text.match(
      /within (the (last|past) )?(\d+) years? of (graduat\w*|complet\w*|obtaining)/,
    );
    if (within && yearsSince > Number(within[3])) {
      exclude(
        `This is for people within ${within[3]} years of graduating. Your profile graduation year is ${profile.graduationYear}.`,
      );
    }
    const sinceYear = text.match(
      /graduated in (\d{4}) or (later|after)|degree (obtained|completed|awarded) in (\d{4}) or (later|after)/,
    );
    const threshold = sinceYear
      ? Number(sinceYear[1] ?? sinceYear[4])
      : null;
    if (threshold && profile.graduationYear < threshold) {
      exclude(
        `This is for people who graduated in ${threshold} or later. Your profile graduation year is ${profile.graduationYear}.`,
      );
    }
    const atLeastSince = text.match(
      /at least (\d+) years? (since|after) (graduat\w*|complet\w*)/,
    );
    if (atLeastSince && yearsSince < Number(atLeastSince[1])) {
      exclude(
        `This asks for at least ${atLeastSince[1]} years since graduating.`,
      );
    }
  }
  // Residency and citizenship requirements clearly unmet.
  if (
    profile.residenceCountry &&
    profile.residenceCountry !== "Nigeria" &&
    /resident in nigeria|based in nigeria|living in nigeria|must reside in nigeria/.test(
      text,
    )
  ) {
    exclude(
      `This requires living in Nigeria. Your profile says you live in ${profile.residenceCountry}.`,
    );
  }
  if (profile.nationality && profile.nationality !== "Nigeria") {
    if (/nigerian citizens? only|citizens? of nigeria only|must be a nigerian citizen/.test(text)) {
      exclude("This is for Nigerian citizens only.");
    }
  }
  // Gender-specific listings, only where the listing text is
  // clear (Kenneth, 29 Dec 2026). Topic mentions (research on
  // violence against women, women's health open to all genders)
  // and encouragement wording (women are encouraged to apply)
  // are not restrictions and never screen anyone.
  const eligibilityText =
    `${deal.title} ${deal.eligibility} ${deal.requirements}`.toLowerCase();
  const encouragedOnly =
    /(women|female|girls)[^.]{0,40}(encouraged|welcome)|encouraged[^.]{0,40}(women|female)/.test(
      eligibilityText,
    );
  const openToAllGenders =
    /open to all genders|all genders (are )?(welcome|eligible)|regardless of gender/.test(
      eligibilityText,
    );
  const womenAndNonbinary =
    /women and non-?binary|female and non-?binary/.test(eligibilityText);
  const womenOnly =
    !openToAllGenders &&
    (womenAndNonbinary ||
      /\b(women|female|girls)[- ]only\b|\bonly (open to )?(women|females?|girls)\b|\bopen to (women|females?) only\b/.test(
        eligibilityText,
      ) ||
      (!encouragedOnly &&
        (/\b(woman|women|female) (applicants?|founders?|leaders?|journalists?|researchers?|entrepreneurs?|scientists?|professionals?|graduates?|students?|nationals?|citizens?)\b/.test(
          eligibilityText,
        ) ||
          /\b(women|female) (from|in) (eligible|african|developing|low)/.test(
            eligibilityText,
          ) ||
          /\bafrican women\b|\byoung african women\b/.test(
            eligibilityText,
          ) ||
          /\bfor (women|female) (in|from|entrepreneurs|leaders|journalists|researchers|scientists)\b/.test(
            eligibilityText,
          ) ||
          /\bwomen entrepreneurs award\b|\bwomen in stem scholarship\b/.test(
            eligibilityText,
          ) ||
          /\bfor (women|female)\b/.test(deal.title.toLowerCase()))));
  const menOnly =
    !openToAllGenders &&
    (/\b(men|male|boys)[- ]only\b|\bonly (open to )?(men|males?|boys)\b|\bopen to (men|males?) only\b/.test(
      eligibilityText,
    ) ||
      (!encouragedOnly &&
        /\b(man|men|male) (applicants?|founders?|leaders?|journalists?|researchers?|entrepreneurs?|scientists?|professionals?)\b/.test(
          eligibilityText,
        )));
  if (womenOnly) {
    if (profile.gender === "male") {
      exclude("This opportunity is for women only.");
    } else if (profile.gender === "female") {
      reasons.push("Open to women");
    } else if (profile.gender === "non-binary" && womenAndNonbinary) {
      reasons.push("Open to women and non-binary applicants");
    } else {
      // Non-binary, prefer not to say, or unanswered: wording
      // varies by programme, so it stays in with a check-fit note.
      note =
        note ??
        "This opportunity is aimed at women. Check the official page for who can apply.";
      score -= 8;
    }
  }
  if (menOnly) {
    if (profile.gender === "female") {
      exclude("This opportunity is for men only.");
    } else if (profile.gender === "male") {
      reasons.push("Open to men");
    } else {
      note =
        note ??
        "This opportunity is aimed at men. Check the official page for who can apply.";
      score -= 8;
    }
  }

  // Age limits clearly stated in the listing, screened only when
  // the user picked an age range band. A listing leaves For You
  // only when the whole band falls outside the stated limit. A
  // band that straddles the limit stays in with a check-fit note,
  // because the exact age inside the band is unknown by design.
  // Several limits in one listing (for example master's max 29,
  // PhD max 35) use the widest reading, never the strictest.
  const ageBand = AGE_RANGE_OPTIONS.find((o) => o.id === profile.ageRange);
  if (ageBand) {
    let minAge: number | null = null;
    let maxAge: number | null = null;
    const widen = (min: number | null, max: number | null) => {
      if (min !== null)
        minAge = minAge === null ? min : Math.min(minAge, min);
      if (max !== null)
        maxAge = maxAge === null ? max : Math.max(maxAge, max);
    };
    for (const m of eligibilityText.matchAll(
      /\b(?:aged?|ages?)\s*(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\b|\((\d{1,2})\s*(?:-|–)\s*(\d{1,2})\)/g,
    )) {
      widen(Number(m[1] ?? m[3]), Number(m[2] ?? m[4]));
    }
    for (const m of eligibilityText.matchAll(
      /\b(?:aged?\s*)?(\d{1,2})\s*(?:or younger|or under|and under)\b|\bage\s*(?:max(?:imum)?|limit)?\s*(\d{1,2})\b[^.]{0,20}\b(?:max|maximum|or younger|or under)\b|\bmax(?:imum)? age\s*(?:of\s*)?(\d{1,2})\b|\bno older than\s*(\d{1,2})\b|\bunder\s*(\d{1,2})\b(?!\s*(?:years?|months?|%|usd|eur|gbp))/g,
    )) {
      const value = Number(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]);
      // "No applicants under 18" is a minimum age, not a cap.
      const before = eligibilityText.slice(
        Math.max(0, (m.index ?? 0) - 24),
        m.index ?? 0,
      );
      if (/\b(no|not)\s+(applicants?\s+)?$/.test(before)) {
        if (value >= 10 && value <= 80) widen(value, null);
      } else if (value >= 10 && value <= 80) {
        widen(null, value);
      }
    }
    for (const m of eligibilityText.matchAll(
      /\b(?:aged?\s*)?(\d{1,2})\s*(?:or older|and over|and above)\b|\bminimum age\s*(?:of\s*)?(\d{1,2})\b|\bage\s*(\d{1,2})\+/g,
    )) {
      const value = Number(m[1] ?? m[2] ?? m[3]);
      if (value >= 10 && value <= 80) widen(value, null);
    }
    // A second cap in the same breath, such as master's age max
    // 29 and PhD max 35, counts too, so the widest reading wins.
    if (/\bage\b/.test(eligibilityText)) {
      for (const m of eligibilityText.matchAll(/\bmax(?:imum)?\s*(\d{1,2})\b/g)) {
        const value = Number(m[1]);
        if (value >= 10 && value <= 80) widen(null, value);
      }
    }
    const bornAfter = eligibilityText.match(
      /born (?:after|on or after)(?: \d{1,2} [a-z]+)? (\d{4})|born in (\d{4}) or later/,
    );
    if (bornAfter) {
      widen(null, now.getFullYear() - Number(bornAfter[1] ?? bornAfter[2]));
    }
    const bornBefore = eligibilityText.match(
      /born (?:before|on or before)(?: \d{1,2} [a-z]+)? (\d{4})|born in (\d{4}) or earlier/,
    );
    if (bornBefore) {
      widen(now.getFullYear() - Number(bornBefore[1] ?? bornBefore[2]), null);
    }
    if (minAge !== null || maxAge !== null) {
      const limitLabel =
        minAge !== null && maxAge !== null
          ? `aged ${minAge} to ${maxAge}`
          : maxAge !== null
            ? `aged ${maxAge} or younger`
            : `aged ${minAge} or older`;
      const wholeBandBelow = minAge !== null && ageBand.max < minAge;
      const wholeBandAbove = maxAge !== null && ageBand.min > maxAge;
      const fullyInside =
        (minAge === null || ageBand.min >= minAge) &&
        (maxAge === null || ageBand.max <= maxAge);
      if (wholeBandBelow || wholeBandAbove) {
        exclude(
          `This is for people ${limitLabel}. Your age range puts you outside that range.`,
        );
      } else if (!fullyInside) {
        // The band straddles the limit: some ages in the band
        // qualify and some do not, so it stays with a note.
        note =
          note ??
          `This is for people ${limitLabel}, close to your age range. Check the exact age rule on the official page.`;
        score -= 6;
      } else {
        reasons.push("Within the age range");
      }
    }
  }

  // Senior titles against an early-career band are uncertain,
  // not clear ineligibility: check-fit note, ranked later.
  if (
    (profile.experience === "none" ||
      profile.experience === "0-1" ||
      profile.experience === "1-3") &&
    /\b(senior|head of|director|principal|lead)\b/.test(
      deal.title.toLowerCase(),
    )
  ) {
    note =
      note ??
      "This is a senior role. Check the experience asked for on the official page.";
    score -= 12;
  }
  // Experience clearly beyond the profile band. Soft wording
  // (preferred, ideally) stays in as a check-fit note.
  const EXPERIENCE_MAX: Record<string, number> = {
    none: 0,
    "0-1": 1,
    "1-3": 3,
    "3-5": 5,
    "5-plus": 99,
  };
  if (profile.experience) {
    const years = text.match(
      /(\d+)\+?\s*(years?|yrs?)\s*(of\s*)?(relevant\s*)?experience/,
    );
    if (years) {
      const required = Number(years[1]);
      const soft = /preferred|ideally|an advantage|desirable/.test(text);
      if (required > EXPERIENCE_MAX[profile.experience] && required >= 2) {
        if (soft) {
          note =
            note ??
            `This prefers ${required} or more years of experience. Check the official page against your profile.`;
          score -= 10;
        } else {
          exclude(
            `This asks for ${required} or more years of experience, beyond your profile band.`,
          );
        }
      }
    }
  }

  // Open to all fields counts only with another real alignment:
  // field openness alone is not personalisation.
  if (openToAllFields && alignments.size > 0) {
    alignments.add("all-fields");
  }

  const fieldMismatch = Boolean(
    profile.field &&
      profile.field !== "other" &&
      deal.field &&
      deal.field !== "all-fields" &&
      deal.field !== profile.field,
  );

  // Reasons best first: personal alignments before preferences
  // and general eligibility.
  const reasonRank = (reason: string): number => {
    if (reason.startsWith("Matches your field")) return 0;
    if (reason.startsWith("Matches your summary")) return 1;
    if (reason.startsWith("Matches your skill")) return 2;
    if (reason.startsWith("Matches your interest")) return 3;
    if (
      reason.startsWith("Open to students") ||
      reason.startsWith("Open to recent") ||
      reason.startsWith("Suits working")
    )
      return 4;
    if (
      reason === "Remote" ||
      reason === "Based in Nigeria" ||
      reason.startsWith("Abroad")
    )
      return 5;
    if (reason.startsWith("You asked for")) return 6;
    return 7;
  };
  const orderedReasons = reasons
    .map((reason, index) => ({ reason, index }))
    .sort((a, b) => reasonRank(a.reason) - reasonRank(b.reason) || a.index - b.index)
    .map((entry) => entry.reason);

  const excluded = exclusionReason !== null;
  return {
    deal,
    score: excluded ? score - 40 : score,
    reasons: orderedReasons.slice(0, 4),
    note: excluded ? (note ?? exclusionReason) : note,
    alignments: [...alignments],
    tier: note || excluded ? "check-fit" : "likely",
    excluded,
    exclusionReason,
    fieldMismatch,
  };

}

/**
 * Rank active listings for the profile, best first. Expired
 * listings are left out; everything else stays, ordered, so a
 * weak match sinks rather than disappears.
 */
export function rankForProfile(
  deals: ResolvedDeal[],
  profile: UserProfile,
  now: Date = new Date(),
): ProfileMatch[] {
  const today = now.toISOString().slice(0, 10);
  return deals
    .filter((d) => !d.expiresOn || d.expiresOn >= today)
    .map((d) => scoreDeal(d, profile, now))
    .sort((a, b) => {
      // Likely-qualify first, check-fit after, then score.
      const tier =
        (a.tier === "likely" ? 0 : 1) - (b.tier === "likely" ? 0 : 1);
      if (tier !== 0) return tier;
      if (b.score !== a.score) return b.score - a.score;
      const verified =
        (a.deal.verification === "verified" ? 0 : 1) -
        (b.deal.verification === "verified" ? 0 : 1);
      if (verified !== 0) return verified;
      const ax = a.deal.expiresOn ?? "9999-12-31";
      const bx = b.deal.expiresOn ?? "9999-12-31";
      return ax < bx ? -1 : ax > bx ? 1 : 0;
    });
}

/**
 * A profile match needs at least one real alignment with the
 * user's own answers: field, status, location, skill, summary
 * keyword or interest. Opportunity type selected, Nigerian
 * eligibility, verified status and closing soon are preferences
 * or general eligibility, never a match alone. Field-specific
 * listings outside the user's field enter only through a field
 * interest or a skill or summary keyword, not through status,
 * location or type. Clear ineligibility never enters For You.
 */
export function isProfileMatch(match: ProfileMatch): boolean {
  if (match.excluded) return false;
  if (match.alignments.length === 0) return false;
  if (
    match.fieldMismatch &&
    !match.alignments.some(
      (a) => a === "interest-field" || a === "skill" || a === "summary",
    )
  ) {
    return false;
  }
  return true;
}

/**
 * For You mode pool: only profile-matched listings, best first.
 * Every tab in the mode draws from this pool, so tab counts are
 * matched counts and weaker listings return when the mode is off.
 */
export function matchedForProfile(
  deals: ResolvedDeal[],
  profile: UserProfile,
  now: Date = new Date(),
): ProfileMatch[] {
  return rankForProfile(deals, profile, now).filter(isProfileMatch);
}

/** Matched listings for one display track, rank order kept. */
export function matchesForTrack(
  matches: ProfileMatch[],
  track: DisplayTrack,
): ProfileMatch[] {
  return matches.filter((match) => match.deal.track === track);
}

/** Matched count per display track, for the tab row in For You mode. */
export function countMatchesByTrack(
  matches: ProfileMatch[],
): Record<DisplayTrack, number> {
  const counts = {} as Record<DisplayTrack, number>;
  for (const match of matches) {
    counts[match.deal.track] = (counts[match.deal.track] ?? 0) + 1;
  }
  return counts;
}

export type ForYouModeState = "off" | "needs-profile" | "on";

/**
 * For You is a mode, not a tab (Kenneth, 29 Dec 2026). It only
 * runs signed in with a usable profile. Asking for it without
 * one resolves to needs-profile, so the page prompts profile
 * setup instead of showing empty matched tabs.
 */
export function resolveForYouMode(input: {
  signedIn: boolean;
  profile: UserProfile | null;
  requested: boolean;
}): ForYouModeState {
  if (!input.signedIn || !input.requested) return "off";
  if (isThinProfile(input.profile)) return "needs-profile";
  return "on";
}

/**
 * For an empty or thin profile: verified listings closing soonest.
 * Kept for callers that need a useful fallback list; For You mode
 * itself prompts profile setup instead of showing these as matches.
 */
export function popularVerified(
  deals: ResolvedDeal[],
  now: Date = new Date(),
): ProfileMatch[] {
  const today = now.toISOString().slice(0, 10);
  return deals
    .filter(
      (d) =>
        d.verification === "verified" && (!d.expiresOn || d.expiresOn >= today),
    )
    .sort((a, b) => {
      const ax = a.expiresOn ?? "9999-12-31";
      const bx = b.expiresOn ?? "9999-12-31";
      return ax < bx ? -1 : ax > bx ? 1 : 0;
    })
    .map((deal) => ({
      deal,
      score: 0,
      reasons: ["Source verified"],
      note: null,
      alignments: [],
      tier: "check-fit" as const,
      excluded: false,
      exclusionReason: null,
      fieldMismatch: false,
    }));
}
