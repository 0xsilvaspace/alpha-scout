/**
 * Jobs balance (pre-share sprint, 29 Dec 2026).
 *
 * The Jobs section was 95 AI-training/annotation platform listings out of
 * 101. Rules, enforced on intake:
 *   - no single platform may hold more than min(8, 10% of Jobs) live
 *     Jobs listings;
 *   - platform and annotation listings together may not exceed 30% of
 *     Jobs.
 * A new platform listing that would break either cap is not added live:
 * it is held ("platform cap") so nothing is lost and it can come back
 * when the share drops.
 */

export interface JobLike {
  title: string;
  sourceUrl: string;
}

/** Brand → platform name. Order matters only for readability. */
const PLATFORMS: [RegExp, string][] = [
  [/\bmercor\b/i, "Mercor"],
  [/\bmicro1\b/i, "micro1"],
  [/\bturing\b(?!\s+(award|institute|test|machine))/i, "Turing"],
  [/\b(meridial|invisible technologies|invisible\.co)\b/i, "Meridial/Invisible"],
  [/\b(appen|crowdgen)\b/i, "Appen/CrowdGen"],
  [/\boutlier(\.ai)?\b/i, "Outlier"],
  [/\b(dataannotation|data annotation tech|surge ?ai)\b/i, "DataAnnotation/Surge"],
  [/\b(remotasks|scale ?ai)\b/i, "Scale/Remotasks"],
  [/\b(alignerr|labelbox)\b/i, "Alignerr/Labelbox"],
  [/\bopentrain\b/i, "OpenTrain"],
  [/\bwelo ?data|weloglobal\b/i, "Welo Data"],
  [/\b(telus (international|digital) ai|ai community by telus)\b/i, "TELUS AI"],
  [/\btoloka\b/i, "Toloka"],
  [/\bprolific\b/i, "Prolific"],
  [/\bmindrift\b/i, "Mindrift"],
  [/\bhandshake ai\b|joinhandshake\.com\/ai/i, "Handshake AI"],
  [/\bclickworker|uhrs\b/i, "Clickworker/UHRS"],
  [/\boneforma\b/i, "OneForma"],
  [/\b(rws trainai|trainai)\b/i, "RWS TrainAI"],
  [/\bypai\b/i, "YPAI"],
  [/\b(ethos|begun)\b.*\b(ai training|expert)|askethos|begun\.com/i, "Begun/Ethos"],
  [/\bbraintrust\b.*\bai training|usebraintrust\.com\/ai-training/i, "Braintrust AI"],
  [/\b(remoexperts|rex\.zone)\b/i, "RemoExperts"],
  [/\bpriberry\b/i, "Priberry"],
  [/\b(taskly africa|tasklyafrica)\b/i, "Taskly Africa"],
  [/\b(jwuma|corpshore)\b/i, "Jwuma/Corpshore"],
  [/\bnouvells\b/i, "Nouvells"],
  [/\baitraining\.jobs\b/i, "aitraining.jobs"],
  [/\bproductive playhouse\b/i, "Productive Playhouse"],
  [/\bdatalens\b/i, "DataLens"],
];
/** Roles that are AI training / annotation work whoever posts them. */
const ANNOTATION_ROLE =
  /\b(ai trainer|ai training|data annotat\w*|annotator|data label+ing|labell?er|rlhf|model evaluat\w*|ai evaluat\w*|ai tutor|prompt (writer|engineer(ing)? contractor)|search (engine )?evaluator|rater\b|microtasks?|transcription (task|project)s?)/i;

/** The platform a job listing belongs to, "annotation" for annotation work on no named platform, else null. */
export function platformOf(j: JobLike): string | null {
  const hay = `${j.title} ${j.sourceUrl}`;
  for (const [re, name] of PLATFORMS) if (re.test(hay)) return name;
  return ANNOTATION_ROLE.test(j.title) ? "annotation" : null;
}

export function isPlatformJob(j: JobLike): boolean {
  return platformOf(j) !== null;
}

export interface QuotaState {
  jobs: number;
  platformTotal: number;
  perPlatform: Record<string, number>;
  perPlatformCap: number;
  totalCap: number;
  overCap: { platform: string; count: number; cap: number }[];
}

/** Caps for a Jobs section of `jobs` listings. */
export function caps(jobs: number): { perPlatform: number; total: number } {
  return { perPlatform: Math.min(8, Math.floor(jobs * 0.1)), total: Math.floor(jobs * 0.3) };
}

export function quotaState(live: JobLike[]): QuotaState {
  const perPlatform: Record<string, number> = {};
  let platformTotal = 0;
  for (const j of live) {
    const p = platformOf(j);
    if (!p) continue;
    platformTotal++;
    perPlatform[p] = (perPlatform[p] ?? 0) + 1;
  }
  const c = caps(live.length);
  const overCap = Object.entries(perPlatform)
    .filter(([p, n]) => p !== "annotation" && n > c.perPlatform)
    .map(([platform, count]) => ({ platform, count, cap: c.perPlatform }))
    .sort((a, b) => b.count - a.count);
  if (platformTotal > c.total) overCap.push({ platform: "all platforms and annotation", count: platformTotal, cap: c.total });
  return { jobs: live.length, platformTotal, perPlatform, perPlatformCap: c.perPlatform, totalCap: c.total, overCap };
}

/**
 * May this new job listing go live, given the live Jobs section?
 * Direct employer roles always may. A platform listing may only if,
 * after adding it, its platform stays within min(8, 10%) and all
 * platform listings stay within 30% of Jobs.
 */
export function platformIntake(newJob: JobLike, live: JobLike[]): { allowed: boolean; reason?: string } {
  const p = platformOf(newJob);
  if (!p) return { allowed: true };
  const after = [...live, newJob];
  const c = caps(after.length);
  const q = quotaState(after);
  if (p !== "annotation" && (q.perPlatform[p] ?? 0) > c.perPlatform) {
    return { allowed: false, reason: `platform cap: ${p} would have ${q.perPlatform[p]} of ${after.length} Jobs listings (cap ${c.perPlatform})` };
  }
  if (q.platformTotal > c.total) {
    return { allowed: false, reason: `platform cap: platform and annotation listings would be ${q.platformTotal} of ${after.length} Jobs (cap ${c.total}, 30%)` };
  }
  return { allowed: true };
}
