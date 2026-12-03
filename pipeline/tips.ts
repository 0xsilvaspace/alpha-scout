/**
 * The tips inbox (approved 2026-12-03): Kenneth drops a link he saw (on
 * LinkedIn, WhatsApp, anywhere) into a GitHub issue, and the pipeline
 * checks it that night like any other find.
 *
 * How to send a tip: open an issue in the repo (the GitHub app works) whose
 * title starts with "Tip" (or that has the label "tip"), and paste the link
 * and/or the post's text in it. Only issues from the repo's owner,
 * members or collaborators are read.
 *
 * Each night, for every open tip:
 *   - links to the organiser's page (anything but social sites) are
 *     fetched politely and read by the Extractor, then decide() applies
 *     every rule (open, free, open to Nigerians, organiser link, ...);
 *   - social links (LinkedIn, X, Facebook...) can't be read, so the
 *     tip's text is used to search the web (Tavily) for the organiser's
 *     page, and the top results are read the same way;
 *   - the issue gets a comment saying what was added, already known or
 *     turned down (and why), then it is closed. A tip that couldn't be
 *     read at all stays open and is tried again the next night (3 tries).
 *
 * It never reads LinkedIn or any other social site itself.
 */
import { requireEnv, todayLagos, USER_AGENT } from "./config";
import { db, finishRun, selectAll, startRun } from "./db";
import { AiBudgetExhausted, AiUnavailable, aiCallsUsed, extract, setAiBudget } from "./extract";
import { SearchUnavailable, tavilySearch } from "./adapters/tavily";
import { politeFetch } from "./http";
import { decide } from "./normalize";
import { extractAllLinks, htmlToText, mainHtml } from "./parse";
import { loadIndex, save } from "./store";

export const TIPS_AI_CALLS = Number(process.env.TIPS_AI_CALLS ?? 10);
const MAX_TIPS = 10;
const MAX_PAGES_PER_TIP = 3;
const MAX_TRIES = 3;

const SOCIAL =
  /(^|\.)(linkedin|lnkd|facebook|fb|instagram|x|twitter|t|tiktok|youtube|youtu|whatsapp|wa|telegram|threads)\.(com|in|me|co|be|net)$/i;

export interface Issue {
  number: number;
  title: string;
  body: string | null;
  labels: { name: string }[];
  author_association: string;
  comments: number;
  pull_request?: unknown;
}

/* ---------------- pure helpers (tested) ---------------- */

export function isTip(i: Issue): boolean {
  if (i.pull_request) return false;
  if (!["OWNER", "MEMBER", "COLLABORATOR"].includes(i.author_association)) return false;
  return /^\s*tip\b/i.test(i.title) || i.labels.some((l) => /^tips?$/i.test(l.name));
}

