/**
 * Checks the pipeline's keys before anything runs, and explains what is
 * wrong without ever printing a key. Shows only the kind of key, its
 * length, and (for Supabase JWT keys) its role and project, which are
 * not secret.
 */
const problems: string[] = [];

function describeSupabaseKey(raw: string | undefined): string {
  if (!raw) return "missing";
  const key = raw;
  const notes: string[] = [];
  if (key !== key.trim()) notes.push("has spaces or line breaks at the start or end");
  if (/^["']|["']$/.test(key.trim())) notes.push("is wrapped in quotes");
  const k = key.trim().replace(/^["']|["']$/g, "");
  if (k.startsWith("sb_publishable_")) notes.push("is a PUBLISHABLE key (sb_publishable_…), not a secret key");
  else if (k.startsWith("sb_secret_")) notes.push("is a secret key (sb_secret_…): right kind");
  else if (k.startsWith("eyJ")) {
    try {
      const payload = JSON.parse(Buffer.from(k.split(".")[1] ?? "", "base64url").toString("utf8"));
      notes.push(`is a JWT with role "${payload.role}" for project "${payload.ref}"`);
      if (payload.role !== "service_role") notes.push(`role should be "service_role", so this is the wrong key`);
      if (payload.ref && !String(process.env.SUPABASE_URL ?? "").includes(payload.ref))
        notes.push("its project does not match SUPABASE_URL");
      if (k.split(".").length !== 3) notes.push("does not have 3 parts, so it looks cut short");
    } catch {
      notes.push("starts like a JWT but cannot be read, so it looks cut short or altered");
    }
  } else notes.push("is not a Supabase key format (expected sb_secret_… or a JWT starting eyJ)");
  return `${k.length} characters; ${notes.join("; ")}`;
}

async function main() {
  const url = process.env.SUPABASE_URL ?? "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  console.log(`SUPABASE_URL: ${url}`);
  console.log(`SUPABASE_SERVICE_ROLE_KEY: ${describeSupabaseKey(key)}`);
  if (key) {
    const res = await fetch(`${url}/rest/v1/pipeline_runs?select=id&limit=1`, {
      headers: { apikey: key.trim(), Authorization: `Bearer ${key.trim()}` },
    });
    if (res.ok) console.log("Supabase: key accepted ✔");
    else {
      problems.push(`Supabase rejected the key (HTTP ${res.status}: ${(await res.text()).slice(0, 120)})`);
    }
  } else problems.push("SUPABASE_SERVICE_ROLE_KEY is missing");

  const gem = process.env.GEMINI_PIPELINE_KEY;
  if (!gem) problems.push("GEMINI_PIPELINE_KEY is missing");
  else {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
      headers: { "x-goog-api-key": gem.trim() },
    });
    if (res.ok) console.log(`GEMINI_PIPELINE_KEY: ${gem.trim().length} characters; accepted by Google ✔`);
    else problems.push(`Google rejected GEMINI_PIPELINE_KEY (HTTP ${res.status})`);
  }

  // Optional: the Scout skips (and the report says so) without it.
  const tavily = process.env.TAVILY_API_KEY;
  console.log(
    `TAVILY_API_KEY: ${tavily ? `${tavily.trim().length} characters${tavily.trim().startsWith("tvly-") ? "" : " (expected to start with tvly-)"}` : "not set (Scout will skip web search)"}`,
  );

  if (problems.length) {
    for (const p of problems) console.log(`::error::${p}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
