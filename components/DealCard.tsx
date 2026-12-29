"use client";

import { useState } from "react";
import {
  Bookmark,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Flag,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from "lucide-react";
import {
  daysLeft,
  formatUsd,
  isActive,
  isExpiringSoon,
  parseSteps,
} from "@/lib/deals";
import { googleCalendarUrl } from "@/lib/calendar";
import {
  COMPETITION_KIND_LABELS,
  DISPLAY_LABELS,
  FIELD_LABELS,
  GRANT_KIND_LABELS,
  HACKATHON_KIND_LABELS,
  JOB_KIND_LABELS,
  WEB3_KIND_LABELS,
  summaryLabelsFor,
  type ResolvedDeal,
} from "@/lib/classify";

interface DealCardProps {
  deal: ResolvedDeal;
  /** True when this deal is saved to the user's archive. */
  saved?: boolean;
  /** Toggles the saved state for this deal. */
  onToggleSave?: () => void;
  /** Opens the feedback panel prefilled for this listing. */
  onReport?: () => void;
  /** For You mode: plain reasons this listing matches the profile. */
  matchReasons?: string[];
  /** For You mode: a possible misfit worth checking. */
  matchNote?: string | null;
}

/** "2026-11-27" -> "27 Nov 2026". */
function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function DealCard({ deal, saved = false, onToggleSave, onReport, matchReasons, matchNote }: DealCardProps) {
  const [open, setOpen] = useState(false);
  // Feed text can contain em dashes; render them as commas instead.
  const clean = (text: string) =>
    text.replace(/\s*\u2014\s*/g, ", ").replace(/^, /, "");
  const title = clean(deal.title);
  const eligibility = clean(deal.eligibility);
  const estimatedValue = clean(deal.estimatedValue);
  const requirements = clean(deal.requirements);
  const funder = clean(deal.funder);
  const dLeft = daysLeft(deal);
  const closingSoon = isExpiringSoon(deal);
  // Saved deals with a closing date that has not passed get a direct
  // "Add to Google Calendar" link (Google's prefilled-event page, no
  // sign-in or backend needed). Expired deals get no link: the date
  // has passed, so there is nothing to be reminded about.
  const calendarUrl =
    saved && deal.expiresOn && isActive(deal)
      ? googleCalendarUrl(deal)
      : null;
  const steps = parseSteps(deal.actionSteps);
  const trackBadge =
    deal.track === "grants"
      ? `Grants · ${GRANT_KIND_LABELS[deal.grantKind ?? "other"]}`
      : deal.track === "hackathons"
        ? `Hackathons · ${HACKATHON_KIND_LABELS[deal.hackathonKind ?? "other"]}`
        : deal.track === "competitions"
          ? `Competitions · ${COMPETITION_KIND_LABELS[deal.competitionKind ?? "other"]}`
          : DISPLAY_LABELS[deal.track];

  // Closing date, always with the actual date and the days left, so a
  // reader can judge it without opening the official source.
  const expiryText =
    dLeft === null
      ? "Closes: Rolling / ongoing"
      : dLeft < 0
        ? `Closed ${formatDate(deal.expiresOn ?? "")} · ${Math.abs(dLeft)}d ago`
        : dLeft === 0
          ? `Closes: ${formatDate(deal.expiresOn ?? "")} · today`
          : dLeft === 1
            ? `Closes: ${formatDate(deal.expiresOn ?? "")} · in 1 day`
            : `Closes: ${formatDate(deal.expiresOn ?? "")} · in ${dLeft} days`;

  // Option C (Kenneth, 2026-11-26): the card body is a short Summary
  // of three bullets, built from the fields the feed already carries,
  // so no per-deal summary has to be written. Value and closing date
  // stay as their own lines above it. The per-card "Source checked"
  // line and the separate "Source" hostname line are gone; the only
  // last-updated time is the feed-level one at the top of the page.
  // Structured fit check (Kenneth, 2026-12-03): the same three fields,
  // now labelled, so a visitor can tell at a glance what it is, who
  // fits, and what is needed, before opening the official source.
  // New listings write requirements as "Not for: ..." then "You need: ...".
  // No new data fields: the pipeline carries these three fields unchanged.
  // Per-track labels (Kenneth, 29 Dec 2026): a job, a scholarship
  // and a mint each name their rows in their own language.
  const [offerLabel, whoLabel, needLabel] = summaryLabelsFor(deal.track);
  // Generic feed boilerplate reads as filler on a card. Where the
  // requirements are still the boilerplate sentence, say plainly
  // where the real criteria live instead of repeating it.
  const requirementsText = requirements.includes(
    "Meet the published eligibility criteria",
  )
    ? deal.track === "jobs" || deal.track === "internships"
      ? "Apply through the official posting. Confirm the exact requirements, location and closing date there before applying."
      : deal.track === "ai-tools" ||
          deal.track === "software" ||
          deal.track === "cloud"
        ? "Free plan limits and eligibility are on the official page. Check them before you sign up, and watch for card requirements on trials."
        : "Confirm the exact eligibility criteria, documents and deadline on the official page before applying."
    : requirements;
  const summaryRows = [
    { label: offerLabel, text: estimatedValue },
    { label: whoLabel, text: eligibility },
    { label: needLabel, text: requirementsText },
  ].filter((row) => Boolean(row.text));

  return (
    <article
      className={
        "flex w-full min-w-0 flex-col rounded-lg border bg-white p-3 shadow-sm transition-shadow hover:shadow-md sm:p-4 " +
        (closingSoon ? "border-amber-300" : "border-stone-200")
      }
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded border border-stone-200 bg-stone-100 px-2 py-0.5 text-[10px] font-medium sm:text-[11px] text-stone-600">
          {trackBadge}
        </span>
        {deal.field && deal.field !== "all-fields" ? (
          <span className="rounded border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-medium sm:text-[11px] text-stone-600">
            {FIELD_LABELS[deal.field]}
          </span>
        ) : null}
        {deal.track === "crypto" && deal.web3Kind ? (
          <span className="rounded border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-medium sm:text-[11px] text-stone-600">
            {WEB3_KIND_LABELS[deal.web3Kind]}
          </span>
        ) : null}
        {deal.track === "jobs" && deal.jobKind ? (
          <span
            className={
              "rounded px-2 py-0.5 text-[10px] font-medium sm:text-[11px] " +
              (deal.jobKind === "direct"
                ? "bg-green-800 text-white"
                : deal.jobKind === "marketplace"
                  ? "border border-amber-300 bg-amber-50 text-amber-800"
                  : "border border-stone-300 bg-white text-stone-500")
            }
            title={
              deal.jobKind === "direct"
                ? "A named employer hiring for its own role."
                : deal.jobKind === "marketplace"
                  ? "Marketplace gig: you set your own rate and find clients. Not an employer job."
                  : "Contract work through an AI training or annotation platform."
            }
          >
            {JOB_KIND_LABELS[deal.jobKind]}
          </span>
        ) : null}
        <span
          className={
            "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium sm:text-[11px] " +
            (deal.costType === "truly-free"
              ? "bg-green-50 text-green-800"
              : deal.costType === "free-tier"
                ? "bg-green-50 text-green-800"
                : "bg-amber-50 text-amber-800")
          }
        >
          {deal.costType === "truly-free" ? (
            <>
              <ShieldCheck className="h-3 w-3" /> Free · No card
            </>
          ) : deal.costType === "free-tier" ? (
            <>
              <ShieldCheck className="h-3 w-3" /> Free plan · No card
            </>
          ) : (
            <>
              <ShieldAlert className="h-3 w-3" /> Free trial · Card required
            </>
          )}
        </span>
        <span
          className={
            "ml-auto inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium sm:text-[11px] " +
            (deal.verification === "verified"
              ? "bg-green-50 text-green-800"
              : deal.unconfirmed
                ? "bg-amber-50 text-amber-800"
                : "bg-stone-100 text-stone-500")
          }
          title={
            deal.verification !== "verified" && deal.unconfirmed
              ? "Alpha Scout has not been able to check this listing's page for 30+ days. Confirm it on the official site before applying."
              : undefined
          }
        >
          {deal.verification === "verified" ? (
            <>
              <CheckCircle2 className="h-3 w-3" /> Source verified
            </>
          ) : deal.unconfirmed ? (
            <>
              <ShieldAlert className="h-3 w-3" /> Couldn&apos;t confirm
            </>
          ) : (
            <>
              <Clock className="h-3 w-3" /> Not yet verified
            </>
          )}
        </span>
        <button
          type="button"
          onClick={onToggleSave}
          aria-pressed={saved}
          aria-label={saved ? "Remove from archive" : "Save to archive"}
          title={saved ? "Saved to archive" : "Save to archive"}
          className={
            "inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium sm:text-[11px] " +
            (saved
              ? "bg-green-800 text-white"
              : "border border-stone-300 text-stone-600 hover:border-stone-400")
          }
        >
          <Bookmark className="h-3 w-3" fill={saved ? "currentColor" : "none"} />
          {saved ? "Saved" : "Save"}
        </button>
        {calendarUrl ? (
          <a
            href={calendarUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Add the closing date to your Google Calendar"
            className="inline-flex shrink-0 items-center gap-1 rounded border border-stone-300 px-2 py-0.5 text-[10px] font-medium sm:text-[11px] text-stone-600 hover:border-stone-400"
          >
            <CalendarClock className="h-3 w-3" />
            Calendar
          </a>
        ) : null}
      </div>

      <h3 className="mt-2.5 line-clamp-4 text-sm font-semibold leading-snug text-stone-900 min-[560px]:line-clamp-3 sm:mt-3 sm:text-[15px]">
        {title}
      </h3>

      {matchReasons && matchReasons.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Why this matches you">
          {matchReasons.map((reason) => (
            <li
              key={reason}
              className="rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-medium sm:text-[11px] text-green-800"
            >
              {reason}
            </li>
          ))}
        </ul>
      ) : null}
      {matchNote ? (
        <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs leading-relaxed text-amber-900">
          Check fit: {matchNote}
        </p>
      ) : null}

      <div className="mt-2.5 space-y-1 text-xs leading-relaxed sm:mt-3 sm:space-y-1.5 sm:text-[13px]">
        <p>
          <span className="text-xs font-medium text-stone-500">
            Value ·{" "}
          </span>
          <span className="font-semibold text-stone-900">
            {deal.valueUsd !== null ? formatUsd(deal.valueUsd) : "Not stated"}
          </span>
        </p>
        <p
          className={
            "flex items-center gap-1.5 text-xs sm:text-[13px] " +
            (closingSoon
              ? "font-semibold text-amber-800"
              : dLeft === null
                ? "text-stone-500"
                : "font-medium text-amber-800")
          }
        >
          {closingSoon ? (
            <Timer className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <CalendarClock className="h-3.5 w-3.5 shrink-0" />
          )}
          {expiryText}
        </p>
      </div>

      <div className="mt-2.5 rounded-r-lg border-l-[3px] border-green-800 bg-stone-50 p-2.5 sm:mt-3 sm:p-3">
        <p className="text-xs font-semibold text-stone-900">Summary</p>
        <ul className="mt-1.5 space-y-1.5 text-xs leading-relaxed text-stone-600 sm:text-[13px]">
          {summaryRows.map((row) => (
            <li key={row.label} className="min-[560px]:line-clamp-3 sm:line-clamp-none">
              <span className="font-semibold text-stone-900">
                {row.label}:{" "}
              </span>
              {row.text}
            </li>
          ))}
          {deal.track === "grants" ? (
            <li>
              <span className="font-semibold text-stone-900">Funded by: </span>
              {funder}.
            </li>
          ) : null}
        </ul>
      </div>

      <div className="mt-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-h-9 w-full items-center justify-between rounded border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-medium text-stone-700 hover:border-stone-300"
        >
          <span>How to apply ({steps.length} steps)</span>
          <ChevronDown
            className={"h-4 w-4 transition-transform " + (open ? "rotate-180" : "")}
          />
        </button>
        {open ? (
          <ol className="mt-2 space-y-1.5 border-l-2 border-green-800/30 pl-3">
            {steps.map((step, i) => (
              <li key={i} className="text-[13px] leading-relaxed text-stone-600">
                <span className="mr-1.5 text-xs font-semibold text-green-800">
                  {i + 1}.
                </span>
                {clean(step)}
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      <div className="mt-3 flex flex-col gap-2 border-t border-stone-200 pt-3 min-[560px]:flex-row min-[560px]:items-center sm:mt-4">
        <a
          href={deal.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-green-800 px-3 py-2 text-[13px] font-semibold text-white hover:bg-green-900 sm:text-sm"
        >
          <ExternalLink className="h-4 w-4" />
          Official source
        </a>
        <button
          type="button"
          onClick={onReport}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-stone-300 px-2 py-2 text-[11px] text-stone-600 hover:border-stone-400 sm:px-3 sm:text-xs"
        >
          <Flag className="h-3.5 w-3.5" />
          Report expired / suspicious
        </button>
      </div>
    </article>
  );
}
