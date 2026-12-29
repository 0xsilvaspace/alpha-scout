import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy | Alpha Scout",
  description:
    "What Alpha Scout stores, where it is stored, and how to edit or delete it. Plain words, no legal fog.",
  alternates: { canonical: "https://alphascout.silvaspace.me/privacy" },
};

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: "The short version",
    body: [
      "Free to browse without an account. With an account, we store your email and what you save, so they follow you across devices. Never sold, never shown publicly.",
    ],
  },
  {
    heading: "What we store, and where",
    body: [
      "Account: your email and a securely hashed password, held by Supabase. We never see your password.",
      "Saved deals: your Archive, in Supabase when signed in and in your browser storage.",
      "Edit your choices: your categories and sub-options, in Supabase and browser storage.",
      "My Profile: your optional answers, including summary, gender and age range if you give them. Used only to match and screen listings for you in For You. Stored in Supabase under your account, with a copy in browser storage that is cleared when you sign out. Never public, never shared.",
      "Feedback: your message, category, the listing reported if any, and the page sent from. Attached to your account if signed in; otherwise an optional contact email. For spam control, a one-way hashed IP address and browser type. Readable only by the Alpha Scout team. Never published.",
      "Ask Scout: your daily question count, for fair limits. Questions needing a judgement answer go to an AI provider (Google Gemini or OpenRouter). Voice questions are transcribed by Deepgram, and Listen plays are spoken by Deepgram. Your question text is not written to our server logs. Do not paste passwords or secrets.",
    ],
  },
  {
    heading: "Cookies and browser storage",
    body: [
      "Browser storage holds your session, saved deals and choices, plus your profile until you sign out. Vercel Analytics gives aggregated page-view counts. No advertising cookies, no tracking across sites.",
    ],
  },
  {
    heading: "What we never do",
    body: [
      "We never sell your information, show it to other users, or ask you to pay to apply.",
    ],
  },
  {
    heading: "Editing and deleting your information",
    body: [
      "Edit choices and profile anytime after signing in. Delete profile removes your answers from our database and your device, and tells you plainly if the database delete fails so you can retry.",
      "To delete your account and everything attached, message us through Give feedback from the account email. We will confirm and remove it.",
    ],
  },
  {
    heading: "Links to official pages",
    body: [
      "Listings link to official pages. Once you leave Alpha Scout, that organisation's privacy policy applies. Check eligibility, deadlines and terms there before applying.",
    ],
  },
  {
    heading: "Changes to this note",
    body: [
      "If what we store changes, this page changes. Last updated 29 December 2026.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <Link
        href="/"
        className="text-sm font-medium text-emerald-800 hover:underline"
      >
        Back to Alpha Scout
      </Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight text-stone-900">
        Privacy, in plain words
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-stone-600">
        What Alpha Scout stores, where it is stored, and how to edit or
        delete it.
      </p>
      {SECTIONS.map(({ heading, body }) => (
        <section key={heading} className="mt-8">
          <h2 className="text-lg font-semibold tracking-tight text-stone-900">
            {heading}
          </h2>
          {body.map((paragraph) => (
            <p
              key={paragraph.slice(0, 40)}
              className="mt-2 text-sm leading-relaxed text-stone-700"
            >
              {paragraph}
            </p>
          ))}
        </section>
      ))}
      <footer className="mt-12 border-t border-stone-200 pt-6 text-xs text-stone-500">
        Alpha Scout: free opportunities, open to Nigerians, checked
        against official sources.
      </footer>
    </main>
  );
}
