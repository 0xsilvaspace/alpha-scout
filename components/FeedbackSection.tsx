"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, MessageSquarePlus, Send } from "lucide-react";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_MESSAGE_MAX,
  type FeedbackCategory,
} from "@/lib/feedback";

interface FeedbackSectionProps {
  /** Signed-in user's email, prefilled as the contact address. */
  userEmail: string | null;
}

/**
 * Prominent feedback section (Kenneth, 29 Dec 2026): what is
 * missing, what needs fixing, what to add, what to remove, and
 * broken links. No signup wall: signed-in senders are attached to
 * their account by the API route, guests may leave an optional
 * contact email. A wall would lose most of the signal.
 */
export default function FeedbackSection({ userEmail }: FeedbackSectionProps) {
  const [category, setCategory] = useState<FeedbackCategory>("missing");
  const [message, setMessage] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<
    "idle" | "sending" | "sent" | "error"
  >("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    if (userEmail) setContactEmail((prev) => prev || userEmail);
  }, [userEmail]);

  const submit = async () => {
    if (state === "sending") return;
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
      setMessage("");
    } catch {
      setError("Feedback could not be sent. Check your connection and try again.");
      setState("error");
    }
  };

  return (
    <section
      id="feedback"
      className="scroll-mt-20 rounded-lg border border-green-800/30 bg-green-50/60 p-5"
      aria-label="Give feedback on Alpha Scout"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-green-800 text-white">
          <MessageSquarePlus className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-stone-900">
            Tell us what to fix, add or remove
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-stone-600">
            Alpha Scout is being shaped by the people who use it. What is
            missing? What is wrong? What should be added, and what should
            come off? Found a broken link? Say it here and it goes
            straight to the team.
          </p>
        </div>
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
        <div className="mt-4">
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
                  onClick={() => setCategory(id)}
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
              value={message}
              onChange={(e) => setMessage(e.target.value)}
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
              type="button"
              onClick={submit}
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
            {message.length}/{FEEDBACK_MESSAGE_MAX} characters.
          </p>
          {state === "error" && error ? (
            <p role="alert" className="mt-2 text-sm font-medium text-red-800">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
