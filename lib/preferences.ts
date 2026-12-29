import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AI_TOOL_KIND_LABELS,
  COMPETITION_KIND_LABELS,
  FIELD_LABELS,
  GRANT_KIND_LABELS,
  HACKATHON_KIND_LABELS,
  INTERNSHIP_INDUSTRY_LABELS,
  WEB3_KIND_LABELS,
  type DisplayTrack,
  type ResolvedDeal,
} from "./classify";

export type { DisplayTrack } from "./classify";

/**
 * Personal dashboard interests.
 *
 * One heading per display track. Tabs with options inside them
 * expand in the picker (Kenneth, 29 Dec 2026): Jobs by field, kind
 * and location; Scholarships, Internships and Fellowships by field;
 * Crypto & Web3 by kind; AI Tools, Grants, Hackathons and
 * Competitions by their kinds. No sub-options selected for a tab
 * means everything in that tab, which is also the default for
 * existing users who chose before sub-options existed.
 *
 * Storage: Supabase `user_preferences` when the table exists, with
 * localStorage as the fallback on the same device. Sub-choices ride
 * in the same text array as entries like "sub:jobs:field:law", so
 * no schema change is needed and older code simply ignores them.
 * A missing table must never break sign-in or the dashboard, so
 * every Supabase call here fails open to localStorage. Run
 * `supabase/user_preferences.sql` once in the Supabase dashboard to
 * make interests follow the user across devices.
 */

export interface InterestOption {
  id: DisplayTrack;
  label: string;
  description: string;
}

export const INTEREST_OPTIONS: InterestOption[] = [
  { id: "scholarships", label: "Scholarships", description: "Fully funded study, in Nigeria and abroad" },
  { id: "fellowships", label: "Fellowships", description: "Mid-career professional fellowships" },
  { id: "grants", label: "Grants", description: "Funding for projects, businesses and research" },
  {
    id: "internships",
    label: "Internships",
    description:
      "Nigerian internships, including oil and gas, AI, engineering and banking, and international internships",
  },
  { id: "hackathons", label: "Hackathons", description: "Build, compete and win prizes" },
  { id: "competitions", label: "Competitions", description: "Contests, challenges and cups" },
  { id: "jobs", label: "Jobs", description: "Remote and Nigeria-based roles" },
  { id: "ai-tools", label: "AI Tools", description: "Free AI tools, credits and student offers" },
  { id: "cloud", label: "Cloud", description: "Free cloud credits and hosting" },
  { id: "software", label: "Software", description: "Free software, licences and student packs" },
  { id: "banking", label: "Banking", description: "Free accounts, cards and money tools" },
  { id: "crypto", label: "Crypto & Web3", description: "NFT mints, testnets, airdrops and builder funding" },
];

export const ALL_INTEREST_IDS: DisplayTrack[] = INTEREST_OPTIONS.map(
  (o) => o.id,
);

/** Sub-choices per tab: option ids like "field:law" or "kind:direct". */
export type SubChoices = Partial<Record<DisplayTrack, string[]>>;

export interface SubOptionGroup {
  dimension: string;
  label: string;
  options: { id: string; label: string }[];
}

const fieldGroup: SubOptionGroup = {
  dimension: "field",
  label: "By field",
  options: Object.entries(FIELD_LABELS).map(([id, label]) => ({
    id: `field:${id}`,
    label: id === "all-fields" ? "Open to all fields" : label,
  })),
};

function kindGroup(
  dimension: string,
  label: string,
  labels: Record<string, string>,
): SubOptionGroup {
  return {
    dimension,
    label,
    options: Object.entries(labels).map(([id, text]) => ({
      id: `${dimension}:${id}`,
      label: text,
    })),
  };
}

/** Expandable sub-options per tab. Tabs absent here have none. */
export const SUB_OPTION_GROUPS: Partial<
  Record<DisplayTrack, SubOptionGroup[]>
> = {
  jobs: [
    fieldGroup,
    {
      dimension: "kind",
      label: "By type",
      options: [
        { id: "kind:direct", label: "Direct employer roles" },
        { id: "kind:ai-training", label: "AI training platforms" },
        { id: "kind:marketplace", label: "Marketplace gigs" },
      ],
    },
    {
      dimension: "scope",
      label: "By location",
      options: [
        { id: "scope:remote", label: "Remote" },
        { id: "scope:nigerian", label: "Nigeria" },
        { id: "scope:international", label: "International" },
      ],
    },
  ],
  scholarships: [
    fieldGroup,
    {
      dimension: "scope",
      label: "By location",
      options: [
        { id: "scope:nigerian", label: "Nigeria" },
        { id: "scope:international", label: "International" },
      ],
    },
  ],
  internships: [
    fieldGroup,
    {
      dimension: "scope",
      label: "By location",
      options: [
        { id: "scope:nigerian", label: "Nigeria" },
        { id: "scope:international", label: "International" },
      ],
    },
    kindGroup("industry", "By industry", INTERNSHIP_INDUSTRY_LABELS),
  ],
  fellowships: [fieldGroup],
  crypto: [kindGroup("web3", "By type", WEB3_KIND_LABELS)],
  "ai-tools": [kindGroup("aitool", "By type", AI_TOOL_KIND_LABELS)],
  grants: [kindGroup("grant", "By type", GRANT_KIND_LABELS)],
  hackathons: [kindGroup("hackathon", "By type", HACKATHON_KIND_LABELS)],
  competitions: [
    kindGroup("competition", "By type", COMPETITION_KIND_LABELS),
  ],
};

