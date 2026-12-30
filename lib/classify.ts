/**
 * ALPHA SCOUT: display classification and dedupe.
 *
 * The live feed (and the baked-in fallback) carry the raw tracks
 * (scholarships, jobs, ai-tools, crypto, nfts, banking, cloud, software).
 * The app re-classifies every deal at load time, so the rules below apply
 * equally to the feed and the fallback, and survive future daily feed
 * syncs that re-push the same raw data. Raw feed data is never edited.
 *
 * Display tracks: Scholarships, Fellowships, Grants, International
 * Internships, AI Tools, Hackathons, Competitions, Jobs, Cloud,
 * Software, Banking, Crypto. Internships are display-classified like Grants and Hackathons: there
 * is no raw internships track, so an internship is filed under the closest
 * raw track (jobs) with "Internship" in its title, and the rule below
 * re-routes it here. A future raw "internships" track is also accepted.
 * NFTs no longer exist as a
 * tab: NFT minting tools go to Software, mint events/whitelists go to
 * Crypto, and hackathons go to Hackathons. Grants are real grants only
 * (government, industry, foundations, universities), split into kinds
 * by what they fund: Climate & Energy, Agriculture & Food, Education,
 * Business & Enterprise, AI & Technology, Research, Social Impact &
 * Development, and Other. Hackathons split into Web3 & Blockchain,
 * AI & Machine Learning, Robotics & Hardware, Fintech & Banking,
 * Software Development, and Other; competitions into Robotics, AI &
 * Data Science, Software & Technology, Research, and Other. Kinds are
 * matched on the title only, first match wins, so a new listing is
 * grouped the same way every day. Chain-foundation builder grants
 * (Solana, Ethereum, BNB, NEAR, OKX, Superteam and similar) stay in Crypto:
 * they are ecosystem funding, not grants in the usual sense. Competition
 * deals are detected by title keywords and beat every tab except
 * Hackathons.
 *
 * Dedupe: each opportunity appears exactly once. Deals are grouped when
 * they share a brand alias, or when they share a normalised source URL
 * or title key AND their titles are compatible. A shared generic page
 * (pricing, job board, giveaway, registration form) is weak evidence:
 * distinct products and roles link to the same page, so a shared URL
 * alone never merges listings whose identity tokens differ. Title keys
 * keep distinguishing detail: language variant, programme level,
 * audience and service direction (Speech-to-Text is not
 * Text-to-Speech), and listings whose distinguishing categories
 * conflict never merge, whatever key they share. Within a group the
 * single best entry is kept: verified first, then most complete, then
 * latest expiry, then newest.
 *
 * One hard rule: two deals with different brand alias keys are different
 * opportunities and never merge, even when they share a title key or a
 * source URL. That is what separates same-programme listings at different
 * institutions (Mastercard Foundation at ASU vs Edinburgh share the title
 * key "foundation mastercard" because the em dash cuts the institution
 * name, but their alias keys mc-asu and mc-edinburgh differ). CMU-Africa,
 * ALU and AfOx each have their own alias too (mc-cmu-africa, mc-alu,
 * mc-afox); an unrecognised Mastercard institution gets no alias at all,
 * because the old shared "mc-other" alias merged unrelated programmes.
 * The rule is enforced twice: a union between conflicting-alias deals is
 * skipped, and
 * any group that still ends up holding conflicting aliases (merged through
 * a deal with no alias) is split by alias before the best entry is picked.
 */

import { daysLeft, type Deal, type Track } from "./deals";

export type DisplayTrack =
  | "scholarships"
  | "fellowships"
  | "grants"
  | "internships"
  | "ai-tools"
  | "hackathons"
  | "competitions"
  | "jobs"
  | "cloud"
  | "software"
  | "banking"
  | "crypto";

export const DISPLAY_LABELS: Record<DisplayTrack, string> = {
  scholarships: "Scholarships",
  fellowships: "Fellowships",
  grants: "Grants",
  internships: "Internships",
  "ai-tools": "AI Tools",
  hackathons: "Hackathons",
  competitions: "Competitions",
  jobs: "Jobs",
  cloud: "Cloud",
  software: "Software",
  banking: "Banking",
  crypto: "Crypto & Web3",
};

export type GrantKind =
  | "climate"
  | "agriculture"
  | "education"
  | "business"
  | "ai"
  | "research"
  | "development"
  | "other";

export type HackathonKind =
  | "web3"
  | "ai"
  | "robotics"
  | "fintech"
  | "software"
  | "other";

export type CompetitionKind =
  | "robotics"
  | "ai"
  | "software"
  | "research"
  | "other";

/**
 * Internship scope: where the placement itself is based, not who may
 * apply. "Open to Nigerians" does NOT make an internship Nigerian:
 * most international programmes are open to Nigerians and stay
 * international. Nigerian means the placement is in Nigeria (title,
 * eligibility wording, or a .ng source). Nigerian internships are in
 * scope since 2026-12-03; the Nigeria subsection is hidden until it
 * has items, so an empty subsection is never shown.
 */
export type InternshipScope = "nigerian" | "international";

/** Industry of an internship, for the sub-filters under each scope. */
export type InternshipIndustry =
  | "oil-gas"
  | "engineering"
  | "ai-tech"
  | "banking-finance"
  | "other";

export const INTERNSHIP_SCOPE_LABELS: Record<InternshipScope, string> = {
  nigerian: "Nigeria",
  international: "International",
};

/**
 * Job scope: where the work happens. Remote means the role is done
 * from anywhere; Nigerian means the role is based in Nigeria,
 * including remote work for a Nigerian employer; International is a
 * role based abroad. A remote role that merely lists Nigeria as an
 * eligible country stays Remote: "open to Nigerians" is not a
 * Nigeria-based role.
 */
export type JobScope = "remote" | "nigerian" | "international";

export const JOB_SCOPE_LABELS: Record<JobScope, string> = {
  remote: "Remote",
  nigerian: "Nigeria",
  international: "International",
};

/**
 * Job kind: who is actually hiring. Direct means a named employer or
 * organisation hiring for its own role, with an application page for
 * that role. AI training platform means a contractor platform
 * (Mercor, micro1, Turing, Meridial and similar) recruiting people
 * to train, annotate or evaluate AI models. Marketplace gig means
 * a marketplace where the worker sets their own rate and finds
 * clients (Superprof and similar), so nobody is hiring them.
 * Kenneth's call, 29 Dec 2026: direct professional roles surface
 * first, platform and marketplace listings stay listed but clearly
 * separated and labelled.
 */
export type JobKind = "direct" | "ai-training" | "marketplace";

export const JOB_KIND_LABELS: Record<JobKind, string> = {
  direct: "Direct employer role",
  "ai-training": "AI training platform",
  marketplace: "Marketplace gig",
};

/**
 * Scholarship scope: where the study happens. Nigerian means study
 * at a Nigerian institution or on a Nigerian programme; a scholarship
 * for Nigerians to study abroad stays International. "Open to
 * Nigerians" does not make a scholarship Nigerian.
 */
export type ScholarshipScope = "nigerian" | "international";

export const SCHOLARSHIP_SCOPE_LABELS: Record<ScholarshipScope, string> = {
  nigerian: "Nigeria",
  international: "International",
};

export const INTERNSHIP_INDUSTRY_LABELS: Record<InternshipIndustry, string> = {
  "oil-gas": "Oil and Gas",
  engineering: "Engineering",
  "ai-tech": "AI and Technology",
  "banking-finance": "Banking and Finance",
  other: "Other Industries",
};

/** Display labels for each kind, shared by the filter pills and the card badges. */
export const GRANT_KIND_LABELS: Record<GrantKind, string> = {
  climate: "Climate & Energy",
  agriculture: "Agriculture & Food",
  education: "Education",
  business: "Business & Enterprise",
  ai: "AI & Technology",
  research: "Research",
  development: "Social Impact & Development",
  other: "Other Grants",
};

export const HACKATHON_KIND_LABELS: Record<HackathonKind, string> = {
  web3: "Web3 & Blockchain",
  ai: "AI & Machine Learning",
  robotics: "Robotics & Hardware",
  fintech: "Fintech & Banking",
  software: "Software Development",
  other: "Other Hackathons",
};

