/**
 * The Extractor: one AI call reads a batch of posts (or one official
 * page) and returns structured listings. Only new or changed content
 * ever reaches this file. Every call is counted against MAX_AI_CALLS.
 */
import { AI_CALL_GAP_MS, GEMINI_KEY, GEMINI_MODELS, MAX_AI_CALLS, todayLagos } from "./config";

export const EXTRACT_TRACKS = [
  "scholarships",
  "fellowships",
  "grants",
  "internships",
  "jobs",
  "hackathons",
  "competitions",
  "ai-tools",
  "cloud",
  "software",
  "banking",
  "crypto",
] as const;
export type ExtractTrack = (typeof EXTRACT_TRACKS)[number];

export interface ExtractInput {
  ref: string;
  title: string;
  url: string;
  published: string | null;
  text: string;
  links: string[];
}

export interface Extracted {
  ref: string;
  relevant: boolean;
  rejectReason: string;
  title: string;
  track: ExtractTrack;
  estimatedValue: string;
  valueUsd: number;
  eligibility: string;
  openToNigerians: "yes" | "no" | "unclear";
  costType: "truly-free" | "free-tier" | "free-trial-card";
  feeRequired: boolean;
  nigeriaStudyOnly?: boolean;
  eligibilityEvidence?: string;
  deadline: string;
  officialUrl: string;
  requirements: string;
  actionSteps: string[];
  riskNote: string;
  postedOn?: string;
  applicationsClosed?: boolean;
  placement?: "nigeria" | "international" | "remote";
  industry?: "oil-gas" | "engineering" | "ai-tech" | "banking-finance" | "other";
}

const SCHEMA = {
  type: "OBJECT",
  properties: {
    opportunities: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          ref: { type: "STRING" },
          relevant: { type: "BOOLEAN" },
          rejectReason: { type: "STRING" },
          title: { type: "STRING" },
          track: { type: "STRING", enum: [...EXTRACT_TRACKS] },
          estimatedValue: { type: "STRING" },
          valueUsd: { type: "NUMBER" },
          eligibility: { type: "STRING" },
          openToNigerians: { type: "STRING", enum: ["yes", "no", "unclear"] },
          costType: { type: "STRING", enum: ["truly-free", "free-tier", "free-trial-card"] },
          feeRequired: { type: "BOOLEAN" },
          nigeriaStudyOnly: { type: "BOOLEAN" },
          eligibilityEvidence: { type: "STRING" },
          deadline: { type: "STRING" },
          officialUrl: { type: "STRING" },
          requirements: { type: "STRING" },
          actionSteps: { type: "ARRAY", items: { type: "STRING" } },
          riskNote: { type: "STRING" },
          postedOn: { type: "STRING" },
          applicationsClosed: { type: "BOOLEAN" },
          placement: { type: "STRING", enum: ["nigeria", "international", "remote"] },
          industry: { type: "STRING", enum: ["oil-gas", "engineering", "ai-tech", "banking-finance", "other"] },
        },
        required: [
          "ref", "relevant", "rejectReason", "title", "track", "estimatedValue", "valueUsd",
          "eligibility", "openToNigerians", "costType", "feeRequired", "nigeriaStudyOnly", "eligibilityEvidence", "deadline",
          "officialUrl", "requirements", "actionSteps", "riskNote", "postedOn", "applicationsClosed", "placement", "industry",
        ],
      },
    },
  },
  required: ["opportunities"],
};