export function tipLinks(text: string): { pages: string[]; social: string[] } {
  const urls = [...new Set((text.match(/https?:\/\/[^\s<>()"'\]]+/g) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")))];
  const pages: string[] = [];
  const social: string[] = [];
  for (const u of urls) {
    let host = "";
    try {
      host = new URL(u).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    (SOCIAL.test(host) ? social : pages).push(u);
  }
  return { pages, social };
}

/** Words to search with when the tip only has a social link: the title and text, minus links and hashtags. */
export function tipQuery(i: Pick<Issue, "title" | "body">): string {
  const text = `${i.title.replace(/^\s*tip\s*[:\-–—]?\s*/i, "")} ${i.body ?? ""}`
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/#\w+/g, " ")
    .replace(/[^\p{L}\p{N}&'\- ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${text.split(" ").slice(0, 18).join(" ")} official application`.trim();
}

/** How many times the pipeline already tried this tip (from its own comments). */
export function triesSoFar(comments: { body: string }[]): number {
  return comments.filter((c) => c.body.includes("<!-- alpha-scout-tip-try -->")).length;
}

/* ---------------- GitHub ---------------- */

const GH = "https://api.github.com";
function gh(path: string, init: RequestInit = {}) {
  return fetch(`${GH}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "User-Agent": USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
}

/* ---------------- the nightly run ---------------- */

interface Outcome {
  issue: number;
  added: { id: number; title: string; status: string; deadline: string | null }[];
  known: { id: number; title: string }[];
  turnedDown: { title: string; reason: string }[];
  unread: string[];
  note?: string;
}

async function main() {
  requireEnv("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_PIPELINE_KEY");
  const repo = process.env.GITHUB_REPOSITORY;
  const stats = { tips: 0, outcomes: [] as Outcome[], aiCalls: 0, skipped: "" };
  const fs = await import("node:fs");
  const writeStats = () => {
    fs.mkdirSync("pipeline-output", { recursive: true });
    fs.writeFileSync("pipeline-output/tips-stats.json", JSON.stringify(stats, null, 2));
  };
  if (!repo || !process.env.GITHUB_TOKEN) {
    stats.skipped = "no GitHub token (runs only in GitHub Actions)";
    writeStats();
    console.log(stats.skipped);
    return;
  }
  setAiBudget(TIPS_AI_CALLS);
  const runId = await startRun("tips");
  const today = todayLagos();

  const res = await gh(`/repos/${repo}/issues?state=open&per_page=50`);
  if (!res.ok) throw new Error(`GitHub issues: HTTP ${res.status}`);
  const tips = ((await res.json()) as Issue[]).filter(isTip).slice(0, MAX_TIPS);
  stats.tips = tips.length;
  if (!tips.length) {
    await finishRun(runId, true, stats);
    writeStats();
    return;
  }

  let source = (await selectAll<{ id: number; kind: string }>("sources", "id,kind")).find((s) => s.kind === "tips");
  if (!source) {
    const { data } = await db().from("sources").insert({
      name: "Tips inbox (GitHub issues)", url: "pipeline://tips", kind: "tips", role: "lead", status: "active", cite_allowed: true, added_by: "pipeline",
    }).select("id,kind").single();
    source = data as { id: number; kind: string };
  }
  await loadIndex();

  for (const tip of tips) {
    const out: Outcome = { issue: tip.number, added: [], known: [], turnedDown: [], unread: [] };
    const { pages, social } = tipLinks(`${tip.title}\n${tip.body ?? ""}`);
    let toRead = pages.slice(0, MAX_PAGES_PER_TIP);
    if (!toRead.length) {
      // Only a social link (or none): find the organiser's page by search.
      try {
        const hits = await tavilySearch(tipQuery(tip), process.env.TAVILY_API_KEY, { maxResults: 6 });
        toRead = hits.map((h) => h.url).filter((u) => !SOCIAL.test(new URL(u).hostname.replace(/^www\./, ""))).slice(0, MAX_PAGES_PER_TIP);
        out.note = social.length
          ? "The tip only had a social-media link, which the pipeline doesn't open, so it searched the web for the organiser's page."
          : "The tip had no link, so the pipeline searched the web for it.";
      } catch (e) {
        if (!(e instanceof SearchUnavailable)) throw e;
        out.note = `No organiser link in the tip, and web search is unavailable (${e.message}). Add the organiser's link to the issue.`;
      }
    }
    let aiStopped = false;
    for (const url of toRead) {
      let page;
      try {
        page = await politeFetch(url);
      } catch (e) {
        out.unread.push(`${url} (${(e as Error).message})`);
        continue;
      }
      const main = mainHtml(page.body);
      const text = htmlToText(main).slice(0, 15000);
      if (text.length < 200) {
        out.unread.push(`${url} (no readable text)`);
        continue;
      }
      const links = extractAllLinks(main, page.finalUrl);
      let found;
      try {
        found = await extract([{ ref: "page", title: tip.title, url: page.finalUrl, published: null, text, links }], "page");
      } catch (e) {
        if (e instanceof AiBudgetExhausted || e instanceof AiUnavailable) {
          out.unread.push(`${url} (AI unavailable tonight)`);
          aiStopped = true;
          break;
        }
        throw e;
      }
      for (const ex of found.slice(0, 5)) {
        const d = decide(ex, {
          itemUrl: page.finalUrl,
          allowedLinks: [...links, page.finalUrl],
          sourceRole: "lead",
          sourceName: "a tip",
          sourceId: source!.id,
          today,
        });
        if (!d.keep || !d.row) {
          if (ex.relevant || ex.title) out.turnedDown.push({ title: ex.title || url, reason: d.reason });
          continue;
        }
        const saved = await save(d.row);
        if (saved.isNew) out.added.push({ id: saved.id, title: d.row.title, status: d.row.status, deadline: d.row.expires_on });
        else out.known.push({ id: saved.id, title: d.row.title });
      }
    }
    stats.outcomes.push(out);

    // Report back on the issue.
    const commentsRes = await gh(`/repos/${repo}/issues/${tip.number}/comments?per_page=100`);
    const comments = commentsRes.ok ? ((await commentsRes.json()) as { body: string }[]) : [];
    const tries = triesSoFar(comments) + 1;
    const nothingRead = !out.added.length && !out.known.length && !out.turnedDown.length;
    const keepOpen = nothingRead && (aiStopped || out.unread.length > 0) && tries < MAX_TRIES;
    const lines = ["<!-- alpha-scout-tip-try -->", `**Checked by the pipeline on ${today}.**`];
    if (out.note) lines.push("", out.note);
    for (const a of out.added)
      lines.push(`- ✅ Added: **${a.title}**${a.deadline ? `, closes ${a.deadline}` : ""} (pipeline #${a.id}${a.status === "quarantined" ? ", held back until its eligibility or organiser link is confirmed" : ""}). The Verifier checks it on the organiser's page next.`);
    for (const k of out.known) lines.push(`- Already known: **${k.title}** (pipeline #${k.id}).`);
    for (const t of out.turnedDown) lines.push(`- ✗ Not added: ${t.title}: ${t.reason}.`);
    for (const u of out.unread) lines.push(`- Couldn't read ${u}.`);
    if (nothingRead && !out.unread.length) lines.push("- Nothing that looks like an open opportunity was found on the page(s).");
    lines.push("", keepOpen ? `Leaving this open; it is tried again tomorrow (try ${tries} of ${MAX_TRIES}).` : "Closing this tip.");
    await gh(`/repos/${repo}/issues/${tip.number}/comments`, { method: "POST", body: JSON.stringify({ body: lines.join("\n") }) });
    if (!keepOpen) await gh(`/repos/${repo}/issues/${tip.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: "completed" }) });
  }

  stats.aiCalls = aiCallsUsed();
  await finishRun(runId, true, stats);
  writeStats();
  console.log(JSON.stringify({ tips: stats }, null, 2));
}

if (process.argv[1]?.endsWith("tips.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