export const COMPETITION_KIND_LABELS: Record<CompetitionKind, string> = {
  robotics: "Robotics Competitions",
  ai: "AI & Data Science",
  software: "Software & Technology",
  research: "Research Competitions",
  other: "Other Competitions",
};

/**
 * Field of study or work, for the Jobs, Scholarships, Internships and
 * Fellowships tabs. Kenneth, 29 Dec 2026: Alpha Scout serves people
 * from many domains, not only technology, so those tabs carry field
 * sub-headings. "all-fields" means the opportunity is open across
 * disciplines and names no single field.
 */
export type FieldKind =
  | "tech-engineering"
  | "health-medicine"
  | "business-finance"
  | "law"
  | "education"
  | "agriculture-environment"
  | "arts-media"
  | "social-sciences"
  | "public-ngo"
  | "all-fields";

export const FIELD_LABELS: Record<FieldKind, string> = {
  "tech-engineering": "Technology and Engineering",
  "health-medicine": "Health and Medicine",
  "business-finance": "Business and Finance",
  law: "Law",
  education: "Education",
  "agriculture-environment": "Agriculture and Environment",
  "arts-media": "Arts and Media",
  "social-sciences": "Social Sciences",
  "public-ngo": "Public Sector and NGO",
  "all-fields": "All fields",
};

/** Tracks that carry field sub-headings. */
export const FIELD_TRACKS: DisplayTrack[] = [
  "jobs",
  "scholarships",
  "internships",
  "fellowships",
];

/**
 * Crypto & Web3 sub-kinds (Kenneth, 29 Dec 2026: everything Web3 in
 * one tab, NFT mints included, with sub-filters inside the tab).
 */
export type Web3Kind =
  | "mints"
  | "testnets"
  | "airdrops"
  | "grants"
  | "wallets"
  | "other";

export const WEB3_KIND_LABELS: Record<Web3Kind, string> = {
  mints: "NFT Mints",
  testnets: "Testnets",
  airdrops: "Airdrops and Points",
  grants: "Grants",
  wallets: "Wallets and Accounts",
  other: "Other Web3",
};

/**
 * AI Tools subcategories, for the Edit your choices accordion.
 * Matched on the title, first match wins.
 */
export type AiToolKind =
  | "chat"
  | "image"
  | "video-audio"
  | "coding"
  | "writing"
  | "credits"
  | "other";

export const AI_TOOL_KIND_LABELS: Record<AiToolKind, string> = {
  chat: "Chat and assistants",
  image: "Image generation",
  "video-audio": "Video and audio",
  coding: "Coding tools",
  writing: "Writing tools",
  credits: "Credits and APIs",
  other: "Other AI tools",
};

export function aiToolKindFor(deal: Deal): AiToolKind {
  const t = deal.title;
  if (/image|photo|picture|art generator|design generator/i.test(t)) return "image";
  if (/video|audio|voice|speech|music|transcri/i.test(t)) return "video-audio";
  if (/cod(e|ing)|developer|programming|github|copilot/i.test(t)) return "coding";
  if (/writ|copy|essay|grammar|resume|cv builder/i.test(t)) return "writing";
  if (/credit|api|token|free tier|starter/i.test(t)) return "credits";
  if (/chat|assistant|gemini|chatgpt|claude|perplexity|search/i.test(t)) return "chat";
  return "other";
}

/**
 * Per-track Summary labels (Kenneth, 29 Dec 2026). One universal
 * "What you get / Who fits / What you need" did not read well on a
 * job, a scholarship and a mint alike, so each track names its
 * three rows in its own language.
 */
export function summaryLabelsFor(track: DisplayTrack): [string, string, string] {
  switch (track) {
    case "scholarships":
    case "fellowships":
      return ["What it covers", "Who can apply", "What you need"];
    case "jobs":
      return ["The role", "Who can apply", "Requirements"];
    case "internships":
      return ["What you will do", "Who can apply", "Requirements"];
    case "competitions":
    case "hackathons":
      return ["The prize", "Who can enter", "What you need"];
    case "ai-tools":
    case "software":
    case "cloud":
      return ["What is free", "Who can use it", "Limits"];
    case "crypto":
      return ["What you can claim", "Who can join", "What you need"];
    case "banking":
      return ["What you get", "Who can open it", "What you need"];
    case "grants":
      return ["What it funds", "Who can apply", "What you need"];
    default:
      return ["The offer", "Eligibility", "Requirements"];
  }
}