function systemPrompt(mode: "posts" | "page"): string {
  return `You extract opportunities for Alpha Scout, a free directory of opportunities for Nigerians.
Today is ${todayLagos()} (Africa/Lagos).

${mode === "posts"
    ? "You get several posts. Return exactly one object per post, with the post's ref."
    : "You get one official web page that may list several programmes or calls. Return one object per distinct programme or call on the page that is open now or opening soon, each with the page's ref. Return an empty list if nothing is open."}

An object is relevant only if ALL of these hold:
- It is a concrete opportunity a person or startup can apply for or claim: scholarship, grant, fellowship with funding, internship, job, hackathon, competition or prize, accelerator that gives non-repayable money, or a free tool, cloud credit, software or banking offer. News, listicles, tips, "how to" articles and closed calls are NOT relevant.
- It is free to apply. If any application, processing, deposit, activation, registration, entry or team fee is required, set feeRequired=true and relevant=false. Adding a card or payment method that is not charged is not a fee (use costType "free-trial-card"), and neither is an optional paid upgrade.
- It has not closed: if the deadline is before today, relevant=false.
- Procurement tenders and service contracts (an organisation selling services to a funder) are NOT relevant.
- It gives something of value: money, a fully funded place, a paid role, a prize, or a free product. Courses, trainings, webinars, committees, networks, conferences and events are relevant ONLY if they come with funding, a stipend, a fully funded place or a prize.

openToNigerians: "yes" ONLY if the text itself says who can apply and that includes Nigerians: Nigeria/Nigerians, a job or internship located in a Nigerian city (Lagos, Abuja, Ibadan, Port Harcourt…) or for NYSC/SIWES, all African countries or Africans generally, sub-Saharan Africa, developing/low- and middle-income countries, "all countries", "worldwide", "any nationality" or "international applicants". Then copy those exact words into eligibilityEvidence. "no" if it is limited to other named countries, citizens, residents or regions (for example one African country, Europe, the EU). "unclear" in every other case, including when the text does not say who is eligible, when the programme is simply held in some country, or when the only hint is the website's name (such as "Opportunities for Africans"). Leave eligibilityEvidence "" unless the answer is "yes".

track: pick the best fit. Use "grants" for non-repayable funding to people, organisations or startups (including funds, prizes framed as funding, and accelerators with grant money). Use "scholarships" for funding toward a degree (bachelor's, master's, PhD), including degree-study fellowships that pay tuition or a degree stipend. Use "jobs" or "internships" for paid work programmes, including work-based fellowships and graduate trainee schemes; internships, SIWES/industrial training and NYSC placements go to "internships"; structured graduate trainee programmes and other full-time paid roles go to "jobs". On a job board page, list internships, SIWES, NYSC placements and entry-level graduate roles (graduate trainee programmes, junior roles for fresh graduates), not roles needing years of experience. Use "fellowships" for fellowships that are not degree study and not a paid job or internship: mid-career and professional fellowships (Loeb, Knight-Wallace, Nieman, journalism, policy, leadership), research and visiting fellowships for researchers, and funded residencies or exchanges for professional, research or creative work. Use "hackathons" for hackathons, "competitions" for contests, challenges and awards decided by judging.

For jobs and internships, the title must name the employer ("Graduate Intern (HR) at Starsight Energy"), not just the role; if the employer isn't named anywhere, say so in riskNote. Only state pay the posting gives for THIS role; a job board's salary filter, band or menu is not the role's pay (leave valueUsd 0 and say "Pay not stated").

postedOn: the date the posting or announcement was published, as YYYY-MM-DD, if the text shows one ("Posted 27 Nov 2026", a post date). Convert a relative age ("3 months ago", "2 weeks ago", "yesterday") using today's date. Otherwise "". Not the deadline.
Umbrella pages: when one page covers several programmes that are applied for separately (for example GREAT Scholarships across 10 UK universities, or a careers page listing many roles), return one item per programme or role, each with its own title naming the university or role and its own link if the page gives one. Never return the umbrella itself as a single item.

placement and industry (used for internships; fill them for every object anyway):
- placement: for internships and scholarships, "nigeria" if it happens in Nigeria (an office or site in a Nigerian city, NYSC or SIWES/industrial training, remote work for a Nigerian employer, study at a Nigerian institution), else "international" (including programmes abroad open to Nigerians). For jobs, "nigeria" if the role is on site in Nigeria, "remote" if it can be done remotely from Nigeria, "international" if it is on site abroad.
- industry: "oil-gas" for oil, gas and petroleum companies and roles (NNPC, Shell, Chevron, TotalEnergies, Seplat, Aradel, NLNG and the like); "banking-finance" for banks, microfinance, fintech, insurance, accounting and audit; "ai-tech" for software, AI, data, product and design roles at tech companies; "engineering" for engineering roles outside oil and gas (civil, mechanical, electrical, manufacturing); otherwise "other".

nigeriaStudyOnly: true only if the opportunity is a scholarship or bursary for studying at institutions in Nigeria, or is limited to students enrolled at Nigerian universities. Otherwise false. (Such scholarships are listed, under the Nigeria section.)

Fields:
- title: the programme's real name and year, no site branding, no emoji, at most 110 characters.
- estimatedValue: WHAT YOU GET, in one short line: the amount exactly as the page states it, what it covers, how long, and where (e.g. "EUR 1,400 a month for 24 months plus tuition waiver, Aarhus then a second EU city"). If the page states no amount, say "Amount not stated" rather than guessing. valueUsd: the largest cash amount converted to US dollars, or 0 if none or unknown.
- eligibility: WHO FITS, hard facts only, in one or two sentences: age, level of study or degree, where you must be enrolled or live, nationality, field, years of experience. No vague praise ("motivated, talented").
- deadline: YYYY-MM-DD if a closing date is stated, otherwise "".
- applicationsClosed: true if the text says applications for it have closed, the deadline has passed, the form is no longer accepting responses, or the role has been filled; otherwise false.
- officialUrl: the funder's own application or programme page, chosen ONLY from the links provided for that item. On a listing page where an item only links to a details page on the same site, use that details link. If no link fits, use "".
- requirements: start with "Not for: …" naming the blockers the page states (e.g. "Not for: students enrolled outside Asia, or anyone graduating before the programme."), only when it states some; then "You need: …" with the documents, tests and any application fee, as the page lists them. Never write generic lines like "meet the published eligibility criteria".
- actionSteps: 3 to 5 short, specific steps to apply, taken from the text. No generic filler.
- riskNote: one short sentence on anything else to watch, or "". The site does not show riskNote, so fees, partial funding and blockers must go in the fields above, not only here.
- rejectReason: when relevant=false, a few words on why; otherwise "".
Write in plain, neutral English. Never invent amounts, dates or links that are not in the text.`;
}

