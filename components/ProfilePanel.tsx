"use client";

import { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";
import { FIELD_LABELS, type FieldKind } from "@/lib/classify";
import {
  COUNTRY_OPTIONS,
  EDUCATION_OPTIONS,
  EMPTY_PROFILE,
  EXPERIENCE_OPTIONS,
  GENDER_OPTIONS,
  LOCATION_OPTIONS,
  OPPORTUNITY_TYPE_OPTIONS,
  PROFILE_INTERESTS,
  STATUS_OPTIONS,
  profileCompleteness,
  toggleLocationPreference,
  type UserProfile,
} from "@/lib/profile";

/**
 * My Profile questionnaire (Kenneth, 29 Dec 2026). Separate from
 * Edit your choices: choices pick categories, the profile says who
 * you are, so For You mode can match listings to you. Every
 * question is optional, and more answers mean sharper matches.
 */

interface ProfilePanelProps {
  open: boolean;
  initial: UserProfile | null;
  signedIn: boolean;
  onClose: () => void;
  onSave: (profile: UserProfile) => void;
  onDelete: () => void;
  onSignIn: () => void;
}

function ChipGroup<T extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T | "";
  onSelect: (value: T | "") => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-stone-900">
        {label} <span className="font-normal text-stone-400">(optional)</span>
      </legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => {
          const active = value === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(active ? "" : option.id)}
              className={
                "rounded-full border px-3 py-1.5 text-xs font-medium " +
                (active
                  ? "border-green-800 bg-green-800 text-white"
                  : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
              }
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export default function ProfilePanel({
  open,
  initial,
  signedIn,
  onClose,
  onSave,
  onDelete,
  onSignIn,
}: ProfilePanelProps) {
  const [profile, setProfile] = useState<UserProfile>(
    initial ?? EMPTY_PROFILE,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Fresh copy each time the panel opens, so unsaved edits from a
  // previous open never linger.
  useEffect(() => {
    if (open) {
      setProfile(initial ?? EMPTY_PROFILE);
      setConfirmDelete(false);
    }
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  const { filled, total } = profileCompleteness(profile);
  const set = (patch: Partial<UserProfile>) =>
    setProfile((p) => ({ ...p, ...patch }));
  const toggleList = <T extends string>(list: T[], id: T): T[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const fieldOptions: { id: FieldKind | "other"; label: string }[] = [
    ...(Object.keys(FIELD_LABELS) as FieldKind[])
      .filter((f) => f !== "all-fields")
      .map((f) => ({ id: f as FieldKind | "other", label: FIELD_LABELS[f] })),
    { id: "other", label: "Other" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-900/40 p-4 pt-10"
      role="dialog"
      aria-modal="true"
      aria-label="My Profile"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-lg bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-stone-900">
              My Profile
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-stone-600">
              Answer what you like and For You mode switches every
              tab to listings matched to you, best fit first. Every
              question is optional. More answers mean sharper
              matches. This is separate from Edit your choices,
              which picks categories.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="rounded-md border border-stone-300 bg-white p-1.5 text-stone-600 hover:border-stone-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4">
          <div
            className="h-2 overflow-hidden rounded-full bg-stone-100"
            role="progressbar"
            aria-valuenow={filled}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-label="Profile completeness"
          >
            <div
              className="h-full rounded-full bg-green-800 transition-all"
              style={{ width: `${Math.round((filled / total) * 100)}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-stone-500">
            {filled} of {total} answered.{" "}
            {filled === 0
              ? "Start anywhere. Even two answers sharpen your matches."
              : filled < total
                ? "More answers mean sharper matches."
                : "Complete. Your matches are as sharp as they get."}
          </p>
        </div>

        {!signedIn ? (
          <p className="mt-4 rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-600">
            You can fill this in without an account. It saves on this
            device only.{" "}
            <button
              type="button"
              onClick={onSignIn}
              className="font-medium text-green-800 hover:text-green-900"
            >
              Sign in
            </button>{" "}
            to save it to your account and use it on other devices.
          </p>
        ) : null}

        <form
          className="mt-5 space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(profile);
          }}
        >
          <ChipGroup
            label="Where are you right now?"
            options={STATUS_OPTIONS}
            value={profile.status}
            onSelect={(status) => set({ status })}
          />
          <ChipGroup
            label="Highest education"
            options={EDUCATION_OPTIONS}
            value={profile.education}
            onSelect={(education) => set({ education })}
          />
          <ChipGroup
            label="Field of study or work"
            options={fieldOptions}
            value={profile.field}
            onSelect={(field) => set({ field })}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-semibold text-stone-900">
                Graduation year{" "}
                <span className="font-normal text-stone-400">
                  (or expected, optional)
                </span>
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={1950}
                max={2100}
                placeholder="2026"
                value={profile.graduationYear ?? ""}
                onChange={(e) => {
                  const value = e.target.value.trim();
                  const year = Number(value);
                  set({
                    graduationYear:
                      value !== "" && Number.isInteger(year) ? year : null,
                  });
                }}
                className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
              />
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-stone-900">
                Skills or keywords{" "}
                <span className="font-normal text-stone-400">(optional)</span>
              </span>
              <input
                type="text"
                placeholder="python, nursing, video editing"
                value={profile.skills}
                onChange={(e) => set({ skills: e.target.value })}
                className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
              />
              <span className="mt-1 block text-xs text-stone-500">
                Separate with commas. Listings mentioning them rank higher.
              </span>
            </label>
          </div>

          <ChipGroup
            label="Years of experience"
            options={EXPERIENCE_OPTIONS}
            value={profile.experience}
            onSelect={(experience) => set({ experience })}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-semibold text-stone-900">
                Country you live in{" "}
                <span className="font-normal text-stone-400">(optional)</span>
              </span>
              <select
                value={profile.residenceCountry}
                onChange={(e) => set({ residenceCountry: e.target.value })}
                className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
              >
                <option value="">Not set</option>
                {COUNTRY_OPTIONS.map((country) => (
                  <option key={country} value={country}>
                    {country}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-stone-900">
                Nationality{" "}
                <span className="font-normal text-stone-400">(optional)</span>
              </span>
              <select
                value={profile.nationality}
                onChange={(e) => set({ nationality: e.target.value })}
                className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
              >
                <option value="">Not set</option>
                {COUNTRY_OPTIONS.map((country) => (
                  <option key={country} value={country}>
                    {country}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div>
            <ChipGroup
              label="Gender"
              options={GENDER_OPTIONS}
              value={profile.gender}
              onSelect={(gender) => set({ gender })}
            />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-sm font-semibold text-stone-900">
                  Year of birth{" "}
                  <span className="font-normal text-stone-400">(optional)</span>
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1900}
                  max={new Date().getFullYear()}
                  placeholder="2002"
                  value={profile.birthYear ?? ""}
                  onChange={(e) => {
                    const value = e.target.value.trim();
                    const year = Number(value);
                    set({
                      birthYear:
                        value !== "" && Number.isInteger(year) ? year : null,
                    });
                  }}
                  className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
                />
              </label>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-500">
              Some opportunities are for women only, and some have age
              limits. Answering lets For You screen those out when they
              do not fit you. Both are optional, they do not count
              toward profile completeness, and deleting your profile
              removes them.
            </p>
          </div>

          <fieldset>
            <legend className="text-sm font-semibold text-stone-900">
              Where do you want opportunities?{" "}
              <span className="font-normal text-stone-400">(optional)</span>
            </legend>
            <p className="mt-1 text-xs text-stone-500">
              Pick any that apply. Anywhere clears the others.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {LOCATION_OPTIONS.map((option) => {
                const active = profile.locationPreferences.includes(option.id);
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      set({
                        locationPreferences: toggleLocationPreference(
                          profile.locationPreferences,
                          option.id,
                        ),
                      })
                    }
                    className={
                      "rounded-full border px-3 py-1.5 text-xs font-medium " +
                      (active
                        ? "border-green-800 bg-green-800 text-white"
                        : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-sm font-semibold text-stone-900">
              Opportunity types you want{" "}
              <span className="font-normal text-stone-400">(optional)</span>
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {OPPORTUNITY_TYPE_OPTIONS.map((option) => {
                const active = profile.opportunityTypes.includes(option.id);
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      set({
                        opportunityTypes: toggleList(
                          profile.opportunityTypes,
                          option.id,
                        ),
                      })
                    }
                    className={
                      "rounded-full border px-3 py-1.5 text-xs font-medium " +
                      (active
                        ? "border-green-800 bg-green-800 text-white"
                        : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <label className="block">
            <span className="text-sm font-semibold text-stone-900">
              Profile summary{" "}
              <span className="font-normal text-stone-400">(optional)</span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-stone-500">
              Tell Alpha Scout about yourself in a few lines: your
              background, what you have built or studied, what you
              are looking for. Keywords from your summary help match
              listings to you, so For You shows what fits your
              story, not just your categories.
            </span>
            <textarea
              value={profile.summary}
              onChange={(e) => set({ summary: e.target.value })}
              maxLength={1000}
              rows={4}
              placeholder="Recent Applied Physics graduate. I build robotics and embedded systems with ESP32, and I am looking for scholarships and roles in computer vision and edge AI."
              className="mt-2 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm leading-relaxed text-stone-900"
            />
            <span className="mt-1 block text-right text-xs text-stone-400">
              {profile.summary.length}/1000
            </span>
          </label>

          <fieldset>
            <legend className="text-sm font-semibold text-stone-900">
              Interests{" "}
              <span className="font-normal text-stone-400">(optional)</span>
            </legend>
            <p className="mt-1 text-sm text-stone-600">
              No experience needed. Pick what sounds like you, and
              listings in those areas rank higher for you.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {PROFILE_INTERESTS.map((interest) => {
                const active = profile.interests.includes(interest.id);
                return (
                  <button
                    key={interest.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      set({
                        interests: toggleList(profile.interests, interest.id),
                      })
                    }
                    className={
                      "rounded-lg border p-3 text-left " +
                      (active
                        ? "border-green-800 bg-green-50"
                        : "border-stone-200 bg-white hover:border-stone-300")
                    }
                  >
                    <span className="text-sm font-semibold text-stone-900">
                      {interest.label}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-stone-600">
                      {interest.explanation}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2.5 text-xs leading-relaxed text-stone-600">
            <p className="font-semibold text-stone-900">Your privacy</p>
            <p className="mt-1">
              Your answers, including your profile summary, gender and year of birth if you give them, are used only to match and rank listings for you, including screening women-only and age-limited listings.{" "}
              {signedIn
                ? "They are saved to your account, visible only to you."
                : "Without an account they stay in this browser on this device."}{" "}
              They are never shown publicly, never added to listings,
              and never shared. The profile is optional, browsing never
              requires it, and you can edit or delete it at any time.{" "}
              <a href="/privacy" className="font-medium text-emerald-800 hover:underline">
                Read the privacy note
              </a>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900"
            >
              Save profile and see my matches
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 hover:border-stone-400"
            >
              Cancel
            </button>
            {initial ? (
              confirmDelete ? (
                <span className="ml-auto inline-flex items-center gap-2 text-sm">
                  <span className="text-stone-600">Delete your profile?</span>
                  <button
                    type="button"
                    onClick={onDelete}
                    className="rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800"
                  >
                    Yes, delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700"
                  >
                    Keep it
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:border-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete profile
                </button>
              )
            ) : null}
          </div>
        </form>
      </div>
    </div>
  );
}