export interface ResolvedDeal extends Omit<Deal, "track"> {
  /** Display track after re-classification (never "nfts"). */
  track: DisplayTrack;
  rawTrack: Track;
  grantKind?: GrantKind;
  hackathonKind?: HackathonKind;
  competitionKind?: CompetitionKind;
  internshipScope?: InternshipScope;
  internshipIndustry?: InternshipIndustry;
  jobScope?: JobScope;
  jobKind?: JobKind;
  scholarshipScope?: ScholarshipScope;
  field?: FieldKind;
  web3Kind?: Web3Kind;
  aiToolKind?: AiToolKind;
  /** Funder / provider name, derived from the title or source domain. */
  funder: string;
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

const HACKATHON_RE =
  /hackathon|buildathon|hack-a-thon|zecathon|robomaster|space apps|hack week/i;
/**
 * International internships: paid / fully funded research or industry
 * placements abroad, for students or recent graduates. Matched on the
 * title only, so a job whose description merely mentions interns does
 * not get pulled in. "Summer student" is CERN/DESY wording for the same
 * thing, and is included only when paired with internship/student-programme
 * wording in the title check below via the title itself.
 */
const INTERNSHIP_RE = /internship|internships|summer student/i;
/**
 * Competition titles. "challenge" and "games" are deliberately broad
 * (robotics and coding competitions are named that way), but hackathons
 * are checked first and keep their own tab.
 */
const COMPETITION_RE = /competition|contest|\bcup\b|games|challenge/i;
const GRANT_RE = /grant|subsidy|subsidies/i;
const AI_HINT_RE =
  /artificial intelligence|\bAI\b|machine learning|large language|\bLLM\b|neural|generative ai|ai agent/i;
/** Chain-foundation / ecosystem funders: their builder grants are Crypto, not Grants. */
const CHAIN_FUNDER_RE =
  /\b(solana|ethereum|bnb|near|okx|superteam|base|arbitrum|polygon|avalanche|chainlink|circle|starknet)\b/i;

/** [pattern, display name]: first match wins. */
const FUNDERS: [RegExp, string][] = [
  [/solana/i, "Solana Foundation"],
  [/ethereum foundation/i, "Ethereum Foundation"],
  [/bnb/i, "BNB Chain"],
  [/superteam/i, "Superteam"],
  [/okx/i, "OKX"],
  [/\bnear\b/i, "NEAR"],
  [/tony elumelu/i, "Tony Elumelu Foundation"],
  [/anzisha/i, "Anzisha Prize"],
  [/cartier/i, "Cartier Women's Initiative"],
  [/smedan/i, "SMEDAN"],
  [/\b3mtt\b/i, "3MTT"],
  [/mtn foundation/i, "MTN Foundation"],
  [/lingua/i, "LINGUA Africa"],
  [/huawei/i, "Huawei"],
  [/first robotics/i, "FIRST"],
  [/\bvex\b/i, "VEX Robotics"],
  [/imagine cup/i, "Microsoft"],
  [/kaggle/i, "Kaggle"],
  [/daad/i, "DAAD"],
  [/mastercard/i, "Mastercard Foundation"],
  [/erasmus/i, "Erasmus Mundus"],
  [/commonwealth/i, "Commonwealth (CSC)"],
  [/gates cambridge/i, "Gates Cambridge"],
  [/sciences po/i, "Sciences Po"],
  [/openai/i, "OpenAI"],
  [/anthropic/i, "Anthropic"],
  [/google/i, "Google"],
  [/github/i, "GitHub"],
  [/jetbrains/i, "JetBrains"],
  [/microsoft|azure/i, "Microsoft"],
  [/oracle/i, "Oracle"],
  [/amazon|\baws\b/i, "Amazon Web Services"],
  [/mistral/i, "Mistral AI"],
  [/\bmeta\b/i, "Meta"],
  [/cloudflare/i, "Cloudflare"],
  [/assemblyai/i, "AssemblyAI"],
  [/inception/i, "Inception"],
  [/mlh/i, "MLH"],
  [/turing/i, "Turing"],
  [/mercor/i, "Mercor"],
  [/micro1/i, "micro1"],
  [/outlier/i, "Outlier"],
  [/remotasks/i, "Remotasks"],
  [/grey/i, "Grey"],
  [/cleva/i, "Cleva"],
  [/payoneer/i, "Payoneer"],
  [/wise/i, "Wise"],
  [/chipper/i, "Chipper Cash"],
  [/fundall/i, "Fundall"],
  [/astropay/i, "AstroPay"],
  [/getplu/i, "GetPlu"],
  [/worldfirst/i, "WorldFirst"],
  [/rarible/i, "Rarible"],
  [/opensea/i, "OpenSea"],
  [/notion/i, "Notion"],
  [/figma/i, "Figma"],
  [/affinity|canva/i, "Canva"],
  [/app.?sumo/i, "AppSumo"],
  [/multcloud/i, "MultCloud"],
  [/ashampoo/i, "Ashampoo"],
  [/vovsoft/i, "Vovsoft"],
  [/winxvideo/i, "WinXvideo"],
  [/speechmatics/i, "Speechmatics"],
  [/you\.com/i, "You.com"],
  [/groq/i, "Groq"],
  [/openrouter/i, "OpenRouter"],
  [/soso/i, "SoSoValue"],
  [/mitosis/i, "Mitosis"],
  [/asentum/i, "Asentum"],
  [/elyon/i, "ELYON"],
  [/saturn/i, "Saturn"],
  [/miaoushi/i, "Miaoushi"],
  [/binance/i, "Binance"],
];

export function funderName(deal: Deal): string {
  const hay = `${deal.title} ${deal.estimatedValue}`;
  for (const [re, name] of FUNDERS) {
    if (re.test(hay)) return name;
  }
  try {
    const host = new URL(deal.sourceUrl).hostname.replace(/^www\./, "");
    return host;
  } catch {
    return "Official source";
  }
}

/** Hackathon kinds, matched on the title only, first match wins. */
const HACKATHON_WEB3_RE =
  /web3|blockchain|\bnear\b|solana|ethereum|\bbnb\b|okx|x layer|arbitrum|polygon|crypto|bitcoin|defi|\bnft\b|token|coin|wallet|onchain|on-chain|bittensor|usdt|pi network/i;
const HACKATHON_AI_RE =
  /ai(?![a-z])|artificial intelligence|machine learning|\bml\b|llm|generative|neural|deep learning|openai|anthropic|gemini|chatgpt|computer vision|data science/i;
const HACKATHON_ROBOTICS_RE =
  /robot|robomaster|vex|drone|embedded|hardware|\biot\b|arduino|raspberry|humanoid/i;
const HACKATHON_FINTECH_RE = /fintech|bank|pay/i;
const HACKATHON_SOFTWARE_RE =
  /software|dev|cod(e|ing)|web|apps?|\bapi\b|cloud|open source|stack|front.?end|back.?end|mobile|saas|platform|game/i;

/** Competition kinds, matched on the title only, first match wins. */
const COMPETITION_ROBOTICS_RE = /robot|robomaster|vex|drone|humanoid/i;
const COMPETITION_AI_RE =
  /kaggle|ai(?![a-z])|artificial intelligence|machine learning|\bml\b|llm|data science|deep learning/i;
const COMPETITION_SOFTWARE_RE =
  /imagine cup|microsoft|software|coding|code|developer|\bict\b|technology|\btech\b/i;
const COMPETITION_RESEARCH_RE = /research|oil|gas|energy|science/i;

/**
 * Grant kinds, matched on the title only, first match wins. Title only,
 * not requirements: the requirements text pulls grants into the wrong
 * bucket (a community grant whose requirements mention farming is not
 * an agriculture grant). The order is the taxonomy: a sector grant
 * whose title also names a technology (AgriTech, EdTech, GreenTech)
 * belongs to its sector, not to AI & Technology.
 */
const GRANT_CLIMATE_RE =
  /climate|energy|green|environment|ecosystem|\beba\b|\bgef\b|sustainab/i;
const GRANT_AGRICULTURE_RE = /agritech|agri|agriculture|farm|food/i;
const GRANT_EDUCATION_RE = /edtech|education|learn|school|student|scholar/i;
const GRANT_BUSINESS_RE =
  /startup|smedan|msme|enterprise|small business|conditional|entrepreneur/i;
const GRANT_RESEARCH_RE = /research/i;
const GRANT_DEVELOPMENT_RE =
  /development|social|community|youth|young|women|empowerment|innovat|seed|poverty/i;

function hackathonKindFor(deal: Deal): HackathonKind {
  const title = deal.title;
  if (HACKATHON_WEB3_RE.test(title)) return "web3";
  if (HACKATHON_AI_RE.test(title)) return "ai";
  if (HACKATHON_ROBOTICS_RE.test(title)) return "robotics";
  if (HACKATHON_FINTECH_RE.test(title)) return "fintech";
  if (HACKATHON_SOFTWARE_RE.test(title)) return "software";
  return "other";
}

function competitionKindFor(deal: Deal): CompetitionKind {
  const title = deal.title;
  if (COMPETITION_ROBOTICS_RE.test(title)) return "robotics";
  if (COMPETITION_AI_RE.test(title)) return "ai";
  if (COMPETITION_SOFTWARE_RE.test(title)) return "software";
  if (COMPETITION_RESEARCH_RE.test(title)) return "research";
  return "other";
}

function grantKindFor(deal: Deal): GrantKind {
  const title = deal.title;
  if (GRANT_CLIMATE_RE.test(title)) return "climate";
  if (GRANT_AGRICULTURE_RE.test(title)) return "agriculture";
  if (GRANT_EDUCATION_RE.test(title)) return "education";
  if (GRANT_BUSINESS_RE.test(title)) return "business";
  if (AI_HINT_RE.test(title) || /developer|\bapi\b|digital/i.test(title))
    return "ai";
  if (GRANT_RESEARCH_RE.test(title)) return "research";
  if (GRANT_DEVELOPMENT_RE.test(title)) return "development";
  return "other";
}

const NIGERIAN_TITLE_RE = /nigeria|nigerian|lagos|abuja|port harcourt/i;
const NIGERIAN_ELIGIBILITY_RE =
  /in nigeria|based in nigeria|lagos, nigeria|abuja, nigeria|nigerian (company|firm|organisation|organization|office|employer)/i;

export function internshipScopeFor(deal: Deal): InternshipScope {
  // Set explicitly by the pipeline / Muse: wins over the title rules.
  if (deal.placement) return deal.placement === "nigeria" ? "nigerian" : "international";
  if (NIGERIAN_TITLE_RE.test(deal.title)) return "nigerian";
  if (NIGERIAN_ELIGIBILITY_RE.test(deal.eligibility)) return "nigerian";
  try {
    if (new URL(deal.sourceUrl).hostname.endsWith(".ng")) return "nigerian";
  } catch {
    // Not a URL: fall through to international.
  }
  return "international";
}

/** Remote / work-from-home wording in a job title. */
const REMOTE_TITLE_RE = /remote|work from home|work-from-home/i;

export function jobScopeFor(deal: Deal): JobScope {
  // Set explicitly by the pipeline / Muse: wins over the title rules.
  if (deal.placement) {
    return deal.placement === "nigeria"
      ? "nigerian"
      : deal.placement === "remote"
        ? "remote"
        : "international";
  }
  // Remote first: most "Nigeria" job titles are remote roles that
  // merely list Nigeria as an eligible country ("Remote, Nigeria
  // listed"), and those are Remote, not Nigeria-based.
  if (REMOTE_TITLE_RE.test(deal.title)) return "remote";
  if (NIGERIAN_TITLE_RE.test(deal.title)) return "nigerian";
  if (NIGERIAN_ELIGIBILITY_RE.test(deal.eligibility)) return "nigerian";
  try {
    if (new URL(deal.sourceUrl).hostname.endsWith(".ng")) return "nigerian";
  } catch {
    // Not a URL: fall through to international.
  }
  return "international";
}

/**
 * AI training and annotation platforms, by brand name in the title
 * or by source host. A listing from one of these is platform work,
 * however senior the role title sounds.
 */
const AI_TRAINING_PLATFORM_RE =
  /\b(mercor|micro1|turing|meridial|invisible|appen|crowdgen|clickworker|datalens|corpshore|jwuma|nouvells|odixcity|sabirecruit|welo data|remotasks|taskly|opentrain|braintrust|ethos|begun|remoexperts|alignerr|labelbox|surge ai|ypai|priberry|productive playhouse|handshake ai|dataannotation|outlier|scale ai)\b/i;
const AI_TRAINING_HOST_RE =
  /(mercor\.com|micro1\.ai|turing\.com|inv\.tech|appen\.com|clickworker\.com|datalens\.africa|corpshore\.ai|nouvells\.com|remotasks|opentrain\.ai|usebraintrust\.com|askethos\.com|begun\.com|rex\.zone|alignerr\.com|ypai\.ai|insiderone\.in|applytojob\.com|joinhandshake\.com|aitraining\.jobs|aitrainer\.work)/i;
/** Title wording that marks model training, annotation or evaluation work. */
const AI_TRAINING_TITLE_RE =
  /ai trainer|ai training|annotat|data labell|rlhf|red.?team|rubrics expert|model evaluator|prompt (&|and) verifier|llm (trainer|reviewer)|ai evaluation|ai data curator/i;

/**
 * Marketplace gig platforms where the worker sets their own rate
 * and finds clients, rather than being hired by an employer.
 * These are not direct employer roles, and they are not AI
 * training either, so they carry their own label and section.
 */
const MARKETPLACE_PLATFORM_RE = /\b(superprof|preply|italki|upwork|fiverr)\b/i;

export function isMarketplaceJob(deal: Deal): boolean {
  return MARKETPLACE_PLATFORM_RE.test(`${deal.title} ${deal.sourceUrl}`);
}

export function jobKindFor(deal: Deal): JobKind {
  const hay = `${deal.title} ${deal.sourceUrl}`;
  if (isMarketplaceJob(deal)) return "marketplace";
  if (AI_TRAINING_PLATFORM_RE.test(hay)) return "ai-training";
  if (AI_TRAINING_HOST_RE.test(deal.sourceUrl)) return "ai-training";
  if (AI_TRAINING_TITLE_RE.test(deal.title)) return "ai-training";
  return "direct";
}

/**
 * Nigerian study, not a Nigerian applicant: a scholarship for
 * Nigerians to study abroad names its foreign destination in the
 * title or eligibility ("Nigerian students at Southampton",
 * "Master's in Australia"), and that destination wins over a bare
 * Nigeria tag. A Nigerian programme (SMEDAN, FG TVET, NLNG, FATE
 * Lagos) names no foreign destination, so it stays Nigerian.
 */
const NIGERIAN_STUDY_RE =
  /lagos|abuja|port harcourt|nigerian (university|institution|college|polytechnic)|federal government of nigeria|federal or state-owned university|university of (lagos|ibadan|ilorin|nsukka|benin|abuja)|in nigeria|based in nigeria/i;
const FOREIGN_STUDY_RE =
  /(master'?s|degree|study|studies|programme|program) (in|at) (australia|canada|germany|france|the uk|uk|usa|america|netherlands|sweden|norway|finland|denmark|switzerland|ireland|belgium|austria|japan|china|turkey|turkiye|hungary|poland|spain|italy|portugal|south korea|new zealand)|at (southampton|cambridge|oxford|edinburgh)|in australia|in the uk/i;

export function scholarshipScopeFor(deal: Deal): ScholarshipScope {
  // Set explicitly by the pipeline / Muse: wins over the title rules.
  if (deal.placement) return deal.placement === "nigeria" ? "nigerian" : "international";
  const hay = `${deal.title} ${deal.eligibility}`;
  if (FOREIGN_STUDY_RE.test(hay)) return "international";
  if (NIGERIAN_STUDY_RE.test(hay)) return "nigerian";
  try {
    if (new URL(deal.sourceUrl).hostname.endsWith(".ng")) return "nigerian";
  } catch {
    // Not a URL: fall through to international.
  }
  return "international";
}

const OIL_GAS_RE =
  /shell|chevron|totalenergies|nnpc|exxonmobil|\bmobil\b|nlng|seplat|oando|oil|gas|petroleum/i;
const ENGINEERING_RE =
  /engineering|engineer|civil|mechanical|electrical|chemical/i;
const AI_TECH_RE =
  /artificial intelligence|\bAI\b|machine learning|software|technology|\btech\b|data science/i;
const BANKING_FINANCE_RE = /bank|finance|fintech|accounting|audit/i;

export function internshipIndustryFor(deal: Deal): InternshipIndustry {
  if (deal.industry) return deal.industry;
  const hay = `${deal.title} ${deal.eligibility}`;
  if (OIL_GAS_RE.test(hay)) return "oil-gas";
  if (ENGINEERING_RE.test(hay)) return "engineering";
  if (AI_TECH_RE.test(hay)) return "ai-tech";
  if (BANKING_FINANCE_RE.test(hay)) return "banking-finance";
  return "other";
}


/**
 * Field classification from the listing's own words. Title first,
 * then the offer and requirements text. Order is the taxonomy:
 * specific professional fields win over the broad technology and
 * business buckets, so a health-data role is Health, not Technology,
 * and a law-and-AI fellowship is Law. No field signal at all means
 * the opportunity is open across disciplines: All fields.
 */
const FIELD_RULES: [RegExp, FieldKind][] = [
  [/\b(law|legal|lawyer|attorney|jurisprudence|human rights law|paralegal|court|justice system)[a-z]*\b/i, "law"],
  [/\b(?:health(?:care|tech)?|health tech|medical|medicine|nurse|nursing|clinical|hospital|public health|epidemiolog[a-z]*|pharma[a-z]*|biomedical|life sciences?|genomics?|bioinformatics|vaccine|disease|nutritionist|midwif[a-z]*|dentist|physiotherap[a-z]*|mental health|one health|veterinary|doctors?|violence against (women|children)|gender-based violence)\b/i, "health-medicine"],
  [/\b(agricultur|agritech|farming|farmers?|food security|climate|environment|conservation|forest|fisheries|livestock|agro|ecosystem|biodiversity|sustainab|renewable energy|water and sanitation|wash)[a-z]*\b/i, "agriculture-environment"],
  [/\b(education|teaching|teacher|teachers|classroom|pedagog|literacy|early childhood|curriculum|tutoring|tutors?)[a-z]*\b/i, "education"],
  [/\b(journalis|media|film|content (writer|creator|strategist)|copywrit|editorial|cinema|arts?|artist|(graphic|fashion|interior|game|product|visual|communication) design|designers?|creative|music|photograph|(creative|content|technical) writing|writer|performance and cultural|cultural industries|poetry|theatre|theater|animation|fashion|architecture|heritage|museum|broadcast|publishing)[a-z]*\b/i, "arts-media"],
  [/\b(social scien|sociolog|psycholog|economics|political science|anthropolog|development studies|gender|migration|refugee|forced migration|demograph|geograph|history|philosophy|linguistic|language expert|public policy|international relations|peace|conflict)[a-z]*\b/i, "social-sciences"],
  [/\b(public sector|government|civil service|ngo|nonprofit|non-profit|humanitarian|united nations|\bun\b|undp|unicef|wfp|who\b|world bank|development programme|community development|social impact|youth development|governance|global programs?|global programmes?)[a-z]*\b/i, "public-ngo"],
  [/\b(business|finance|financial|banking|accounting|audit|marketing|sales|entrepreneur|mba|commerce|insurance|investment|fintech|human resources|operations|supply chain|procurement|compliance|risk management|product manager|program(me)? manager|project manager|recruit|talent acquisition|customer (support|success|experience)|growth (associate|manager|lead)|business development|market research|account (manager|executive)|accounts receivable|accountants?|clerks?|card settlement|settlement|organisational development|organizational development|growth (analyst|associate|manager|lead)|revenue operations|sales operations|gtm|strategic planning|people partner|workforce|internal control|treasury|payroll|credit|underwriting|economics and finance)[a-z]*\b/i, "business-finance"],
  [/\b(software|engineer|engineering|developer|data scien|machine learning|artificial intelligence|\bai\b|computer|robotics|electronics|electrical|mechanical|civil engineering|chemical engineering|physics|mathematics|stem|technology|cyber|cloud|devops|programming|solutions architect|infrastructure|site reliability|quality assurance|\bqa\b|technical support|systems administrator|network engineer|security engineer|support engineer|devsecops|data analysis|data analyst|programmer|\bllm\b|annotat|open-source|open source|\bchip\b|\brtl\b|\bnlp\b|field operator|flight operator|aviation|physics|chemistry|biology|biotech|space|aerospace|energy engineering|telecom)[a-z]*\b/i, "tech-engineering"],
];

/**
 * Explicit role phrases in a title beat employer sector words:
 * a Growth Analyst or DevSecOps Engineer at a health company is
 * filed by the role, not by the employer.
 */
const TITLE_ROLE_RULES: [RegExp, FieldKind][] = [
  [/\b(growth (analyst|associate|manager|lead)|accounts receivable|accountants?|clerks?|card settlement|organisational development|organizational development|revenue operations|sales operations|gtm|strategic planning)\b/i, "business-finance"],
  [/\b(devsecops|data analysis|data analyst|software engineer|support engineer|security engineer|network engineer)\b/i, "tech-engineering"],
  [/\b(visual designer|communication designer|graphic designer|product designer|designers?|performance and cultural|cultural industries)\b/i, "arts-media"],
  [/\btutors?\b/i, "education"],
  // Animal biodiversity is environment even when genomics is in
  // the title; the health rule would otherwise claim it first.
  [/\bbiodiversity\b/i, "agriculture-environment"],
  [/\bplant ?health\b/i, "agriculture-environment"],
];

export function fieldFor(deal: Deal): FieldKind {
  const title = deal.title;
  for (const [re, field] of TITLE_ROLE_RULES) {
    if (re.test(title)) return field;
  }
  // Employer first, role after the first comma: the employer name
  // must not file the role (a growth role at a health company is
  // Business, not Health). Classify the part after the comma
  // first when it carries a field signal, then the whole title.
  const afterComma = title.includes(",")
    ? title.slice(title.indexOf(",") + 1)
    : "";
  if (afterComma) {
    for (const [re, field] of FIELD_RULES) {
      if (re.test(afterComma)) return field;
    }
  }
  for (const [re, field] of FIELD_RULES) {
    if (re.test(title)) return field;
  }
  // Jobs and internships carry their field in the requirements text
  // (a Growth Associate title says little); scholarships and
  // fellowships carry it in the offer text, and their requirements
  // mention every field a programme touches, so they stay out.
  const body = (
    deal.track === "jobs" || deal.track === "internships"
      ? `${deal.estimatedValue} ${deal.requirements}`
      : deal.estimatedValue
  )
    .replace(/health insurance|medical insurance|travel insurance|health benefits|medical and life insurance|life insurance|education assistance|education allowance|plus insurance|insurance and travel allowance/gi, "")
    // "Accounting or Finance education" names a subject studied,
    // not the Education field. Drop the trailing word so the
    // subject itself classifies the role.
    .replace(/\b(accounting|finance|business|engineering|medical|legal|economics) education\b/gi, "$1");
  for (const [re, field] of FIELD_RULES) {
    if (re.test(body)) return field;
  }
  // Some scholarships carry their field only in eligibility
  // ("Bachelor's in life sciences", "medical students"). Use it
  // as a last resort before All fields.
  if (
    deal.track === "scholarships" ||
    deal.track === "fellowships" ||
    deal.track === "grants"
  ) {
    const eligibility = deal.eligibility.replace(
      /health insurance|medical insurance/gi,
      "",
    );
    for (const [re, field] of FIELD_RULES) {
      if (re.test(eligibility)) return field;
    }
    // A named degree subject in requirements is a field signal
    // ("Bachelor's in life sciences/veterinary/medicine").
    if (
      /\b(bachelor'?s|degree) in [^.]{0,60}\b(life sciences?|medicine|medical|nursing|veterinary|pharmacy)\b/i.test(
        deal.requirements,
      )
    ) {
      return "health-medicine";
    }
  }
  return "all-fields";
}

/** Crypto & Web3 sub-kind from the title, first match wins. */
export function web3KindFor(deal: Deal): Web3Kind {
  const t = deal.title;
  if (/grant|subsidy|builder funding|ecosystem support/i.test(t)) return "grants";
  if (/\bmint|nft|whitelist|agent id|first-share|first share/i.test(t)) return "mints";
  if (/testnet|faucet/i.test(t)) return "testnets";
  if (/wallet|virtual account|usd\/eur account/i.test(t)) return "wallets";
  if (/airdrop|points|learn (&|and) earn|claim|rewards|season \d|tasks|missions|sign-up rewards|validator/i.test(t))
    return "airdrops";
  return "other";
}

/** Web3 offer wording that belongs in Crypto & Web3 whatever raw track it arrived in. */
const WEB3_OFFER_RE =
  /\b(testnet|airdrop|faucet|nft mint|free mint|learn (&|and) earn|agent id)\b/i;
/** Crypto-exchange wallets and accounts are Web3, not Banking. Fiat multi-currency wallets stay Banking. */
const CRYPTO_WALLET_RE =
  /\b(bitget|binance|okx|bybit|metamask|trust wallet|phantom|coinbase)\b.*\b(wallet|account)\b|\b(wallet|account)\b.*\b(bitget|binance|okx|bybit|metamask|trust wallet|phantom|coinbase)\b/i;

function resolveDealInner(deal: Deal): ResolvedDeal {
  const base = { ...deal, rawTrack: deal.track, funder: funderName(deal) };

  // Raw tracks set by the autonomous pipeline (pipeline/) were chosen by
  // reading the whole listing, so they win over the title-word rules.
  if (deal.track === "hackathons") {
    return { ...base, track: "hackathons", hackathonKind: hackathonKindFor(deal) };
  }
  if (deal.track === "competitions") {
    return { ...base, track: "competitions", competitionKind: competitionKindFor(deal) };
  }
  if (deal.track === "grants") {
    // Chain-foundation builder grants are ecosystem funding: they stay
    // in Crypto (C2). The raw grants track must not bypass that rule.
    if (CHAIN_FUNDER_RE.test(deal.title)) {
      return { ...base, track: "crypto" };
    }
    return { ...base, track: "grants", grantKind: grantKindFor(deal) };
  }
  if (deal.track === "fellowships") {
    return { ...base, track: "fellowships" };
  }

  // Hackathons win over everything, including competitions.
  if (HACKATHON_RE.test(deal.title)) {
    return { ...base, track: "hackathons", hackathonKind: hackathonKindFor(deal) };
  }

  // International internships win over jobs/scholarships: an internship
  // filed under the raw jobs track (there is no raw internships
  // track) is re-routed here, as is any future raw internships track.
  if (deal.track === "internships" || INTERNSHIP_RE.test(deal.title)) {
    return {
      ...base,
      track: "internships",
      internshipScope: internshipScopeFor(deal),
      internshipIndustry: internshipIndustryFor(deal),
    };
  }

  // Web3 testnets and airdrops named as challenges are Web3 first.
  if (
    deal.track !== "jobs" &&
    deal.track !== "scholarships" &&
    WEB3_OFFER_RE.test(deal.title)
  ) {
    return { ...base, track: "crypto" };
  }

  // Competitions beat every other tab except Hackathons.
  if (COMPETITION_RE.test(deal.title)) {
    return { ...base, track: "competitions", competitionKind: competitionKindFor(deal) };
  }

  if (deal.track === "nfts") {
    // Everything NFT lives in Crypto & Web3 (Kenneth, 29 Dec 2026),
    // minting platforms included.
    return { ...base, track: "crypto" };
  }

  // Web3 offers (testnets, airdrops, faucets, mints, Learn and Earn)
  // belong in Crypto & Web3 even when the title also says challenge
  // or competition, and crypto-exchange wallets leave Banking.
  // Jobs and hackathons keep their own tabs: a Web3 employer role is
  // a job, and a Web3 hackathon is a hackathon with a Web3 kind.
  if (
    deal.track !== "jobs" &&
    deal.track !== "scholarships" &&
    (WEB3_OFFER_RE.test(deal.title) || CRYPTO_WALLET_RE.test(deal.title))
  ) {
    return { ...base, track: "crypto" };
  }

  if (GRANT_RE.test(deal.title)) {
    // Chain-foundation builder grants are ecosystem funding: they stay
    // in Crypto. Grants is real grants only (government, industry,
    // foundations, universities).
    if (CHAIN_FUNDER_RE.test(deal.title)) {
      return { ...base, track: "crypto" };
    }
    return { ...base, track: "grants", grantKind: grantKindFor(deal) };
  }

  return {
    ...base,
    track: deal.track as DisplayTrack,
    ...(deal.track === "jobs"
      ? { jobScope: jobScopeFor(deal), jobKind: jobKindFor(deal) }
      : null),
    ...(deal.track === "scholarships"
      ? { scholarshipScope: scholarshipScopeFor(deal) }
      : null),
  };
}


export function resolveDeal(deal: Deal): ResolvedDeal {
  const resolved = resolveDealInner(deal);
  return {
    ...resolved,
    ...(FIELD_TRACKS.includes(resolved.track)
      ? { field: fieldFor(deal) }
      : null),
    ...(resolved.track === "crypto"
      ? { web3Kind: web3KindFor(deal) }
      : null),
    ...(resolved.track === "ai-tools"
      ? { aiToolKind: aiToolKindFor(deal) }
      : null),
  };
}

/* ------------------------------------------------------------------ */
/* Dedupe                                                               */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "for", "of", "in", "on", "at", "to",
  "with", "by", "from", "up", "no", "per", "via", "x", "&",
]);

