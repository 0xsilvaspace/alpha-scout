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
      "Alpha Scout is free to browse without an account. If you create an account, we store your email address and the things you choose to save, so they follow you across devices. Your information is never sold and never shown publicly.",
    ],
  },
  {
    heading: "What we store, and where",
    body: [
      "Account: your email address and a securely hashed password, held by Supabase, our database and sign-in provider. We never see your password itself.",
      "Saved deals: the listings you save to your Archive, stored in Supabase when you are signed in, and in your browser storage on your device.",
      "Edit your choices: the categories and sub-options you pick for your dashboard, stored in Supabase and in your browser storage.",
      "My Profile: the optional questionnaire answers behind your For You matches, such as your status, field, education, interests, the optional profile summary you write in your own words, and, only if you choose to give them, your gender and year of birth, which are used to screen women-only and age-limited listings in For You. Keywords from that summary are matched against listing text to sharpen your For You results. This is stored in Supabase under your account, with a copy in your browser storage. It is used only to rank listings for you. It is never shown publicly, never added to listings, and never shared.",
      "Feedback: the message you send, its category, the listing it refers to if you reported one, and the page you sent it from. If you are signed in, it is attached to your account. If you are not, you may leave an optional contact email for a reply. To fight spam we also store a one-way hashed form of your IP address, which cannot be turned back into the address, and your browser type. Feedback is readable only by the Alpha Scout team in our database. It is never published.",
      "Ask Scout: how many questions you have asked today, so daily limits work fairly. Questions that need a judgement answer are sent to an AI model provider to generate the reply. Do not paste passwords or other secrets into Ask Scout.",
    ],
  },
  {
    heading: "Cookies and browser storage",
    body: [
      "We use browser storage on your device for your sign-in session, saved deals, choices and profile, so the site remembers you. We use Vercel Analytics for basic, aggregated page-view counts. We do not use advertising cookies and we do not track you across other websites.",
    ],
  },
  {
    heading: "What we never do",
    body: [
      "We never sell your information. We never show your profile, saved deals or feedback to other users. We never ask you to pay to apply for a listing through this site.",
    ],
  },
  {
    heading: "Editing and deleting your information",
    body: [
      "You can edit your choices and your profile at any time after signing in. Delete profile in My Profile removes your questionnaire answers, profile summary, gender and year of birth from our database and from your device.",
      "To delete your whole account and everything attached to it, send us a message through the Give feedback button from the email address on the account, saying you want your account deleted. We will confirm and remove it.",
    ],
  },
  {
    heading: "Links to official pages",
    body: [
      "Every listing links to the official page of the organisation offering it. Once you leave Alpha Scout, that organisation's own privacy policy applies to anything you submit there. Always check eligibility, deadlines and terms on the official source before you apply.",
    ],
  },
  {
    heading: "Changes to this note",
    body: [
      "If what we store changes, this page changes with it. Last updated 29 December 2026.",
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
