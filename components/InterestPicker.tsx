"use client";

import { useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import {
  INTEREST_OPTIONS,
  SUB_OPTION_GROUPS,
  type DisplayTrack,
  type SubChoices,
} from "@/lib/preferences";

/**
 * Interest picker, used in two places with the same rules:
 * onboarding (after sign-up / first sign-in) and "Edit my choices".
 *
 * Headings only, no deal content. No minimum and no maximum: the
 * user may select none, some, or all. Selecting none is allowed;
 * the dashboard then shows an empty state with a way back here.
 * Nothing here is permanent: the user can return and change it
 * at any time.
 *
 * Tabs with options inside them expand (Kenneth, 29 Dec 2026):
 * Jobs by field, type and location; Scholarships, Internships and
 * Fellowships by field; Crypto & Web3, AI Tools, Grants,
 * Hackathons and Competitions by type. Picking sub-options narrows
 * that tab on the dashboard. Picking none, or tapping "Everything",
 * means the whole tab. Search still reaches everything.
 */
export default function InterestPicker({
  initial,
  initialSubChoices = {},
  heading,
  intro,
  onSave,
  onClose,
  saveLabel = "Save my choices",
}: {
  initial: DisplayTrack[];
  initialSubChoices?: SubChoices;
  heading: string;
  intro: string;
  onSave: (selected: DisplayTrack[], subChoices: SubChoices) => void;
  onClose?: () => void;
  saveLabel?: string;
}) {
  const [selected, setSelected] = useState<DisplayTrack[]>(initial);
  const [subChoices, setSubChoices] =
    useState<SubChoices>(initialSubChoices);
  const [expanded, setExpanded] = useState<DisplayTrack | null>(null);

  const toggle = (id: DisplayTrack) => {
    const turningOn = !selected.includes(id);
    setSelected((prev) =>
      turningOn ? [...prev, id] : prev.filter((x) => x !== id),
    );
    // Selecting a tab with sub-options opens its accordion, so the
    // choices inside are visible straight away.
    if (turningOn && SUB_OPTION_GROUPS[id]) setExpanded(id);
    if (!turningOn && expanded === id) setExpanded(null);
  };

  const toggleSub = (track: DisplayTrack, optionId: string) =>
    setSubChoices((prev) => {
      const current = prev[track] ?? [];
      const next = current.includes(optionId)
        ? current.filter((x) => x !== optionId)
        : [...current, optionId];
      return { ...prev, [track]: next };
    });

  const clearSub = (track: DisplayTrack) =>
    setSubChoices((prev) => ({ ...prev, [track]: [] }));

  const subSummary = (track: DisplayTrack): string | null => {
    const chosen = subChoices[track] ?? [];
    if (chosen.length === 0) return null;
    return `${chosen.length} sub-option${chosen.length === 1 ? "" : "s"} chosen`;
  };

  return (
    <div className="rounded-lg border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-stone-900">
            {heading}
          </h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-stone-600">
            {intro}
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-stone-400 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() =>
            setSelected(INTEREST_OPTIONS.map((o) => o.id))
          }
          className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-400"
        >
          Select all
        </button>
        <button
          type="button"
          onClick={() => {
            setSelected([]);
            setSubChoices({});
            setExpanded(null);
          }}
          className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-400"
        >
          Clear all
        </button>
        <span className="self-center text-xs text-stone-500">
          {selected.length === 0
            ? "Nothing selected yet"
            : `${selected.length} selected`}
        </span>
      </div>

      <div
        className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2"
        role="group"
        aria-label="Choose the categories you want to see"
      >
        {INTEREST_OPTIONS.map((option) => {
          const active = selected.includes(option.id);
          const groups = SUB_OPTION_GROUPS[option.id];
          const isExpanded = expanded === option.id;
          const summary = active ? subSummary(option.id) : null;
          return (
            <div
              key={option.id}
              className={
                "rounded-lg border " +
                (active
                  ? "border-green-800 bg-green-50"
                  : "border-stone-200 bg-white")
              }
            >
              <div className="flex items-start gap-2 p-3">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(option.id)}
                  className="flex flex-1 items-start gap-3 text-left"
                >
                  <span
                    className={
                      "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border " +
                      (active
                        ? "border-green-800 bg-green-800 text-white"
                        : "border-stone-300 bg-white text-transparent")
                    }
                    aria-hidden="true"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-stone-900">
                      {option.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">
                      {option.description}
                    </span>
                    {summary ? (
                      <span className="mt-1 block text-xs font-medium text-green-800">
                        {summary}
                      </span>
                    ) : null}
                  </span>
                </button>
                {groups ? (
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? "Hide" : "Show"} ${option.label} options`}
                    onClick={() =>
                      setExpanded(isExpanded ? null : option.id)
                    }
                    className="shrink-0 rounded p-1 text-stone-500 hover:text-stone-800"
                  >
                    <ChevronDown
                      className={
                        "h-4 w-4 transition-transform " +
                        (isExpanded ? "rotate-180" : "")
                      }
                    />
                  </button>
                ) : null}
              </div>

              {groups && isExpanded ? (
                <div className="border-t border-stone-200 px-3 pb-3 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => clearSub(option.id)}
                      aria-pressed={(subChoices[option.id] ?? []).length === 0}
                      className={
                        "rounded-full border px-2.5 py-1 text-xs font-medium " +
                        ((subChoices[option.id] ?? []).length === 0
                          ? "border-green-800 bg-green-800 text-white"
                          : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                      }
                    >
                      Everything in {option.label}
                    </button>
                    <span className="text-xs text-stone-500">
                      or pick only what you want:
                    </span>
                  </div>
                  {groups.map((group) => (
                    <div key={group.dimension} className="mt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                        {group.label}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {group.options.map((sub) => {
                          const chosen = (
                            subChoices[option.id] ?? []
                          ).includes(sub.id);
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              aria-pressed={chosen}
                              onClick={() => {
                                if (!active) toggle(option.id);
                                toggleSub(option.id, sub.id);
                              }}
                              className={
                                "rounded-full border px-2.5 py-1 text-xs font-medium " +
                                (chosen
                                  ? "border-green-800 bg-green-800 text-white"
                                  : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                              }
                            >
                              {sub.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-stone-500">
        You can change this at any time from “Edit my choices”. Your
        dashboard, including the total and the number closing soon,
        will only count the categories and sub-options you select
        here. Search still reaches everything.
      </p>
      <button
        type="button"
        onClick={() => onSave(selected, subChoices)}
        className="mt-4 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 sm:w-auto"
      >
        {saveLabel}
      </button>
    </div>
  );
}