/** Words that describe an offer, not which opportunity it is. */
const FILLER = new Set([
  "free", "fully", "funded", "funding", "scholarship", "scholarships",
  "scholar", "scholars", "program", "programs", "programme", "programmes",
  "student", "students", "api", "nigeria", "nigerian", "global",
  "worldwide", "remote", "online", "licence", "license", "lifetime",
  "official", "grant", "grants", "microgrant", "microgrants",
  "small", "giveaway", "renewable", "hr", "hrs",
]);

/**
 * Single-product brands whose listings differ only in their descriptor
 * ("Grey: Free USD account", "Grey: Free multi-currency account").
 * Keyed by the brand token at the start of the title.
 */
const BRAND_ALIASES: [RegExp, string][] = [
  [/azure for students/i, "azure-students"],
  [/^oracle cloud/i, "oracle-cloud"],
  [/^google cloud free/i, "google-cloud-free"],
  [/^google gemini/i, "gemini-free"],
  [/^gemini api\b/i, "gemini-free"],
  [/nvidia.*\bnim\b|\bnim\b.*nvidia/i, "nvidia-nim"],
  [/z\.ai.*glm/i, "zai-glm"],
  [/aws.*student rewards|student rewards.*aws/i, "aws-student-rewards"],
  [/^flop\b.*(airdrop|testnet)/i, "flop-airdrop"],
  [/speechmatics.*credit/i, "speechmatics-credit"],
  [/figma starter/i, "figma-starter"],
  [/^groqcloud/i, "groq-free"],
  [/^groq\b/i, "groq-free"],
  [/^openrouter/i, "openrouter-free"],
  [/^inception mercury/i, "inception-mercury"],
  [/^assemblyai/i, "assemblyai"],
  [/^jetbrains/i, "jetbrains-pack"],
  [/^notion/i, "notion-education"],
  [/^github student developer pack/i, "github-pack"],
  [/^divi pixel/i, "divi-pixel"],
  [/^aws free/i, "aws-free"],
  [/^mlh fellowship/i, "mlh-fellowship"],
  [/^erasmus mundus noha/i, "erasmus-noha"],
  [/^rarible/i, "rarible"],
  [/^mastercard foundation/i, "mc"],
  [/^grey\b/i, "bank-grey"],
  [/^payoneer/i, "bank-payoneer"],
  [/^wise\b/i, "bank-wise"],
  [/^cleva/i, "bank-cleva"],
  [/^astropay/i, "bank-astropay"],
  [/^fundall/i, "bank-fundall"],
  [/^chipper/i, "bank-chipper"],
  [/^getplu/i, "bank-getplu"],
  [/^worldfirst/i, "bank-worldfirst"],
];

