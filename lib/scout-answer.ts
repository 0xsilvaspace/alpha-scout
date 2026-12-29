/**
 * ALPHA SCOUT: deterministic chatbot answers and deal ranking.
 *
 * Pure functions over the prepared deals: keyword scoring, ranking,
 * snapshots, and the deterministic answer layer that answers from the
 * listings themselves before any model call is attempted. No Next.js,
 * auth or network access in here, so it can be unit-tested directly.
 */

import { daysLeft } from "./deals";
import type { DisplayTrack, ResolvedDeal } from "./classify";

const STOPWORDS = new Set([
  "the", "and", "for", "with", "what", "which", "that", "this", "are",
  "there", "here", "have", "has", "from", "about", "when", "where",
  "list", "show", "give", "tell", "please", "open", "free", "any",
  "all", "can", "you", "your", "our", "out", "into", "more", "some",
  "does", "like", "need", "want", "get", "also", "still", "available",
  "site", "listed", "opportunity", "opportunities", "page",
]);

const DEADLINE_WORDS = /\b(deadline|deadlines|closing|closes|close|expir|expires|expiry|due|soon|running out|last date)\b/i;

// Track words a question may use, mapped to the deal track they mean.
// "study" is deliberately NOT a scholarship word: it appears in
// "course of study" and "field of study", and a jobs question about a
// course of study must not be misread as a scholarship question.
const TRACK_WORDS: Record<string, string[]> = {
  scholarships: ["scholarship", "scholarships", "masters", "phd"],
  grants: ["grant", "grants", "funding", "fund"],
  internships: ["internship", "internships", "placement"],
  hackathons: ["hackathon", "hackathons", "hack", "buildathon", "hackweek"],
  competitions: ["competition", "competitions", "contest", "contests", "challenge", "challenges", "cup", "games", "olympiad"],
  jobs: ["job", "jobs", "remote", "work", "hire", "hiring"],
  "ai-tools": ["ai", "tool", "tools", "api", "model", "llm"],
  crypto: ["crypto", "token", "nft", "blockchain", "web3", "coin"],
  banking: ["bank", "banking", "card", "account", "finance"],
  cloud: ["cloud", "gpu", "hosting", "server", "compute"],
  software: ["software", "app", "apps", "saas", "design", "code", "coding"],
};