export class AiBudgetExhausted extends Error {}
/** Gemini itself failed (overloaded, down): not the source's fault. */
export class AiUnavailable extends Error {}

let callsUsed = 0;
let lastCallAt = 0;
export function aiCallsUsed(): number {
  return callsUsed;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Exposed for tests. */
export function buildUserContent(inputs: ExtractInput[]): string {
  return inputs
    .map((it) =>
      [
        `### ref: ${it.ref}`,
        `title: ${it.title}`,
        `url: ${it.url}`,
        it.published ? `published: ${it.published.slice(0, 10)}` : "",
        it.links.length ? `links:\n${it.links.map((l) => `- ${l}`).join("\n")}` : "links: (none)",
        `text:\n${it.text}`,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}

let budget = MAX_AI_CALLS;
/** Each stage runs in its own process and can set its own ceiling. */
export function setAiBudget(n: number) {
  budget = n;
}

/** One Gemini call with structured JSON output, budget, pacing and model fallback. */
export async function callGemini<T>(system: string, user: string, schema: object): Promise<T> {
  if (callsUsed >= budget) throw new AiBudgetExhausted(`AI call budget of ${budget} used`);
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
      responseSchema: schema,
    },
  });

  let lastErr = "";
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = lastCallAt + AI_CALL_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      if (callsUsed >= budget) throw new AiBudgetExhausted(`AI call budget of ${budget} used`);
      callsUsed++;
      lastCallAt = Date.now();
      let res: Response;
      try {
        res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
            body,
            signal: AbortSignal.timeout(90_000),
          },
        );
      } catch (e) {
        lastErr = `${model}: ${(e as Error).message}`;
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        lastErr = `${model}: HTTP ${res.status}`;
        await sleep(attempt < 2 ? 20_000 * (attempt + 1) : 0);
        continue;
      }
      if (!res.ok) {
        lastErr = `${model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
        break; // 400/404: this model won't work, try the next one
      }
      const json = (await res.json()) as any;
      const text: string = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
      try {
        return JSON.parse(text) as T;
      } catch {
        lastErr = `${model}: reply was not valid JSON (finish: ${json?.candidates?.[0]?.finishReason})`;
        break;
      }
    }
  }
  throw new AiUnavailable(`AI call failed: ${lastErr}`);
}

export async function extract(inputs: ExtractInput[], mode: "posts" | "page"): Promise<Extracted[]> {
  if (!inputs.length) return [];
  const parsed = await callGemini<{ opportunities?: Extracted[] }>(
    systemPrompt(mode),
    buildUserContent(inputs),
    SCHEMA,
  );
  return Array.isArray(parsed.opportunities) ? parsed.opportunities : [];
}