function singularise(word: string): string {
  // Latin "-us" words (erasmus, mundus, campus, status) are not plurals.
  if (word.endsWith("us")) return word;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) {
    return word.slice(0, -1);
  }
  return word;
}

/** Significant tokens of a title fragment: lowercased, singular, sorted. */
function tokensOf(fragment: string): string[] {
  return fragment
    .toLowerCase()
    .replace(/programme/g, "program")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter((t) => !/^\d+$/.test(t)) // all-digit tokens only: years, amounts, "218"; alphanumeric programme codes (EU4M, 3MTT) are distinguishing tokens and are kept (2026-12-02: 568/724)
    .map(singularise)
    .filter((t) => !STOPWORDS.has(t) && !FILLER.has(t));
}

/**
 * Distinguishing title categories. Listings that differ only by one of
 * these tokens are different opportunities: a language variant (Welo
 * Hausa, Igbo and Yoruba), a programme level (Aradel graduate and
 * undergraduate), an audience (Tavily student and researcher plans)
 * or a service direction (Speech-to-Text and Text-to-Speech). Two
 * listings whose category sets both exist and differ never merge,
 * whatever URL, title key or alias they share.
 */
const LANGUAGES = new Set([
  "hausa", "igbo", "yoruba", "english", "french", "spanish",
  "portuguese", "arabic", "swahili", "amharic", "pidgin", "german",
  "italian", "dutch", "mandarin", "hindi", "urdu", "bengali", "tamil",
  "telugu", "marathi", "punjabi", "malay", "indonesian", "vietnamese",
  "thai", "korean", "japanese", "chinese", "russian", "ukrainian",
  "polish", "turkish", "persian", "pashto", "somali", "oromo",
  "tigrinya", "wolof", "bambara", "ewe", "twi", "efik", "ibibio",
  "tiv", "fulfulde", "kanuri", "shona", "zulu", "xhosa", "sesotho",
  "lingala", "kinyarwanda", "kirundi", "malagasy",
]);
const LEVELS = new Set([
  "graduate", "undergraduate", "postgraduate", "doctoral",
  "postdoctoral", "bachelor", "phd", "diploma",
]);
const SECTORS = new Set([
  "greentech", "edtech", "agritech", "healthtech", "creativetech",
  "fintech", "cleantech", "biotech", "medtech", "legaltech",
]);
const AUDIENCES = new Set([
  "student", "researcher", "developer", "startup", "founder",
  "teacher", "educator", "journalist", "artist", "farmer", "youth",
]);

