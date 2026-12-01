/**
 * Gate for scheduled runs. GitHub's scheduler is best-effort and can
 * delay or drop a run, so the workflow has a main time and a backup time.
 * This prints skip=true when a successful run already finished today
 * (Lagos time), so the backup only does work when the main run didn't
 * happen. Manual runs are never skipped.
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

async function main() {
  const out = process.env.GITHUB_OUTPUT;
  const write = (skip: boolean, why: string) => {
    console.log(`${skip ? "Skipping" : "Running"}: ${why}`);
    if (out) fs.appendFileSync(out, `skip=${skip}\n`);
  };
  if (process.env.GITHUB_EVENT_NAME !== "schedule") return write(false, "manual run");

  // Midnight in Lagos (UTC+1, no daylight saving) as a UTC timestamp.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  const since = new Date(`${today}T00:00:00+01:00`).toISOString();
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

main();
