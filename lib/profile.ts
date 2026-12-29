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
 * know requirements that only appear on the official page, so it
 * ranks and explains, and never hard-hides a listing on weak
 * evidence. Possible misfits are flagged as notes, not verdicts.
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
  interests: string[];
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
  interests: [],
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
    "Software, hardware, data and engineering roles and study. Suits builders and problem solvers.",
  "health-medicine":
    "Medicine, nursing, public health and lab work. Suits people who want to care for or study health.",
  "business-finance":
    "Banking, accounting, sales, marketing and startups. Suits people who like numbers, deals and customers.",
  law: "Legal practice, policy and compliance. Suits careful readers who like rules and argument.",
  education:
    "Teaching, training and education programmes. Suits people who like helping others learn.",
  "agriculture-environment":
    "Farming, food, climate and conservation. Suits people who want work that feeds and protects.",
  "arts-media":
    "Film, journalism, design and writing. Suits storytellers and makers.",
  "social-sciences":
    "Economics, psychology, politics and development studies. Suits people who study how society works.",
  "public-ngo":
    "Government, UN agencies and charities. Suits people who want public impact work.",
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
      "Blockchains, tokens, NFT mints and testnets. Suits the curious; many listings need only a wallet.",
    tracks: ["crypto"],
    keywords: ["web3", "blockchain", "crypto", "nft", "testnet", "airdrop"],
  },
  {
    id: "ai-tools",
    label: "AI tools",
    explanation:
      "Free AI assistants, credits and student offers. Suits anyone who wants to work faster with AI.",
    tracks: ["ai-tools"],
    keywords: ["ai tool", "artificial intelligence", "chatbot", "credits"],
  },
  {
    id: "research",
    label: "Research",
    explanation:
      "Labs, studies and academic programmes. Suits people who like questions, data and deep focus.",
    tracks: ["fellowships", "scholarships", "internships"],
    keywords: ["research", "laboratory", "phd", "postdoctoral", "study"],
  },
  {
    id: "remote-work",
    label: "Remote work",
    explanation:
      "Work from home for employers anywhere. Suits people with a laptop and steady internet.",
    tracks: ["jobs"],
    keywords: ["remote", "work from home", "distributed"],
  },
  {
    id: "no-experience",
    label: "Starting with no experience",
    explanation:
      "Entry points that welcome beginners: trainee roles, free tools, mints and learning offers. No track record needed.",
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

/** How many answer groups are filled, out of the total groups. */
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
    profile.interests.length > 0,
  ];
  return { filled: groups.filter(Boolean).length, total: groups.length };
}