/**
 * Generic offer vocabulary: words that describe any offer, not which
 * opportunity it is. Identity tokens are the significant title tokens
 * left after removing these and the audience tokens, so two listings
 * can be compared on brand, product, programme and role alone.
 */
const GENERIC_OFFER = new Set([
  "ai", "data", "cloud", "credit", "card", "required", "tier",
  "plan", "expert", "role", "training", "open", "contract",
  "opportunity", "month", "signup", "professional", "pro", "premium",
  "network", "platform", "speech", "text", "transcription",
  "language", "specialist", "generalist", "talent", "pool", "domain",
  "trainer", "job", "career", "normally", "must", "own", "hosted",
  "model", "input", "output", "token", "usage", "day", "forever",
  "based", "public", "good", "rolling", "builder", "skill",
  "learning", "benefit", "centre", "center", "pdf", "application",
  "fee",
]);

/** Every word of a title, lowercased and singular, digits dropped. */
function rawTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/programme/g, "program")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter((t) => !/^\d+$/.test(t))
    .map(singularise);
}

/** Ordered direction phrases: speech-to-text is not text-to-speech. */
function directionTokens(title: string): Set<string> {
  const out = new Set<string>();
  for (const m of title.toLowerCase().matchAll(/([a-z]+)[-\s]to[-\s]([a-z]+)/g)) {
    out.add(`${m[1]}2${m[2]}`);
  }
  return out;
}

