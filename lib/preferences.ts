import type { SupabaseClient } from "@supabase/supabase-js";
import type { DisplayTrack } from "./classify";

export type { DisplayTrack } from "./classify";

/**
 * Personal dashboard interests.
 *
 * One heading per display track, nothing more: the picker shows
 * headings only, never deal content. Internships is a single heading;
 * its Nigerian / International split lives inside the Internships tab,
 * not in the picker.
 *
 * Storage: Supabase `user_preferences` when the table exists, with
 * localStorage as the fallback on the same device. A missing table
 * must never break sign-in or the dashboard, so every Supabase call
 * here fails open to localStorage. Run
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
  { id: "ai-tools", label: "AI Tools", description: "Free AI tools, credits and student offers" },
  { id: "hackathons", label: "Hackathons", description: "Build, compete and win prizes" },
  { id: "competitions", label: "Competitions", description: "Contests, challenges and cups" },
  { id: "jobs", label: "Jobs", description: "Remote and Nigeria-based roles" },
  { id: "cloud", label: "Cloud", description: "Free cloud credits and hosting" },
  { id: "software", label: "Software", description: "Free software, licences and student packs" },
  { id: "banking", label: "Banking", description: "Free accounts, cards and money tools" },
  { id: "crypto", label: "Crypto & Web3", description: "NFT mints, testnets, airdrops and builder funding" },
];

export const ALL_INTEREST_IDS: DisplayTrack[] = INTEREST_OPTIONS.map(
  (o) => o.id,
);

function localKey(userId: string | null): string {
  return userId ? `alpha-scout-interests:${userId}` : "alpha-scout-interests";
}

function readLocal(userId: string | null): DisplayTrack[] | null {
  try {
    const raw = window.localStorage.getItem(localKey(userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter((t): t is DisplayTrack =>
      ALL_INTEREST_IDS.includes(t as DisplayTrack),
    );
    // A saved empty list is a real choice (show nothing until the
    // user edits it), so return it instead of null.
    return valid;
  } catch {
    return null;
  }
}

function writeLocal(userId: string | null, interests: DisplayTrack[]): void {
  try {
    window.localStorage.setItem(localKey(userId), JSON.stringify(interests));
  } catch {
    // Storage full or unavailable: keep the in-memory list.
  }
}

/** Null = the user has never chosen interests yet (show onboarding). */
export async function loadInterests(
  supabase: SupabaseClient | null,
  userId: string,
): Promise<DisplayTrack[] | null> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("user_preferences")
        .select("interests")
        .eq("user_id", userId)
        .maybeSingle();
      if (!error && data && Array.isArray(data.interests)) {
        const valid = (data.interests as unknown[]).filter(
          (t): t is DisplayTrack =>
            ALL_INTEREST_IDS.includes(t as DisplayTrack),
        );
        writeLocal(userId, valid);
        return valid;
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
): Promise<void> {
  writeLocal(userId, interests);
  if (!supabase) return;
  try {
    await supabase.from("user_preferences").upsert(
      { user_id: userId, interests, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  } catch {
    // Table missing or offline: the local copy is the fallback.
  }
}
