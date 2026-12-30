"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AppWindow,
  Archive,
  ArrowRight,
  Award,
  Banknote,
  Bot,
  Briefcase,
  CalendarClock,
  Cloud,
  Coins,
  Globe,
  GraduationCap,
  HandCoins,
  LayoutGrid,
  Medal,
  Sparkles,
  Timer,
  Trophy,
} from "lucide-react";
import {
  ALL_DEALS,
  isActive,
  isExpiringSoon,
  isOpenToNigeria,
  isWorldwide,
  type Deal,
} from "@/lib/deals";
import {
  COMPETITION_KIND_LABELS,
  DISPLAY_LABELS,
  FIELD_LABELS,
  FIELD_TRACKS,
  GRANT_KIND_LABELS,
  HACKATHON_KIND_LABELS,
  INTERNSHIP_INDUSTRY_LABELS,
  INTERNSHIP_SCOPE_LABELS,
  JOB_KIND_LABELS,
  JOB_SCOPE_LABELS,
  SCHOLARSHIP_SCOPE_LABELS,
  WEB3_KIND_LABELS,
  prepareDeals,
  type CompetitionKind,
  type DisplayTrack,
  type FieldKind,
  type GrantKind,
  type HackathonKind,
  type InternshipIndustry,
  type InternshipScope,
  type JobKind,
  type JobScope,
  type ResolvedDeal,
  type ScholarshipScope,
  type Web3Kind,
} from "@/lib/classify";
import { fetchLiveFeed } from "@/lib/feed";
import {
  ALL_INTEREST_IDS,
  loadInterests,
  matchesSubChoices,
  saveInterests,
  type SubChoices,
} from "@/lib/preferences";
import { getBrowserSupabase } from "@/lib/supabase/client";
import {
  clearLocalProfile,
  deleteProfile,
  isThinProfile,
  loadProfile,
  matchedForProfile,
  resolveForYouMode,
  saveProfile,
  type UserProfile,
} from "@/lib/profile";
import AuthPanel from "@/components/AuthPanel";
import Chatbot from "@/components/Chatbot";
import InterestPicker from "@/components/InterestPicker";
import ProfilePanel from "@/components/ProfilePanel";
import StatsBar from "@/components/StatsBar";
import FilterBar, { EMPTY_FILTERS, type Filters } from "@/components/FilterBar";
import DealCard from "@/components/DealCard";
import FeedbackPanel, {
  type FeedbackPrefill,
} from "@/components/FeedbackSection";
import Pagination from "@/components/Pagination";

// The 3D globe renders only in the browser, after the page loads.
const Hero3D = dynamic(() => import("@/components/Hero3D"), { ssr: false });

type Tab = "all" | DisplayTrack | "expiring" | "archive";
type GrantFilter = "all" | GrantKind;
type HackathonFilter = "all" | HackathonKind;
type CompetitionFilter = "all" | CompetitionKind;
type FieldFilter = "all" | FieldKind;
type Web3Filter = "all" | Web3Kind;

// Tab order (Kenneth, 29 Dec 2026): the existing order stands,
// Jobs stays after Competitions, and AI Tools moves to sit
// immediately after Jobs: Competitions, Jobs, AI Tools.
const TABS: { id: Tab; label: string; icon: typeof LayoutGrid }[] = [
  { id: "all", label: "All", icon: LayoutGrid },
  { id: "scholarships", label: "Scholarships", icon: GraduationCap },
  { id: "fellowships", label: "Fellowships", icon: Award },
  { id: "grants", label: "Grants", icon: HandCoins },
  { id: "internships", label: "Internships", icon: Globe },
  { id: "hackathons", label: "Hackathons", icon: Trophy },
  { id: "competitions", label: "Competitions", icon: Medal },
  { id: "jobs", label: "Jobs", icon: Briefcase },
  { id: "ai-tools", label: "AI Tools", icon: Bot },
  { id: "cloud", label: "Cloud", icon: Cloud },
  { id: "software", label: "Software", icon: AppWindow },
  { id: "banking", label: "Banking", icon: Banknote },
  { id: "crypto", label: "Crypto & Web3", icon: Coins },
  { id: "expiring", label: "Expiring soon", icon: CalendarClock },
  { id: "archive", label: "Archive", icon: Archive },
];

/**
 * Sections on the All tab: Scholarships leads the page (Kenneth,
 * 29 Dec 2026), then the remaining categories in tab order.
 */
const ALL_SECTION_ORDER: DisplayTrack[] = [
  "scholarships",
  "fellowships",
  "grants",
  "internships",
  "hackathons",
  "competitions",
  "jobs",
  "ai-tools",
  "cloud",
  "software",
  "banking",
  "crypto",
];
const ALL_SECTION_CARDS = 6;

/** Subsection pills for one tab. Labels come from classify.ts, so the
 * filter names and the card badges can never drift apart. */
const GRANT_FILTERS: { id: GrantFilter; label: string }[] = [
  { id: "all", label: "All Grants" },
  ...(Object.keys(GRANT_KIND_LABELS) as GrantKind[]).map((kind) => ({
    id: kind as GrantFilter,
    label: GRANT_KIND_LABELS[kind],
  })),
];

const HACKATHON_FILTERS: { id: HackathonFilter; label: string }[] = [
  { id: "all", label: "All Hackathons" },
  ...(Object.keys(HACKATHON_KIND_LABELS) as HackathonKind[]).map((kind) => ({
    id: kind as HackathonFilter,
    label: HACKATHON_KIND_LABELS[kind],
  })),
];

const FIELD_FILTERS: { id: FieldFilter; label: string }[] = [
  { id: "all", label: "All fields" },
  ...(Object.keys(FIELD_LABELS) as FieldKind[])
    .filter((kind) => kind !== "all-fields")
    .map((kind) => ({
      id: kind as FieldFilter,
      label: FIELD_LABELS[kind],
    })),
  { id: "all-fields", label: "Open to all fields" },
];

const WEB3_FILTERS: { id: Web3Filter; label: string }[] = [
  { id: "all", label: "All Crypto & Web3" },
  ...(Object.keys(WEB3_KIND_LABELS) as Web3Kind[]).map((kind) => ({
    id: kind as Web3Filter,
    label: WEB3_KIND_LABELS[kind],
  })),
];

const COMPETITION_FILTERS: { id: CompetitionFilter; label: string }[] = [
  { id: "all", label: "All Competitions" },
  ...(Object.keys(COMPETITION_KIND_LABELS) as CompetitionKind[]).map(
    (kind) => ({
      id: kind as CompetitionFilter,
      label: COMPETITION_KIND_LABELS[kind],
    }),
  ),
];

/** Subsection pills for one tab (grants, hackathons, competitions).
 * Only kinds with at least one live deal are shown, so an empty kind
 * never appears as a dead pill. */
function SubFilters<T extends string>({
  filters,
  counts,
  active,
  onSelect,
  label,
}: {
  filters: { id: T; label: string }[];
  counts: Record<T, number>;
  active: T;
  onSelect: (id: T) => void;
  label: string;
}) {
  return (
    <div
      className="mt-2 flex flex-wrap gap-2"
      role="group"
      aria-label={label}
    >
      {filters
        .filter((f) => (counts[f.id] ?? 0) > 0)
        .map(({ id, label: filterLabel }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelect(id)}
              className={
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium " +
                (isActive
                  ? "border-green-800 bg-green-800 text-white"
                  : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
              }
            >
              {filterLabel}
              <span className="text-[11px] opacity-70">{counts[id]}</span>
            </button>
          );
        })}
    </div>
  );
}

const HOW_IT_WORKS: { title: string; text: string }[] = [
  {
    title: "1. Sourced",
    text: "Free opportunities open to Nigerians, from official sources.",
  },
  {
    title: "2. Checked",
    text: "Source verified means checked on the official page. Not yet verified means still being checked. Card-required trials say so.",
  },
  {
    title: "3. Updated",
    text: "Updated every 24 hours. Save listings to your archive.",
  },
];

// Proper pagination (Kenneth, 29 Dec 2026): this many cards per
// page, with Previous / Next and numbered page controls, instead
// of loading everything as the user scrolls.
const PAGE_SIZE = 24;