function distinguishingSets(title: string): Set<string>[] {
  const toks = new Set(rawTokens(title));
  const pick = (set: Set<string>) =>
    new Set([...toks].filter((t) => set.has(t)));
  return [
    pick(LANGUAGES),
    pick(LEVELS),
    pick(AUDIENCES),
    pick(SECTORS),
    directionTokens(title),
  ];
}

/** True when two titles name different variants of one programme. */
export function hasDistinguishingConflict(a: string, b: string): boolean {
  const setsA = distinguishingSets(a);
  const setsB = distinguishingSets(b);
  return setsA.some((setA, i) => {
    const setB = setsB[i];
    return (
      setA.size > 0 &&
      setB.size > 0 &&
      (setA.size !== setB.size || [...setA].some((t) => !setB.has(t)))
    );
  });
}

/** Brand, product, programme and role tokens of a title. */
function identityTokens(title: string): Set<string> {
  return new Set(
    tokensOf(title).filter(
      (t) => !GENERIC_OFFER.has(t) && !AUDIENCES.has(t),
    ),
  );
}

/**
 * Whether two listings that share a URL or title key are plausibly the
 * same opportunity. Identity sets must be equal, one must contain the
 * other, or they must overlap at Jaccard 0.5 or more. A general board
 * listing whose identity is only its brand never absorbs a specific
 * role or product: Mercor Software Developers is not the Mercor
 * general board, and an ASCOMP product is not the ASCOMP giveaway
 * page. A combined general listing (Mercor and micro1 roles) still
 * merges into the general board it duplicates.
 */
export function titlesCompatible(a: string, b: string): boolean {
  if (hasDistinguishingConflict(a, b)) return false;
  const ia = identityTokens(a);
  const ib = identityTokens(b);
  if (ia.size === 0 || ib.size === 0) return false;
  const shared = [...ia].filter((t) => ib.has(t)).length;
  if (shared === ia.size && shared === ib.size) return true;
  if (shared === ia.size || shared === ib.size) {
    const smaller = Math.min(ia.size, ib.size);
    const larger = Math.max(ia.size, ib.size);
    if (smaller === 1 && larger - smaller > 1) return false;
    return true;
  }
  return shared / (ia.size + ib.size - shared) >= 0.5;
}

/**
 * Canonical dedupe key for a deal title, or null when no key applies.
 * Uses the part before a colon, dash, plus or "via" descriptor, but
 * only when that part still names the opportunity (2+ significant
 * tokens); otherwise the whole title is used, so short brand-first
 * titles ("Mercor: ...") never collapse unrelated listings from the
 * same brand. A cut that is only a brand plus generic words ("Welo
 * Data", "OpenTrain AI") also falls back to the whole title, because
 * the distinguishing detail sits after the dash. Distinguishing
 * category tokens from the whole title always join the key, and
 * direction phrases keep their word order.
 * A plain hyphen is NOT a descriptor cut: titles like "DAAD … - MSc
 * Electrical Power Systems, University of Rwanda" carry the distinguishing
 * detail after the hyphen.
 */
export function titleKey(title: string): string | null {
  const directed = title
    .toLowerCase()
    .replace(/([a-z]+)[-\s]to[-\s]([a-z]+)/g, "$1_2_$2");
  const noParens = directed.replace(/\([^)]*\)/g, " ");
  const cut = noParens.split(/\s+(?:\u2014|\u2013|:)\s+|\s*\+\s+|\s+via\s+/i)[0] ?? "";
  const cutTokens = tokensOf(cut);
  const genericCut = new Set([
    "ai", "data", "cloud", "network", "platform", "hub", "lab",
    "group", "global",
  ]);
  const brandOnlyCut =
    cutTokens.length >= 2 &&
    cutTokens.slice(1).every((t) => genericCut.has(t));
  const source =
    cutTokens.length >= 2 && !brandOnlyCut ? cut : noParens;
  const tokens = new Set(tokensOf(source));
  for (const set of distinguishingSets(title)) {
    for (const t of set) tokens.add(t);
  }
  for (const t of directed.split(/[^a-z0-9_]+/)) {
    if (t.includes("_2_")) tokens.add(t);
  }
  if (tokens.size === 0) return null;
  return [...tokens].sort().join(" ");
}

