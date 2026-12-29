"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageSquarePlus, Send, X } from "lucide-react";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_MESSAGE_MAX,
  closeFeedbackPanel,
  initialFeedbackPanelState,
  openFeedbackPanel,
  resetFeedbackPanel,
  type FeedbackPanelState,
  type FeedbackPrefill,
} from "@/lib/feedback";

export type { FeedbackPrefill };

interface FeedbackPanelProps {
  open: boolean;
  onClose: () => void;
  /** Signed-in user's email, prefilled as the contact address. */
  userEmail: string | null;
  /** Set when opened from a listing card's report button. */
  prefill?: FeedbackPrefill | null;
}

/**
 * Feedback panel (Kenneth, 29 Dec 2026): collapsed by default
 * behind the Give feedback button, opens only when clicked, so a
 * first-time visitor never meets a full-screen form. No signup
 * wall: signed-in senders are attached to their account by the
 * API route, guests may leave an optional contact email.
 */
export default function FeedbackPanel({
  open,
  onClose,
  userEmail,
  prefill,
}: FeedbackPanelProps) {
  const [panel, setPanel] = useState<FeedbackPanelState>(
    initialFeedbackPanelState,
  );
  const { category, message, deal } = panel;
  const [contactEmail, setContactEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<
    "idle" | "sending" | "sent" | "error"
  >("idle");
  const [error, setError] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Apply the open or close transition as soon as the props change,
  // during render, so the panel never paints the previous listing.
  // Each report click passes a fresh prefill object, so opening a
  // report for listing B after closing listing A always replaces
  // the prefill. Closing clears the listing context (see
  // lib/feedback.ts for the exact rules).
  const [applied, setApplied] = useState<{
    open: boolean;
    prefill: FeedbackPrefill | null;
  }>({ open: false, prefill: null });
  if (open !== applied.open || (open && (prefill ?? null) !== applied.prefill)) {
    setApplied({ open, prefill: open ? (prefill ?? null) : null });
    setPanel((prev) =>
      open ? openFeedbackPanel(prev, prefill ?? null) : closeFeedbackPanel(prev),
    );
    setError("");
    if (open) setState((prev) => (prev === "sent" ? "idle" : prev));
  }

  useEffect(() => {
    if (userEmail) setContactEmail((prev) => prev || userEmail);
  }, [userEmail]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => textareaRef.current?.focus(), 50);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      clearTimeout(t);
    };
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    if (state === "sending" || message.trim().length === 0) return;
    setState("sending");
    setError("");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          message,
          contactEmail: contactEmail.trim() || null,
          website,
          dealId: deal?.id ?? null,
          dealTitle: deal?.title ?? null,
          pagePath: window.location.pathname,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setError(
          data?.error ?? "Feedback could not be sent. Please try again.",
        );
        setState("error");
        return;
      }
      setState("sent");
      setPanel(resetFeedbackPanel());
      setWebsite("");
      setError("");
    } catch {
      setError("Feedback could not be sent. Check your connection and try again.");
      setState("error");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/50 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Give feedback on Alpha Scout"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-green-800/30 bg-green-50 p-5 shadow-xl sm:rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-green-800 text-white">
            <MessageSquarePlus className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-stone-900">
              Tell us what to fix, add or remove
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-stone-600">
              What is missing? What is wrong? What should be added, and
              what should come off? Found a broken link? Say it here and
              it goes straight to the team.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback"
            className="ml-auto shrink-0 rounded-md border border-stone-300 bg-white p-1.5 text-stone-600 hover:border-stone-400 hover:text-stone-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {state === "sent" ? (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-green-800/30 bg-white p-4">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-green-800" />
            <p className="text-sm font-medium text-stone-900">
              Thank you. Your feedback has been received.
            </p>
            <button
              type="button"
              onClick={() => setState("idle")}
              className="ml-auto rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-stone-400"
            >
              Send more feedback
            </button>
          </div>
        ) : (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Feedback type"
            >
              {FEEDBACK_CATEGORIES.map((id) => {
                const active = category === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setPanel((prev) => ({
                        ...prev,
                        category: id,
                        categoryFromPrefill: false,
                      }))
                    }
                    className={
                      "rounded-full border px-3 py-1.5 text-xs font-medium " +
                      (active
                        ? "border-green-800 bg-green-800 text-white"
                        : "border-stone-300 bg-white text-stone-600 hover:border-stone-400")
                    }
                  >
                    {FEEDBACK_CATEGORY_LABELS[id]}
                  </button>
                );
              })}
            </div>

            <label className="mt-3 block">
              <span className="sr-only">Your feedback</span>
              <textarea
                ref={textareaRef}
                value={message}
                onChange={(e) =>
                  setPanel((prev) => ({ ...prev, message: e.target.value }))
                }
                maxLength={FEEDBACK_MESSAGE_MAX}
                rows={4}
                placeholder={
                  category === "broken-link"
                    ? "Which listing has a broken link, and what happens when you open it?"
                    : category === "missing"
                      ? "What opportunity or category is missing from Alpha Scout?"
                      : category === "remove"
                        ? "Which listing should come off, and why?"
                        : "Write your feedback here. Specifics help most: name the listing or category."
                }
                className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800"
              />
            </label>

            {/* Honeypot: hidden from people, filled by bots. */}
            <label className="hidden" aria-hidden="true">
              Website
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </label>

            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
              <label className="flex-1">
                <span className="sr-only">
                  Email address, optional, if you want a reply
                </span>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder={
                    userEmail
                      ? "Your email for a reply"
                      : "Email for a reply (optional, no account needed)"
                  }
                  className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800"
                />
              </label>
              <button
                type="submit"
                disabled={state === "sending" || message.trim().length === 0}
                className="inline-flex items-center justify-center gap-2 rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {state === "sending" ? "Sending..." : "Send feedback"}
              </button>
            </div>

            <p className="mt-2 text-xs text-stone-500">
              {userEmail
                ? "You are signed in, so this feedback is attached to your account."
                : "No account needed. Sign in if you want your feedback attached to your account and your saved archive synced."}{" "}
              {message.length}/{FEEDBACK_MESSAGE_MAX} characters.{" "}
              <a href="/privacy" className="font-medium text-emerald-800 hover:underline">
                How feedback is handled
              </a>
              .
            </p>
            {state === "error" && error ? (
              <p role="alert" className="mt-2 text-sm font-medium text-red-800">
                {error}
              </p>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}
