"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { INTEREST_OPTIONS, type DisplayTrack } from "@/lib/preferences";

/**
 * Interest picker, used in two places with the same rules:
 * onboarding (after sign-up / first sign-in) and "Edit my choices".
 *
 * Headings only, no deal content. No minimum and no maximum: the
 * user may select none, some, or all. Selecting none is allowed;
 * the dashboard then shows an empty state with a way back here.
 * Nothing here is permanent: the user can return and change it
 * at any time.
 */
export default function InterestPicker({
  initial,
  heading,
  intro,
  onSave,
  onClose,
  saveLabel = "Save my choices",
}: {
  initial: DisplayTrack[];
  heading: string;
  intro: string;
  onSave: (selected: DisplayTrack[]) => void;
  onClose?: () => void;
  saveLabel?: string;
}) {
  const [selected, setSelected] = useState<DisplayTrack[]>(initial);

  const toggle = (id: DisplayTrack) =>
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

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
          onClick={() => setSelected([])}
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
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(option.id)}
              className={
                "flex items-start gap-3 rounded-lg border p-3 text-left " +
                (active
                  ? "border-green-800 bg-green-50"
                  : "border-stone-200 bg-white hover:border-stone-400")
              }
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
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-stone-500">
        You can change this at any time from “Edit my choices”. Your
        dashboard, including the total and the number closing soon,
        will only count the categories you select here.
      </p>
      <button
        type="button"
        onClick={() => onSave(selected)}
        className="mt-4 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 sm:w-auto"
      >
        {saveLabel}
      </button>
    </div>
  );
}