/** Host/programme-specific aliases that a plain title key cannot catch. */
export function aliasKey(title: string): string | null {
  const lower = title.toLowerCase();
  if (lower.includes("mastercard foundation")) {
    if (lower.includes("sciences po")) return "mc-sciences-po";
    if (lower.includes("cambridge")) return "mc-cambridge";
    if (lower.includes("asu") || lower.includes("arizona")) return "mc-asu";
    if (lower.includes("edinburgh")) return "mc-edinburgh";
    if (lower.includes("cmu") || lower.includes("carnegie mellon"))
      return "mc-cmu-africa";
    if (lower.includes("african leadership") || lower.includes("(alu)"))
      return "mc-alu";
    if (lower.includes("afox") || lower.includes("oxford"))
      return "mc-afox";
    // Never return a shared generic alias: "mc-other" merged unrelated
    // programmes (CMU-Africa, ALU and AfOx all fell into it, and only the
    // best-scoring one survived). An unrecognised institution gets no
    // alias, so it is grouped by title and URL only.
    return null;
  }
  for (const [re, key] of BRAND_ALIASES) {
    if (re.test(title)) return key;
  }
  return null;
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    return (
      u.hostname.replace(/^www\./, "") +
      u.pathname.replace(/\/$/, "")
    ).toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

function completeness(deal: Deal): number {
  return (
    deal.requirements.length +
    deal.actionSteps.length +
    deal.estimatedValue.length
  );
}

/** Best entry of a duplicate group: verified, most complete, latest expiry. */
export function bestOf(group: Deal[]): Deal {
  const score = (d: Deal) => {
    const dLeft = daysLeft(d);
    const expiryScore =
      dLeft === null ? 0.5 : Math.max(0, Math.min(dLeft, 365)) / 365;
    return (
      (d.verification === "verified" ? 3 : 0) +
      (d.valueUsd !== null ? 1 : 0) +
      expiryScore +
      completeness(d) / 2000 +
      d.id * 0.0001 // newest scan entry wins exact ties
    );
  };
  return [...group].sort((a, b) => score(b) - score(a))[0];
}

/**
 * Collapse duplicate opportunities: one entry per group. Union-find over
 * the grouping keys, so a deal matching a group by URL and another by
 * title still lands in the same group. Two deals with different brand
 * alias keys never merge, even on a shared title or URL key, and any group
 * that still holds conflicting aliases (merged through a deal with no
 * alias) is split by alias before the best entry is picked. A shared
 * URL or title key merges only when the titles are compatible, and
 * listings with conflicting distinguishing categories (language,
 * level, audience, direction) never merge at all. Every pair sharing
 * a key is tested, not just the first owner: a compatible pair must
 * still merge when an incompatible listing claimed the key first
 * (the combined Mercor and micro1 listing behind the Mercor roles).
 */
/**
 * Same single-purpose URL, same brand word and same supply
 * number is one collection even when titles are worded
 * differently (Pocket Ai 1310 and 1380, 29 Dec 2026).
 */
export function sameSupplyDuplicate(
  a: Pick<Deal, "title" | "sourceUrl"> & { eligibility?: string },
  b: Pick<Deal, "title" | "sourceUrl"> & { eligibility?: string },
): boolean {
  const urlA = normalizeUrl(a.sourceUrl);
  const urlB = normalizeUrl(b.sourceUrl);
  if (urlA !== urlB) return false;
  const supplyOf = (d: typeof a) =>
    new Set(`${d.title} ${d.eligibility ?? ""}`.match(/\b\d{1,3}(?:,\d{3})+\b/g) ?? []);
  const brandTokens = (d: typeof a) =>
    new Set(
      d.title.toLowerCase().split(/[^a-z0-9]+/).filter(
        (t) => t.length >= 4 && !["free","mint","supply","nfts","agent","wallet","first","holders","chain","only"].includes(t),
      ),
    );
  const sharedSupply = [...supplyOf(a)].some((x) => supplyOf(b).has(x));
  const host = urlA.split("/")[0];
  const sharedBrandOnHost = [...brandTokens(a)].some(
    (t) => brandTokens(b).has(t) && host.includes(t),
  );
  return sharedSupply && sharedBrandOnHost;
}

export function dedupeDeals(deals: Deal[]): Deal[] {
  const aliases = deals.map((d) => aliasKey(d.title));
  const parent = new Map<number, number>();
  const find = (i: number): number => {
    const p = parent.get(i) ?? i;
    if (p !== i) {
      const root = find(p);
      parent.set(i, root);
      return root;
    }
    return p;
  };
  const union = (a: number, b: number, kind: string) => {
    // Conflicting aliases are different opportunities: never merge them.
    const aa = aliases[a];
    const ab = aliases[b];
    if (aa && ab && aa !== ab) return;
    // Different variants of one programme never merge either.
    if (hasDistinguishingConflict(deals[a].title, deals[b].title)) return;
    // Two different posting URLs on the same hiring host with
    // identical titles are two distinct roles: an employer can hold
    // two Senior Software Engineer postings at once. A repost under
    // a new id is a human call, not a title merge. Scoped to
    // identical titles so the parentheses convention case in the
    // shared fixture still merges as documented (29 Dec 2026).
    const urlA = normalizeUrl(deals[a].sourceUrl);
    const urlB = normalizeUrl(deals[b].sourceUrl);
    const HIRING_HOST =
      /(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|smartrecruiters\.com|workdayjobs\.com|bamboohr\.com|recruitee\.com|teamtailor\.com)$/;
    const sameTitle =
      deals[a].title.trim().toLowerCase() ===
      deals[b].title.trim().toLowerCase();
    if (
      sameTitle &&
      urlA !== urlB &&
      urlA.split("/")[0] === urlB.split("/")[0] &&
      HIRING_HOST.test(urlA.split("/")[0])
    )
      return;
    // A shared generic page or title key is not enough on its own:
    // the titles must also name the same opportunity. A shared brand
    // alias is the exception, because aliases name single offers.
    if (kind === "url" && sameSupplyDuplicate(deals[a], deals[b])) {
      const ra = find(a); const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
      return;
    }
    if (kind !== "alias" && !titlesCompatible(deals[a].title, deals[b].title)) {
      return;
    }
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  const keyMembers = new Map<string, number[]>();
  deals.forEach((deal, i) => {
    parent.set(i, i);
    const keys: [string, string][] = [
      ["url", normalizeUrl(deal.sourceUrl)],
    ];
    const alias = aliasKey(deal.title);
    if (alias) keys.push(["alias", alias]);
    const tk = titleKey(deal.title);
    if (tk) keys.push(["title", tk]);
    for (const [kind, value] of keys) {
      const key = `${kind}:${value}`;
      for (const prev of keyMembers.get(key) ?? []) {
        union(prev, i, kind);
      }
      keyMembers.set(key, [...(keyMembers.get(key) ?? []), i]);
    }
  });

  const groups = new Map<number, Deal[]>();
  deals.forEach((deal, i) => {
    const root = find(i);
    const group = groups.get(root) ?? [];
    group.push(deal);
    groups.set(root, group);
  });

  // Split any group that still holds conflicting aliases (merged through
  // a deal with no alias): one sub-group per alias, and a deal with no
  // alias joins the sub-group it shares a source URL with, else the
  // largest sub-group (ties broken by alias name, for determinism).
  const splitGroups: Deal[][] = [];
  for (const group of groups.values()) {
    const distinct = [...new Set(group.map((d) => aliasKey(d.title)).filter((a): a is string => a !== null))];
    if (distinct.length <= 1) {
      splitGroups.push(group);
      continue;
    }
    const byAlias = new Map<string, Deal[]>();
    const noAlias: Deal[] = [];
    for (const deal of group) {
      const a = aliasKey(deal.title);
      if (a === null) noAlias.push(deal);
      else {
        const sub = byAlias.get(a) ?? [];
        sub.push(deal);
        byAlias.set(a, sub);
      }
    }
    for (const deal of noAlias) {
      const url = normalizeUrl(deal.sourceUrl);
      const urlMatch = [...byAlias.entries()].filter(([, sub]) =>
        sub.some((d) => normalizeUrl(d.sourceUrl) === url),
      );
      const target =
        urlMatch.length === 1
          ? urlMatch[0][0]
          : [...byAlias.entries()]
              .sort((x, y) => y[1].length - x[1].length || (x[0] < y[0] ? -1 : 1))[0][0];
      byAlias.get(target)!.push(deal);
    }
    splitGroups.push(...byAlias.values());
  }

  return splitGroups.map(bestOf).sort((a, b) => a.id - b.id);
}

/**
 * Pending listings whose only link is an aggregator, blog or
 * roundup are held out of public display until an official page
 * is confirmed (Claude review 29 Dec 2026). They stay in the
 * feed data, so nothing uncertain is deleted, and a saved copy
 * still shows in Archive from its snapshot.
 */
const UNOFFICIAL_PENDING_HOST =
  /(^|\.)(jobberman\.com|linkedin\.com|myjobmag\.com|himalayas\.app|aitraining\.jobs|boltbook\.fun|alphabot\.app|airdrops\.io|medium\.com|spendnode\.io|fellowshipsguide\.com|iiserconnect\.com|erasmusmundusscholarships\.com|exchange\.news|winningpc\.com|gganbitan\.com|aifree\.dev|thesoftware\.shop|techcabal\.com)$/i;

/**
 * Pending listings held from display by id: Mercor Rubrics
 * Expert roles 1157 and 1158 carry no confirmed Nigeria
 * eligibility on the official page, so they add little value
 * shown as pending (Claude verification, 29 Dec 2026). They
 * stay in the feed data and return if verified.
 */
const HELD_PENDING_IDS = new Set([1157, 1158, 230, 901, 924, 934, 964, 1188, 1475]);

/**
 * Direct-apply rule (30 Dec 2026): a pending listing whose link is an
 * announcement, news, blog, FAQ, help, docs, category or index page,
 * or a document, stays hidden until it links to the direct
 * application, claim or signup page. Mirrors applyRouteIssue in
 * pipeline/normalize.ts.
 */
const NON_APPLY_LINK =
  /\/(news|blog|announcements?|press|faq|help|support|category|tag|docs?|resources?|articles?|stories|insights)(\/|$)|\/(opportunities|scholarships|grants|fellowships|internships|jobs|careers|vacancies|openings|programmes?|calls?|explore|browse)\/?$|\.pdf($|[?#])|\/file-download\//i;
const APPLY_LINK = /(^|\/)(apply|apply-now|how-to-apply|application-form|register|registration|sign-?up|claim|join-now|submit|enrol|enroll|open-account|create-account|get-started|start-free|try-free|download|install)(\/|$)/i;
export function hasNonApplyLink(url: string): boolean {
  try {
    const u = new URL(url);
    if (/^(apply|forms?|app|portal|my)\./.test(u.hostname.replace(/^www\./, ""))) return false;
    if (/\.pdf($|[?#])/i.test(url) || /\/file-download\//i.test(u.pathname)) return true;
    if (APPLY_LINK.test(u.pathname)) return false;
    return NON_APPLY_LINK.test(u.pathname);
  } catch {
    return true;
  }
}

export function isPubliclyDisplayable(deal: Deal): boolean {
  if (deal.verification === "verified") return true;
  if (hasNonApplyLink(deal.sourceUrl)) return false;
  if (HELD_PENDING_IDS.has(deal.id)) return false;
  try {
    return !UNOFFICIAL_PENDING_HOST.test(new URL(deal.sourceUrl).hostname.replace(/^www\./, ""));
  } catch {
    return false;
  }
}

/** Full load path: hold unofficial pending, dedupe, re-classify. */
export function prepareDeals(deals: Deal[]): ResolvedDeal[] {
  return dedupeDeals(deals.filter(isPubliclyDisplayable)).map(resolveDeal);
}