export default function Home() {
  const [tab, setTab] = useState<Tab>("all");
  const [grantFilter, setGrantFilter] = useState<GrantFilter>("all");
  const [hackathonFilter, setHackathonFilter] =
    useState<HackathonFilter>("all");
  const [competitionFilter, setCompetitionFilter] =
    useState<CompetitionFilter>("all");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [lastSync, setLastSync] = useState("");
  // Personal dashboard: null = the signed-in user has never chosen
  // interests yet (show onboarding). An empty list is a real choice:
  // show the empty state, not onboarding again.
  const [interests, setInterests] = useState<DisplayTrack[] | null>(null);
  // Sub-choices inside selected tabs (field, kind, location...).
  // Empty for a tab means everything in that tab.
  const [subChoices, setSubChoices] = useState<SubChoices>({});
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [justSignedUp, setJustSignedUp] = useState(false);
  // Starting point shown in the onboarding picker: new accounts
  // start empty and choose for themselves; existing users start
  // with every category selected, so their dashboard is unchanged
  // until they unselect something.
  const [onboardingInitial, setOnboardingInitial] = useState<DisplayTrack[]>(
    [],
  );
  // Internships tab: Nigerian vs International, then industry
  // inside the Nigerian view.
  const [internshipScope, setInternshipScope] =
    useState<"all" | InternshipScope>("all");
  const [internshipIndustry, setInternshipIndustry] =
    useState<"all" | InternshipIndustry>("all");
  // Jobs tab: Remote vs Nigeria vs International. Scholarships tab:
  // Nigeria vs International. Both follow the Internships pattern:
  // the Nigeria subsection stays hidden until it has items.
  const [jobScope, setJobScope] = useState<"all" | JobScope>("all");
  // Jobs tab: direct employer roles, AI training platforms and
  // marketplace gigs. Direct roles always sort first; this filter
  // separates the three sections fully.
  const [jobKind, setJobKind] = useState<"all" | JobKind>("all");
  const [scholarshipScope, setScholarshipScope] =
    useState<"all" | ScholarshipScope>("all");
  // Field sub-headings inside Jobs, Scholarships, Internships and
  // Fellowships, and Crypto & Web3 sub-filters (Kenneth, 29 Dec 2026).
  const [fieldFilter, setFieldFilter] = useState<FieldFilter>("all");
  const [web3Filter, setWeb3Filter] = useState<Web3Filter>("all");
  // Deals start as the baked-in snapshot; this deployment's GitHub feed
  // replaces them in place when it loads (production: main branch,
  // preview: the previewed commit, see lib/feed.ts). Any feed failure,
  // or a deployment with no feed to fetch, keeps the snapshot.
  const [deals, setDeals] = useState<Deal[]>(ALL_DEALS);
  // Pagination: current page of the filtered list. Resets to page 1
  // whenever the tab, search or filters change, and is mirrored in
  // the URL (?page=N) so a page can be shared or refreshed.
  const [page, setPage] = useState(1);
  // Jobs tab only: the AI training subsection paginates on its own,
  // below the direct employer roles section.
  const [aiPage, setAiPage] = useState(1);
  const [marketplacePage, setMarketplacePage] = useState(1);
  const opportunitiesRef = useRef<HTMLElement | null>(null);
  const aiTrainingRef = useRef<HTMLElement | null>(null);
  const marketplaceRef = useRef<HTMLElement | null>(null);
  // "checking" until the live fetch settles, so the first render (and
  // search engines) never show "Offline snapshot" while the feed is fine.
  const [feedSource, setFeedSource] = useState<"live" | "snapshot" | "checking">(
    "checking",
  );

  // Saved opportunities (the Archive): kept in localStorage on this
  // device only, so they survive reloads. No account, no server.
  const [savedIds, setSavedIds] = useState<number[]>([]);
  const [savedLoaded, setSavedLoaded] = useState(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("alpha-scout-saved");
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setSavedIds(
            parsed.filter((n): n is number => typeof n === "number"),
          );
        }
      }
    } catch {
      // Corrupt storage: start with an empty archive.
    }
    setSavedLoaded(true);
  }, []);
  useEffect(() => {
    if (!savedLoaded) return;
    try {
      window.localStorage.setItem(
        "alpha-scout-saved",
        JSON.stringify(savedIds),
      );
    } catch {
      // Storage full or unavailable: keep the in-memory list.
    }
  }, [savedIds, savedLoaded]);

  // Snapshots of saved deals: the feed is the only copy of a deal's
  // details, and expired deals are deleted from the feed, so a saved
  // deal's snapshot is taken when it is saved. That is what keeps an
  // expired saved deal visible in the Archive after it leaves the
  // board; unsaved deals are simply gone. Snapshots are kept in
  // localStorage on this device and mirrored to the cloud archive
  // (saved_items.snapshot) when signed in, so they follow the user.
  const [savedSnapshots, setSavedSnapshots] = useState<
    Record<number, ResolvedDeal>
  >({});
  const [snapshotsLoaded, setSnapshotsLoaded] = useState(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("alpha-scout-snapshots");
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const snaps: Record<number, ResolvedDeal> = {};
          for (const [k, v] of Object.entries(
            parsed as Record<string, unknown>,
          )) {
            const id = Number(k);
            if (Number.isFinite(id) && v && typeof v === "object") {
              snaps[id] = v as ResolvedDeal;
            }
          }
          setSavedSnapshots(snaps);
        }
      }
    } catch {
      // Corrupt storage: start with no snapshots.
    }
    setSnapshotsLoaded(true);
  }, []);
  useEffect(() => {
    if (!snapshotsLoaded) return;
    try {
      window.localStorage.setItem(
        "alpha-scout-snapshots",
        JSON.stringify(savedSnapshots),
      );
    } catch {
      // Storage full or unavailable: keep the in-memory map.
    }
  }, [savedSnapshots, snapshotsLoaded]);

  const toggleSave = (deal: ResolvedDeal) => {
    const id = deal.id;
    const removing = savedIds.includes(id);
    setSavedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
    // Keep (or drop) this deal's snapshot, so an expired saved deal
    // stays in the Archive after it leaves the feed.
    setSavedSnapshots((prev) => {
      if (removing) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: deal };
    });
    // Signed in: mirror the change to the cloud archive as well.
    const supabase = getBrowserSupabase();
    if (supabase && userId) {
      if (removing) {
        void supabase
          .from("saved_items")
          .delete()
          .eq("user_id", userId)
          .eq("deal_id", String(id));
      } else {
        void supabase
          .from("saved_items")
          .upsert(
            { user_id: userId, deal_id: String(id), snapshot: deal },
            { onConflict: "user_id,deal_id" },
          );
      }
    }
  };

  // Account: email + password sign up with an email code, and
  // sign in. Signed-in users get their archive synced and the chatbot.
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  // Returning from a password reset email: open the auth panel
  // straight into set-a-new-password, or the expired-link notice.
  const [authReset, setAuthReset] = useState<"none" | "set" | "expired">(
    "none",
  );
  useEffect(() => {
    const marker = new URLSearchParams(window.location.search).get(
      "reset-password",
    );
    if (marker === "1" || marker === "expired") {
      setAuthReset(marker === "1" ? "set" : "expired");
      setAuthOpen(true);
      const url = new URL(window.location.href);
      url.searchParams.delete("reset-password");
      window.history.replaceState(null, "", url);
    }
  }, []);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackPrefill, setFeedbackPrefill] =
    useState<FeedbackPrefill | null>(null);
  const openFeedback = (prefill: FeedbackPrefill | null = null) => {
    setFeedbackPrefill(prefill);
    setFeedbackOpen(true);
  };
  // My Profile (Kenneth, 29 Dec 2026): optional questionnaire,
  // separate from Edit your choices, powering the For You ranking.
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  // For You is a standalone mode, not a tab (Kenneth, 29 Dec 2026):
  // a switch outside the tab row that turns the whole catalogue
  // into the profile-matched version, same tabs, matched counts.
  const [forYouRequested, setForYouRequested] = useState(false);
  const [forYouPrompt, setForYouPrompt] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  // Auth starts unresolved. Signed-in-only UI such as Ask Scout
  // waits for the first auth state event, so a stale stored session
  // that then fails refresh cannot flash the pill at a signed-out
  // visitor before disappearing.
  const [authResolved, setAuthResolved] = useState(false);
  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setAuthResolved(true);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user ?? null;
      setUserEmail(u?.email ?? null);
      setUserId(u?.id ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          setAuthReset("set");
          setAuthOpen(true);
        }
        const u = session?.user ?? null;
        setUserEmail(u?.email ?? null);
        setUserId(u?.id ?? null);
        setAuthResolved(true);
        if (!u) setCloudReady(false);
      },
    );
    return () => sub.subscription.unsubscribe();
  }, []);

  // Load the profile for the signed-in account, or the guest copy
  // on this device. Runs again on sign-in and sign-out.
  useEffect(() => {
    let cancelled = false;
    setProfileLoaded(false);
    loadProfile(getBrowserSupabase(), userId).then((loaded) => {
      if (!cancelled) {
        setProfile(loaded);
        setProfileLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // For You mode choice persists per account on this device.
  // Default off, so a new user's first impression is the full
  // catalogue. Signed out, the mode never shows.
  useEffect(() => {
    if (!userId) {
      setForYouRequested(false);
      return;
    }
    try {
      setForYouRequested(
        window.localStorage.getItem(`alpha-scout-for-you-mode:${userId}`) ===
          "1",
      );
    } catch {
      setForYouRequested(false);
    }
  }, [userId]);

  const persistForYouMode = (on: boolean) => {
    if (!userId) return;
    try {
      window.localStorage.setItem(
        `alpha-scout-for-you-mode:${userId}`,
        on ? "1" : "0",
      );
    } catch {
      // Storage unavailable: the mode still works for this visit.
    }
  };

  const setForYouMode = (on: boolean) => {
    setForYouRequested(on);
    persistForYouMode(on);
    if (on) setForYouPrompt(false);
  };

  const handleSaveProfile = (next: UserProfile) => {
    setProfile(next);
    setProfileOpen(false);
    void saveProfile(getBrowserSupabase(), userId, next);
    if (!isThinProfile(next)) {
      // Saving a usable profile turns For You mode on and shows
      // the matched tabs, starting from All.
      setForYouMode(true);
      setTab("all");
    } else {
      setForYouMode(false);
      setForYouPrompt(true);
    }
  };

  const handleDeleteProfile = () => {
    setProfile(null);
    setProfileOpen(false);
    setForYouMode(false);
    setForYouPrompt(false);
    void deleteProfile(getBrowserSupabase(), userId).then((result) => {
      if (!result.deletedFromAccount) {
        window.alert(
          "Your profile was removed from this device, but the account copy could not be deleted. Sign in and delete it again, or message us through Give feedback.",
        );
      }
    });
  };

  // Personal dashboard interests: load once the account is known.
  // Signed out: nothing to load. A brand-new account has no row
  // yet, so onboarding shows. Existing users see onboarding once,
  // with all categories pre-selected, so their dashboard is
  // unchanged until they unselect something.
  useEffect(() => {
    if (!userId) {
      setInterests(null);
      setPrefsLoaded(false);
      return;
    }
    let cancelled = false;
    setPrefsLoaded(false);
    loadInterests(getBrowserSupabase(), userId).then((loaded) => {
      if (cancelled) return;
      setInterests(loaded ? loaded.interests : null);
      setSubChoices(loaded ? loaded.subChoices : {});
      if (loaded === null) {
        let isNewAccount = justSignedUp;
        try {
          if (
            window.localStorage.getItem("alpha-scout-just-signed-up") ===
            "1"
          ) {
            isNewAccount = true;
            window.localStorage.removeItem("alpha-scout-just-signed-up");
          }
        } catch {
          // Ignore: fall back to the justSignedUp state.
        }
        setOnboardingInitial(
          isNewAccount ? [] : [...ALL_INTEREST_IDS],
        );
      }
      setPrefsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const handleSaveInterests = (
    selected: DisplayTrack[],
    selectedSubChoices: SubChoices = {},
  ) => {
    setInterests(selected);
    setSubChoices(selectedSubChoices);
    setPickerOpen(false);
    setJustSignedUp(false);
    // Do not leave the user on a tab they just unselected.
    if (
      tab !== "all" &&
      tab !== "expiring" &&
      tab !== "archive" &&
      !selected.includes(tab as DisplayTrack)
    ) {
      setTab("all");
    }
    if (userId) {
      void saveInterests(
        getBrowserSupabase(),
        userId,
        selected,
        selectedSubChoices,
      );
    }
  };

  // On sign-in, merge the cloud archive with this device's saved list:
  // anything saved here that is not in the cloud gets uploaded.
  useEffect(() => {
    if (!userEmail || !userId || !savedLoaded || cloudReady) return;
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("saved_items")
        .select("deal_id, snapshot");
      if (cancelled) return;
      if (error) {
        // Cloud read failed: keep the local list only.
        setCloudReady(true);
        return;
      }
      const cloudIds = (data ?? [])
        .map((r) => Number(r.deal_id))
        .filter((n) => Number.isFinite(n));
      const cloudHasSnap = new Set(
        (data ?? [])
          .filter((r) => r.snapshot && typeof r.snapshot === "object")
          .map((r) => Number(r.deal_id))
          .filter((n) => Number.isFinite(n)),
      );
      const merged = Array.from(new Set([...savedIds, ...cloudIds]));
      // Snapshots: the cloud's copy first, then this device's, then
      // the live feed (freshest) for anything still listed. This also
      // backfills snapshots for deals saved before snapshots existed.
      const snaps: Record<number, ResolvedDeal> = {};
      (data ?? []).forEach((r) => {
        const id = Number(r.deal_id);
        if (Number.isFinite(id) && r.snapshot && typeof r.snapshot === "object") {
          snaps[id] = r.snapshot as ResolvedDeal;
        }
      });
      Object.entries(savedSnapshots).forEach(([k, d]) => {
        snaps[Number(k)] = d;
      });
      prepared.forEach((d) => {
        if (merged.includes(d.id)) snaps[d.id] = d;
      });
      setSavedSnapshots(snaps);
      // Upload anything the cloud is missing: ids it never saw, and
      // rows saved before snapshots existed.
      const missing = merged.filter(
        (id) => !cloudIds.includes(id) || !cloudHasSnap.has(id),
      );
      if (missing.length > 0) {
        await supabase.from("saved_items").upsert(
          missing.map((id) => ({
            user_id: userId,
            deal_id: String(id),
            snapshot: snaps[id] ?? null,
          })),
          { onConflict: "user_id,deal_id" },
        );
      }
      if (!cancelled) {
        setSavedIds(merged);
        setCloudReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per sign-in; savedIds is the local list at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail, userId, savedLoaded, cloudReady]);

  const formatSync = (d: Date) =>
    d.toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  useEffect(() => {
    let cancelled = false;
    fetchLiveFeed().then((feed) => {
      if (cancelled) return;
      if (!feed) {
        setFeedSource("snapshot");
        return;
      }
      setDeals(feed.deals);
      setFeedSource("live");
      setLastSync(formatSync(new Date(feed.generatedAt)));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // One load path for both sources: dedupe, then re-classify into the
  // display tracks (Grants, Hackathons, Crypto last). Each opportunity
  // appears exactly once, in exactly one tab.
  const prepared: ResolvedDeal[] = useMemo(() => prepareDeals(deals), [deals]);

  const activeDeals = useMemo(() => prepared.filter(isActive), [prepared]);
  // Personal dashboard: every number on the page (total, closing
  // soon, verified, tab counts) counts only the categories the
  // signed-in user selected. Signed out, there is no selection, so
  // the general list is shown in full. Signed in but not yet
  // chosen, onboarding shows instead, so this is empty.
  const signedIn = userEmail !== null;
  const filteredActive = useMemo(
    () =>
      !signedIn
        ? activeDeals
        : interests === null
          ? []
          : activeDeals.filter(
              (d) =>
                interests.includes(d.track) &&
                matchesSubChoices(d, subChoices),
            ),
    [activeDeals, interests, subChoices, signedIn],
  );
  // For You mode: Edit your choices applies first (categories and
  // sub-options the user picked), then profile matching filters
  // and ranks within that pool. Every tab, count and section in
  // the mode draws from the matched pool. Search in the mode
  // searches matches, with a Search everything path that turns
  // the mode off, so nobody is trapped.
  const profileThin = isThinProfile(profile);
  const forYouModeState = resolveForYouMode({
    signedIn,
    profile,
    requested: forYouRequested,
  });
  const forYouActive = forYouModeState === "on";
  const matchedMatches = useMemo(
    () =>
      forYouActive && profile
        ? matchedForProfile(filteredActive, profile)
        : [],
    [forYouActive, filteredActive, profile],
  );
  const matchedDeals = useMemo(
    () => matchedMatches.map((m) => m.deal),
    [matchedMatches],
  );
  const displayActive = forYouActive ? matchedDeals : filteredActive;
  const matchById = useMemo(
    () => new Map(matchedMatches.map((m) => [m.deal.id, m])),
    [matchedMatches],
  );
  // The Archive is the user's saved list, not expired deals. Expired
  // deals simply leave the active list; saved ones stay here even after
  // their closing date passes.
  const savedDeals = useMemo(
    () => prepared.filter((d) => savedIds.includes(d.id)),
    [prepared, savedIds],
  );
  // Saved deals that have left the feed (their deadline passed and
  // they were deleted from the board) live on in the Archive from
  // their snapshots. Unsaved deals are gone entirely, and deleted
  // deals count nowhere in the active numbers: they are not in
  // `prepared`, so activeDeals and every tab count exclude them.
  const archivedDeals = useMemo(() => {
    const inFeed = new Set(prepared.map((d) => d.id));
    return savedIds
      .filter((id) => !inFeed.has(id))
      .map((id) => savedSnapshots[id])
      .filter((d): d is ResolvedDeal => !!d)
      .sort((a, b) => ((a.expiresOn ?? "") < (b.expiresOn ?? "") ? 1 : -1));
  }, [prepared, savedIds, savedSnapshots]);
  // The archived section only shows on the Archive tab, and honours
  // the search text like the main list.
  const archivedVisible = useMemo(() => {
    if (tab !== "archive") return [];
    const q = search.trim().toLowerCase();
    if (!q) return archivedDeals;
    return archivedDeals.filter((d) =>
      [d.title, d.eligibility, d.requirements, d.estimatedValue, d.riskNote, d.funder]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [tab, search, archivedDeals]);
  const expiringCount = useMemo(
    () => displayActive.filter(isExpiringSoon).length,
    [displayActive],
  );
  const verifiedCount = useMemo(
    () => displayActive.filter((d) => d.verification === "verified").length,
    [displayActive],
  );

  const counts = useMemo(() => {
    const map = new Map<Tab, number>();
    map.set("all", displayActive.length);
    map.set("expiring", expiringCount);
    map.set("archive", savedDeals.length + archivedDeals.length);
    (Object.keys(DISPLAY_LABELS) as DisplayTrack[]).forEach((t) => {
      map.set(t, displayActive.filter((d) => d.track === t).length);
    });
    return map;
  }, [displayActive, savedDeals, archivedDeals, expiringCount]);

  // Tabs the user actually sees. Signed out: every category.
  // Signed in: only their selected categories, plus All, Expiring
  // soon and Archive. For You is not a tab; it is the mode switch
  // above this row, signed-in only. In both cases a tab with no
  // deals in it is not shown at all until something is added
  // there, so in For You mode a tab with no matches disappears
  // until the mode is turned off.
  const visibleTabs = useMemo(
    () =>
      TABS.filter((t) => {
        if ((counts.get(t.id) ?? 0) === 0) return false;
        if (
          t.id === "all" ||
          t.id === "expiring" ||
          t.id === "archive"
        )
          return true;
        if (!signedIn) return true;
        return interests !== null && interests.includes(t.id as DisplayTrack);
      }),
    [interests, counts, signedIn],
  );

  // If the tab the user is on disappears (its last deal expired,
  // or the last saved deal was removed), move them to All instead
  // of leaving them on a hidden tab.
  useEffect(() => {
    if (!visibleTabs.some((t) => t.id === tab)) setTab("all");
  }, [visibleTabs, tab]);

  const internshipCounts = useMemo(() => {
    const list = displayActive.filter((d) => d.track === "internships");
    const countScope = (scope: InternshipScope) =>
      list.filter((d) => d.internshipScope === scope).length;
    const countIndustry = (
      scope: InternshipScope,
      industry: InternshipIndustry,
    ) =>
      list.filter(
        (d) =>
          d.internshipScope === scope &&
          d.internshipIndustry === industry,
      ).length;
    // Industry counts for one scope, for the sub-filters under it.
    const industries = (
      scope: InternshipScope,
    ): Record<InternshipIndustry, number> => ({
      "oil-gas": countIndustry(scope, "oil-gas"),
      engineering: countIndustry(scope, "engineering"),
      "ai-tech": countIndustry(scope, "ai-tech"),
      "banking-finance": countIndustry(scope, "banking-finance"),
      other: countIndustry(scope, "other"),
    });
    return {
      all: list.length,
      nigerian: countScope("nigerian"),
      international: countScope("international"),
      industries,
    };
  }, [displayActive]);

  const jobCounts = useMemo(() => {
    const list = displayActive.filter((d) => d.track === "jobs");
    const countScope = (scope: JobScope) =>
      list.filter((d) => d.jobScope === scope).length;
    const countKind = (kind: JobKind) =>
      list.filter((d) => d.jobKind === kind).length;
    return {
      all: list.length,
      remote: countScope("remote"),
      nigerian: countScope("nigerian"),
      international: countScope("international"),
      direct: countKind("direct"),
      aiTraining: countKind("ai-training"),
      marketplace: countKind("marketplace"),
    };
  }, [displayActive]);

  const scholarshipCounts = useMemo(() => {
    const list = displayActive.filter((d) => d.track === "scholarships");
    const countScope = (scope: ScholarshipScope) =>
      list.filter((d) => d.scholarshipScope === scope).length;
    return {
      all: list.length,
      nigerian: countScope("nigerian"),
      international: countScope("international"),
    };
  }, [displayActive]);

  const grantCounts = useMemo(() => {
    const grants = displayActive.filter((d) => d.track === "grants");
    const count = (kind: GrantKind) =>
      grants.filter((d) => d.grantKind === kind).length;
    return {
      all: grants.length,
      climate: count("climate"),
      agriculture: count("agriculture"),
      education: count("education"),
      business: count("business"),
      ai: count("ai"),
      research: count("research"),
      development: count("development"),
      other: count("other"),
    };
  }, [displayActive]);

  const hackathonCounts = useMemo(() => {
    const hackathons = displayActive.filter((d) => d.track === "hackathons");
    const count = (kind: HackathonKind) =>
      hackathons.filter((d) => d.hackathonKind === kind).length;
    return {
      all: hackathons.length,
      web3: count("web3"),
      ai: count("ai"),
      robotics: count("robotics"),
      fintech: count("fintech"),
      software: count("software"),
      other: count("other"),
    };
  }, [displayActive]);

  const competitionCounts = useMemo(() => {
    const competitions = displayActive.filter(
      (d) => d.track === "competitions",
    );
    const count = (kind: CompetitionKind) =>
      competitions.filter((d) => d.competitionKind === kind).length;
    return {
      all: competitions.length,
      robotics: count("robotics"),
      ai: count("ai"),
      software: count("software"),
      research: count("research"),
      other: count("other"),
    };
  }, [displayActive]);

  const fieldCounts = useMemo(() => {
    const counts = { all: 0 } as Record<FieldFilter, number>;
    (Object.keys(FIELD_LABELS) as FieldKind[]).forEach((k) => {
      counts[k] = 0;
    });
    if (FIELD_TRACKS.includes(tab as DisplayTrack)) {
      for (const d of displayActive.filter((x) => x.track === tab)) {
        counts.all += 1;
        if (d.field) counts[d.field] += 1;
      }
    }
    return counts;
  }, [displayActive, tab]);

  const web3Counts = useMemo(() => {
    const counts = { all: 0 } as Record<Web3Filter, number>;
    (Object.keys(WEB3_KIND_LABELS) as Web3Kind[]).forEach((k) => {
      counts[k] = 0;
    });
    for (const d of displayActive.filter((x) => x.track === "crypto")) {
      counts.all += 1;
      if (d.web3Kind) counts[d.web3Kind] += 1;
    }
    return counts;
  }, [displayActive]);

  const visible = useMemo(() => {
    // Searching reaches everything, even categories and
    // sub-options the user did not select, so choices never trap
    // anyone. In For You mode search stays inside the matched
    // pool, and the Search everything button turns the mode off
    // to reach the full catalogue. Browsing respects the
    // dashboard selection and, in the mode, the profile match.
    const searching = search.trim() !== "";
    const pool = searching
      ? forYouActive
        ? matchedDeals
        : activeDeals
      : displayActive;
    let base =
      tab === "all"
        ? pool
        : tab === "expiring"
          ? pool.filter(isExpiringSoon)
          : tab === "archive"
            ? savedDeals
            : pool.filter((d) => d.track === tab);

    if (tab === "grants" && grantFilter !== "all") {
      base = base.filter((d) => d.grantKind === grantFilter);
    }
    if (tab === "hackathons" && hackathonFilter !== "all") {
      base = base.filter((d) => d.hackathonKind === hackathonFilter);
    }
    if (tab === "competitions" && competitionFilter !== "all") {
      base = base.filter((d) => d.competitionKind === competitionFilter);
    }
    if (tab === "internships") {
      if (internshipScope !== "all") {
        base = base.filter((d) => d.internshipScope === internshipScope);
      }
      // Industry filter applies to whichever scope is selected.
      if (internshipScope !== "all" && internshipIndustry !== "all") {
        base = base.filter(
          (d) => d.internshipIndustry === internshipIndustry,
        );
      }
    }
    if (tab === "jobs" && jobScope !== "all") {
      base = base.filter((d) => d.jobScope === jobScope);
    }
    // Jobs tab: jobKind does not filter here. Direct employer roles,
    // AI training platform listings and marketplace gigs render as
    // separate sections below, and jobKind only chooses which show.
    if (tab === "scholarships" && scholarshipScope !== "all") {
      base = base.filter((d) => d.scholarshipScope === scholarshipScope);
    }
    if (FIELD_TRACKS.includes(tab as DisplayTrack) && fieldFilter !== "all") {
      base = base.filter((d) => d.field === fieldFilter);
    }
    if (tab === "crypto" && web3Filter !== "all") {
      base = base.filter((d) => d.web3Kind === web3Filter);
    }

    const q = search.trim().toLowerCase();
    if (q) {
      base = base.filter((d) =>
        [d.title, d.eligibility, d.requirements, d.estimatedValue, d.riskNote, d.funder]
          .join(" ")
          .toLowerCase()
          .includes(q),
      );
    }
    if (filters.nigeria) base = base.filter(isOpenToNigeria);
    if (filters.worldwide) base = base.filter(isWorldwide);
    if (filters.freeNoCard) base = base.filter((d) => d.costType === "truly-free");
    if (filters.expiringSoon) base = base.filter(isExpiringSoon);
    if (filters.vettedOnly) base = base.filter((d) => d.verification === "verified");
    // Direct employer roles first, AI training platform listings
    // next, marketplace gigs last, on the Jobs tab and in the
    // general list alike. Everything else keeps its order.
    const rank = (d: ResolvedDeal) =>
      (tab === "all" || tab === "jobs") && d.track === "jobs"
        ? d.jobKind === "marketplace"
          ? 2
          : d.jobKind === "ai-training"
            ? 1
            : 0
        : 0;
    if (forYouActive) {
      // Best profile fit first in every tab. Direct employer roles
      // still lead platform and marketplace listings in Jobs and All.
      // Archive keeps every saved deal, matched ones ranked
      // first, so nothing the user saved is hidden by the mode.
      return [...base].sort((a, b) => {
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        return (
          (matchById.get(b.id)?.score ?? -1) -
          (matchById.get(a.id)?.score ?? -1)
        );
      });
    }
    return [...base].sort((a, b) => rank(a) - rank(b));
  }, [tab, grantFilter, hackathonFilter, competitionFilter, internshipScope, internshipIndustry, jobScope, jobKind, scholarshipScope, fieldFilter, web3Filter, search, filters, displayActive, matchedDeals, forYouActive, activeDeals, savedDeals, matchById]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rangeStart = visible.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(currentPage * PAGE_SIZE, visible.length);
  const shown = visible.slice(rangeStart === 0 ? 0 : rangeStart - 1, rangeEnd);

  // Jobs tab sections. Search, location pills and filters have
  // already applied to `visible`, so both sections honour them.
  const jobsDirect =
    tab === "jobs" ? visible.filter((d) => d.jobKind === "direct") : [];
  const jobsAiTraining =
    tab === "jobs"
      ? visible.filter((d) => d.jobKind === "ai-training")
      : [];
  const jobsMarketplace =
    tab === "jobs"
      ? visible.filter((d) => d.jobKind === "marketplace")
      : [];
  const showDirectSection =
    tab === "jobs" && (jobKind === "all" || jobKind === "direct");
  const showAiSection =
    tab === "jobs" && (jobKind === "all" || jobKind === "ai-training");
  const showMarketplaceSection =
    tab === "jobs" && (jobKind === "all" || jobKind === "marketplace");
  const jobsShownTotal =
    (showDirectSection ? jobsDirect.length : 0) +
    (showAiSection ? jobsAiTraining.length : 0) +
    (showMarketplaceSection ? jobsMarketplace.length : 0);
  const jobsSectionCount =
    (showDirectSection ? 1 : 0) +
    (showAiSection ? 1 : 0) +
    (showMarketplaceSection ? 1 : 0);
  const directPageCount = Math.max(
    1,
    Math.ceil(jobsDirect.length / PAGE_SIZE),
  );
  const directPage = Math.min(page, directPageCount);
  const directRangeStart =
    jobsDirect.length === 0 ? 0 : (directPage - 1) * PAGE_SIZE + 1;
  const directRangeEnd = Math.min(
    directPage * PAGE_SIZE,
    jobsDirect.length,
  );
  const shownDirect = jobsDirect.slice(
    directRangeStart === 0 ? 0 : directRangeStart - 1,
    directRangeEnd,
  );
  const aiPageCount = Math.max(
    1,
    Math.ceil(jobsAiTraining.length / PAGE_SIZE),
  );
  const aiCurrentPage = Math.min(aiPage, aiPageCount);
  const aiRangeStart =
    jobsAiTraining.length === 0 ? 0 : (aiCurrentPage - 1) * PAGE_SIZE + 1;
  const aiRangeEnd = Math.min(
    aiCurrentPage * PAGE_SIZE,
    jobsAiTraining.length,
  );
  const shownAiTraining = jobsAiTraining.slice(
    aiRangeStart === 0 ? 0 : aiRangeStart - 1,
    aiRangeEnd,
  );
  const marketplacePageCount = Math.max(
    1,
    Math.ceil(jobsMarketplace.length / PAGE_SIZE),
  );
  const marketplaceCurrentPage = Math.min(
    marketplacePage,
    marketplacePageCount,
  );
  const marketplaceRangeStart =
    jobsMarketplace.length === 0
      ? 0
      : (marketplaceCurrentPage - 1) * PAGE_SIZE + 1;
  const marketplaceRangeEnd = Math.min(
    marketplaceCurrentPage * PAGE_SIZE,
    jobsMarketplace.length,
  );
  const shownMarketplace = jobsMarketplace.slice(
    marketplaceRangeStart === 0 ? 0 : marketplaceRangeStart - 1,
    marketplaceRangeEnd,
  );

  // All tab as a sectioned landing (Kenneth, 29 Dec 2026): each
  // category its own headed section, Scholarships first, a small
  // set of cards closing soonest first, and a View all control into
  // that tab. Searching or filtering from All shows flat results.
  const filtersActive =
    filters.nigeria ||
    filters.worldwide ||
    filters.freeNoCard ||
    filters.expiringSoon ||
    filters.vettedOnly;
  const showAllSections =
    tab === "all" && search.trim() === "" && !filtersActive;
  const allSections = useMemo(() => {
    if (!showAllSections) return [];
    const byClosing = (a: ResolvedDeal, b: ResolvedDeal) => {
      const rank = (d: ResolvedDeal) =>
        d.track === "jobs" && d.jobKind === "marketplace"
          ? 2
          : d.track === "jobs" && d.jobKind === "ai-training"
            ? 1
            : 0;
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      const verified = (d: ResolvedDeal) =>
        d.verification === "verified" ? 0 : 1;
      const ax = a.expiresOn ?? "9999-12-31";
      const bx = b.expiresOn ?? "9999-12-31";
      if (ax !== bx) return ax < bx ? -1 : 1;
      return verified(a) - verified(b);
    };
    return ALL_SECTION_ORDER.map((track) => {
      const list = displayActive
        .filter((d) => d.track === track)
        .sort(
          forYouActive
            ? (a, b) => {
                const rank = (d: ResolvedDeal) =>
                  d.track === "jobs" && d.jobKind === "marketplace"
                    ? 2
                    : d.track === "jobs" && d.jobKind === "ai-training"
                      ? 1
                      : 0;
                if (rank(a) !== rank(b)) return rank(a) - rank(b);
                return (
                  (matchById.get(b.id)?.score ?? -1) -
                  (matchById.get(a.id)?.score ?? -1)
                );
              }
            : byClosing,
        );
      return { track, total: list.length, cards: list.slice(0, ALL_SECTION_CARDS) };
    }).filter((section) => section.total > 0);
  }, [showAllSections, displayActive, forYouActive, matchById]);

  // Back to page 1 whenever the view changes. The live feed loading
  // in also changes the list, which is fine: page 1 is the start.
  useEffect(() => {
    setPage(1);
    setAiPage(1);
    setMarketplacePage(1);
  }, [tab, grantFilter, hackathonFilter, competitionFilter, internshipScope, internshipIndustry, jobScope, jobKind, scholarshipScope, fieldFilter, web3Filter, search, filters, forYouActive]);

  // Read ?page=N once on load, then keep it in step without a reload.
  const pageFromUrlRead = useRef(false);
  useEffect(() => {
    if (pageFromUrlRead.current) return;
    pageFromUrlRead.current = true;
    const fromUrl = Number(new URLSearchParams(window.location.search).get("page"));
    if (Number.isInteger(fromUrl) && fromUrl > 1) setPage(fromUrl);
  }, []);
  useEffect(() => {
    if (!pageFromUrlRead.current) return;
    const url = new URL(window.location.href);
    if (currentPage > 1) url.searchParams.set("page", String(currentPage));
    else url.searchParams.delete("page");
    window.history.replaceState(null, "", url);
  }, [currentPage]);

  const goToPage = (next: number) => {
    setPage(Math.min(Math.max(1, next), pageCount));
    opportunitiesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const goToAiPage = (next: number) => {
    setAiPage(Math.min(Math.max(1, next), aiPageCount));
    aiTrainingRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const goToMarketplacePage = (next: number) => {
    setMarketplacePage(
      Math.min(Math.max(1, next), marketplacePageCount),
    );
    marketplaceRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const toggleFilter = (key: keyof Filters) =>
    setFilters((f) => ({ ...f, [key]: !f[key] }));

  const renderDealCard = (deal: ResolvedDeal) => (
    <DealCard
      key={deal.id}
      deal={deal}
      saved={savedIds.includes(deal.id)}
      onToggleSave={() => toggleSave(deal)}
      onReport={() =>
        openFeedback({
          category: "broken-link",
          dealId: deal.id,
          dealTitle: deal.title,
        })
      }
      matchReasons={
        forYouActive ? matchById.get(deal.id)?.reasons : undefined
      }
      matchNote={forYouActive ? (matchById.get(deal.id)?.note ?? null) : null}
    />
  );

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div
          className={
            "mx-auto flex w-full max-w-7xl flex-col gap-y-2 px-3 py-2.5 sm:gap-y-2.5 sm:px-4 sm:py-3" +
            (userEmail ? "" : " sm:flex-row sm:items-center sm:gap-x-3")
          }
        >
          <div
            className={
              "flex min-w-0 items-center justify-between gap-3" +
              (userEmail ? " w-full" : " w-full sm:w-auto")
            }
          >
            <a
              href="#top"
              aria-label="Alpha Scout and AI UniPod"
              className="flex h-12 shrink-0 items-center sm:h-14"
            >
              <span className="flex items-center gap-1.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center sm:h-8 sm:w-8"
                  aria-hidden="true"
                >
                  <Hero3D compact />
                </span>
                <span className="whitespace-nowrap text-[15px] font-semibold leading-none tracking-tight text-stone-900 sm:text-lg">
                  Alpha Scout
                </span>
              </span>
              <span
                aria-hidden="true"
                className="mx-1 translate-y-[1px] text-sm font-semibold leading-none text-green-700 sm:mx-1.5 sm:text-base"
              >
                ×
              </span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/ai-unipod-logo.png"
                alt="AI UniPod"
                width={88}
                height={20}
                className="h-4 w-[70px] -translate-y-[1px] object-contain sm:h-5 sm:w-[88px] sm:-translate-y-[1.5px]"
              />
            </a>
            {userEmail ? (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                title={userEmail}
                className="ml-auto hidden min-w-0 max-w-md truncate text-right text-xs font-medium text-stone-500 hover:text-stone-900 sm:block"
              >
                {userEmail}
              </button>
            ) : null}
          </div>
          <div
            className={
              "flex w-full min-w-0 flex-nowrap items-center justify-start gap-1.5 text-xs text-stone-500 sm:justify-end sm:gap-2" +
              (userEmail ? "" : " sm:ml-auto sm:w-auto")
            }
          >
            {signedIn ? (
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                aria-label="My Profile"
                className="min-h-9 whitespace-nowrap rounded-md border border-stone-300 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 sm:px-2.5 sm:text-xs"
              >
                <span className="sm:hidden">Profile</span>
                <span className="hidden sm:inline">My Profile</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => openFeedback()}
              aria-label="Give feedback"
              className="min-h-9 whitespace-nowrap rounded-md border border-green-800/40 bg-green-50 px-2 py-1.5 text-[11px] font-medium text-green-800 hover:border-green-800 sm:px-2.5 sm:text-xs"
            >
              <span className="sm:hidden">Feedback</span>
              <span className="hidden sm:inline">Give feedback</span>
            </button>
            {userEmail ? (
              <>
                {interests !== null ? (
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    aria-label="Edit my choices"
                    className="min-h-9 whitespace-nowrap rounded-md border border-stone-300 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 sm:px-2.5 sm:text-xs"
                  >
                    <span className="sm:hidden">Choices</span>
                    <span className="hidden sm:inline">Edit my choices</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={async () => {
                    const supabase = getBrowserSupabase();
                    clearLocalProfile(userId);
                    setProfile(null);
                    if (supabase) await supabase.auth.signOut();
                    setUserEmail(null);
                    setUserId(null);
                    setCloudReady(false);
                    setInterests(null);
                    setSubChoices({});
                    setPrefsLoaded(false);
                    setPickerOpen(false);
                    setProfileOpen(false);
                    setForYouRequested(false);
                    setForYouPrompt(false);
                    setProfileLoaded(false);
                  }}
                  className="ml-auto min-h-9 whitespace-nowrap rounded-md border border-stone-300 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-600 hover:border-stone-400 sm:px-2.5 sm:text-xs"
                >
                  Sign out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="ml-auto min-h-9 whitespace-nowrap rounded-md border border-stone-300 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:border-stone-400 sm:ml-0 sm:px-2.5 sm:text-xs"
              >
                Sign in
              </button>
            )}
            <span
              className={
                "inline-block h-2 w-2 rounded-full " +
                (feedSource === "live" ? "bg-green-700" : "bg-stone-400")
              }
            />
            <span className="hidden whitespace-nowrap sm:inline">
              {feedSource === "live"
                ? "Live feed"
                : feedSource === "checking"
                  ? "Checking feed"
                  : "Offline snapshot"}
            </span>
            {lastSync ? (
              <span className="hidden text-stone-400 sm:inline">
                · Updated {lastSync}
              </span>
            ) : null}
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto w-full max-w-7xl px-3 sm:px-4">
        {/* Hero */}
        <section className="flex flex-col py-5 sm:py-8 md:grid md:grid-cols-2 md:items-center md:gap-6 md:py-14">
          <div>
            <p className="text-[11px] font-medium text-green-800 sm:text-sm">
              Free opportunities, open to Nigerians
            </p>
            <h1 className="mt-2 text-[23px] font-semibold leading-snug tracking-tight text-stone-900 sm:mt-3 sm:text-4xl md:text-5xl">
              Free opportunities, checked against official sources.
            </h1>
            <p className="mt-2.5 max-w-lg text-[13px] leading-relaxed text-stone-600 sm:mt-4 sm:text-base">
              Scholarships, jobs, internships, grants and free tools, open to Nigerians, updated daily. Cards show if a listing is source verified.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 sm:mt-6 sm:gap-3">
              <a
                href="#opportunities"
                className="inline-flex items-center gap-2 rounded-md bg-green-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-900 sm:px-4 sm:py-2.5 sm:text-sm"
              >
                Browse opportunities
                <ArrowRight className="h-4 w-4" />
              </a>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-400 sm:px-4 sm:py-2.5 sm:text-sm"
              >
                How it works
              </a>
            </div>
            {signedIn && interests === null ? null : (
              <p className="mt-2.5 text-xs text-stone-500 sm:mt-4 sm:text-sm">
                {displayActive.length}{" "}
                {forYouActive
                  ? "matched opportunities for you"
                  : "active opportunities"}
                {signedIn && !forYouActive ? " in your categories" : ""} ·{" "}
                <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                  <Timer className="h-3.5 w-3.5" />
                  {expiringCount} closing soon
                </span>
              </p>
            )}
          </div>
          {/* Globe back below the hero text on mobile, centred
              (Kenneth reversed the top-right placement after
              seeing it, 29 Dec 2026). Desktop keeps its column. */}
          <div className="mx-auto mt-4 flex w-full justify-center md:mt-0 md:justify-self-stretch">
            <Hero3D className="h-44 w-44 sm:h-52 sm:w-52 md:h-80 md:w-full lg:h-96" />
          </div>
        </section>

        {/* The opportunities are public: anyone visiting sees the
            general list. Signing in only adds the personal
            dashboard: the category picker, filtered counts, the
            synced archive and the chatbot. */}
        {signedIn && !prefsLoaded ? (
          <p className="py-8 text-center text-sm text-stone-500">
            Loading your dashboard…
          </p>
        ) : signedIn && interests === null ? (
          <section className="pt-4">
            <InterestPicker
              initial={onboardingInitial}
              initialSubChoices={{}}
              heading="What are you interested in?"
              intro="Pick categories for your dashboard. Change anytime."
              saveLabel="Continue to my dashboard"
              onSave={handleSaveInterests}
            />
          </section>
        ) : (
          <>
            {/* Stats: totals count only the selected categories. */}
            <StatsBar
              activeCount={displayActive.length}
              activeLabel={forYouActive ? "Matched for you" : undefined}
              expiringCount={expiringCount}
              savedCount={savedDeals.length + archivedDeals.length}
              verifiedCount={verifiedCount}
              lastSync={lastSync}
              feedSource={feedSource}
            />

            {/* Opportunities */}
            <section
              id="opportunities"
              ref={opportunitiesRef}
              className="scroll-mt-20 pt-8"
            >
          {signedIn ? (
            <div
              className={
                "mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3 sm:p-4 " +
                (forYouActive
                  ? "border-green-800/40 bg-green-50"
                  : "border-stone-200 bg-white")
              }
            >
              <Sparkles
                className={
                  "h-5 w-5 shrink-0 " +
                  (forYouActive ? "text-green-800" : "text-stone-400")
                }
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 basis-48">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-stone-900">
                  For You
                  {forYouActive ? (
                    <span className="rounded-full bg-green-800 px-2 py-0.5 text-[11px] font-medium text-white">
                      On
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-stone-600">
                  {!profileLoaded
                    ? "Loading your profile."
                    : forYouActive
                      ? "Matched to your profile, best fit first. Off shows everything."
                      : profileThin
                        ? "Listings matched to your profile. Set up My Profile with at least two answers."
                        : "Listings matched to your profile, best fit first."}
                </p>
                {forYouPrompt && profileThin && profileLoaded ? (
                  <p className="mt-1 text-[13px] font-medium text-amber-800">
                    Add two answers and For You turns on.
                  </p>
                ) : null}
              </div>
              {profileLoaded && profileThin ? (
                <button
                  type="button"
                  onClick={() => {
                    setForYouPrompt(true);
                    setProfileOpen(true);
                  }}
                  className="shrink-0 rounded-md bg-green-800 px-3 py-2 text-[13px] font-medium text-white hover:bg-green-900"
                >
                  Set up My Profile
                </button>
              ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={forYouActive}
                  aria-label="For You mode"
                  disabled={!profileLoaded}
                  onClick={() => setForYouMode(!forYouActive)}
                  className="flex shrink-0 items-center gap-2 rounded-full border border-stone-300 bg-white py-1 pl-1 pr-2.5 text-[13px] font-medium text-stone-700 disabled:opacity-50"
                >
                  <span
                    aria-hidden="true"
                    className={
                      "relative h-6 w-11 rounded-full transition-colors " +
                      (forYouActive ? "bg-green-800" : "bg-stone-300")
                    }
                  >
                    <span
                      className={
                        "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " +
                        (forYouActive ? "left-[22px]" : "left-0.5")
                      }
                    />
                  </span>
                  {forYouActive ? "On" : "Off"}
                </button>
              )}
              {forYouActive ? (
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="shrink-0 text-[13px] font-medium text-green-800 hover:text-green-900"
                >
                  Edit profile
                </button>
              ) : null}
            </div>
          ) : null}
          <nav
            aria-label="Categories"
            className="-mx-3 flex gap-0.5 overflow-x-auto border-b border-stone-200 px-3 sm:mx-0 sm:flex-wrap sm:gap-1 sm:px-0"
          >
            {visibleTabs.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              const count = counts.get(id) ?? 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setTab(id);
                    if (id !== "grants") setGrantFilter("all");
                    if (id !== "hackathons") setHackathonFilter("all");
                    if (id !== "competitions") setCompetitionFilter("all");
                    if (id !== "internships") {
                      setInternshipScope("all");
                      setInternshipIndustry("all");
                    }
                    if (id !== "jobs") {
                      setJobScope("all");
                      setJobKind("all");
                    }
                    if (id !== "scholarships") setScholarshipScope("all");
                    setFieldFilter("all");
                    if (id !== "crypto") setWeb3Filter("all");
                  }}
                  aria-pressed={active}
                  className={
                    "flex shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-2 py-2 text-[13px] sm:gap-1.5 sm:px-3 sm:py-2.5 sm:text-sm " +
                    (active
                      ? "border-green-800 font-semibold text-stone-900"
                      : "border-transparent font-normal text-stone-500 hover:text-stone-800")
                  }
                >
                  <Icon className="h-4 w-4" />
                  {label}
                  <span className="text-xs text-stone-400">{count}</span>
                </button>
              );
            })}
          </nav>

          {tab === "grants" ? (
            <div className="mt-4">
              <SubFilters
                filters={GRANT_FILTERS}
                counts={grantCounts}
                active={grantFilter}
                onSelect={setGrantFilter}
                label="Grant types"
              />
            </div>
          ) : null}

          {tab === "hackathons" ? (
            <div className="mt-4">
              <SubFilters
                filters={HACKATHON_FILTERS}
                counts={hackathonCounts}
                active={hackathonFilter}
                onSelect={setHackathonFilter}
                label="Hackathon types"
              />
            </div>
          ) : null}

          {tab === "competitions" ? (
            <div className="mt-4">
              <SubFilters
                filters={COMPETITION_FILTERS}
                counts={competitionCounts}
                active={competitionFilter}
                onSelect={setCompetitionFilter}
                label="Competition types"
              />
            </div>
          ) : null}

          {tab === "internships" && internshipCounts.all > 0 ? (
            <div className="mt-4">
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Internship location"
              >
                {(
                  [
                    { id: "all", label: "All Internships" },
                    { id: "nigerian", label: INTERNSHIP_SCOPE_LABELS.nigerian },
                    {
                      id: "international",
                      label: INTERNSHIP_SCOPE_LABELS.international,
                    },
                  ] as const
                )
                  // The Nigeria subsection stays hidden until it has items.
                  .filter(
                    ({ id }) =>
                      id !== "nigerian" || internshipCounts.nigerian > 0,
                  )
                  .map(({ id, label }) => {
                    const count =
                      id === "all"
                        ? internshipCounts.all
                        : internshipCounts[id];
                    const active = internshipScope === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setInternshipScope(id);
                          setInternshipIndustry("all");
                        }}
                        className={
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium " +
                          (active
                            ? "border-green-800 bg-green-800 text-white"
                            : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                        }
                      >
                        {label}
                        <span className="text-[11px] opacity-70">{count}</span>
                      </button>
                    );
                  })}
              </div>
              {internshipScope !== "all" ? (
                <div
                  className="mt-2 flex flex-wrap gap-2"
                  role="group"
                  aria-label="Internship industries"
                >
                  {(
                    [
                      { id: "all", label: "All Industries" },
                      ...(Object.keys(
                        INTERNSHIP_INDUSTRY_LABELS,
                      ) as InternshipIndustry[]).map((kind) => ({
                        id: kind as "all" | InternshipIndustry,
                        label: INTERNSHIP_INDUSTRY_LABELS[kind],
                      })),
                    ] as { id: "all" | InternshipIndustry; label: string }[]
                  )
                    .filter(
                      (f) =>
                        f.id === "all" ||
                        internshipCounts.industries(internshipScope)[f.id] >
                          0,
                    )
                    .map(({ id, label }) => {
                      const count =
                        id === "all"
                          ? internshipCounts[internshipScope]
                          : internshipCounts.industries(internshipScope)[id];
                      const active = internshipIndustry === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setInternshipIndustry(id)}
                          className={
                            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium " +
                            (active
                              ? "border-green-800 bg-green-800 text-white"
                              : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                          }
                        >
                          {label}
                          <span className="text-[11px] opacity-70">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === "jobs" && jobCounts.all > 0 ? (
            <div className="mt-4">
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Job type"
              >
                {(
                  [
                    { id: "all", label: "All sections", count: jobCounts.all },
                    {
                      id: "direct",
                      label: JOB_KIND_LABELS.direct + "s",
                      count: jobCounts.direct,
                    },
                    {
                      id: "ai-training",
                      label: JOB_KIND_LABELS["ai-training"] + "s",
                      count: jobCounts.aiTraining,
                    },
                    {
                      id: "marketplace",
                      label: JOB_KIND_LABELS.marketplace + "s",
                      count: jobCounts.marketplace,
                    },
                  ] as const
                ).map(({ id, label, count }) => {
                  const active = jobKind === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setJobKind(id)}
                      className={
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium " +
                        (active
                          ? "border-green-800 bg-green-800 text-white"
                          : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                      }
                    >
                      {label}
                      <span className="text-[11px] opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-stone-500">
                Jobs has separate sections. Direct employer roles come
                first. AI training platform listings sit below them:
                contract work training, annotating or evaluating AI
                models through a platform. Marketplace gigs come last:
                you set your own rate and find clients. Neither is a
                direct employer job.
              </p>
              <div
                className="mt-3 flex flex-wrap gap-2"
                role="group"
                aria-label="Job location"
              >
                {(
                  [
                    { id: "all", label: "All Jobs" },
                    { id: "remote", label: JOB_SCOPE_LABELS.remote },
                    { id: "nigerian", label: JOB_SCOPE_LABELS.nigerian },
                    {
                      id: "international",
                      label: JOB_SCOPE_LABELS.international,
                    },
                  ] as const
                )
                  // The Nigeria subsection stays hidden until it has items.
                  .filter(
                    ({ id }) =>
                      id !== "nigerian" || jobCounts.nigerian > 0,
                  )
                  .map(({ id, label }) => {
                    const count =
                      id === "all" ? jobCounts.all : jobCounts[id];
                    const active = jobScope === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setJobScope(id)}
                        className={
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium " +
                          (active
                            ? "border-green-800 bg-green-800 text-white"
                            : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                        }
                      >
                        {label}
                        <span className="text-[11px] opacity-70">{count}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : null}

          {tab === "scholarships" && scholarshipCounts.all > 0 ? (
            <div className="mt-4">
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Scholarship location"
              >
                {(
                  [
                    { id: "all", label: "All Scholarships" },
                    {
                      id: "nigerian",
                      label: SCHOLARSHIP_SCOPE_LABELS.nigerian,
                    },
                    {
                      id: "international",
                      label: SCHOLARSHIP_SCOPE_LABELS.international,
                    },
                  ] as const
                )
                  // The Nigeria subsection stays hidden until it has items.
                  .filter(
                    ({ id }) =>
                      id !== "nigerian" || scholarshipCounts.nigerian > 0,
                  )
                  .map(({ id, label }) => {
                    const count =
                      id === "all"
                        ? scholarshipCounts.all
                        : scholarshipCounts[id];
                    const active = scholarshipScope === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setScholarshipScope(id)}
                        className={
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium " +
                          (active
                            ? "border-green-800 bg-green-800 text-white"
                            : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                        }
                      >
                        {label}
                        <span className="text-[11px] opacity-70">{count}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : null}

          {FIELD_TRACKS.includes(tab as DisplayTrack) ? (
            <div className="mt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                By field
              </p>
              <SubFilters
                filters={FIELD_FILTERS}
                counts={fieldCounts}
                active={fieldFilter}
                onSelect={setFieldFilter}
                label="Fields"
              />
            </div>
          ) : null}

          {tab === "crypto" ? (
            <div className="mt-4">
              <SubFilters
                filters={WEB3_FILTERS}
                counts={web3Counts}
                active={web3Filter}
                onSelect={setWeb3Filter}
                label="Crypto and Web3 types"
              />
            </div>
          ) : null}

          <div className="mt-4">
            <FilterBar
              search={search}
              onSearchChange={setSearch}
              filters={filters}
              onToggle={toggleFilter}
              resultCount={tab === "jobs" ? jobsShownTotal : visible.length}
              rangeStart={rangeStart}
              rangeEnd={rangeEnd}
              summary={
                forYouActive && search.trim() !== ""
                  ? "Searching your matches only."
                  : showAllSections
                  ? `${displayActive.length} ${forYouActive ? "matched opportunities" : "active opportunities"} across ${allSections.length} categories, Scholarships first. Open a category tab, or search, to see everything in one list.`
                  : tab === "jobs"
                  ? `${jobsShownTotal} jobs in ${jobsSectionCount > 1 ? `${jobsSectionCount} sections` : "this section"}: ${[
                      showDirectSection
                        ? `${jobsDirect.length} direct employer roles`
                        : null,
                      showAiSection
                        ? `${jobsAiTraining.length} AI training platform listings`
                        : null,
                      showMarketplaceSection
                        ? `${jobsMarketplace.length} marketplace gigs`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}`
                  : forYouActive
                  ? "Matched to your profile, best fit first."
                  : undefined
              }
            />
            {forYouActive && search.trim() !== "" ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-stone-600">
                <span>Not finding it in your matches?</span>
                <button
                  type="button"
                  onClick={() => setForYouMode(false)}
                  className="font-medium text-green-800 hover:text-green-900"
                >
                  Search everything
                </button>
                
              </div>
            ) : null}
          </div>

          {tab === "archive" &&
          savedDeals.length === 0 &&
          archivedDeals.length === 0 ? (
            <div className="mt-4 rounded-lg border border-dashed border-stone-300 bg-white p-8 text-center">
              <Archive className="mx-auto h-8 w-8 text-stone-400" />
              <h2 className="mt-3 text-sm font-semibold text-stone-900">
                Archive is empty
              </h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
                Tap Save on any opportunity to keep it here for later.
              </p>
            </div>
          ) : visible.length === 0 && archivedVisible.length === 0 ? (
            <div className="mt-4 rounded-lg border border-dashed border-stone-300 bg-white p-8 text-center">
              {forYouActive ? (
                <>
                  <h2 className="text-sm font-semibold text-stone-900">
                    No matches in this view yet
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
                    Add profile answers, widen your choices, or turn For You off.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setProfileOpen(true)}
                      className="rounded-md bg-green-800 px-4 py-2 text-sm font-medium text-white hover:bg-green-900"
                    >
                      Edit My Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => setForYouMode(false)}
                      className="rounded-md border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:border-stone-400"
                    >
                      Turn off For You
                    </button>
                  </div>
                </>
              ) : interests !== null && interests.length === 0 ? (
                <>
                  <h2 className="text-sm font-semibold text-stone-900">
                    You have not selected any categories yet
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
                    Pick categories to fill your dashboard.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    className="mt-4 rounded-md bg-green-800 px-4 py-2 text-sm font-medium text-white hover:bg-green-900"
                  >
                    Choose categories
                  </button>
                </>
              ) : (
                <>
                  <h2 className="text-sm font-semibold text-stone-900">
                    No opportunities match this view
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
                    Clear a filter or try another search.
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              {showAllSections && allSections.length > 0 ? (
                <>
                  {allSections.map((section) => (
                    <section
                      key={section.track}
                      aria-label={DISPLAY_LABELS[section.track]}
                      className="mt-8 first:mt-4"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h2 className="text-base font-semibold tracking-tight text-stone-900 sm:text-lg">
                          {DISPLAY_LABELS[section.track]} · {section.total}
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            setTab(section.track);
                            setFieldFilter("all");
                            setWeb3Filter("all");
                            opportunitiesRef.current?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            });
                          }}
                          className="inline-flex items-center gap-1 text-sm font-medium text-green-800 hover:text-green-900"
                        >
                          View all {section.total}{" "}
                          {DISPLAY_LABELS[section.track].toLowerCase()}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mx-auto mt-4 grid w-full grid-cols-1 justify-items-stretch gap-3 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {section.cards.map((deal) => renderDealCard(deal))}
                      </div>
                    </section>
                  ))}
                </>
              ) : visible.length > 0 && tab === "jobs" ? (
                <>
                  {showDirectSection ? (
                    <section aria-label="Direct employer roles">
                      <h2 className="mt-6 text-base font-semibold tracking-tight text-stone-900">
                        Direct employer roles · {jobsDirect.length}
                      </h2>
                      <p className="mt-1 max-w-3xl text-sm text-stone-500">
                        Apply directly with the employer.
                      </p>
                      {jobsDirect.length > 0 ? (
                        <>
                          <div className="mx-auto mt-4 grid w-full grid-cols-1 justify-items-stretch gap-3 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {shownDirect.map((deal) => renderDealCard(deal))}
                          </div>
                          <Pagination
                            page={directPage}
                            pageCount={directPageCount}
                            total={jobsDirect.length}
                            rangeStart={directRangeStart}
                            rangeEnd={directRangeEnd}
                            onPageChange={goToPage}
                            noun="direct employer roles"
                            nounSingular="direct employer role"
                            ariaLabel="Direct employer role pages"
                          />
                        </>
                      ) : (
                        <p className="mt-4 rounded-lg border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-500">
                          No direct employer roles match this search or
                          these filters.
                        </p>
                      )}
                    </section>
                  ) : null}
                  {showAiSection ? (
                    <section
                      ref={aiTrainingRef}
                      aria-label="AI training platforms"
                      className="mt-10 scroll-mt-24 border-t border-stone-200 pt-6"
                    >
                      <h2 className="text-base font-semibold tracking-tight text-stone-900">
                        AI training platforms · {jobsAiTraining.length}
                      </h2>
                      <p className="mt-1 max-w-3xl text-sm text-stone-500">
                        Contract AI training work through platforms like Mercor, micro1 or Turing. Not direct employer jobs.
                      </p>
                      {jobsAiTraining.length > 0 ? (
                        <>
                          <div className="mx-auto mt-4 grid w-full grid-cols-1 justify-items-stretch gap-3 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {shownAiTraining.map((deal) => renderDealCard(deal))}
                          </div>
                          <Pagination
                            page={aiCurrentPage}
                            pageCount={aiPageCount}
                            total={jobsAiTraining.length}
                            rangeStart={aiRangeStart}
                            rangeEnd={aiRangeEnd}
                            onPageChange={goToAiPage}
                            noun="AI training platform listings"
                            nounSingular="AI training platform listing"
                            ariaLabel="AI training platform pages"
                          />
                        </>
                      ) : (
                        <p className="mt-4 rounded-lg border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-500">
                          No AI training platform listings match this search
                          or these filters.
                        </p>
                      )}
                    </section>
                  ) : null}
                  {showMarketplaceSection ? (
                    <section
                      ref={marketplaceRef}
                      aria-label="Marketplace gigs"
                      className="mt-10 scroll-mt-24 border-t border-stone-200 pt-6"
                    >
                      <h2 className="text-base font-semibold tracking-tight text-stone-900">
                        Marketplace gigs · {jobsMarketplace.length}
                      </h2>
                      <p className="mt-1 max-w-3xl text-sm text-stone-500">
                        You set your own rate and find clients on a
                        marketplace like Superprof. Not employer jobs, and
                        income is not guaranteed.
                      </p>
                      {jobsMarketplace.length > 0 ? (
                        <>
                          <div className="mx-auto mt-4 grid w-full grid-cols-1 justify-items-stretch gap-3 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {shownMarketplace.map((deal) =>
                              renderDealCard(deal),
                            )}
                          </div>
                          <Pagination
                            page={marketplaceCurrentPage}
                            pageCount={marketplacePageCount}
                            total={jobsMarketplace.length}
                            rangeStart={marketplaceRangeStart}
                            rangeEnd={marketplaceRangeEnd}
                            onPageChange={goToMarketplacePage}
                            noun="marketplace gigs"
                            nounSingular="marketplace gig"
                            ariaLabel="Marketplace gig pages"
                          />
                        </>
                      ) : (
                        <p className="mt-4 rounded-lg border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-500">
                          No marketplace gigs match this search or these
                          filters.
                        </p>
                      )}
                    </section>
                  ) : null}
                </>
              ) : visible.length > 0 ? (
                <>
                  <div className="mx-auto mt-4 grid w-full grid-cols-1 justify-items-stretch gap-3 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {shown.map((deal) => renderDealCard(deal))}
                  </div>
                  <Pagination
                    page={currentPage}
                    pageCount={pageCount}
                    total={visible.length}
                    rangeStart={rangeStart}
                    rangeEnd={rangeEnd}
                    onPageChange={goToPage}
                  />
                </>
              ) : null}
              {archivedVisible.length > 0 ? (
                <div className="mt-8">
                  <h2 className="text-sm font-semibold text-stone-900">
                    Archived · {archivedVisible.length} expired saved{" "}
                    {archivedVisible.length === 1 ? "deal" : "deals"}
                  </h2>
                  <p className="mt-1 text-xs text-stone-500">
                    Expired. Kept because you saved them.
                  </p>
                  <div className="mx-auto mt-4 grid w-full grid-cols-1 justify-items-stretch gap-3 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {archivedVisible.map((deal) => renderDealCard(deal))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>
          </>
        )}

        <ProfilePanel
          open={profileOpen && signedIn}
          initial={profile}
          signedIn={signedIn}
          userEmail={userEmail}
          onClose={() => setProfileOpen(false)}
          onSave={handleSaveProfile}
          onDelete={handleDeleteProfile}
          onSignIn={() => {
            setProfileOpen(false);
            setAuthOpen(true);
          }}
        />

        <FeedbackPanel
          open={feedbackOpen}
          onClose={() => setFeedbackOpen(false)}
          userEmail={userEmail}
          prefill={feedbackPrefill}
        />

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-20 border-t border-stone-200 py-10">
          <h2 className="text-xl font-semibold tracking-tight text-stone-900">
            How it works
          </h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            {HOW_IT_WORKS.map(({ title, text }) => (
              <div
                key={title}
                className="rounded-lg border border-stone-200 bg-white p-4"
              >
                <h3 className="text-sm font-semibold text-stone-900">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-stone-600">
                  {text}
                </p>
              </div>
            ))}
          </div>
        </section>

        <footer className="border-t border-stone-200 py-6 text-center text-xs leading-relaxed text-stone-500">
          <p className="text-xs font-medium text-stone-600">A note</p>
          <p className="mx-auto mt-1 max-w-2xl">
            Check eligibility, deadlines and terms on the official source. Some sources are roundups. Never pay to apply for a listing marked free. Card-required trials say so.
          </p>
          <p className="mt-3">
            <a href="/privacy" className="font-medium text-emerald-800 hover:underline">
              Privacy, in plain words
            </a>
          </p>
        </footer>
      </main>

      {pickerOpen && interests !== null ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-900/40 p-4 pt-16"
          role="dialog"
          aria-label="Edit my choices"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full min-w-0 max-w-full sm:max-w-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <InterestPicker
              initial={interests}
              initialSubChoices={subChoices}
              heading="Edit my choices"
              intro="Pick categories for your dashboard. For You matches within them."
              onSave={handleSaveInterests}
              onClose={() => setPickerOpen(false)}
            />
          </div>
        </div>
      ) : null}

      <AuthPanel
        open={authOpen}
        startInReset={authReset === "set"}
        resetLinkExpired={authReset === "expired"}
        onClose={() => {
          setAuthOpen(false);
          setAuthReset("none");
        }}
        userEmail={userEmail}
        onSignedOut={() => {
          clearLocalProfile(userId);
          setProfile(null);
          setUserEmail(null);
          setUserId(null);
          setCloudReady(false);
          setInterests(null);
          setSubChoices({});
          setPrefsLoaded(false);
          setPickerOpen(false);
          setProfileOpen(false);
          setForYouRequested(false);
          setForYouPrompt(false);
          setProfileLoaded(false);
        }}
        onSignedUp={() => setJustSignedUp(true)}
      />
      <Chatbot signedIn={authResolved && userEmail !== null} />
    </div>
  );
}