/** A profile with fewer than two answers cannot rank meaningfully. */
export function isThinProfile(profile: UserProfile | null): boolean {
  if (!profile) return true;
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

/** Delete the profile everywhere it is stored. */
export async function deleteProfile(
  supabase: SupabaseClient | null,
  userId: string | null,
): Promise<void> {
  removeLocal(userId);
  if (userId) removeLocal(null);
  if (!supabase || !userId) return;
  try {
    await supabase.from("user_profiles").delete().eq("user_id", userId);
  } catch {
    // Table missing or offline: the local copy is already gone.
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

export function scoreDeal(
  deal: ResolvedDeal,
  profile: UserProfile,
  now: Date = new Date(),
): ProfileMatch {
  const text = dealText(deal);
  const reasons: string[] = [];
  let note: string | null = null;
  let score = 0;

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

  // Opportunity types the user asked for.
  if (profile.opportunityTypes.includes(deal.track)) {
    score += 18;
    const label = OPPORTUNITY_TYPE_OPTIONS.find(
      (o) => o.id === deal.track,
    )?.label;
    if (label) reasons.push(`You asked for ${label}`);
  }

  // Field of study or work.
  if (profile.field && profile.field !== "other" && deal.field) {
    if (deal.field === profile.field) {
      score += 30;
      reasons.push(
        `Matches your field: ${FIELD_LABELS[profile.field as FieldKind]}`,
      );
    } else if (deal.field === "all-fields") {
      score += 8;
      reasons.push("Open to all fields");
    }
  }

  // Status wording in the listing.
  if (
    profile.status === "student" &&
    /\bstudents?\b|undergraduate|currently enrolled|penultimate/.test(text)
  ) {
    score += 20;
    reasons.push("Open to students");
  }
  if (
    profile.status === "recent-graduate" &&
    /recent graduate|graduate trainee|graduate programme|graduate program|entry.level|new graduate|fresh graduate/.test(
      text,
    )
  ) {
    score += 20;
    reasons.push("Open to recent graduates");
  }
  if (
    profile.status === "working" &&
    /mid.career|professional|experienced|senior/.test(text) &&
    (deal.track === "fellowships" || deal.track === "jobs")
  ) {
    score += 12;
    reasons.push("Suits working professionals");
  }
  if (profile.status === "job-seeker" && deal.track === "jobs") {
    score += 10;
    reasons.push("A job you can apply for now");
  }

  // Location preferences, multi-select: a listing matches if it
  // fits any selected preference, and the reason names the match.
  const location = locationOf(deal);
  const locationPrefs = profile.locationPreferences;
  let locationFit = false;
  if (locationPrefs.includes("remote") && location === "remote") {
    score += 18;
    reasons.push("Remote");
    locationFit = true;
  }
  if (locationPrefs.includes("nigeria") && location === "nigeria") {
    score += 18;
    reasons.push("Based in Nigeria");
    locationFit = true;
  }
  if (locationPrefs.includes("relocate") && location === "international") {
    score += 14;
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
      reasons.push(`Matches your skill: ${skill}`);
    }
  }
  score += skillScore;

  // Interests, including beginner-friendly starting points.
  let interestScore = 0;
  for (const id of profile.interests) {
    const interest = INTEREST_BY_ID.get(id);
    if (!interest || interestScore >= 42) continue;
    let hit = false;
    if (interest.field && deal.field === interest.field) hit = true;
    if (interest.tracks?.includes(deal.track)) hit = true;
    if (interest.keywords?.some((k) => text.includes(k))) hit = true;
    if (
      id === "remote-work" &&
      location === "remote" &&
      deal.track === "jobs"
    )
      hit = true;
    if (
      id === "no-experience" &&
      (deal.track === "ai-tools" ||
        deal.web3Kind === "mints" ||
        /no experience|beginner|entry.level|trainee/.test(text))
    )
      hit = true;
    if (hit) {
      interestScore += 14;
      reasons.push(`Matches your interest: ${interest.label}`);
    }
  }
  score += interestScore;

  // Possible misfits: flag, penalise, never hide. Only clear
  // "must hold" wording counts; a master's scholarship a bachelor's
  // holder applies for is a fit, not a misfit.
  const rank = EDUCATION_RANK[profile.education] ?? 0;
  if (rank > 0 && rank < 4) {
    if (
      /(must|required to|applicants? (must )?hold|holders? of|with) (a |an )?(master'?s|msc|m\.?sc)/.test(
        text,
      ) ||
      /master'?s degree (is )?required/.test(text)
    ) {
      note =
        note ??
        `This asks for a master's degree. Your profile says ${EDUCATION_OPTIONS.find((o) => o.id === profile.education)?.label.toLowerCase()}. Check the official page.`;
      score -= 25;
    }
  }
  if (rank > 0 && rank < 5) {
    if (
      /phd (is )?required|must hold a phd|doctoral degree required|phd holders? only/.test(
        text,
      )
    ) {
      note =
        note ??
        "This asks for a PhD. Check the official page against your profile.";
      score -= 25;
    }
  }
  if (rank > 0 && rank < 3) {
    if (
      /(must|required to|applicants? (must )?hold|holders? of|with) (a |an )?(bachelor'?s|bsc|b\.?sc|first degree)/.test(
        text,
      ) ||
      /bachelor'?s degree (is )?required/.test(text)
    ) {
      note =
        note ??
        "This asks for a bachelor's degree. Check the official page against your profile.";
      score -= 20;
    }
  }
  if (profile.experience === "none" || profile.experience === "0-1") {
    const years = text.match(/(\d+)\+?\s*(years?|yrs?)\s*(of\s*)?experience/);
    if (years && Number(years[1]) >= 3) {
      note =
        note ??
        `This asks for ${years[1]} or more years of experience. Your profile says ${profile.experience === "none" ? "no experience yet" : "under 1 year"}. Check the official page.`;
      score -= 20;
    }
  }

  return { deal, score, reasons: reasons.slice(0, 4), note };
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
 * Reasons that describe general eligibility rather than alignment
 * with this profile. A listing carrying only these (plus closing
 * soon) is not a profile match, so For You mode leaves it out
 * until the mode is turned off.
 */
const WEAK_MATCH_REASONS = new Set([
  "Closes soon",
  "Open to all fields",
  "Open to Nigerians",
  "Source verified",
]);

/**
 * A profile match has at least one substantive reason tied to the
 * user's own answers: field, status, location, opportunity type,
 * skill or interest. Check-fit notes do not remove a match; they
 * travel with the card so the user can judge.
 */
export function isProfileMatch(match: ProfileMatch): boolean {
  return match.reasons.some((reason) => !WEAK_MATCH_REASONS.has(reason));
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
    }));
}