function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const out: string[] = [];
  for (const w of words) {
    if (w.length < 3 || STOPWORDS.has(w)) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

function wordForms(w: string): string[] {
  // Match singular and plural forms of a question word.
  if (w.endsWith("s")) return [w, w.slice(0, -1)];
  return [w, `${w}s`];
}

function scoreDeal(d: ResolvedDeal, tokens: string[]): number {
  const haystack = `${d.title} ${d.track} ${d.eligibility} ${d.requirements}`.toLowerCase();
  // Whole-word matching: substring matching let "many" match "Germany"
  // and inflated scores for unrelated deals.
  const hayWords = new Set(haystack.match(/[a-z0-9]+/g) ?? []);
  const titleWords = new Set(d.title.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  let score = 0;
  for (const t of tokens) {
    const forms = wordVariants(t);
    if (forms.some((f) => hayWords.has(f))) score += 1;
    if (forms.some((f) => titleWords.has(f))) score += 1;
  }
  for (const [track, words] of Object.entries(TRACK_WORDS)) {
    if (d.track === track && words.some((w) => tokens.includes(w))) score += 2;
  }
  return score;
}

function isClosingSoon(d: ResolvedDeal): boolean {
  const left = daysLeft(d);
  return left !== null && left >= 0 && left <= 14;
}

/* ------------------------------------------------------------------ */
/* Deterministic answers: the data answers first                     */
/* ------------------------------------------------------------------ */

// Free-tier model calls keep failing in production (Gemini timeouts,
// OpenRouter upstream 429s), so any question the listings themselves
// can answer is answered here, with no model call at all. The model
// race is only for questions that need judgment or reasoning.

/** Same rule the site uses to display deal text (DealCard). */
function clean(text: string): string {
  return text.replace(/\s*\u2014\s*/g, ", ").replace(/^, /, "");
}

/** Shorten text to at most max chars, cutting at a word boundary and
 *  ending with a period. Never slices a word and never leaves "...". */
function shorten(text: string, max: number): string {
  const t = clean(text).trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  let kept = (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(
    /[.;,\s]+$/,
    "",
  );
  // Never leave an unclosed parenthesis behind.
  const open = (kept.match(/\(/g) ?? []).length;
  const close = (kept.match(/\)/g) ?? []).length;
  if (open > close) {
    kept = kept.slice(0, kept.lastIndexOf("(")).replace(/[.;,\s]+$/, "");
  }
  return `${kept}.`;
}

/** Split field text into clauses on semicolons and sentence ends. */
function clauses(text: string): string[] {
  return clean(text)
    .split(/;\s*|\.\s+/)
    .map((c) => c.trim().replace(/[.;\s]+$/, ""))
    .filter((c) => c.length > 0);
}

/** First clause of a field, e.g. the audience before the extra detail. */
function firstClause(text: string): string {
  return clauses(text)[0] ?? "";
}

/** Split a comma/plus-separated field into its items. */
function proseItems(text: string): string[] {
  return clean(text)
    .split(/\s*\+\s*|,\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Join list fragments ("a, b, c") into prose ("a, b and c"). */
function proseList(text: string): string {
  const items = proseItems(text);
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Normalise one requirement fragment so it reads after "applicants
 *  need": bare verbs become "to ...", bare nouns get an article. */
function normalizeFragment(item: string): string {
  const t = lowerFirst(item.trim());
  if (
    /^(apply|register|submit|complete|upload|pick|hold|have|provide|create|choose|send|check|confirm|watch|download|generate)\b/.test(
      t,
    )
  ) {
    return `to ${t}`;
  }
  if (/^(first|second|third)\b/.test(t)) return `a ${t}`;
  if (/^(proof|access|experience|funding|support)\b/.test(t)) return t;
  const article = /^[aeiou]/.test(t) ? "an" : "a";
  return `${article} ${t}`;
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${iso}T00:00:00`));
}

/** "Applications close on 30 November 2026, in 18 days." */
function deadlineSentence(d: ResolvedDeal): string {
  if (!d.expiresOn) return "There is no closing date listed.";
  const left = daysLeft(d);
  const date = formatDate(d.expiresOn);
  if (left === null) return `Applications close on ${date}.`;
  if (left < 0) return `Applications closed on ${date}.`;
  if (left === 0) return `Applications close today, ${date}.`;
  if (left === 1) return `Applications close tomorrow, ${date}.`;
  return `Applications close on ${date}, in ${left} days.`;
}

/** "Closes 30 November 2026 (in 18 days)" for list lines. */
function closesClause(d: ResolvedDeal): string {
  if (!d.expiresOn) return "No closing date listed";
  const left = daysLeft(d);
  const date = formatDate(d.expiresOn);
  if (left === null) return `Closes ${date}`;
  if (left < 0) return `Closed ${date}`;
  if (left === 0) return `Closes today, ${date}`;
  if (left === 1) return `Closes tomorrow, ${date}`;
  return `Closes ${date} (in ${left} days)`;
}

/** What the listing is, in one word, from its title first. */
function dealNoun(d: ResolvedDeal): string {
  const t = d.title.toLowerCase();
  if (/\bscholarship\b/.test(t)) return "scholarship";
  if (/\bfellowship\b/.test(t)) return "fellowship";
  if (/\bhackathon\b|\bhack week\b/.test(t)) return "hackathon";
  if (/\bcompetition\b|\bcontest\b|\bchallenge\b|\bolympiad\b/.test(t)) return "competition";
  if (/\bgrant\b/.test(t)) return "grant";
  if (/\binternship\b/.test(t)) return "internship";
  if (/\bjob\b|\bexpert\b|\bresearcher\b/.test(t)) return "remote job";
  if (/\btool\b|\bapi\b/.test(t)) return "free tool";
  if (/\baccount\b|\bcard\b/.test(t)) return "banking offer";
  const labels: Record<string, string> = {
    scholarships: "scholarship",
    grants: "grant",
    internships: "internship",
    hackathons: "hackathon",
    competitions: "competition",
    jobs: "remote job",
    "ai-tools": "free AI tool",
    cloud: "cloud offer",
    software: "software offer",
    banking: "banking offer",
    crypto: "crypto and Web3 opportunity",
  };
  return labels[d.track] ?? "opportunity";
}

/** Short value clause for list lines: the headline figure only.
 *  Splits on the first colon or semicolon outside parentheses, so
 *  "$250,000 ... (grand prize $55,000; $10,000 x 13 first places)"
 *  is not sliced mid-parenthesis by the semicolon inside it. */
function valueClause(d: ResolvedDeal): string {
  const value = clean(d.estimatedValue).trim();
  if (/^no cash (?:prize )?stated\b/i.test(value)) return "There is no cash prize";
  let depth = 0;
  let head = value;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if ((ch === ":" || ch === ";") && depth === 0) {
      head = value.slice(0, i);
      break;
    }
  }
  let out = head.trim().replace(/\s*\+\s*/g, " plus ");
  const open = (out.match(/\(/g) ?? []).length;
  const close = (out.match(/\)/g) ?? []).length;
  if (open > close) out = out.slice(0, out.lastIndexOf("(")).trim();
  return out;
}

/** The value as a natural sentence. "No cash stated" is rephrased,
 *  never printed raw as an opening. */
function valueSentence(d: ResolvedDeal): string {
  const value = clean(d.estimatedValue).trim();
  // clean() turns the em dash into a comma, so "No cash stated — ..."
  // arrives here as "No cash stated, ...".
  const noCash = value.match(/^no cash (?:prize )?stated\s*[,—–-]\s*(.+)$/i);
  const noun = dealNoun(d);
  if (noCash) {
    const rest = proseList(noCash[1].trim());
    return `There is no cash prize. The ${noun} offers ${lowerFirst(rest)}.`;
  }
  const withPlus = value.replace(/\s*\+\s*/g, " plus ").replace(/[.;\s]+$/, "");
  return `It offers ${lowerFirst(withPlus)}.`;
}

/** Who the listing is for: the first clause of the eligibility text,
 *  with "Open to" and "Listing states" lead-ins removed. */
function audienceClause(d: ResolvedDeal): string {
  const a = firstClause(d.eligibility);
  return a
    .replace(/^listing states\s+/i, "")
    .replace(/^open to\s+/i, "")
    .trim();
}

/** Requirements that add something new: clauses not already covered
 *  by the eligibility text or the action steps. Returns "" when the
 *  requirements only repeat them. */
function requirementsProse(d: ResolvedDeal): string {
  const reqText = clean(d.requirements).trim();
  if (!reqText) return "";
  const contentWords = (s: string): Set<string> =>
    new Set(s.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const eligWords = contentWords(d.eligibility);
  const stepWords = contentWords(d.actionSteps);
  const kept = clauses(reqText).filter((c) => {
    const words = contentWords(c);
    if (words.size === 0) return false;
    const inElig =
      [...words].filter((w) => eligWords.has(w)).length / words.size;
    const inSteps =
      [...words].filter((w) => stepWords.has(w)).length / words.size;
    return inElig < 0.6 && inSteps < 0.6;
  });
  if (kept.length === 0) return "";
  const items = proseItems(kept.join(", ")).map(normalizeFragment);
  const joined =
    items.length <= 1
      ? items[0] ?? ""
      : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  return shorten(joined, 260).replace(/[.;\s]+$/, "");
}

/** Eligibility and requirements merged into one clean sentence, never
 *  printed back to back as raw fields. */
function whoSentence(d: ResolvedDeal): string {
  const a = audienceClause(d);
  const req = requirementsProse(d);
  if (!a && !req) return "";
  if (!a) return `Applicants need ${req}.`;
  if (/^open in\b/i.test(a)) {
    return req
      ? `It is ${a}, and applicants need ${req}.`
      : `It is ${a}.`;
  }
  return req
    ? `It is for ${a}, and applicants need ${req}.`
    : `It is for ${a}.`;
}

/** Numbered action steps ("1. ... 2. ...") as flowing prose. */
function stepsProse(d: ResolvedDeal): string {
  const raw = clean(d.actionSteps).trim();
  if (!raw) return "";
  const parts = raw
    .split(/\d+\.\s*/)
    .map((s) => s.trim().replace(/[.;\s]+$/, ""))
    .filter((s) => s.length > 0);
  if (parts.length === 0) return "";
  const lowered = parts.map(lowerFirst);
  if (lowered.length === 1) return `To apply, ${lowered[0]}.`;
  // The last step often already contains ", then ...": turn it into
  // ", followed by ..." so the sentence flows.
  const last = lowered[lowered.length - 1];
  const split = last.split(/,\s*then\s+/i);
  if (split.length > 1) {
    const steps = [...lowered.slice(0, -1), split[0]];
    return `To apply, ${steps.join(", ")}, followed by ${split[1]}.`;
  }
  return `To apply, ${lowered.slice(0, -1).join(", ")}, then ${lowered[lowered.length - 1]}.`;
}

/** One listing as a clean list item: title on its own line, one short
 *  line saying what it offers, the closing date on its own line at the
 *  bottom of the item, then the official source link on its own line.
 *  The deadline is never packed into the description sentence and a
 *  raw URL is never printed. Pass an index for numbered lists. */
function dealItem(d: ResolvedDeal, index?: number): string {
  const title =
    index === undefined
      ? `**${clean(d.title)}**`
      : `${index}. **${clean(d.title)}**`;
  const value = shorten(valueClause(d), 90).replace(/[.;\s]+$/, "");
  return [title, `${value}.`, `${closesClause(d)}.`, `[Official source](${d.sourceUrl})`].join("\n");
}

/** Short title for comparison sentences: drop parentheticals and any
 *  subtitle after a dash, when the first part stands on its own. */
function shortTitle(d: ResolvedDeal): string {
  const t = clean(d.title)
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (const sep of [/\s+[—–-]\s+/, /,\s+/]) {
    const parts = t.split(sep);
    if (parts.length > 1 && parts[0].trim().split(/\s+/).length >= 3) {
      return parts[0].trim();
    }
  }
  return t;
}

const REGIONS: [RegExp, string][] = [
  [/germany/i, "Germany"],
  [/africa/i, "Africa"],
  [/\buk\b/i, "the UK"],
  [/europe/i, "Europe"],
  [/usa|united states|america/i, "the USA"],
  [/nigeria/i, "Nigeria"],
  [/rwanda/i, "Rwanda"],
  [/kenya/i, "Kenya"],
  [/france/i, "France"],
  [/hungary/i, "Hungary"],
  [/canada/i, "Canada"],
  [/china/i, "China"],
  [/india/i, "India"],
  [/australia/i, "Australia"],
  [/worldwide|global/i, "anywhere in the world"],
];

/** The destination a listing is for, from its title and eligibility. */
function dealRegion(d: ResolvedDeal): string | null {
  const text = `${d.title} ${d.eligibility}`;
  for (const [re, name] of REGIONS) if (re.test(text)) return name;
  return null;
}

/** The closing sentence of a comparison: the real main difference,
 *  destination first, then funding, then deadline. */
function closingDifference(named: ScoredDeal[]): string {
  const withRegion = named
    .map((s) => ({ s, region: dealRegion(s.d) }))
    .filter((x): x is { s: ScoredDeal; region: string } => x.region !== null);
  const first = withRegion[0];
  const other = withRegion.find((x) => x.region !== first?.region);
  if (first && other) {
    const inA =
      first.region === "anywhere in the world"
        ? "open anywhere in the world"
        : `in ${first.region}`;
    const inB =
      other.region === "anywhere in the world"
        ? "open anywhere in the world"
        : `in ${other.region}`;
    return `The main difference is destination: ${shortTitle(first.s.d)} is ${inA}, while ${shortTitle(other.s.d)} is ${inB}.`;
  }
  const valued = named
    .filter((s) => s.d.valueUsd !== null)
    .sort((a, b) => (b.d.valueUsd ?? 0) - (a.d.valueUsd ?? 0));
  if (
    valued.length >= 2 &&
    valued[0].d.valueUsd !== valued[valued.length - 1].d.valueUsd
  ) {
    return `${shortTitle(valued[0].d)} lists the larger award at ${valueClause(valued[0].d)}.`;
  }
  const dated = named
    .filter((s) => s.d.expiresOn)
    .sort((a, b) => bySoonest(a.d, b.d));
  if (
    dated.length >= 2 &&
    dated[0].d.expiresOn !== dated[dated.length - 1].d.expiresOn
  ) {
    return `${shortTitle(dated[0].d)} closes first, on ${formatDate(dated[0].d.expiresOn as string)}, while ${shortTitle(dated[dated.length - 1].d)} runs until ${formatDate(dated[dated.length - 1].d.expiresOn as string)}.`;
  }
  return "They differ mainly in eligibility and focus, so check the official source for the one that fits you.";
}

function bySoonest(a: ResolvedDeal, b: ResolvedDeal): number {
  return (daysLeft(a) ?? 99) - (daysLeft(b) ?? 99);
}

/** Expired listings are not answered about. */
function activeDeals(deals: ResolvedDeal[]): ResolvedDeal[] {
  return deals.filter((d) => {
    const left = daysLeft(d);
    return left === null || left >= 0;
  });
}

function titleHits(d: ResolvedDeal, tokens: string[]): number {
  const titleWords = new Set(d.title.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  let n = 0;
  for (const t of tokens) {
    const forms = wordVariants(t);
    // Generic category words ("scholarship", "competition") do not make
    // a deal a named match: "Mastercard Edinburgh scholarship" must not
    // match a Mastercard deal just because its title says "Scholarship".
    if (forms.some((f) => GENERIC_SUBJECT.has(f))) continue;
    if (forms.some((f) => titleWords.has(f))) n += 1;
  }
  return n;
}

interface ScoredDeal {
  d: ResolvedDeal;
  score: number;
  hits: number;
}

function scoreAll(deals: ResolvedDeal[], tokens: string[]): ScoredDeal[] {
  return deals
    .map((d) => ({ d, score: scoreDeal(d, tokens), hits: titleHits(d, tokens) }))
    .sort((a, b) => b.score - a.score || bySoonest(a.d, b.d));
}

/** A deal is a confident match when its title carries the question's
 *  words, or its score is high and clearly ahead of the runner-up. */
function isStrong(top: ScoredDeal, second: ScoredDeal | undefined): boolean {
  if (top.hits >= 2) return true;
  return top.score >= 5 && (!second || top.score - second.score >= 2);
}

/** The one deal a question is really about, when it names one
 *  confidently ("how can a physics graduate apply for the Turing
 *  Physics job"), or null when it asks about a kind of opportunity
 *  ("jobs a physics student can apply for"). */
export function strongDealMatch(
  deals: ResolvedDeal[],
  question: string,
): ResolvedDeal | null {
  const tokens = tokenize(question);
  const scored = scoreAll(activeDeals(deals), tokens);
  const top = scored[0];
  if (top && isStrong(top, scored[1])) return top.d;
  return null;
}

/** Whether the question compares two or more named deals. */
export function isComparisonQuestion(question: string): boolean {
  return COMPARISON_RE.test(question);
}

/** Lowercase the first letter, for flowing text after a lead-in. */
function lowerFirst(text: string): string {
  const t = text.trim();
  if (!t) return t;
  const first = t.search(/[A-Za-z]/);
  if (first < 0) return t;
  return t.slice(0, first) + t[first].toLowerCase() + t.slice(first + 1);
}

/** Full brief of one deal, written as natural prose: an opening that
 *  says what it is and who it is for, the value in plain words, the
 *  deadline, who it is for and what it takes in one merged sentence,
 *  the steps as flowing prose, and the official source on its own
 *  line. Never opens with a raw field value and never prints
 *  eligibility and requirements back to back. */
function singleDealReply(d: ResolvedDeal): string {
  const title = clean(d.title);
  const body = [
    `The **${title}** is a free ${dealNoun(d)}.`,
    valueSentence(d),
    deadlineSentence(d),
  ];
  const who = whoSentence(d);
  if (who) body.push(who);
  const steps = stepsProse(d);
  if (steps) body.push(steps);
  return `${body.join(" ")}\n\n[Official source](${d.sourceUrl})`;
}

type DealField = "deadline" | "value" | "requirements" | "steps";

function detectField(question: string): DealField | null {
  const q = question.toLowerCase();
  if (/\b(deadline|deadlines|when (does|do|is|will)|close|closes|closing|expires|expiry|due|last date)\b/.test(q)) return "deadline";
  if (/\b(how much|worth|prize|prizes|pay|pays|salary|amount|value|reward|win|winning)\b/.test(q)) return "value";
  if (/\b(requirement|requirements|eligible|eligibility|qualify|qualification|who can|who is eligible|need|needs)\b/.test(q)) return "requirements";
  if (/\b(how (do i|to)|apply|join|register|sign ?up|steps|get started|participate|take part)\b/.test(q)) return "steps";
  return null;
}

function fieldReply(d: ResolvedDeal, field: DealField): string {
  const title = `**${clean(d.title)}**`;
  switch (field) {
    case "deadline":
      return `${title}\n\n${deadlineSentence(d)} ${valueSentence(d)}\n\n[Official source](${d.sourceUrl})`;
    case "value":
      return `${title}\n\n${valueSentence(d)} ${deadlineSentence(d)}\n\n[Official source](${d.sourceUrl})`;
    case "requirements": {
      const who = whoSentence(d);
      return `${title}\n\n${who ? `${who} ` : ""}${deadlineSentence(d)}\n\n[Official source](${d.sourceUrl})`;
    }
    case "steps": {
      const steps = stepsProse(d);
      return `${title}\n\n${steps ? `${steps} ` : ""}${deadlineSentence(d)}\n\n[Official source](${d.sourceUrl})`;
    }
  }
}

const COMPARISON_RE = /\bcompare\b|\bvs\.?\b|versus|which is better|difference between/i;

/** Side-by-side facts for each named deal, in tidy blocks with
 *  matching facts per deal, plus one closing sentence on the main
 *  difference. No winner is picked. */
function comparisonReply(named: ScoredDeal[]): string {
  const lines = ["Here is how they compare:", ""];
  for (const s of named) {
    const d = s.d;
    lines.push(`**${clean(d.title)}**`);
    lines.push(valueSentence(d));
    lines.push(deadlineSentence(d));
    const a = audienceClause(d);
    if (a) {
      lines.push(/^open in\b/i.test(a) ? `It is ${a}.` : `It is for ${a}.`);
    }
    lines.push(`[Official source](${d.sourceUrl})`, "");
  }
  lines.push(closingDifference(named));
  return lines.join("\n").trimEnd();
}

/** Choice and comparison questions ("which is best", "compare X and Y",
 *  "what is the difference between X and Y"): a judgment across deals,
 *  never a single-deal question, so the fit exception in
 *  tryDeterministic never applies to them. */
const CHOICE_RE = /\b(which .* (best|better|worst)|compar(e|ing|ison)|versus|\bvs\.?\b|difference between)\b/i;

/** Questions that need judgment or a recommendation go to the model,
 *  never to the deterministic layer. Fit phrasing counts too: "jobs
 *  well aligned with my course of study" is a judgment about which
 *  jobs fit the field, not a request for the closest keyword match.
 *  Explanation and advice phrasing counts as well: "explain ...",
 *  "why is ...", "should I learn German" are not list requests. */
const JUDGMENT_RE = /\b(should i|should we|recommend|suggest|best for me|right for me|good for me|which (one )?should|what should (i|you|we)|fits? (a|an|me|my)|suited? (for|to)|help me (choose|pick|decide)|aligned? (with|to)|match(es)? (my|me)|relevant to (my|me)|for my (course|degree|field|background|study)|explain|why (is|are|do|does|did|would|should|can|could|isn't|aren't)|how (does|do) (it|this|that|they|the|one)|what('| i)s the (best|better|difference|worst)|do i (need|have to)|is it (better|best|smarter|worth))\b/i;

/** A leading correction from a spoken follow-up ("No. I meant ...",
 *  "No, I mean ..."): the "No" corrects the previous answer, it is
 *  not part of the question. Strip it before intent detection so a
 *  voice correction is read exactly like the typed question. The
 *  transcript itself is unchanged; only detection sees the stripped
 *  form, so voice and typed input take the same path. */
function stripCorrectionPrefix(question: string): string {
  return question
    .replace(
      /^\s*(no[,.]?\s+)?(i meant|i mean|what i meant|what i mean|i was asking (about|for))\b\s*/i,
      "",
    )
    .trim();
}

/** Fields of study a question can name, in question order. The first
 *  match wins; a question naming two fields is rare, and the
 *  shortlist ranks on the named one. */
const FIELD_ALIASES: [RegExp, string][] = [
  [/computer science|computing/i, "computer science"],
  [/data science/i, "data science"],
  [/physics/i, "physics"],
  [/chemistry/i, "chemistry"],
  [/biochemistry/i, "biochemistry"],
  [/biology|biological/i, "biology"],
  [/mathematics|\bmaths?\b/i, "mathematics"],
  [/mechanical engineering|electrical engineering|civil engineering/i, "engineering"],
  [/engineering/i, "engineering"],
  [/medicine|medical/i, "medicine"],
  [/nursing/i, "nursing"],
  [/pharmacy/i, "pharmacy"],
  [/law|legal/i, "law"],
  [/business/i, "business"],
  [/economics/i, "economics"],
  [/finance|accounting/i, "finance"],
  [/software|programming|coding/i, "software"],
  [/psychology/i, "psychology"],
  [/agriculture|agronomy/i, "agriculture"],
  [/architecture/i, "architecture"],
  [/journalism|media/i, "media"],
  [/design/i, "design"],
  [/\bart\b/i, "art"],
  [/geology/i, "geology"],
  [/astronomy/i, "astronomy"],
  [/statistics/i, "statistics"],
  [/linguistics/i, "linguistics"],
  [/history/i, "history"],
  [/philosophy/i, "philosophy"],
  [/marketing/i, "marketing"],
  [/tourism|hospitality/i, "tourism"],
];

/** The field a question names, if it names one. Exported so the
 *  route can build the fit shortlist and the fit prompt around it. */
export function detectFieldOfStudy(question: string): string | null {
  const text = stripCorrectionPrefix(question);
  for (const [re, field] of FIELD_ALIASES) {
    if (re.test(text)) return field;
  }
  return null;
}

export type ApplicantLevel = "student" | "graduate" | "both";

/** Whether the asker is a current student, a graduate, or both
 *  ("a physics student ... or a physics graduate"). */
export function detectApplicantLevel(question: string): ApplicantLevel | null {
  const q = stripCorrectionPrefix(question).toLowerCase();
  const student = /\b(student|students|undergraduate|undergraduates|undergrad)\b/.test(q);
  const graduate = /\b(graduate|graduates|graduated)\b/.test(q);
  if (student && graduate) return "both";
  if (student) return "student";
  if (graduate) return "graduate";
  return null;
}

const APPLICANT_RE =
  /\b(student|students|undergraduate|undergraduates|undergrad|graduate|graduates|graduated|postgraduate|postgraduates|masters|msc|phd)\b/i;
const APPLY_LANG_RE =
  /\b(apply|applies|applying|application|eligible|eligibility|qualify|qualifies|qualifying|fit|fits|fitting|suited|suitable)\b/i;
const FOR_APPLICANT_RE =
  /\bfor\s+(a\s+|an\s+|the\s+)?[a-z]+(?:\s+[a-z]+){0,1}\s+(student|students|graduate|graduates|undergraduate|undergraduates)\b/i;

/** A fit question: "jobs that a physics student can apply for",
 *  "scholarships for a chemistry graduate", "what grants can a law
 *  student apply for". It names a field of study (or "my field")
 *  AND an applicant (student / graduate) AND apply / eligibility /
 *  fit language, or the "for a <field> student/graduate"
 *  construction. These must never be answered with the whole track:
 *  the old code read only the track word ("jobs") and returned all
 *  48 jobs, soonest first, with the field ignored entirely. */
export function isFitQuestion(question: string): boolean {
  const text = stripCorrectionPrefix(question);
  const field = detectFieldOfStudy(text);
  const myField = /\bmy\s+(field|course|degree|background|study|major)\b/i.test(text);
  if (!field && !myField) return false;
  if (!APPLICANT_RE.test(text)) return false;
  if (APPLY_LANG_RE.test(text)) return true;
  if (FOR_APPLICANT_RE.test(text)) return true;
  if (/\bcan\s+(i|a|an|we|you)\b/i.test(text)) return true;
  return false;
}

const ABOUT_RE = /^\s*(tell me about|what is|what's|whats|details of|tell me more about)\b/i;

/** Generic category words: a subject made only of these is not a named
 *  opportunity, so "tell me about scholarships" is a track question,
 *  not an absent listing. */
const GENERIC_SUBJECT = new Set([
  "scholarship", "scholarships", "grant", "grants", "hackathon",
  "hackathons", "competition", "competitions", "job", "jobs", "tool",
  "tools", "program", "programme", "programs", "programmes",
  "opportunity", "opportunities", "deal", "deals", "list", "site",
  "offer", "offers", "crypto", "software", "banking", "cloud", "ai",
]);

function extractSubject(question: string): string {
  let s = question.replace(/^\s*(tell me about|what is|what's|whats|details of|tell me more about)\s*/i, "");
  s = s.replace(/\s+(on this site|on the site|here)\s*$/i, "");
  s = s.replace(/^\s*(this|that|the)\s+/i, "");
  return s.trim();
}

function absentReply(
  subject: string,
  closest: ScoredDeal[],
  track?: DisplayTrack | null,
): string {
  const lines = [`I could not find ${subject} on the site.`];
  // The closest matches are drawn from the kind the user asked about
  // only: a jobs question must never be answered with scholarships.
  const inTrack = track
    ? closest.filter((s) => s.d.track === track)
    : closest;
  if (inTrack.length > 0) {
    lines.push("", "The closest matches are:", "");
    for (const s of inTrack) lines.push(dealItem(s.d), "");
  }
  lines.push("Check the site for the full list of opportunities.");
  return lines.join("\n").trimEnd();
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june", "july",
  "august", "september", "october", "november", "december",
];

interface WindowFilter {
  label: string;
  predicate: (d: ResolvedDeal) => boolean;
}

/** A specific deadline window: a named month, this week, this month,
 *  next week or next month. */
function detectWindow(question: string): WindowFilter | null {
  const q = question.toLowerCase();
  const yearMatch = q.match(/\b(20\d{2})\b/);
  const now = new Date();
  const year = yearMatch ? Number(yearMatch[1]) : now.getFullYear();
  for (let i = 0; i < MONTHS.length; i++) {
    if (!new RegExp(`\\b${MONTHS[i]}\\b`).test(q)) continue;
    // "may" is also a verb; only treat it as a month with a deadline cue.
    if (MONTHS[i] === "may" && !DEADLINE_WORDS.test(question)) continue;
    if (!DEADLINE_WORDS.test(question) && !/\b(which|list|show|find|any|what)\b/i.test(question)) return null;
    const mm = String(i + 1).padStart(2, "0");
    const prefix = `${year}-${mm}`;
    const name = `${MONTHS[i][0].toUpperCase()}${MONTHS[i].slice(1)}`;
    return {
      label: `in ${name} ${year}`,
      predicate: (d) => d.expiresOn !== null && d.expiresOn.startsWith(prefix),
    };
  }
  if (/\bthis week\b/.test(q)) {
    return {
      label: "this week",
      predicate: (d) => {
        const l = daysLeft(d);
        return l !== null && l >= 0 && l <= 7;
      },
    };
  }
  if (/\bnext week\b/.test(q)) {
    return {
      label: "next week",
      predicate: (d) => {
        const l = daysLeft(d);
        return l !== null && l > 7 && l <= 14;
      },
    };
  }
  if (/\bthis month\b/.test(q)) {
    const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return {
      label: "this month",
      predicate: (d) => d.expiresOn !== null && d.expiresOn.startsWith(prefix),
    };
  }
  if (/\bnext month\b/.test(q)) {
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const prefix = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    return {
      label: "next month",
      predicate: (d) => d.expiresOn !== null && d.expiresOn.startsWith(prefix),
    };
  }
  return null;
}

type CostFilter = "truly-free" | "free-tier" | "free-trial-card";

function detectCost(question: string): { cost: CostFilter; label: string } | null {
  const q = question.toLowerCase();
  if (/\bno card\b|without (a )?card|card-free|no card needed|no card required/.test(q)) {
    return { cost: "truly-free", label: "truly free, no card needed" };
  }
  if (/\btruly free\b|completely free\b|totally free\b/.test(q)) {
    return { cost: "truly-free", label: "truly free" };
  }
  if (/\bfree trial\b/.test(q)) return { cost: "free-trial-card", label: "free trial" };
  if (/\bfree tier\b/.test(q)) return { cost: "free-tier", label: "free tier" };
  return null;
}

function wordVariants(w: string): string[] {
  const out = new Set([w]);
  if (w.endsWith("s") && !w.endsWith("ss")) out.add(w.slice(0, -1));
  out.add(`${w}s`);
  if (w.endsWith("ian")) out.add(`${w.slice(0, -2)}a`);
  if (w.endsWith("ia")) out.add(`${w}n`);
  if (w === "women") out.add("woman");
  if (w === "men") out.add("man");
  return [...out];
}

function eligibilityMatches(text: string, word: string): boolean {
  const lower = text.toLowerCase();
  return wordVariants(word).some((v) => lower.includes(v));
}

/** Words after "for" in a question like "scholarships for women". */
function detectEligibility(question: string): string[] | null {
  const m = question.match(/\bfor\s+([a-z]{3,}(?:\s+[a-z]{3,})?)/i);
  if (!m) return null;
  const words = m[1]
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => !["the", "and", "all", "any", "more", "with"].includes(w));
  return words.length > 0 ? words : null;
}

/** English-language tests a listing can require: test names plus
 *  "proof of English" phrasing. Bare "English" is deliberately NOT
 *  a match: many listings say courses are taught in English without
 *  asking for a test, and treating that as a requirement would hide
 *  most of the list. */
const ENGLISH_TEST_RE =
  /\b(ielts|toefl|duolingo|toeic|pte academic|cambridge english|english (language )?(test|exam|proficiency|certificate|certification)|proof of english)\b/i;

/** Requirement kinds a list question can filter on. This is the
 *  general mechanism, not one fix for one question: each kind has
 *  the words that trigger it in a question, and a test for whether a
 *  listing requires it, read from its requirements and eligibility.
 *  A new requirement is one entry here, not a new branch, and it
 *  works for every track, because the track comes from the question,
 *  not from the kind. The title is never checked: a title never
 *  states a requirement. */
interface RequirementKind {
  id: string;
  /** Phrase for the reply header, e.g. "an English test (IELTS, TOEFL or Duolingo)". */
  label: string;
  /** The question asks about this kind when it matches. */
  questionRe: RegExp;
  /** The listing requires it when this returns true. */
  dealRequires: (d: ResolvedDeal) => boolean;
}

const REQUIREMENT_KINDS: RequirementKind[] = [
  {
    id: "english-test",
    label: "an English test (IELTS, TOEFL or Duolingo)",
    questionRe: ENGLISH_TEST_RE,
    dealRequires: (d) =>
      ENGLISH_TEST_RE.test(`${d.requirements} ${d.eligibility}`),
  },
  {
    id: "degree",
    label: "a degree",
    // "master's" alone is a level ("master's scholarship"), not a
    // requirement, so it does not trigger: the question must name
    // "degree", "bachelor", "PhD", "doctorate" or "diploma".
    questionRe: /\b(degree|bachelor'?s?|phd|doctorate|diploma)\b/i,
    dealRequires: (d) =>
      /\b(degree|bachelor'?s?|master'?s degree|phd|doctorate|diploma)\b/i.test(
        `${d.requirements} ${d.eligibility}`,
      ),
  },
  {
    id: "experience",
    label: "experience",
    questionRe: /\b(experience|entry[- ]level)\b/i,
    dealRequires: (d) => {
      const text = `${d.requirements} ${d.eligibility}`.toLowerCase();
      // "entry level" and "no experience" in the listing mean
      // experience is NOT required, so they do not count as
      // requiring it.
      if (/\b(entry[- ]level|no experience)\b/.test(text)) return false;
      return /\bexperience\b/.test(text);
    },
  },
  {
    id: "bank-account",
    label: "a bank account",
    // "bank" alone is a track word (banking products), not a
    // requirement, so the question must name the full phrase
    // "bank account" (or "bank details").
    questionRe: /\b(bank account|bank details|banking details)\b/i,
    dealRequires: (d) =>
      /\b(bank account|bank details|banking details)\b/i.test(
        `${d.requirements} ${d.eligibility}`,
      ),
  },
];

/** The direction of a requirement question: "none" for "no IELTS",
 *  "without Duolingo", "doesn't require a degree"; "required" for
 *  "which scholarships require IELTS"; null when the question states
 *  no direction ("what is IELTS"), which is not a filter. The
 *  negation check runs first, so "doesn't require IELTS" reads as
 *  "none", not "required". */
function requirementDirection(
  question: string,
): "none" | "required" | null {
  // Bare "don't"/"doesn't"/"do not"/"not" are in here, not just the
  // full phrases: "jobs that don't require a degree" must read as
  // "none", and the old list only had "doesn't require", so "don't
  // require" fell through to "required".
  if (
    /\b(no|without|doesn'?t|don'?t|do not|does not|not|never|waived|waiver|exempt|free of)\b/i.test(
      question,
    )
  ) {
    return "none";
  }
  if (
    /\b(requires?|required|need|needs|must have|with|accepts?)\b/i.test(
      question,
    )
  ) {
    return "required";
  }
  return null;
}

/** The requirement kind a question filters on, with its direction,
 *  or null when it filters on none of the known kinds. A question
 *  that mentions a kind without a direction is not a filter. */
export function detectRequirement(
  question: string,
): { kind: RequirementKind; mode: "none" | "required" } | null {
  const mode = requirementDirection(question);
  if (!mode) return null;
  for (const kind of REQUIREMENT_KINDS) {
    if (kind.questionRe.test(question)) return { kind, mode };
  }
  return null;
}

/** The track a requirement question is about, read from the head of
 *  the question, before the constraint clause ("grants that don't
 *  require a bank account" -> grants). Reading the whole question
 *  lets the constraint's own words hijack the track: "bank account"
 *  counts as banking and outvotes "grants", so the model is shown
 *  banking products for a grants question. Falls back to the whole
 *  question when the head names no track. */
const CONSTRAINT_START_RE =
  /\b(that\s+don'?t|that\s+doesn'?t|that\s+do\s+not|that\s+does\s+not|without|requiring|requires?|needs?)\b/i;

export function detectRequirementTrack(question: string): DisplayTrack | null {
  const idx = question.search(CONSTRAINT_START_RE);
  const head = idx >= 0 ? question.slice(0, idx) : question;
  return detectTrack(tokenize(head)) ?? detectTrack(tokenize(question));
}

/** The deals matching a requirement question, soonest closing first:
 *  the detected track when one is named, the named field when one
 *  is, and the requirement filter itself. Returns null when the
 *  question is not a requirement question for a known kind. A
 *  listing counts as not requiring something when neither its
 *  requirements nor its eligibility mentions it. */
export function requirementSubset(
  active: ResolvedDeal[],
  question: string,
): { deals: ResolvedDeal[]; kind: RequirementKind; mode: "none" | "required" } | null {
  const found = detectRequirement(question);
  if (!found) return null;
  const track = detectRequirementTrack(question);
  const field = detectFieldOfStudy(question);
  let subset = active.filter((d) =>
    found.mode === "none" ? !found.kind.dealRequires(d) : found.kind.dealRequires(d),
  );
  if (track) subset = subset.filter((d) => d.track === track);
  if (field) subset = subset.filter((d) => fieldListFits(d, field));
  return {
    deals: [...subset].sort(bySoonest),
    kind: found.kind,
    mode: found.mode,
  };
}

/** Whether a question is a list question with a requirement
 *  constraint ("jobs that don't require a degree", "grants without
 *  a bank account"). This is the broad detector the fallback uses:
 *  it fires for requirement words even when no known kind matches,
 *  so a question about a requirement Scout has no filter for still
 *  does not get a generic track list. Count questions are not list
 *  questions, and a question with no track has no list to filter. */
export function isRequirementQuestion(question: string): boolean {
  if (/\bhow many\b/i.test(question)) return false;
  if (detectRequirementTrack(question) === null) return false;
  return /\b(requires?|required|requiring|without|doesn'?t|don'?t|do not|does not|need|needs|must|\bno\b)\b/i.test(
    question,
  );
}

/** The representative sample a requirement question is judged from
 *  when no deterministic filter covers it: the asked track's deals
 *  (the named field's, when one is named), soonest closing first.
 *  The model reads each listing's requirements from this sample and
 *  applies the question's requirement itself, so the sample is
 *  deliberately not keyword-ranked: ranking by the requirement's
 *  words would put the listings that mention it first, which is the
 *  wrong end for a "no X" question. */
export function requirementShortlist(
  active: ResolvedDeal[],
  question: string,
): ResolvedDeal[] {
  const track = detectRequirementTrack(question);
  const field = detectFieldOfStudy(question);
  let subset = active;
  if (track) subset = subset.filter((d) => d.track === track);
  if (field) subset = subset.filter((d) => fieldListFits(d, field));
  return [...subset].sort(bySoonest);
}

/** A list question with a requirement constraint ("jobs that don't
 *  require a degree", "grants without a bank account"). The
 *  single-deal branches must not answer these: the question asks for
 *  a list, not for the one deal whose title happens to contain the
 *  requirement word ("Bachelor's or Master's degree" in a job
 *  title). A question about one named deal ("does the Turing
 *  Statistics Trainer require a degree?") names no list, so it
 *  still goes to the single-deal branches. */
function isRequirementListQuestion(question: string): boolean {
  if (
    detectRequirement(question) === null &&
    !isRequirementQuestion(question)
  ) {
    return false;
  }
  if (/\b(list|show|find|give|bring|get)\b/i.test(question)) return true;
  return /\b(scholarships|grants|internships|hackathons|competitions|jobs|tools|tokens|nfts|opportunities|deals)\b/i.test(
    question,
  );
}

function detectTrack(tokens: string[]): DisplayTrack | null {
  let best: DisplayTrack | null = null;
  let bestHits = 0;
  for (const [track, words] of Object.entries(TRACK_WORDS)) {
    const hits = words.filter((w) => tokens.includes(w)).length;
    if (hits > bestHits) {
      bestHits = hits;
      best = track as DisplayTrack;
    }
  }
  return best;
}

/** The kind of opportunity a question asks about, if it names one.
 *  Exported so the route can restrict judgment guarantees to the
 *  asked kind. */
export function detectQuestionTrack(question: string): DisplayTrack | null {
  return detectTrack(tokenize(question));
}

const VALUE_RE = /\b(biggest|largest|highest|most valuable|best.?paid|highest.?paying|top prizes?|richest|most money)\b/i;

/** "1 opportunity" / "3 opportunities". */
function oppCount(n: number): string {
  return n === 1 ? "1 opportunity" : `${n} opportunities`;
}

function isAre(n: number): string {
  return n === 1 ? "is" : "are";
}

function singularLabel(label: string): string {
  const lower = label.toLowerCase();
  if (lower.endsWith("ss")) return label;
  if (lower.endsWith("s")) return label.slice(0, -1);
  return label;
}

/** "1 scholarship" / "3 scholarships" / "5 opportunities". */
function countLabel(track: DisplayTrack | null, n: number): string {
  if (!track) return oppCount(n);
  const base = (TRACK_LABELS[track] ?? track).toLowerCase();
  return n === 1 ? `1 ${singularLabel(base)}` : `${n} ${base}`;
}

/** Header plus numbered deal items, with a blank line between items
 *  so each one reads as its own entry. The default is 10; a question
 *  that asks for a specific number passes its count as the limit.
 *  When more items match than are shown, the reply says how many
 *  and how to see them, so a "167 in total" header followed by 10
 *  items never reads as the whole list. An exact count ("top 3")
 *  suppresses that line: the contract is exactly that many and
 *  nothing about the total. */
function listReply(
  header: string,
  items: ResolvedDeal[],
  limit = 10,
  exact = false,
): string {
  const lines = [header, ""];
  const shown = items.slice(0, limit);
  shown.forEach((d, i) => {
    lines.push(dealItem(d, i + 1), "");
  });
  const rest = items.length - shown.length;
  if (rest > 0 && !exact) {
    lines.push(
      `There ${rest === 1 ? "is" : "are"} ${rest} more after these. Ask "show me more" to see them.`,
    );
  }
  return lines.join("\n").trimEnd();
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10,
};
const WORD_NUMBER_RE = "(one|two|three|four|five|six|seven|eight|nine|ten)";
const CATEGORY_NOUNS =
  "grants|scholarships|hackathons|competitions|jobs|opportunities|deals|tools";

/** The number of items a question explicitly asks for ("top 3",
 *  "give me 5", "three grants"), or null when it asks for none. A
 *  reply must list exactly this many and say nothing about the
 *  total: "top 3 grants" is 3 grants, not 5, and never "18 in
 *  total". Capped at 10: a longer list cannot fit the 250-word
 *  answer format, and the rest surface through "show me more". */
export function requestedCount(question: string): number | null {
  const q = question.toLowerCase();
  const cap = (n: number) => (n >= 1 && n <= 10 ? n : n > 10 ? 10 : null);
  let m = q.match(/\btop\s+(\d{1,2})\b/);
  if (m) return cap(Number(m[1]));
  m = q.match(new RegExp(`\\btop\\s+${WORD_NUMBER_RE}\\b`));
  if (m) return WORD_NUMBERS[m[1]];
  m = q.match(/\b(\d{1,2})\s+top\b/);
  if (m) return cap(Number(m[1]));
  m = q.match(
    new RegExp(`\\b(?:first|next)\\s+(\\d{1,2})\\s+(?:${CATEGORY_NOUNS})\\b`),
  );
  if (m) return cap(Number(m[1]));
  m = q.match(/\b(?:give|show|list|find|bring|get)\s+(?:me\s+|us\s+)?(\d{1,2})\b/);
  if (m) return cap(Number(m[1]));
  m = q.match(new RegExp(`\\b(\\d{1,2})\\s+(?:${CATEGORY_NOUNS})\\b`));
  if (m) return cap(Number(m[1]));
  m = q.match(new RegExp(`\\b${WORD_NUMBER_RE}\\s+(?:${CATEGORY_NOUNS})\\b`));
  if (m) return WORD_NUMBERS[m[1]];
  return null;
}

/** "grants" / "remote jobs" / "opportunities": the plural label for
 *  a track, without any count, for count-requested headers. */
function pluralLabel(track: DisplayTrack | null): string {
  if (!track) return "opportunities";
  return TRACK_LABELS[track] ?? track;
}

/** Trim a model reply to exactly n numbered items: keep the opening
 *  line and the first n items, drop any extra items and anything
 *  after them. The model is told "exactly N", but it sometimes lists
 *  more anyway; this enforces the contract deterministically.
 *  Returns the reply unchanged when it has n or fewer numbered
 *  items, or none at all. */
export function trimToCount(reply: string, n: number): string {
  if (n <= 0) return reply;
  const isTitle = (l: string) =>
    /^\d+\.\s+\*\*[^*]+\*\*$/.test(l) || /^\*\*[^*]+\*\*$/.test(l);
  const blocks = reply.split(/\n\s*\n/).filter((b) => b.trim().length > 0);
  const groups: string[][] = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    let current: string[] = [];
    for (const line of lines) {
      if (current.length > 0 && isTitle(line)) {
        groups.push(current);
        current = [line];
      } else {
        current.push(line);
      }
    }
    if (current.length > 0) groups.push(current);
  }
  const out: string[] = [];
  let kept = 0;
  let dropped = false;
  for (const g of groups) {
    if (isTitle(g[0])) {
      if (kept >= n) {
        dropped = true;
        break;
      }
      kept += 1;
      out.push(g.join("\n"));
    } else {
      if (kept >= n) {
        dropped = true;
        break;
      }
      out.push(g.join("\n"));
    }
  }
  if (kept === 0 || !dropped) return reply;
  return out.join("\n\n");
}

/** Broad question: counts plus one example per track, with its link. */
function broadReply(deals: ResolvedDeal[]): string {
  const lines = [countsSummary(deals), "Examples:"];
  for (const track of trackOrder(deals)) {
    const inTrack = deals.filter((d) => d.track === track).sort(bySoonest);
    const d = inTrack[0];
    if (d) {
      lines.push(`- **${clean(d.title)}** (${TRACK_LABELS[track] ?? track}) [Official source](${d.sourceUrl})`);
    }
  }
  return lines.join("\n");
}


/** Field matches for a plain list or count ("physics jobs", "how
 *  many physics jobs"): direct or adjacent fits, without senior
 *  roles and umbrella boards, which are not jobs a student or
 *  graduate can apply for as listed. */
function fieldListFits(d: ResolvedDeal, field: string): boolean {
  const t = fitTier(d, field);
  if (t !== 1 && t !== 2) return false;
  if (requiresSeniorExperience(d)) return false;
  if (isUmbrellaDeal(d)) return false;
  return true;
}

function countingReply(
  active: ResolvedDeal[],
  question: string,
  tokens: string[],
): DeterministicAnswer | null {
  const track = detectTrack(tokens);
  const field = detectFieldOfStudy(question);
  const window = detectWindow(question);
  const closingSoon = DEADLINE_WORDS.test(question);
  let subset = active;
  if (track) {
    subset = subset.filter((d) => d.track === track);
  }
  // "How many physics jobs are there" counts physics jobs, not all
  // 48 jobs: a named field filters the count to direct and adjacent
  // fits, the same tiers the fit shortlist uses.
  if (field) {
    subset = subset.filter((d) => fieldListFits(d, field));
  }
  if (window) {
    subset = subset.filter(window.predicate);
  } else if (closingSoon) {
    subset = subset.filter(isClosingSoon);
  }
  if (!track && !window && !closingSoon) {
    return { type: "count", reply: countsSummary(active) };
  }
  const examples = [...subset].sort(bySoonest).slice(0, 3);
  const lines = [
    `There ${isAre(subset.length)} ${countLabel(track, subset.length)}${field ? ` for ${field}` : ""}${window ? ` closing ${window.label}` : closingSoon ? " closing soon" : ""} on the site.`,
    "",
  ];
  for (const d of examples) lines.push(dealItem(d), "");
  return { type: "count", reply: lines.join("\n").trimEnd() };
}

interface DeterministicAnswer {
  reply: string;
  type: string;
}

/**
 * Answer from the prepared deals when the question matches them with
 * confidence. Returns null when the question needs judgment, opinion or
 * reasoning across listings, so the caller falls through to the model.
 */
export function tryDeterministic(
  deals: ResolvedDeal[],
  question: string,
): DeterministicAnswer | null {
  const active = activeDeals(deals);
  // Judgment questions go to the model, never to the deterministic
  // layer — with one exception: a fit question that is really about
  // one named deal ("how can a physics graduate apply for the Turing
  // Physics job") is answered by the single-deal branches below, not
  // by listing every fit. A fit question about a kind of opportunity
  // ("jobs a physics student can apply for") has no strong single
  // match, so it still returns null here and is answered from the
  // strict fit shortlist.
  if (isJudgmentQuestion(question)) {
    // A choice or comparison is a judgment across deals, never a
    // single-deal question: it goes to the model even when one deal
    // matches strongly and the question reads like a fit question
    // ("which scholarship is best for a physics graduate").
    if (CHOICE_RE.test(question)) return null;
    if (!isFitQuestion(question) || !strongDealMatch(active, question)) {
      return null;
    }
  }
  if (active.length === 0) return null;
  const tokens = tokenize(question);
  const scored = scoreAll(active, tokens);
  const top = scored[0];
  const strong = !!top && isStrong(top, scored[1]);

  // 1. Comparison of two or more named deals.
  if (COMPARISON_RE.test(question)) {
    const named = scored.filter((s) => s.hits >= 2 || s.score >= 4).slice(0, 3);
    if (named.length >= 2) {
      return { type: "comparison", reply: comparisonReply(named) };
    }
  }

  // 2. One field of a confidently matched deal. A requirement list
  // question is not a question about one deal, even when one deal's
  // title contains the requirement word.
  const field = detectField(question);
  if (field && strong && top && !isRequirementListQuestion(question)) {
    return { type: `deal-${field}`, reply: fieldReply(top.d, field) };
  }

  // 3. Full brief of a confidently matched deal. Same guard as
  // branch 2: a requirement list question is answered by the
  // requirement filter, not by one deal's brief.
  if (strong && top && !isRequirementListQuestion(question)) {
    return { type: "deal-brief", reply: singleDealReply(top.d) };
  }

  // 4. Named but absent: a specific thing the site does not list.
  // Guarded so filter questions that merely start with "what is" do
  // not land here ("what is closing in November", "what is the biggest
  // prize" are window/value questions, not named listings).
  if (
    ABOUT_RE.test(question) &&
    !DEADLINE_WORDS.test(question) &&
    !detectWindow(question) &&
    !VALUE_RE.test(question) &&
    !detectCost(question)
  ) {
    const subject = extractSubject(question);
    const subjectTokens = tokenize(subject);
    const specific = subjectTokens.filter((t) => {
      const forms = wordForms(t);
      return !forms.some((f) => GENERIC_SUBJECT.has(f));
    });
    if (specific.length > 0) {
      const closest = scored.filter((s) => s.score > 0).slice(0, 2);
      return {
        type: "deal-absent",
        reply: absentReply(subject, closest, detectTrack(tokens)),
      };
    }
  }

  // 5. Counting questions.
  if (/\bhow many\b/i.test(question)) {
    const counted = countingReply(active, question, tokens);
    if (counted) return counted;
  }

  // 6. A specific deadline window (month, this week, this month, next week).
  const window = detectWindow(question);
  if (window) {
    const track = detectTrack(tokens);
    const field = detectFieldOfStudy(question);
    let subset = active.filter(window.predicate);
    if (track) subset = subset.filter((d) => d.track === track);
    if (field) {
      subset = subset.filter((d) => fieldListFits(d, field));
    }
    if (subset.length > 0) {
      const n = requestedCount(question);
      const label = countLabel(track, subset.length);
      return {
        type: "filter-window",
        reply: listReply(
          n
            ? `Here are the top ${n} ${pluralLabel(track)}${field ? ` for ${field}` : ""} closing ${window.label}:`
            : `${label}${field ? ` for ${field}` : ""} close${subset.length === 1 ? "s" : ""} ${window.label}:`,
          [...subset].sort(bySoonest),
          n ?? 10, n !== null,
        ),
      };
    }
    if (track || field) {
      return {
        type: "filter-window",
        reply: `No ${track ? TRACK_LABELS[track] ?? track : "opportunities"}${field ? ` for ${field}` : ""} close ${window.label}.`,
      };
    }
  }

  // 7. Cost filter (no card, truly free, free trial, free tier).
  const cost = detectCost(question);
  if (cost) {
    // "card" is the cost cue itself, so it must not also count as the
    // banking track: "which deals need no card" is about every track.
    const track = detectTrack(tokens.filter((t) => t !== "card"));
    const field = detectFieldOfStudy(question);
    let subset = active.filter((d) => d.costType === cost.cost);
    if (track) subset = subset.filter((d) => d.track === track);
    if (field) {
      subset = subset.filter((d) => fieldListFits(d, field));
    }
    if (subset.length > 0) {
      const n = requestedCount(question);
      return {
        type: "filter-cost",
        reply: listReply(
          n
            ? `Here are the top ${n} ${pluralLabel(track)} (${cost.label}):`
            : `${oppCount(subset.length)} ${isAre(subset.length)} ${cost.label}${track ? ` in ${TRACK_LABELS[track] ?? track}` : ""}, soonest closing first:`,
          [...subset].sort(bySoonest),
          n ?? 10, n !== null,
        ),
      };
    }
  }

  // 8. Eligibility filter ("for women", "for students", ...).
  const eligWords = detectEligibility(question);
  if (eligWords) {
    const track = detectTrack(tokens);
    const field = detectFieldOfStudy(question);
    let subset = active;
    if (track) subset = subset.filter((d) => d.track === track);
    // When a field is named, it must match: "jobs for physics
    // students" must not fall back to any deal matching just
    // "students". The field filter runs before the any-word fallback.
    if (field) {
      subset = subset.filter((d) => fieldListFits(d, field));
    }
    const allMatch = subset.filter((d) =>
      eligWords.every((w) => eligibilityMatches(d.eligibility, w)),
    );
    const anyMatch =
      allMatch.length > 0
        ? allMatch
        : subset.filter((d) => eligWords.some((w) => eligibilityMatches(d.eligibility, w)));
    if (anyMatch.length > 0) {
      const n = requestedCount(question);
      return {
        type: "filter-eligibility",
        reply: listReply(
          n
            ? `Here are the top ${n} ${pluralLabel(track)} matching "${eligWords.join(" ")}":`
            : `${oppCount(anyMatch.length)} match${anyMatch.length === 1 ? "es" : ""} "${eligWords.join(" ")}"${track ? ` in ${TRACK_LABELS[track] ?? track}` : ""}:`,
          [...anyMatch].sort(bySoonest),
          n ?? 10, n !== null,
        ),
      };
    }
  }

  // 8b. Requirement filter ("no IELTS", "without Duolingo", "jobs
  // that don't require a degree", "which scholarships require
  // IELTS"). Without this branch the question falls through to the
  // plain track list, which ignores the requirement entirely and
  // answers with the soonest-closing listings whether or not they
  // need what was asked about. The kinds live in
  // REQUIREMENT_KINDS, so this works for every track and every kind
  // in the table, not for one question.
  const requirement = requirementSubset(active, question);
  if (requirement) {
    // The label uses the same head-of-question track as the filter:
    // the full-question track would call "grants that don't require
    // a bank account" banking, while the list itself is grants.
    const track = detectRequirementTrack(question);
    const { deals, kind, mode } = requirement;
    if (deals.length > 0) {
      const n = requestedCount(question);
      const header =
        mode === "none"
          ? `${countLabel(track, deals.length)} don't mention ${kind.label} in their requirements, soonest closing first:`
          : `${countLabel(track, deals.length)} mention ${kind.label} in their requirements, soonest closing first:`;
      // A listing can be silent about a requirement the university
      // still asks for, so the requirement-free answer says that
      // plainly instead of promising it is not needed.
      const caveat =
        mode === "none"
          ? `\n\nThese listings don't mention ${kind.label}, but a listing can be silent about a requirement. Confirm on the official page before applying.`
          : "";
      return {
        type: "filter-requirement",
        reply: listReply(header, deals, n ?? 10, n !== null) + caveat,
      };
    }
    const noun = track
      ? singularLabel(TRACK_LABELS[track] ?? track)
      : "listing";
    return {
      type: "filter-requirement-absent",
      reply:
        mode === "none"
          ? `Every ${noun} on the site mentions ${kind.label} in its requirements.`
          : `No ${track ? pluralLabel(track) : "listings"} on the site mention ${kind.label} in their requirements.`,
    };
  }

  // 8c. A list question with a requirement constraint that no branch
  // above covers ("grants that don't require a passport") must
  // NOT fall through to the plain track list: that list ignores the
  // requirement and answers as if it was never asked. Return null so
  // the route sends it to the model, which reads the listings'
  // requirements and applies the constraint itself.
  if (isRequirementQuestion(question)) {
    return null;
  }

  // 9. Deals closing in the next 14 days.
  if (DEADLINE_WORDS.test(question)) {
    const track = detectTrack(tokens);
    const field = detectFieldOfStudy(question);
    const fieldFits = (d: ResolvedDeal): boolean => {
      if (!field) return true;
      return fieldListFits(d, field);
    };
    let closing = active.filter(isClosingSoon).filter(fieldFits);
    if (track) closing = closing.filter((d) => d.track === track);
    closing.sort(bySoonest);
    if (closing.length > 0) {
      const n = requestedCount(question);
      const label = track
        ? `${TRACK_LABELS[track] ?? track} closing soon`
        : "Opportunities closing soon (next 14 days)";
      return {
        type: "filter-deadline",
        reply: listReply(
          n ? `Here are the top ${n} ${pluralLabel(track)}${field ? ` for ${field}` : ""} closing soon:` : `${label}${field ? ` for ${field}` : ""}:`,
          closing,
          n ?? 10, n !== null,
        ),
      };
    }
    const label = track ? `${TRACK_LABELS[track] ?? track}` : "opportunities";
    const soonest = [...active]
      .filter((d) => (track ? d.track === track : true))
      .filter(fieldFits)
      .sort(bySoonest)
      .slice(0, requestedCount(question) ?? 3);
    if (soonest.length === 0) {
      return {
        type: "filter-deadline",
        reply: `No ${label}${field ? ` for ${field}` : ""} are listed on the site right now.`,
      };
    }
    return {
      type: "filter-deadline",
      reply: `No ${label}${field ? ` for ${field}` : ""} are closing in the next 14 days. The soonest-expiring ${label}${field ? ` for ${field}` : ""} are:\n\n${soonest.map((d) => dealItem(d)).join("\n\n")}`,
    };
  }

  // 10. Biggest prizes / highest paying.
  if (VALUE_RE.test(question)) {
    const track = detectTrack(tokens);
    const field = detectFieldOfStudy(question);
    let valued = active.filter((d) => d.valueUsd !== null);
    if (track) {
      const inTrack = valued.filter((d) => d.track === track);
      if (inTrack.length > 0) valued = inTrack;
    }
    // A named field filters here too: the biggest physics prize is
    // not the biggest prize on the site. When nothing for the field
    // has a value, fall through to the field-guarded track list,
    // which answers that plainly instead of listing other fields.
    if (field) {
      valued = valued.filter((d) => fieldListFits(d, field));
    }
    valued.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0) || bySoonest(a, b));
    if (valued.length > 0) {
      const n = requestedCount(question);
      return {
        type: "filter-value",
        reply: listReply(
          n
            ? track
              ? `The ${n} biggest ${pluralLabel(track)} on the site:`
              : `The ${n} biggest prizes on the site:`
            : "The biggest prizes on the site:",
          valued,
          n ?? 10, n !== null,
        ),
      };
    }
  }

  // 11. One track, top 5 by soonest expiry. When the question names
  // a field, this is a field list, not the track list: "physics
  // jobs" lists only the jobs that mention physics (direct or
  // adjacent fits), with the filtered count, and says plainly when
  // there are none, instead of returning all 48 jobs.
  const track = detectTrack(tokens);
  if (track) {
    const field = detectFieldOfStudy(question);
    const inTrack = active.filter((d) => d.track === track).sort(bySoonest);
    if (field) {
      const fitted = inTrack.filter((d) => fieldListFits(d, field));
      if (fitted.length > 0) {
        const n = requestedCount(question);
        return {
          type: "filter-track-field",
          reply: listReply(
            n
              ? `Here are the top ${n} ${pluralLabel(track)} for ${field}:`
              : `${countLabel(track, fitted.length)} mention ${field}, soonest closing first:`,
            fitted,
            n ?? 10, n !== null,
          ),
        };
      }
      return {
        type: "filter-track-field-absent",
        reply: `No ${pluralLabel(track)} on the site are specifically for ${field}. Check the ${TRACK_LABELS[track] ?? track} tab on the site for the full list.`,
      };
    }
    if (inTrack.length > 0) {
      const n = requestedCount(question);
      return {
        type: "filter-track",
        reply: listReply(
          n
            ? `Here are the top ${n} ${pluralLabel(track)}:`
            : `${countLabel(track, inTrack.length)} in total, soonest closing first:`,
          inTrack,
          n ?? 10, n !== null,
        ),
      };
    }
  }

  // 12. General rule: keywords match a deal with confidence. This runs
  // before the broad check: a one-keyword question such as "Is the
  // Zecathon listed?" matches a single deal and is not a broad question,
  // even though fewer than 5 deals match its keywords. When the
  // question names a kind of opportunity, only that kind is matched:
  // a jobs question is never answered with scholarships.
  if (top && top.score >= 2 && top.hits >= 1) {
    const track = detectTrack(tokens);
    const field = detectFieldOfStudy(question);
    let matched = scored.filter((s) => s.score > 0);
    if (track) matched = matched.filter((s) => s.d.track === track);
    if (field) {
      matched = matched.filter((s) => fieldListFits(s.d, field));
    }
    matched = matched.slice(0, requestedCount(question) ?? 10);
    if (matched.length === 0) return null;
    return {
      type: "filter-keywords",
      reply: listReply("Here are the closest matches:", matched.map((s) => s.d)),
    };
  }

  // 13. Broad question: counts plus one example per track, with links.
  if (isBroadQuestion(active, question)) {
    return { type: "broad", reply: broadReply(active) };
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Model reply quality gate                                          */
/* ------------------------------------------------------------------ */

// First-to-answer must not win when its answer is worse: a reply
// that is too short, was cut by the output token cap, ends inside a
// markdown link, ends mid-sentence, or names no source link is
// rejected and the race continues to the next finisher.

/** A reply cut by the output token cap ends inside a markdown link:
 *  "[Source](https://...shared-scholar" with no closing ")". Every
 *  well-formed markdown link closes its paren, so a "](" with no ")"
 *  after it anywhere in the reply means the reply was cut. The old
 *  gate missed this: its bare-URL fallback (/\bhttps?:\/\/\S+\s*$/)
 *  matches a truncated URL fragment exactly like a complete bare
 *  URL, so a reply ending mid-link passed as "ends with a link". */
function hasUnclosedLink(text: string): boolean {
  let from = 0;
  for (;;) {
    const open = text.indexOf("](", from);
    if (open < 0) return false;
    if (text.indexOf(")", open + 2) < 0) return true;
    from = open + 2;
  }
}

/** Provider finish reasons that mean the reply was cut by the output
 *  token cap: Gemini reports "MAX_TOKENS", OpenRouter reports
 *  "length". A normally finished reply reports "STOP" / "stop". */
export function isCutByTokenCap(finishReason: string | undefined): boolean {
  return finishReason === "MAX_TOKENS" || finishReason === "length";
}

/** Whether a model reply states that nothing in the list matched
 *  the question ("None of the opportunities in the current list
 *  match"). Such a reply has no source link to give, so the quality
 *  gate must not reject it for lacking one. */
export function isNoMatchReply(reply: string): boolean {
  return /\b(none of the (opportunities|listings|deals)|no (opportunities|listings|deals|grants|scholarships|jobs) match|doesn'?t (mention|require)|do not (mention|require)|nothing (in the (current )?list )?matches)\b/i.test(
    reply,
  );
}

export function isGoodModelReply(
  reply: string,
  finishReason?: string,
  opts?: { minLength?: number; requireLink?: boolean },
): {
  ok: boolean;
  reason: string;
} {
  const r = reply.trim();
  // A fit question with no fitting opportunity is answered in plain
  // prose with no source link to give, so the caller may relax the
  // gate for it; every other answer still needs a link.
  const minLength = opts?.minLength ?? 150;
  const requireLink = opts?.requireLink ?? true;
  if (r.length < minLength) return { ok: false, reason: "too short" };
  if (isCutByTokenCap(finishReason)) {
    return { ok: false, reason: "cut off by output token cap" };
  }
  if (hasUnclosedLink(r)) {
    return { ok: false, reason: "truncated link" };
  }
  const endsWithLink =
    /\]\(https?:\/\/[^\s)]+\)\s*$/.test(r) || /\bhttps?:\/\/\S+\s*$/.test(r);
  const last = r[r.length - 1];
  if (!endsWithLink && last !== "." && last !== "!" && last !== "?") {
    return { ok: false, reason: "ends mid-sentence" };
  }
  if (requireLink && !r.includes("http")) return { ok: false, reason: "no source link" };
  return { ok: true, reason: "" };
}

/* ------------------------------------------------------------------ */
/* Smarter shortlist for judgment questions                          */
/* ------------------------------------------------------------------ */

// Judgment questions ("which fits a physics graduate?") go to the
// model, and the model can only judge what it is shown. A plain
// keyword-ranked sample missed the strongest fits, so the shortlist
// for judgment questions is built from three groups: direct field
// matches (with field expansion), opportunities open to any field,
// and the question's own keyword matches.

export function isJudgmentQuestion(question: string): boolean {
  return (
    JUDGMENT_RE.test(question) ||
    CHOICE_RE.test(question) ||
    isFitQuestion(question)
  );
}

/** General questions ("explain quantum entanglement", "why is the sky
 *  blue", "should I learn German"): the question is not a choice
 *  between deals, so the model answers it directly in plain words
 *  instead of listing opportunities. Only when the question names no
 *  track and no deal matches strongly: "explain the DAAD scholarship"
 *  is still a deal question, and a choice between named deals is
 *  judged from the shortlist, not answered in general terms. */
export function isGeneralQuestion(
  deals: ResolvedDeal[],
  question: string,
): boolean {
  if (!isJudgmentQuestion(question)) return false;
  if (CHOICE_RE.test(question)) return false;
  const tokens = tokenize(question);
  if (detectTrack(tokens)) return false;
  if (strongDealMatch(deals, question)) return false;
  return true;
}

/** Extra instruction for judgment questions, used in the route's system
 *  prompt: open-to-all listings are strong fits, not background. The
 *  model kept skipping the any-discipline scholarships because they do
 *  not name the field, so this is said explicitly. */
export const JUDGMENT_OPEN_FIELD_INSTRUCTION =
  "Listings open to all disciplines are strong fits for any graduate. Do not skip them just because they do not name the field. When the question is about a graduate, recommend a mix of field-specific roles and any-discipline scholarships, and name the strongest any-discipline scholarships in the shortlist.";

/** Field expansion for judgment questions: a field named in the
 *  question also matches its neighbouring fields in the listings.
 *  Every value word below was checked to occur in the listings data;
 *  words with zero occurrences (laboratory, mathematics, energy,
 *  medical, clinical, management) were left out. "research" was left
 *  out too: it matches market research and generic listings, not
 *  field-specific fits, and the genuine research fits match through
 *  stem, science, materials or physics instead. */
const FIELD_EXPANSIONS: Record<string, string[]> = {
  physics: ["physics", "stem", "science", "engineering", "materials", "chemistry"],
  computer: ["software", "coding", "programming", "data", "ai", "ml", "machine", "learning", "computer", "developer", "engineering"],
  software: ["software", "coding", "programming", "data", "ai", "ml", "machine", "learning", "computer", "developer", "engineering"],
  programming: ["software", "coding", "programming", "data", "ai", "ml", "machine", "learning", "computer", "developer", "engineering"],
  coding: ["software", "coding", "programming", "data", "ai", "ml", "machine", "learning", "computer", "developer", "engineering"],
  developer: ["software", "coding", "programming", "data", "ai", "ml", "machine", "learning", "computer", "developer", "engineering"],
  data: ["software", "coding", "programming", "data", "ai", "ml", "machine", "learning", "computer", "developer", "engineering"],
  machine: ["ai", "ml", "machine", "learning", "data", "software"],
  learning: ["ai", "ml", "machine", "learning", "data", "software"],
  ai: ["ai", "ml", "machine", "learning", "data", "software"],
  medicine: ["medicine", "health", "biology"],
  health: ["health", "biology"],
  business: ["business", "finance", "entrepreneurship"],
  law: ["law", "legal"],
  design: ["design", "art", "creative"],
  art: ["design", "art", "creative"],
  engineering: ["engineering", "stem", "science", "materials"],
  maths: ["maths", "stem", "science", "data"],
  mathematics: ["maths", "stem", "science", "data"],
  science: ["science", "stem"],
};

/** Wording that says a listing is open to any field of study. Only
 *  phrases that actually occur in the listings data are used: the
 *  bare "open to all" in the data refers to nationality, age or users
 *  ("Open to all nationalities", "Open to all ages", "Open to all
 *  users"), not to fields of study, so it is not matched here. */
const OPEN_FIELD_PHRASES = [
  "all academic disciplines",
  "any field",
  "any discipline",
  "all disciplines",
  "all fields",
  "all subjects",
  "any subject",
  "open to all disciplines",
  "open to all fields",
];

function isOpenField(d: ResolvedDeal): boolean {
  const text = `${d.title} ${d.eligibility} ${d.requirements}`.toLowerCase();
  return OPEN_FIELD_PHRASES.some((p) => text.includes(p));
}

/** Specific fields of study or work. A listing whose title,
 *  eligibility and requirements name none of these is open to any
 *  field, so it belongs in a fit shortlist for any graduate. Words
 *  that also appear as benefits rather than fields (for example
 *  "health" in "health insurance") were left out, since a false
 *  field-open listing in the shortlist is harmless: the model still
 *  judges it, while a missed open listing never gets judged. */
const FIELD_WORDS = new Set([
  "physics", "chemistry", "biology", "biochemistry", "mathematics",
  "maths", "engineering", "medicine", "medical", "nursing", "pharmacy",
  "law", "legal", "business", "economics", "finance", "accounting",
  "computer", "software", "programming", "coding", "data", "agriculture",
  "agronomy", "veterinary", "architecture", "music", "film", "journalism",
  "media", "politics", "policy", "migration", "humanitarian", "geology",
  "astronomy", "statistics", "psychology", "sociology", "history",
  "philosophy", "linguistics", "literature", "teaching", "sports",
  "tourism", "marketing", "logistics", "hospitality", "artificial",
  "machine", "cybersecurity", "robotics", "materials", "development",
  "developer", "engineer", "stem", "electrical",
]);

function isFieldOpen(d: ResolvedDeal): boolean {
  const words = new Set(
    `${d.title} ${d.eligibility} ${d.requirements}`
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? [],
  );
  for (const w of FIELD_WORDS) if (words.has(w)) return false;
  return true;
}

/** Wording that restricts a listing to people who are currently
 *  undergraduates. "Undergraduate degree" and "undergraduate
 *  qualification" are deliberately NOT in here: they mean the
 *  applicant must already hold a degree, i.e. a graduate-level
 *  listing (the Mastercard Edinburgh master's scholarship says
 *  "hold an undergraduate degree"). "student" alone is not in here
 *  either: many graduate scholarships say students. */
const UNDERGRAD_ONLY_RE =
  /\b300[-\s]?level\b|\bundergraduate students?\b|\bcurrent undergraduates?\b|\bundergraduates\b/i;

/** A graduate-level mention in the same text keeps the deal in,
 *  even when it also says undergraduate: "undergraduate or graduate
 *  students" is open to graduates. */
const GRADUATE_MENTION_RE =
  /\b(masters?|msc|phd|graduate|graduates|postgraduate|post-graduate|doctoral|doctorate)\b/i;

/** A listing only undergraduates can take: its eligibility or
 *  requirements restrict to current undergraduates (a level or
 *  status) and never mention a graduate level anywhere. Conservative:
 *  ambiguous wording keeps the deal in. Exported for testing. */
export function isUndergraduateOnly(d: ResolvedDeal): boolean {
  const text = `${d.eligibility} ${d.requirements}`;
  if (!UNDERGRAD_ONLY_RE.test(text)) return false;
  return !GRADUATE_MENTION_RE.test(text);
}

/** Whether any of the given words appears in the deal's title.
 *  A title match means the listing is about that field, not just
 *  mentioning it in a long list of fields. */
function titleMatches(d: ResolvedDeal, tokens: string[]): boolean {
  const titleWords = new Set(
    d.title.toLowerCase().match(/[a-z0-9]+/g) ?? [],
  );
  for (const token of tokens) {
    for (const form of wordVariants(token)) {
      if (titleWords.has(form)) return true;
    }
  }
  return false;
}

/** Shortlist for judgment questions: direct field matches first
 *  (with field expansion), then listings open to any field, then the
 *  question's own keyword matches. The snapshot caps in the route
 *  still cut the list to size; only its contents get smarter. */
export function rankJudgmentShortlist(
  deals: ResolvedDeal[],
  question: string,
): ResolvedDeal[] {
  // Expired listings are already out: activeDeals drops any deal whose
  // expiresOn is before today. For graduate questions, listings only
  // undergraduates can take are out too (see isUndergraduateOnly):
  // the MTN Foundation Scholarship reached the model in run 14 even
  // though its own listing says 300-level students and its 2026 cycle
  // closed 27 Oct 2026, and the model recommended it to a physics
  // graduate. Its expiresOn is null (the deadline lives only in the
  // risk note), so the expired filter alone cannot catch it.
  const active = activeDeals(deals);
  const graduateQuestion = /\bgraduates?\b/i.test(question);
  let shortlistable = graduateQuestion
    ? active.filter((d) => !isUndergraduateOnly(d))
    : active;
  const tokens = tokenize(question);
  // A question that names a kind of opportunity (jobs, scholarships,
  // grants...) is judged only within that kind: a jobs question must
  // never be answered with scholarships, however strong they are.
  const askedTrack = detectTrack(tokens);
  if (askedTrack) {
    shortlistable = shortlistable.filter((d) => d.track === askedTrack);
  }
  const expanded = new Set<string>(tokens);
  for (const t of tokens) {
    const extra = FIELD_EXPANSIONS[t];
    if (extra) for (const w of extra) expanded.add(w);
  }
  const expandedTokens = [...expanded];
  // A direct field match is a listing about the field (an expansion
  // word in its title) or a strong multi-word match. A single shared
  // word is not enough: "science" also matches "social science" and
  // "Agricultural Sciences", and generic listings that enumerate many
  // fields ("engineering, science, law, finance...") would otherwise
  // match every field question.
  const groupA = shortlistable
    .map((d) => ({ d, score: scoreDeal(d, expandedTokens) }))
    .filter(
      (s) =>
        s.score >= 3 || titleMatches(s.d, expandedTokens),
    )
    .sort((a, b) => b.score - a.score || bySoonest(a.d, b.d))
    .map((s) => s.d);
  const groupB = shortlistable.filter(isOpenField).sort(bySoonest);
  // Open-to-any-field listings, scholarships first: for a graduate
  // asking what fits them, the open scholarships are the strongest
  // candidates, so they come before open jobs and tools.
  const groupC = shortlistable
    .filter(isFieldOpen)
    .sort(
      (a, b) =>
        (a.track === "scholarships" ? 0 : 1) -
          (b.track === "scholarships" ? 0 : 1) || bySoonest(a, b),
    );
  // Weaker field or keyword matches last: they stay in the shortlist
  // for the model to see if the snapshot ever reaches them, but they
  // do not take space from the direct matches and open listings.
  const groupD = scoreAll(shortlistable, expandedTokens)
    .filter((s) => s.score > 0)
    .map((s) => s.d);
  const seen = new Set<number>();
  const out: ResolvedDeal[] = [];
  for (const d of [...groupA, ...groupB, ...groupC, ...groupD]) {
    if (!seen.has(d.id)) {
      seen.add(d.id);
      out.push(d);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Strict fit ranking for fit questions                              */
/* ------------------------------------------------------------------ */

// A fit question ("jobs that a physics student can apply for") is
// answered only with listings that are genuinely for that field.
// The old judgment shortlist ranked by expanded keywords and padded
// with open-to-all listings, so a physics question came back with a
// Principal Engineer / Professor role and a Project Lead role that
// never name physics and need senior experience. The tiers below are
// strict on purpose: a listing is a fit only when its own text says
// so, and the answer names the tier, so the user can see why each
// item is there.

export type FitTier = 1 | 2 | 3;

/** Words that make a listing directly about a field: the field
 *  itself, or its direct synonyms. */
const FIT_FIELD_WORDS: Record<string, string[]> = {
  physics: ["physics"],
  chemistry: ["chemistry"],
  biochemistry: ["biochemistry", "chemistry"],
  biology: ["biology", "biochemistry"],
  mathematics: ["mathematics", "maths", "math"],
  "computer science": ["computer science", "software", "programming", "coding", "developer", "computer"],
  "data science": ["data science", "data", "machine learning", "ai"],
  engineering: ["engineering"],
  medicine: ["medicine", "medical"],
  nursing: ["nursing"],
  pharmacy: ["pharmacy"],
  law: ["law", "legal"],
  business: ["business"],
  economics: ["economics"],
  finance: ["finance", "accounting"],
  software: ["software", "programming", "coding", "developer", "computer"],
  psychology: ["psychology"],
  agriculture: ["agriculture", "agronomy"],
  architecture: ["architecture"],
  media: ["media", "journalism"],
  design: ["design"],
  art: ["art", "creative"],
  geology: ["geology"],
  astronomy: ["astronomy"],
  statistics: ["statistics"],
  linguistics: ["linguistics"],
  history: ["history"],
  philosophy: ["philosophy"],
  marketing: ["marketing"],
  tourism: ["tourism", "hospitality"],
};

function fitTierWords(field: string): string[] {
  return FIT_FIELD_WORDS[field] ?? [field];
}

/** Whether a word or phrase appears as a whole word in text. */
function hasWord(text: string, word: string): boolean {
  const lower = text.toLowerCase();
  if (word.includes(" ")) return lower.includes(word);
  const words = new Set(lower.match(/[a-z0-9]+/g) ?? []);
  if (words.has(word)) return true;
  if (words.has(`${word}s`)) return true;
  if (word.endsWith("s") && words.has(word.slice(0, -1))) return true;
  return false;
}

function dealText(d: ResolvedDeal): string {
  return `${d.title} ${d.eligibility} ${d.requirements}`;
}

/** Strict fit tier of a listing for a field, or null when it is not
 *  a fit at all:
 *  1 = directly for the field: the field is named in the title,
 *      eligibility or requirements (a physics-titled role, or a STEM
 *      role whose requirements list physics as an eligible field).
 *  2 = field-adjacent: a neighbouring field is named in the title
 *      or requirements (materials science, STEM, science,
 *      engineering for physics), so the field qualifies through it.
 *  3 = open to any field: the listing names no field at all, or
 *      says it is open to all disciplines. Only a fit for
 *      scholarships and grants, where openness is the eligibility;
 *      never a fit for a job, where the requirements decide, not the
 *      absence of a field.
 *  A generic umbrella role that never names the field is null,
 *  however high the pay: it is not a fit. */
export function fitTier(d: ResolvedDeal, field: string): FitTier | null {
  const text = dealText(d);
  const tier1Words = fitTierWords(field);
  if (tier1Words.some((w) => hasWord(text, w))) return 1;
  const expansion = FIELD_EXPANSIONS[field] ?? [];
  const tier2Words = expansion.filter((w) => !tier1Words.includes(w));
  // Tier 2 needs the neighbouring field in the TITLE: the role is
  // about that neighbour (a STEM annotator, a materials modeller).
  // A neighbour word buried in the requirements as a skill ("Python
  // ML engineering experience") is not a fit, and a title naming a
  // different specific discipline ("Python ML Engineer", "Software
  // Engineering fellowship", "SWE Bench Engineer (C++)") is that
  // discipline's role, not a neighbour fit for this field.
  if (OTHER_DISCIPLINE_RE.test(d.title)) {
    if (isOpenField(d) || isFieldOpen(d)) return 3;
    return null;
  }
  if (tier2Words.some((w) => hasWord(d.title, w))) return 2;
  // A neighbour word in the requirements counts only when it denotes
  // a field of study ("STEM", "science", "materials", "chemistry"):
  // "engineering" is left out here because it also appears as a
  // skill ("ML engineering experience", "engineering skills"), which
  // is not a fit. This is what keeps the SI Scholarship (STEM
  // master's in its requirements) in while keeping the Python ML
  // Engineer role out.
  const categoryWords = tier2Words.filter((w) => w !== "engineering");
  if (categoryWords.some((w) => hasWord(d.requirements, w))) return 2;
  if (isOpenField(d) || isFieldOpen(d)) return 3;
  return null;
}

/** Titles that name a different specific discipline: such a role
 *  belongs to that discipline, even when its requirements mention a
 *  neighbouring field as a skill. */
const OTHER_DISCIPLINE_RE =
  /\b(software|programming|coding|python|java|javascript|c\+\+|data science|machine learning|artificial intelligence|cybersecurity|cloud|devops)\b/i;

/** Whether the listing's requirements demand an MSc or PhD (as a
 *  student or a graduate): "MSc or PhD", "currently pursuing or
 *  completed an MSc or PhD", "PhD or unusually strong MSc". */
export function requiresMscOrPhd(d: ResolvedDeal): boolean {
  const req = d.requirements.toLowerCase();
  return (
    /msc or phd|phd or/i.test(req) ||
    /currently pursuing or completed an (msc|phd)/i.test(req) ||
    /requires?\s+(a\s+)?(phd|msc)\b/i.test(req)
  );
}

/** Whether the listing demands senior experience a student or a
 *  fresh graduate cannot have: a Principal / Professor title, or
 *  5+ years of experience. */
function requiresSeniorExperience(d: ResolvedDeal): boolean {
  const text = `${d.title} ${d.requirements}`;
  if (/\b(principal|professor)\b/i.test(text)) return true;
  return /\b([5-9]|10)\+?\s*years?\b/i.test(text) && /\bexperience\b/i.test(text);
}

/** Whether the listing demands at least a Bachelor's degree. */
function requiresBachelors(d: ResolvedDeal): boolean {
  return /bachelor'?s degree or higher|bachelor'?s degree/i.test(d.requirements);
}

/** The level bar of a listing, in plain words for the snapshot, so
 *  the model can split a "student or graduate" answer correctly
 *  instead of presenting an MSc/PhD role as open to any student. */
export function fitLevel(d: ResolvedDeal): string {
  if (requiresMscOrPhd(d)) return "MSc/PhD student or graduate";
  if (isUndergraduateOnly(d)) return "current undergraduate student";
  if (requiresBachelors(d)) return "Bachelor's degree or higher";
  return "no degree level stated";
}

/** An umbrella / board listing ("439 Open Roles", "Jobs Board",
 *  "Expert Contracts"): it aggregates many roles, so no single role
 *  in it can be verified as a fit for the field. Specific roles
 *  come first; umbrellas are only used when nothing specific fits. */
function isUmbrellaDeal(d: ResolvedDeal): boolean {
  return /\broles\b|\bcontracts\b|\bopportunities\b|jobs board/i.test(d.title);
}

export interface FitShortlist {
  field: string;
  level: ApplicantLevel | null;
  /** Tier 1 then tier 2 (and tier 3 for scholarships/grants), best first. */
  all: ResolvedDeal[];
  /** General pools/boards that also take the field. They are the
   *  answer only when no specific role fits (see rankFitShortlist). */
  pools: ResolvedDeal[];
  /** Fits a current student can take now (no MSc/PhD requirement). */
  student: ResolvedDeal[];
  /** Fits a graduate can take (undergraduate-only listings excluded). */
  graduate: ResolvedDeal[];
}

/** Strict shortlist for a fit question: only listings whose own text
 *  makes them a fit for the named field, in the asked kind only,
 *  senior roles excluded, umbrellas only as a fallback. Tier 3
 *  (open to any field) counts only for scholarships and grants. */
export function rankFitShortlist(
  deals: ResolvedDeal[],
  question: string,
): FitShortlist {
  const field = detectFieldOfStudy(question) ?? "";
  const level = detectApplicantLevel(question);
  const active = activeDeals(deals);
  const askedTrack = detectTrack(tokenize(question));
  let pool = active;
  if (askedTrack) pool = pool.filter((d) => d.track === askedTrack);
  const seniorOk = /\b(senior|experienced)\b/i.test(question);
  const tiered: { d: ResolvedDeal; tier: FitTier }[] = [];
  for (const d of pool) {
    if (isUndergraduateOnly(d) && level === "graduate") continue;
    if (!seniorOk && requiresSeniorExperience(d)) continue;
    const tier = fitTier(d, field);
    if (tier === null) continue;
    // Tier 3 (open to any field) is a real fit only where openness
    // is the eligibility: scholarships and grants. For jobs the
    // requirements decide, so an open-to-anyone job is not a
    // physics job and is left out rather than listed as one.
    if (tier === 3 && d.track !== "scholarships" && d.track !== "grants") continue;
    tiered.push({ d, tier });
  }
  tiered.sort((a, b) => a.tier - b.tier || bySoonest(a.d, b.d));
  const specific = tiered.filter((t) => !isUmbrellaDeal(t.d));
  const pools = tiered.filter((t) => isUmbrellaDeal(t.d)).map((t) => t.d);
  // Specific roles are the answer. Umbrella pools are only the
  // answer when nothing specific fits (a law graduate has no
  // law-specific role listed, only expert pools that also take law);
  // then they are labelled as pools, not as specific roles.
  const all = (specific.length > 0 ? specific : tiered).map((t) => t.d);
  return {
    field,
    level,
    all,
    pools,
    student: all.filter((d) => !requiresMscOrPhd(d)),
    graduate: all.filter((d) => !isUndergraduateOnly(d)),
  };
}

/** Counts line for the fit prompt: the filtered counts, never the
 *  site totals. A "48 jobs" total here would invite the model to
 *  answer the wrong question. */
/** The concrete evidence for a fit: which word matched, and where
 *  in the listing it sits. The deterministic reply quotes this
 *  instead of paraphrasing it, so "the title names STEM" stays
 *  "the title names STEM". */
function fitEvidence(d: ResolvedDeal, field: string): string {
  const tier = fitTier(d, field);
  if (tier === 1) {
    for (const w of fitTierWords(field)) {
      if (hasWord(d.title, w)) return `the title names ${w}`;
    }
    for (const w of fitTierWords(field)) {
      if (hasWord(d.requirements, w)) return `the requirements list ${w} as an eligible field`;
    }
    for (const w of fitTierWords(field)) {
      if (hasWord(d.eligibility, w)) return `the eligibility names ${w}`;
    }
    return `names ${field}`;
  }
  if (tier === 2) {
    const expansion = (FIELD_EXPANSIONS[field] ?? []).filter(
      (w) => !fitTierWords(field).includes(w),
    );
    for (const w of expansion) {
      if (hasWord(d.title, w)) return `the title names ${w}`;
    }
    for (const w of expansion) {
      if (hasWord(d.requirements, w)) return `the requirements name ${w}`;
    }
    return `covers ${field} through a neighbouring field`;
  }
  return "open to all disciplines";
}

/** The level bar of a fit, as a sentence: the raw fitLevel text
 *  ("no degree level stated") is not a sentence on its own. */
function fitLevelSentence(d: ResolvedDeal): string {
  const level = fitLevel(d);
  if (level === "no degree level stated") return "No degree level is stated.";
  if (level === "current undergraduate student") {
    return "It is for a current undergraduate student.";
  }
  if (level === "MSc/PhD student or graduate") {
    return "It needs an MSc or PhD student or graduate.";
  }
  if (level === "Bachelor's degree or higher") {
    return "It needs a Bachelor's degree or higher.";
  }
  return `It needs ${level}.`;
}

/** One fitting deal as a list item: title, what it offers, exactly
 *  why it fits (the evidence, quoted, not paraphrased), its level
 *  bar, the closing date, and the official source. The reason line
 *  is built here, not by a model, so it cannot drift into a vague
 *  paraphrase: "the title names STEM" stays "the title names STEM". */
function fitItem(d: ResolvedDeal, field: string, index?: number): string {
  const title =
    index === undefined
      ? `**${clean(d.title)}**`
      : `${index}. **${clean(d.title)}**`;
  const value = shorten(valueClause(d), 90).replace(/[.;\s]+$/, "");
  const fitLine =
    fitTier(d, field) === 3
      ? "It fits because it is open to all disciplines."
      : `It fits because ${fitEvidence(d, field)}.`;
  return [
    title,
    `${value}.`,
    fitLine,
    fitLevelSentence(d),
    `${closesClause(d)}.`,
    `[Official source](${d.sourceUrl})`,
  ].join("\n");
}

/** Deterministic answer for a fit question. The strict shortlist IS
 *  the answer, so no model call is needed and no wording can drift:
 *  the counts, the student/graduate split, every reason line and
 *  every level bar come from the listings themselves. A question
 *  that asks for a specific number lists exactly that many. When
 *  only general pools fit, the reply says there is no specific role
 *  and names the pools as pools; when nothing fits at all, it says
 *  so plainly instead of padding with other listings. */
export function fitReply(
  shortlist: FitShortlist,
  track: DisplayTrack | null,
  count: number | null,
): string {
  const field = shortlist.field;
  const plural = track ? pluralLabel(track) : "opportunities";
  const singular = track ? singularLabel(plural) : "opportunity";
  const label = track ? (TRACK_LABELS[track] ?? track) : "opportunities";
  // Only general pools fit: say there is no specific role and name
  // the pools as pools. rankFitShortlist puts the pools in `all`
  // when nothing specific fits, so this is detected from the items
  // themselves, not from an empty list.
  const poolsOnly =
    shortlist.all.length > 0 &&
    shortlist.all.every((d) => isUmbrellaDeal(d));
  if (poolsOnly) {
    const items = count ? shortlist.all.slice(0, count) : shortlist.all;
    const lines = [
      `There is no ${singular} on the site specifically for ${field}. The closest are general expert pools that also take ${field}:`,
      "",
    ];
    items.forEach((d, i) => {
      lines.push(fitItem(d, field, i + 1), "");
    });
    return lines.join("\n").trimEnd();
  }
  if (shortlist.all.length === 0) {
    return track
      ? `There is no ${singular} on the site specifically for ${field}. Check the ${label} tab on the site for the full list.`
      : `There is nothing on the site specifically for ${field}. Check the site for the full list.`;
  }
  const items = count ? shortlist.all.slice(0, count) : shortlist.all;
  const n = shortlist.all.length;
  let header: string;
  if (count) {
    header = `Here are the top ${count} ${plural} for ${field}:`;
  } else if (shortlist.level === "both") {
    header = `There are ${n} fitting ${plural} in total, with ${shortlist.student.length} available to a current student and ${shortlist.graduate.length} available to a graduate.`;
  } else if (shortlist.level === "student") {
    const later = n - shortlist.student.length;
    header =
      `There are ${n} fitting ${plural} for a ${field} student. ` +
      `${shortlist.student.length} you can take now as a student` +
      (later > 0
        ? `; the other ${later} need${later === 1 ? "s" : ""} an MSc or PhD.`
        : ".");
  } else if (shortlist.level === "graduate") {
    header = `There are ${n} fitting ${plural} for a ${field} graduate.`;
  } else {
    header = `There are ${n} fitting ${plural} for ${field}.`;
  }
  const lines = [header, ""];
  items.forEach((d, i) => {
    lines.push(fitItem(d, field, i + 1), "");
  });
  return lines.join("\n").trimEnd();
}

/** Deals ordered for this question: deadline deals first when the user
 *  asks about deadlines, then best keyword matches, then soonest expiry. */
export function rankDeals(deals: ResolvedDeal[], question: string): ResolvedDeal[] {
  const tokens = tokenize(question);
  const deadlineAsked = DEADLINE_WORDS.test(question);
  const scored = deals.map((d) => ({ d, score: scoreDeal(d, tokens) }));
  const closing = scored
    .filter(({ d }) => isClosingSoon(d))
    .sort((a, b) => (daysLeft(a.d) ?? 99) - (daysLeft(b.d) ?? 99))
    .map(({ d }) => d);
  const matched = scored
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || (daysLeft(a.d) ?? 99) - (daysLeft(b.d) ?? 99))
    .map(({ d }) => d);
  const seen = new Set<number>();
  const ordered: ResolvedDeal[] = [];
  const push = (d: ResolvedDeal) => {
    if (!seen.has(d.id)) {
      seen.add(d.id);
      ordered.push(d);
    }
  };
  if (deadlineAsked) closing.forEach(push);
  matched.forEach(push);
  if (matched.length === 0 && !deadlineAsked) {
    // Broad question (e.g. "what is listed"): a spread across tracks.
    const byTrack = new Map<string, ResolvedDeal[]>();
    for (const { d } of scored) {
      const list = byTrack.get(d.track) ?? [];
      list.push(d);
      byTrack.set(d.track, list);
    }
    for (const list of byTrack.values()) {
      list
        .sort((a, b) => (daysLeft(a) ?? 99) - (daysLeft(b) ?? 99))
        .slice(0, 2)
        .forEach(push);
    }
  }
  // Fill any remaining room with the soonest-expiring deals not yet listed.
  scored
    .sort((a, b) => (daysLeft(a.d) ?? 99) - (daysLeft(b.d) ?? 99))
    .map(({ d }) => d)
    .forEach(push);
  return ordered;
}

function compactDeal(d: ResolvedDeal) {
  return {
    title: d.title,
    track: d.track,
    value: d.estimatedValue,
    eligibility: d.eligibility.slice(0, 200),
    expiresOn: d.expiresOn,
    sourceUrl: d.sourceUrl,
    requirements: d.requirements.slice(0, 300),
  };
}

/** Today's date in the user's timezone, for the system prompt. */
export function todayLine(): string {
  const now = new Date();
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", ...opts }).format(now);
  return `Today is ${fmt({ weekday: "long" })} ${fmt({ day: "numeric" })} ${fmt({ month: "long" })} ${fmt({ year: "numeric" })}.`;
}

/** Counts of the full list, by track. */
function trackCounts(deals: ResolvedDeal[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const d of deals) {
    counts.set(d.track, (counts.get(d.track) ?? 0) + 1);
  }
  return counts;
}

/** Tracks ordered by count, largest first (the counts order). */
function trackOrder(deals: ResolvedDeal[]): string[] {
  return [...trackCounts(deals).entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([track]) => track);
}

/** How many deals match the question's keywords at all. */
function matchedDealCount(deals: ResolvedDeal[], question: string): number {
  const tokens = tokenize(question);
  let n = 0;
  for (const d of deals) {
    if (scoreDeal(d, tokens) > 0) n += 1;
  }
  return n;
}

/** A broad question asks about the whole list: "what opportunities are
 *  there", "show me everything", "what is on the site". A question
 *  that matches few deals is specific, not broad: "why is the sky
 *  blue" matches nothing and must go to the model, not to the full
 *  list. */
const BROAD_RE = /\b(everything|full list|entire list|whole list|show me (all|everything|the (full )?list)|list (all|everything)|what (is|are|'s) (on|available|here|listed)|what (opportunities|deals) (are|is) (there|available|on)|all (the )?(opportunities|deals))\b/i;

export function isBroadQuestion(deals: ResolvedDeal[], question: string): boolean {
  if (DEADLINE_WORDS.test(question)) return false;
  if (!BROAD_RE.test(question)) return false;
  return matchedDealCount(deals, question) < 5;
}

/** One short example per display track (title, track, expiry only),
 *  ordered by the counts order. Used for broad questions only, so the
 *  model sees the shape of the list without a long ranked sample. */
export function buildBroadSnapshot(deals: ResolvedDeal[]): string {
  const entries: { title: string; track: string; expiresOn: string | null }[] = [];
  for (const track of trackOrder(deals)) {
    const inTrack = deals.filter((d) => d.track === track);
    inTrack.sort((a, b) => (daysLeft(a) ?? 99) - (daysLeft(b) ?? 99));
    const d = inTrack[0];
    if (d) entries.push({ title: d.title, track: d.track, expiresOn: d.expiresOn });
  }
  return JSON.stringify(entries);
}

/** Counts of the full list, by track, for the counts summary. */
export const TRACK_LABELS: Record<string, string> = {
  scholarships: "scholarships",
  grants: "grants",
  internships: "international internships",
  hackathons: "hackathons",
  competitions: "competitions",
  jobs: "remote jobs",
  "ai-tools": "AI tools",
  cloud: "cloud",
  software: "software",
  banking: "banking",
  crypto: "crypto and Web3",
};

export function countsSummary(deals: ResolvedDeal[]): string {
  const counts = trackCounts(deals);
  const parts = trackOrder(deals).map(
    (track) => `${counts.get(track)} ${TRACK_LABELS[track] ?? track}`,
  );
  return `The full list has ${deals.length} opportunities: ${parts.join(", ")}.`;
}

/** Snapshot of the ranked deals, cut at maxChars without breaking a deal. */
export function buildSnapshot(ranked: ResolvedDeal[], maxChars: number): string {
  return buildSnapshotFrom(ranked, maxChars, compactDeal);
}

/** Slimmer deal shape for judgment questions: the model needs breadth
 *  (the right candidates in view) more than full requirement text, so
 *  eligibility and requirements are trimmed and more deals fit. */
function compactJudgmentDeal(d: ResolvedDeal) {
  return {
    title: d.title,
    track: d.track,
    value: d.estimatedValue,
    eligibility: shorten(d.eligibility, 70),
    expiresOn: d.expiresOn,
    sourceUrl: d.sourceUrl,
    requirements: shorten(d.requirements, 60),
  };
}

/** Judgment snapshot: the shortlist split into two labelled sections so
 *  the model sees the open-to-all scholarships as a distinct relevant
 *  group instead of background. Field-specific fits first, then the
 *  listings open to any discipline, scholarships first within that
 *  section (they are the strongest fits for a graduate). The open
 *  section is built first, up to 60% of the budget, so it is never
 *  squeezed out of the snapshot by the field section. The same
 *  deals and the same 8,000-char cap as before; only the presentation
 *  changes. */
export function buildJudgmentSnapshot(
  ranked: ResolvedDeal[],
  maxChars: number,
): string {
  const FIELD_HEADER = "Field-specific fits:";
  const OPEN_HEADER = "Open to all disciplines, any graduate can apply:";
  const open = ranked.filter((d) => isOpenField(d) || isFieldOpen(d));
  const field = ranked.filter((d) => !isOpenField(d) && !isFieldOpen(d));
  const headers =
    open.length > 0
      ? FIELD_HEADER.length + 1 + OPEN_HEADER.length + 1 + 1
      : FIELD_HEADER.length + 1;
  const arraysBudget = Math.max(0, maxChars - headers);
  // The open section holds the any-discipline scholarships the model
  // kept skipping, so it is built first (up to 60% of the budget) and
  // the field section takes the remainder. The printed order is still
  // field section first, open section second. A field-first budget
  // starved the open section: Stipendium Hungaricum (latest deadline
  // of the open scholarships) was cut from the snapshot.
  const openOrdered = [...open].sort(
    (a, b) =>
      (a.track === "scholarships" ? 0 : 1) -
        (b.track === "scholarships" ? 0 : 1) || bySoonest(a, b),
  );
  const openText =
    open.length > 0
      ? buildSnapshotFrom(
          openOrdered,
          Math.floor(arraysBudget * 0.6),
          compactJudgmentDeal,
        )
      : "";
  const fieldText = buildSnapshotFrom(
    field,
    Math.max(0, arraysBudget - openText.length),
    compactJudgmentDeal,
  );
  const sections = [`${FIELD_HEADER}\n${fieldText}`];
  if (open.length > 0) sections.push(`${OPEN_HEADER}\n${openText}`);
  return sections.join("\n");
}

function buildSnapshotFrom(
  ranked: ResolvedDeal[],
  maxChars: number,
  compact: (d: ResolvedDeal) => object,
): string {
  const parts: string[] = ["["];
  let length = 1;
  for (const d of ranked) {
    const piece = JSON.stringify(compact(d));
    const extra = piece.length + (parts.length > 1 ? 1 : 0);
    if (length + extra > maxChars && parts.length > 1) break;
    if (length + extra > maxChars) {
      // A single deal alone is too long: keep it trimmed rather than empty.
      parts.push(piece.slice(0, Math.max(0, maxChars - length - 2)));
      break;
    }
    if (parts.length > 1) parts.push(",");
    parts.push(piece);
    length += extra;
  }
  parts.push("]");
  return parts.join("");
}

/* ------------------------------------------------------------------ */
/* "Show more" follow-ups                                            */
/* ------------------------------------------------------------------ */

// A follow-up asking for more after a list answer ("show me more",
// "what else", "any more jobs?") lists the next deals from the same
// shortlist the previous answer drew from: never repeats the ones
// already shown, and never answers with a different kind than the one
// the user asked about. Four items in the first answer is deliberate
// (it keeps the model fast); the follow-up is how the rest surface.

const SHOW_MORE_RE =
  /^\s*(show (me |us )?(more|the rest|others?)|more|what else|any more|and (the rest|others?)|see more|next|continue)\b/i;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** The deals a "show more" follow-up should list: the ranked
 *  candidates for the previous question, minus the ones the previous
 *  replies already showed. Returns null when the message is not a
 *  follow-up, when there is no previous answer to continue from, or
 *  when the follow-up names a different kind than the previous
 *  question (that is a fresh question, answered by the normal flow). */
export function tryShowMore(
  deals: ResolvedDeal[],
  messages: ChatTurn[],
): DeterministicAnswer | null {
  const current = messages[messages.length - 1];
  if (
    !current ||
    current.role !== "user" ||
    !SHOW_MORE_RE.test(current.content)
  ) {
    return null;
  }
  let prevAssistantIdx = -1;
  for (let i = messages.length - 2; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      prevAssistantIdx = i;
      break;
    }
  }
  if (prevAssistantIdx < 0) return null;
  let prevUserIdx = -1;
  for (let i = prevAssistantIdx - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      prevUserIdx = i;
      break;
    }
  }
  if (prevUserIdx < 0) return null;
  // The original question: walk back past any earlier "show me more"
  // turns, which continue the same list. Without this, a second
  // "show me more" would derive its candidates from "show me more"
  // itself, which names no track, field or requirement.
  let originalUserIdx = prevUserIdx;
  while (SHOW_MORE_RE.test(messages[originalUserIdx].content)) {
    let a = -1;
    for (let i = originalUserIdx - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") {
        a = i;
        break;
      }
    }
    if (a < 0) return null;
    let u = -1;
    for (let i = a - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        u = i;
        break;
      }
    }
    if (u < 0) return null;
    originalUserIdx = u;
  }
  const prevQuestion = messages[originalUserIdx].content;

  const askedTrack = detectQuestionTrack(current.content);
  const prevTrack = detectQuestionTrack(prevQuestion);
  if (askedTrack && prevTrack && askedTrack !== prevTrack) return null;

  const active = activeDeals(deals);
  // A requirement question ("no IELTS", "no degree") must continue
  // the same filtered list, soonest first: rankDeals would re-rank
  // by the question's keywords, and "ielts" as a keyword ranks the
  // deals that MENTION a test first, the opposite of what was asked.
  // A requirement question the model answered (no known kind) has no
  // filter to continue, so it continues the same representative
  // sample the model judged from, soonest first.
  const requirement = requirementSubset(active, prevQuestion);
  const candidates = requirement
    ? requirement.deals
    : isRequirementQuestion(prevQuestion)
      ? requirementShortlist(active, prevQuestion)
      : isFitQuestion(prevQuestion) && detectFieldOfStudy(prevQuestion)
        ? rankFitShortlist(active, prevQuestion).all
        : isJudgmentQuestion(prevQuestion)
          ? rankJudgmentShortlist(active, prevQuestion)
          : rankDeals(active, prevQuestion);
  const inScope = askedTrack
    ? candidates.filter((d) => d.track === askedTrack)
    : candidates;
  // How many items the chain has already shown: count the numbered
  // items in every assistant reply since the original question.
  // When the original question was answered deterministically, its
  // items are the first N candidates in order, so the remaining list
  // is an exact slice by that count. Detecting shown deals by title
  // words instead loses near-duplicates: "St Leonard's Masters"
  // (February) shares its key words with the January one already
  // shown, so it was dropped and the remaining count came out 5
  // short (142 instead of 147). A model-answered chain has no
  // deterministic order to slice by, so it still uses title-word
  // matching against all the previous replies.
  const deterministicChain =
    tryDeterministic(deals, prevQuestion) !== null ||
    isFitQuestion(prevQuestion);
  let remaining: ResolvedDeal[];
  if (deterministicChain) {
    let shownCount = 0;
    for (let i = originalUserIdx + 1; i <= prevAssistantIdx; i++) {
      if (messages[i].role !== "assistant") continue;
      shownCount += (messages[i].content.match(/^\d+\. /gm) ?? []).length;
    }
    remaining = inScope.slice(shownCount);
  } else {
    const prevReplies = messages
      .slice(originalUserIdx + 1, prevAssistantIdx + 1)
      .filter((m) => m.role === "assistant")
      .map((m) => m.content)
      .join("\n");
    remaining = inScope.filter((d) => !dealNamedInReply(prevReplies, d));
  }
  const labelTrack = askedTrack ?? prevTrack ?? remaining[0]?.track ?? null;
  const label = labelTrack
    ? (TRACK_LABELS[labelTrack] ?? labelTrack)
    : "opportunities";
  if (remaining.length === 0) {
    return {
      type: "show-more-none",
      reply: `That was all of them. There are no more ${label} on the site that match.`,
    };
  }
  const shown = remaining.slice(0, requestedCount(prevQuestion) ?? 10);
  const reply = listReply(
    `Here are ${shown.length} more ${label}:`,
    shown,
  );
  const extra =
    remaining.length > shown.length
      ? `\n\nThere are ${remaining.length - shown.length} more after these. Ask again to see them.`
      : "";
  return { type: "show-more", reply: `${reply}${extra}` };
}

/* ------------------------------------------------------------------ */
/* Deterministic guarantee for judgment answers                      */
/* ------------------------------------------------------------------ */

// The model kept dropping the strongest any-discipline scholarships
// even when they were in its shortlist (run 13 named 4 of 6 and
// missed Gates Cambridge and Stipendium Hungaricum), so the route
// appends any it fails to name. The pool is the flagship
// any-discipline scholarships, matched by distinctive title
// substrings: taking the soonest-expiring open scholarships
// literally would append the filmmaking academy and the two
// Mastercard programmes that close first, not the strongest fits.

/** Distinctive substrings of the flagship any-discipline scholarship
 *  titles, matched case-insensitively against both deal titles and
 *  the model reply. */
const FLAGSHIP_OPEN_KEYS = [
  "daad",
  "commonwealth shared",
  "gates cambridge",
  "stipendium hungaricum",
  "erasmus mundus",
];

/** The open-section deals of a judgment shortlist: listings open to
 *  any field of study. */
export function openSectionDeals(ranked: ResolvedDeal[]): ResolvedDeal[] {
  return ranked.filter((d) => isOpenField(d) || isFieldOpen(d));
}

/** Append the flagship any-discipline scholarships the model reply
 *  failed to name, soonest-expiring first, at most 3. Returns the
 *  reply unchanged when none are missing, when the open section has
 *  no flagship scholarships, or when the reply is a refusal. */
export function appendMissingOpenScholarships(
  reply: string,
  openDeals: ResolvedDeal[],
): { reply: string; appended: number } {
  const unchanged = { reply, appended: 0 };
  if (
    /could not answer|couldn't answer|cannot (help|answer)|unable to answer/i.test(
      reply,
    )
  ) {
    return unchanged;
  }
  // One entry per flagship key: several deals can share a name (the
  // feed lists Commonwealth Shared twice), so keep the
  // soonest-expiring deal per key.
  const byKey = new Map<string, ResolvedDeal>();
  for (const d of openDeals) {
    if (d.track !== "scholarships") continue;
    const title = d.title.toLowerCase();
    for (const key of FLAGSHIP_OPEN_KEYS) {
      if (!title.includes(key)) continue;
      const prev = byKey.get(key);
      if (!prev || bySoonest(d, prev) < 0) byKey.set(key, d);
    }
  }
  const lower = reply.toLowerCase();
  const missing = [...byKey.entries()]
    .filter(([key]) => !lower.includes(key))
    .map(([, d]) => d)
    .sort(bySoonest)
    .slice(0, 3);
  if (missing.length === 0) return unchanged;
  const lines = ["Also open to you as a graduate:", ""];
  for (const d of missing) lines.push(dealItem(d), "");
  return {
    reply: `${reply.trimEnd()}\n\n${clean(lines.join("\n").trimEnd())}`,
    appended: missing.length,
  };
}

/** The field-section deals of a judgment shortlist: listings about a
 *  specific field, as opposed to the open-to-any-field section. */
export function fieldSectionDeals(ranked: ResolvedDeal[]): ResolvedDeal[] {
  return ranked.filter((d) => !isOpenField(d) && !isFieldOpen(d));
}

/** Words that carry no identity in a listing title: vendor names,
 *  generic role words, levels and rates. Dropped when deriving the
 *  phrase that identifies a deal in a model reply. */
const GENERIC_TITLE_WORDS = new Set([
  "mercor", "turing", "micro1", "google", "meta", "microsoft", "amazon",
  "apple", "openai", "binance", "mastercard", "mtn", "huawei", "nasa",
  "mlh", "kaggle", "coursera", "udemy", "deepgram", "groq", "jetbrains",
  "github", "notion", "oracle", "cloudflare", "vultr", "near", "solana",
  "ethereum", "bnb", "expert", "experts", "role", "roles", "remote",
  "job", "jobs", "contract", "contracts", "specialist", "specialists",
  "engineer", "engineers", "developer", "developers", "program",
  "programme", "programs", "programmes", "opportunity", "opportunities",
  "free", "paid", "full", "time", "online", "global", "worldwide",
  "nigeria", "nigerian", "africa", "msc", "phd", "bsc", "masters",
  "master", "undergraduate", "graduate", "hr", "hrs", "per", "week",
  "month", "year", "senior", "junior", "lead",
]);

/** Normalize text for name matching: lowercase, punctuation and
 *  dashes become spaces, whitespace collapsed. */
function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The words that identify a deal in a model reply: the first three
 *  content words of its short title. Order-independent: the model
 *  may write "Turing STEM Annotator" where the title says
 *  "Turing: Annotator, STEM". A single content word is not enough
 *  (a passing mention would count as naming it), so those deals fall
 *  back to the full normalized short title. */
function dealKeyWords(d: ResolvedDeal): string[] | null {
  const words = normalizeName(shortTitle(d))
    .split(" ")
    .filter(
      (w) => w.length > 0 && !GENERIC_TITLE_WORDS.has(w) && !/^\d+$/.test(w),
    );
  if (words.length >= 2) return words.slice(0, 3);
  return null;
}

/** Whether the model reply names this deal: all of its key words
 *  appear as whole words in the reply, or the full short title
 *  appears for single-word deals. Errs toward "not named" (append):
 *  a duplicate line is harmless, a missed strongest fit is not. */
function dealNamedInReply(reply: string, d: ResolvedDeal): boolean {
  const replyWords = new Set(
    normalizeName(reply).split(" ").filter(Boolean),
  );
  const keys = dealKeyWords(d);
  if (keys) return keys.every((w) => replyWords.has(w));
  return normalizeName(reply).includes(normalizeName(shortTitle(d)));
}

/** Append the strongest field-specific roles the model reply failed
 *  to name. Mirrors appendMissingOpenScholarships for the field
 *  section: the model dropped the strongest physics fit in run 14
 *  (Atomistic Materials Modeling Expert, $84/hr) while naming a
 *  generic STEM role instead. The window is the top 3 by fit order,
 *  not 2: the keyword score ranks the two generic STEM umbrella
 *  roles above the strongest physics-specific fit (Atomistic is 3rd
 *  in the physics shortlist), so a top-2 window would append the
 *  generic roles and still miss it. Returns the reply unchanged when
 *  none are missing or when the reply is a refusal. */
export function appendMissingFieldRoles(
  reply: string,
  fieldDeals: ResolvedDeal[],
): { reply: string; appended: number } {
  const unchanged = { reply, appended: 0 };
  if (
    /could not answer|couldn't answer|cannot (help|answer)|unable to answer/i.test(
      reply,
    )
  ) {
    return unchanged;
  }
  const missing = fieldDeals
    .slice(0, 3)
    .filter((d) => !dealNamedInReply(reply, d));
  if (missing.length === 0) return unchanged;
  const lines = ["Also a strong fit for your field:", ""];
  for (const d of missing) lines.push(dealItem(d), "");
  return {
    reply: `${reply.trimEnd()}\n\n${clean(lines.join("\n").trimEnd())}`,
    appended: missing.length,
  };
}