/** The sub-option ids a deal carries, one per dimension. */
export function dealSubOptionIds(deal: ResolvedDeal): string[] {
  const ids: string[] = [];
  if (deal.field) ids.push(`field:${deal.field}`);
  if (deal.jobKind) ids.push(`kind:${deal.jobKind}`);
  if (deal.jobScope) ids.push(`scope:${deal.jobScope}`);
  if (deal.scholarshipScope) ids.push(`scope:${deal.scholarshipScope}`);
  if (deal.internshipScope) ids.push(`scope:${deal.internshipScope}`);
  if (deal.internshipIndustry) ids.push(`industry:${deal.internshipIndustry}`);
  if (deal.web3Kind) ids.push(`web3:${deal.web3Kind}`);
  if (deal.aiToolKind) ids.push(`aitool:${deal.aiToolKind}`);
  if (deal.grantKind) ids.push(`grant:${deal.grantKind}`);
  if (deal.hackathonKind) ids.push(`hackathon:${deal.hackathonKind}`);
  if (deal.competitionKind) ids.push(`competition:${deal.competitionKind}`);
  return ids;
}

/**
 * Whether a deal passes the user's sub-choices for its tab.
 * No sub-choices for the tab means everything passes. Within one
 * dimension the selected options are alternatives; across
 * dimensions they combine, so field Law plus Direct employer roles
 * means direct law roles.
 */
export function matchesSubChoices(
  deal: ResolvedDeal,
  subChoices: SubChoices,
): boolean {
  const selected = subChoices[deal.track];
  if (!selected || selected.length === 0) return true;
  const mine = new Set(dealSubOptionIds(deal));
  const byDimension = new Map<string, string[]>();
  for (const id of selected) {
    const dimension = id.split(":")[0];
    byDimension.set(dimension, [...(byDimension.get(dimension) ?? []), id]);
  }
  for (const options of byDimension.values()) {
    if (!options.some((id) => mine.has(id))) return false;
  }
  return true;
}

/** Encode interests plus sub-choices into the stored text array. */
export function encodePreferences(
  interests: DisplayTrack[],
  subChoices: SubChoices,
): string[] {
  const out: string[] = [...interests];
  for (const [track, options] of Object.entries(subChoices)) {
    for (const option of options ?? []) {
      out.push(`sub:${track}:${option}`);
    }
  }
  return out;
}

/** Decode the stored text array. Unknown entries are ignored. */
export function decodePreferences(stored: unknown[]): {
  interests: DisplayTrack[];
  subChoices: SubChoices;
} {
  const interests: DisplayTrack[] = [];
  const subChoices: SubChoices = {};
  for (const entry of stored) {
    if (typeof entry !== "string") continue;
    if (ALL_INTEREST_IDS.includes(entry as DisplayTrack)) {
      if (!interests.includes(entry as DisplayTrack)) {
        interests.push(entry as DisplayTrack);
      }
      continue;
    }
    const match = entry.match(/^sub:([a-z-]+):([a-z0-9]+:[a-z-]+)$/);
    if (match && ALL_INTEREST_IDS.includes(match[1] as DisplayTrack)) {
      const track = match[1] as DisplayTrack;
      const list = subChoices[track] ?? [];
      if (!list.includes(match[2])) list.push(match[2]);
      subChoices[track] = list;
    }
  }
  return { interests, subChoices };
}

export interface LoadedPreferences {
  interests: DisplayTrack[];
  subChoices: SubChoices;
}

function localKey(userId: string | null): string {
  return userId ? `alpha-scout-interests:${userId}` : "alpha-scout-interests";
}

function readLocal(userId: string | null): LoadedPreferences | null {
  try {
    const raw = window.localStorage.getItem(localKey(userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    // A saved empty list is a real choice (show nothing until the
    // user edits it), so return it instead of null.
    return decodePreferences(parsed);
  } catch {
    return null;
  }
}

function writeLocal(
  userId: string | null,
  interests: DisplayTrack[],
  subChoices: SubChoices,
): void {
  try {
    window.localStorage.setItem(
      localKey(userId),
      JSON.stringify(encodePreferences(interests, subChoices)),
    );
  } catch {
    // Storage full or unavailable: keep the in-memory list.
  }
}

/** Null = the user has never chosen interests yet (show onboarding). */
export async function loadInterests(
  supabase: SupabaseClient | null,
  userId: string,
): Promise<LoadedPreferences | null> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("user_preferences")
        .select("interests")
        .eq("user_id", userId)
        .maybeSingle();
      if (!error && data && Array.isArray(data.interests)) {
        const decoded = decodePreferences(data.interests as unknown[]);
        writeLocal(userId, decoded.interests, decoded.subChoices);
        return decoded;
      }
      // No row, or the table is missing: fall through to localStorage.
    } catch {
      // Fall through to localStorage.
    }
  }
  return readLocal(userId);
}

export async function saveInterests(
  supabase: SupabaseClient | null,
  userId: string,
  interests: DisplayTrack[],
  subChoices: SubChoices = {},
): Promise<void> {
  writeLocal(userId, interests, subChoices);
  if (!supabase) return;
  try {
    await supabase.from("user_preferences").upsert(
      {
        user_id: userId,
        interests: encodePreferences(interests, subChoices),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  } catch {
    // Table missing or offline: the local copy is the fallback.
  }
}
