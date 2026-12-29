/**
 * Feedback intake shared by the form (components/FeedbackSection.tsx)
 * and the API route (app/api/feedback/route.ts), so the limits the
 * user sees are the limits the server enforces.
 */

export const FEEDBACK_CATEGORIES = [
  "missing",
  "fix",
  "add",
  "remove",
  "broken-link",
  "other",
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  missing: "Something is missing",
  fix: "Something needs fixing",
  add: "Add this",
  remove: "Remove this",
  "broken-link": "Broken link",
  other: "Other",
};

export const FEEDBACK_MESSAGE_MAX = 2000;
export const FEEDBACK_CONTACT_MAX = 254;

export interface FeedbackInput {
  category: FeedbackCategory;
  message: string;
  /** Optional reply-to address. Signed-in users are attached by id. */
  contactEmail: string | null;
  /** Listing the feedback is about, when sent from a card. */
  dealId: number | null;
  dealTitle: string | null;
  pagePath: string | null;
}

export type FeedbackParse =
  | { ok: true; value: FeedbackInput; honeypot: boolean }
  | { ok: false; error: string };

/** Set when the panel is opened from a listing card's report button. */
export interface FeedbackPrefill {
  category: FeedbackCategory;
  dealId?: number;
  dealTitle?: string;
}

/**
 * Panel form state and its open, close and reset transitions, kept
 * pure here so the listing attribution rules are testable without
 * rendering. The rule that matters (Kenneth, 29 Dec 2026): opening
 * a report for a listing always shows that listing, never the one
 * from a previous open, and closing clears the listing context so
 * a generic open never carries a stale listing or starter message.
 * Text the user typed themselves survives a close and a generic
 * reopen, with the auto-generated starter stripped off.
 */
export interface FeedbackPanelState {
  category: FeedbackCategory;
  message: string;
  deal: { id: number; title: string } | null;
  /** Exact starter message the panel generated, if any. */
  starterMessage: string | null;
  /** True while the selected category came from a listing prefill. */
  categoryFromPrefill: boolean;
}

export const initialFeedbackPanelState: FeedbackPanelState = {
  category: "missing",
  message: "",
  deal: null,
  starterMessage: null,
  categoryFromPrefill: false,
};

export function feedbackStarterMessage(dealTitle: string): string {
  const clean = dealTitle.replace(/[\u2014\u2013]/g, "-");
  return `Report: expired, suspicious or broken link. Listing: ${clean}. `;
}

/** The user's own words: message minus the generated starter. */
function draftWithoutStarter(state: FeedbackPanelState): string {
  const { message, starterMessage } = state;
  if (!starterMessage) return message;
  if (message === starterMessage) return "";
  if (message.startsWith(starterMessage)) {
    return message.slice(starterMessage.length).trimStart();
  }
  return message;
}

export function openFeedbackPanel(
  state: FeedbackPanelState,
  prefill: FeedbackPrefill | null,
): FeedbackPanelState {
  if (prefill) {
    // A report open always replaces the prefill wholesale: new
    // listing, new starter message, nothing carried over.
    const starterMessage = prefill.dealTitle
      ? feedbackStarterMessage(prefill.dealTitle)
      : null;
    return {
      category: prefill.category,
      message: starterMessage ?? "",
      deal:
        prefill.dealId && prefill.dealTitle
          ? { id: prefill.dealId, title: prefill.dealTitle }
          : null,
      starterMessage,
      categoryFromPrefill: true,
    };
  }
  // Generic open: no listing, no starter, keep any user draft.
  return {
    category: state.categoryFromPrefill ? "missing" : state.category,
    message: draftWithoutStarter(state),
    deal: null,
    starterMessage: null,
    categoryFromPrefill: false,
  };
}

export function closeFeedbackPanel(
  state: FeedbackPanelState,
): FeedbackPanelState {
  return {
    category: state.categoryFromPrefill ? "missing" : state.category,
    message: draftWithoutStarter(state),
    deal: null,
    starterMessage: null,
    categoryFromPrefill: false,
  };
}

export function resetFeedbackPanel(): FeedbackPanelState {
  return { ...initialFeedbackPanelState };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

export function parseFeedbackInput(body: unknown): FeedbackParse {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Feedback could not be read. Please try again." };
  }
  const o = body as Record<string, unknown>;

  // Honeypot: a field real users never see or fill. Bots that fill it
  // get a silent success and nothing is stored.
  const honeypot = cleanText(o.website, 200).length > 0;

  const category = o.category;
  if (
    typeof category !== "string" ||
    !(FEEDBACK_CATEGORIES as readonly string[]).includes(category)
  ) {
    return { ok: false, error: "Choose what your feedback is about." };
  }

  const message = cleanText(o.message, FEEDBACK_MESSAGE_MAX + 1);
  const minLength = category === "broken-link" ? 3 : 10;
  if (message.length < minLength) {
    return {
      ok: false,
      error:
        category === "broken-link"
          ? "Tell us which link is broken."
          : "Please write a little more so we can act on it.",
    };
  }
  if (message.length > FEEDBACK_MESSAGE_MAX) {
    return {
      ok: false,
      error: `Please keep feedback under ${FEEDBACK_MESSAGE_MAX} characters.`,
    };
  }

  const contactRaw = cleanText(o.contactEmail, FEEDBACK_CONTACT_MAX);
  if (contactRaw && !EMAIL_RE.test(contactRaw)) {
    return { ok: false, error: "That email address does not look right." };
  }

  const dealId =
    typeof o.dealId === "number" && Number.isInteger(o.dealId) && o.dealId > 0
      ? o.dealId
      : null;
  const dealTitle = cleanText(o.dealTitle, 300) || null;
  const pagePathRaw = cleanText(o.pagePath, 300);
  const pagePath =
    pagePathRaw.startsWith("/") && !pagePathRaw.startsWith("//")
      ? pagePathRaw
      : null;

  return {
    ok: true,
    honeypot,
    value: {
      category: category as FeedbackCategory,
      message,
      contactEmail: contactRaw || null,
      dealId,
      dealTitle,
      pagePath,
    },
  };
}
