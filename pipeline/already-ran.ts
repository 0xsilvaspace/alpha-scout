/**
 * Gate for scheduled runs. GitHub's scheduler is best-effort and can
 * delay or drop a run, so the workflow has a main time and a backup time.
 * This prints skip=true when a successful run already finished today
 * (Lagos time), so the backup only does work when the main run didn't
 * happen. Manual runs are never skipped.
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

/**
 * The night a scheduled run belongs to. GitHub sometimes fires the 00:17
 * run an hour early (23:08 WAT on 3 Dec), so a night runs from 22:00 WAT
 * the evening before: a run at 23:08 counts for the next night, while a
 * manual run during the day (before 22:00) doesn't make tonight's skip.
 */
export function nightWindow(now: Date): { night: string; since: string } {
  const night = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(now.getTime() + 2 * 3_600_000));
  const since = new Date(new Date(`${night}T00:00:00+01:00`).getTime() - 2 * 3_600_000).toISOString();
  return { night, since };
}

async function main() {
  const out = process.env.GITHUB_OUTPUT;
  const write = (skip: boolean, why: string) => {
    console.log(`${skip ? "Skipping" : "Running"}: ${why}`);
    if (out) fs.appendFileSync(out, `skip=${skip}\n`);
  };
  if (process.env.GITHUB_EVENT_NAME !== "schedule") return write(false, "manual run");

  const { night: today, since } = nightWindow(new Date());
  try {
    const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false },
    });
    const { data, error } = await db
      .from("pipeline_runs")
      .select("id")
      .eq("stage", "guardian")
      .eq("ok", true)
      .gte("started_at", since)
      .limit(1);
    if (error) throw new Error(error.message);
    if (data && data.length) return write(true, `a successful run already finished today (${today})`);
    return write(false, `no successful run yet today (${today})`);
  } catch (e) {
    // If the check itself fails, run anyway: a double run is harmless,
    // a missed night is not.
    return write(false, `could not check (${(e as Error).message}); running anyway`);
  }
}

if (process.argv[1]?.endsWith("already-ran.ts")) main();
