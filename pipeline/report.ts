/**
 * The Reporter: a short daily digest. Information only; nothing waits
 * on anyone. Goes to the GitHub run summary always, and to Telegram when
 * TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set.
 */
import fs from "node:fs";
import type { GuardianResult } from "./guardian";

export function formatReport(r: GuardianResult, harvest: any, verify: any = null, scout: any = null): string {
  const lines: string[] = [];
  const status = !r.ok ? "❌ NOT published" : r.mode === "live" ? "✅ Published" : "🧪 Shadow run (site untouched)";
  lines.push(`Alpha Scout daily run — ${status}`);
  if (r.error) lines.push(`Reason: ${r.error}`);
  lines.push(`Listings: ${r.count} (was ${r.previousCount}) · verified ${r.verified} · held back ${r.quarantined}`);
  lines.push(
    `Removed: ${r.expiredRemoved} expired, ${r.intentionalRemoved} removed on purpose, ${r.unexplainedRemoved.length} unexplained`,
  );
  if (r.held) {
    lines.push(`⚠️ ${r.unexplainedRemoved.length} unexplained removals were held: those listings stay on the site.`);
  }
  if (harvest) {
    lines.push(
      `Harvest: ${harvest.sourcesChecked} sources (${harvest.sourcesUnchanged} unchanged), ${harvest.itemsSeen} posts seen, ${harvest.itemsUnchanged} already known, ${harvest.itemsPrefiltered} skipped by rules, ${harvest.sentToAi} read by AI in ${harvest.aiCalls} calls${harvest.aiBudgetHit ? " (daily AI budget reached)" : ""}`,
    );
    if (harvest.aiErrors) lines.push(`⚠️ Gemini unavailable for ${harvest.aiErrors} source(s); they are re-read next run (no failure strike)`);
    if (harvest.sourcesFailed?.length) {
      lines.push(`Sources failing: ${harvest.sourcesFailed.map((f: any) => `${f.name} (${f.error})`).join("; ")}`);
    }
    if (harvest.watchChanged?.length) lines.push(`Watched pages changed (worth a look): ${harvest.watchChanged.join(", ")}`);
    if (harvest.sourcesPromoted?.length) lines.push(`Promoted to active: ${harvest.sourcesPromoted.join(", ")}`);
    if (harvest.sourcesPaused?.length) lines.push(`Paused: ${harvest.sourcesPaused.join(", ")}`);
  }
  if (scout) {
    lines.push(
      scout.searchUnavailable
        ? `⚠️ Scout skipped, fixed sources only: ${scout.searchUnavailable.slice(0, 120)}`
        : `Scout (Tavily): ${scout.searches} web searches, ${scout.pagesRead} result pages read, ${scout.added.length} new listings, ${scout.merged} already known${scout.aiBudgetHit ? " (AI budget reached)" : ""}`,
    );
    if (scout.aiUnavailable || scout.aiErrors) lines.push(`⚠️ Scout: Gemini unavailable for ${scout.aiErrors} page(s)${scout.aiUnavailable ? ", stopped early" : ""}`);
    for (const a of (scout.added ?? []).slice(0, 8)) lines.push(`  + [${a.track}] ${a.title}${a.status === "quarantined" ? " (held back)" : ""}`);
  }
  const cal = (r as any).calendar;
  if (cal) {
    const t = cal.totals ?? {};
    lines.push(
      `Calendar: ${(t.waiting ?? 0) + (t.watching ?? 0)} programmes on file (${t.waiting ?? 0} with a cycle open now, ${t.watching ?? 0} watched for the next one${cal.synced?.added ? `, ${cal.synced.added} new today` : ""}) · ${cal.checked} official pages checked, ${cal.read} read · ${cal.found.length} new cycles found${cal.aiBudgetHit ? " (AI budget reached)" : ""}${cal.failed ? ` · ${cal.failed} pages unreachable` : ""}${cal.retired?.length ? ` · retired after two missed cycles: ${cal.retired.join(", ")}` : ""}`,
    );
    for (const f of (cal.found ?? []).slice(0, 8)) lines.push(`  + ${f.title}${f.deadline ? ` (closes ${f.deadline})` : ""}${f.isNew ? "" : " (already known)"}`);
  }
  const tips = (r as any).tips;
  if (tips?.tips) {
    const added = tips.outcomes.reduce((n: number, o: any) => n + o.added.length, 0);
    const known = tips.outcomes.reduce((n: number, o: any) => n + o.known.length, 0);
    lines.push(`Tips inbox: ${tips.tips} tip(s) checked · ${added} added · ${known} already known (answered on each issue)`);
  }
  if (verify) {
    const o = verify.outcomes ?? {};
    lines.push(
      `Verifier: ${verify.checked} checked (${verify.aiRead} read by AI in ${verify.aiCalls} calls${verify.aiBudgetHit ? ", AI budget reached" : ""}) · ${verify.newlyVerified.length} newly verified · ${verify.removed.length} removed · ${verify.expiredRemoved} expired${verify.staleRemoved ? ` · ${verify.staleRemoved} job-board internships past 30 days` : ""} · ${o["closed-once"] ? `${o["closed-once"]} read as closed, confirming next run · ` : ""}${verify.reopened?.length ? `${verify.reopened.length} open again and restored (${verify.reopened.map((x: any) => x.id).join(", ")}) · ` : ""}${o["form-closed"] ? `${o["form-closed"]} application forms closed · ` : ""}${(o["dead-once"] ?? 0)} dead links on first strike · ${(o.transient ?? 0) + (o.blocked ?? 0)} sites unreachable for now${verify.removalsDeferred ? ` · ${verify.removalsDeferred} removes deferred by the safety cap` : ""}${verify.aiErrors ? ` · ⚠️ Gemini unavailable for ${verify.aiErrors} batch(es), those listings stay due` : ""}${verify.altTried ? ` · blocked pages: ${verify.viaFeed} read via the site's RSS feed, ${verify.viaSitemap} found in its sitemap (of ${verify.altTried} tried)` : ""}`,
    );
    for (const a of verify.removed.slice(0, 10)) lines.push(`  − ${a.title} (${a.reason})`);
    if (verify.removed.length > 10) lines.push(`  …and ${verify.removed.length - 10} more removed`);
  }
  const q = (r as any).quality;
  if (q) {
    const m = q.metrics;
    lines.push(
      `Quality (accuracy plan §9): ${m.directLinkShare}% direct official links · ${m.verifiedWithin7DaysShare}% verified in the last 7 days · ${m.pending} pending (median ${m.pendingMedianAgeDays ?? "–"} days, oldest ${m.pendingOldestDays ?? "–"})${m.deadLinkRate !== null ? ` · dead-link rate ${m.deadLinkRate}% of tonight's checks` : ""} · ${m.miscategorised} raw tracks that disagree with lib/classify.ts · ${m.duplicateGroups} duplicate groups`,
    );
    if (q.hides.length) {
      const by: Record<string, number> = {};
      for (const h of q.hides) by[h.reason] = (by[h.reason] ?? 0) + 1;
      lines.push(`Hidden tonight (reversible, evidence in each note): ${q.hides.length} · ${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(" · ")}`);
      for (const h of q.hides.slice(0, 10)) lines.push(`  − ${h.id} ${h.title.slice(0, 60)}: ${h.evidence.slice(0, 120)}`);
    }
    const f = q.flags ?? {};
    const parts = [
      q.categoryMoves.length ? `${q.categoryMoves.length} category moves (${q.categoryMoves.slice(0, 8).join(", ")})` : "",
      q.costTypeFixed.length ? `${q.costTypeFixed.length} cost types corrected` : "",
      f["value-corrected"]?.length ? `${f["value-corrected"].length} values corrected (${f["value-corrected"].slice(0, 8).join(", ")})` : "",
      f["value-not-on-page"]?.length ? `${f["value-not-on-page"].length} values not found on the official page` : "",
      f["deadline-not-on-page"]?.length ? `${f["deadline-not-on-page"].length} deadlines not confirmed on the official page` : "",
      f["eligibility-not-stated"]?.length ? `${f["eligibility-not-stated"].length} funder pages never say who can apply, Kenneth's call (${f["eligibility-not-stated"].slice(0, 8).join(", ")})` : "",
      q.funderSearched ? `funder-page search: ${q.funderFound.length} of ${q.funderSearched} blog-only listings moved to the funder's own page${q.funderSearchError ? ` (search stopped: ${q.funderSearchError})` : ""}` : "",
      q.eligFollowed ? `who-can-apply settled from the funder's eligibility page for ${q.eligSettled.length} of ${q.eligFollowed}` : "",
    ].filter(Boolean);
    if (parts.length) lines.push(`Corrections and flags: ${parts.join(" · ")}`);
  }
  const sc = (r as any).scorecard;
  if (sc) {
    const tracks = Object.entries(sc.pipelineOnlyByTrack ?? {}).map(([t, n]) => `${t} ${n}`).join(", ");
    lines.push(
      `Side by side: the pipeline has ${sc.pipelineOnlyLive} live listings that are not in the live feed${tracks ? ` (${tracks})` : ""}.` +
        (sc.museNew !== null
          ? ` Muse added ${sc.museNew} since the last import; the pipeline had already found ${sc.alreadyFoundByPipeline} of them, ${sc.museOnly} were Muse-only.`
          : ""),
    );
  }
  const jb = sc?.jobsBalance;
  if (jb) {
    lines.push(
      `Jobs balance: ${jb.platformTotal} of ${jb.jobs} Jobs listings are AI-training or annotation platforms (cap ${jb.totalCap}, 30%; per platform ${jb.perPlatformCap}).` +
        (jb.overCap.length ? ` Over cap: ${jb.overCap.map((o: any) => `${o.platform} ${o.count}/${o.cap}`).join(", ")}. New platform intake is held.` : ""),
    );
  }
  const dis = (r as any).disagreements;
  if (dis && (dis.removedByPipeline || dis.verifiedByPipelineOnly || dis.pendingInPipelineOnly)) {
    lines.push(
      `Disagreements with the live feed (queued for review, not applied): ${dis.removedByPipeline} removed by the pipeline but still live${dis.removedIds.length ? ` (${dis.removedIds.slice(0, 12).join(", ")})` : ""}; ${dis.verifiedByPipelineOnly} verified by the pipeline but pending live${dis.verifiedIds.length ? ` (${dis.verifiedIds.slice(0, 12).join(", ")})` : ""}; ${dis.pendingInPipelineOnly} pending in the pipeline but verified live${dis.heldBack?.length ? `; ${dis.heldBack.length} live but held back by the pipeline: ${dis.heldBack.slice(0, 10).join("; ")}` : ""}. Full list: pipeline-output/disagreements.json`,
    );
  }
  const tracks = Object.entries(r.byTrack)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${t} ${n}`)
    .join(", ");
  lines.push(`By track: ${tracks}`);
  if (r.added.length) {
    lines.push(`New on the feed (${r.added.length}):`);
    for (const d of r.added.slice(0, 15)) lines.push(`• [${d.track}] ${d.title}`);
    if (r.added.length > 15) lines.push(`…and ${r.added.length - 15} more`);
  }
  if (r.lintHeld?.length || r.scrubbed) {
    const by: Record<string, number[]> = {};
    for (const h of r.lintHeld ?? []) (by[h.reason] ??= []).push(h.id);
    const parts = Object.entries(by).map(([reason, ids]) => `${ids.length} ${reason} (${ids.slice(0, 15).join(", ")}${ids.length > 15 ? "…" : ""})`);
    lines.push(`Publication checks: held back ${parts.length ? parts.join("; ") : "none"}; private or internal sentences removed from ${r.scrubbed ?? 0} listings.`);
  }
  if (r.invalid.length) lines.push(`Invalid rows skipped: ${r.invalid.map((i) => i.id).join(", ")}`);
  return lines.join("\n");
}

export async function sendReport(r: GuardianResult, harvest: any, verify: any = null, scout: any = null): Promise<void> {
  const text = formatReport(r, harvest, verify, scout);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${text.split("\n")[0]}\n\n${text.split("\n").slice(1).join("\n\n")}` + "\n");
  }
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (token && chat) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000), disable_web_page_preview: true }),
      });
    } catch (e) {
      console.warn(`Telegram report failed: ${(e as Error).message}`);
    }
  }
}
