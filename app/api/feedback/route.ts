import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getServerSupabase } from "@/lib/supabase/server";
import { parseFeedbackInput } from "@/lib/feedback";

/**
 * Feedback intake. Anyone can send feedback, signed in or not:
 * a signup wall would kill most of the signal Kenneth wants before
 * sharing. Signed-in senders are attached by user id; guests may
 * leave an optional contact email. Spam guards: honeypot field,
 * strict validation (lib/feedback.ts), per-sender rate limit, and
 * database checks plus insert-only RLS (supabase/feedback.sql).
 *
 * Until supabase/feedback.sql has been run in the dashboard, the
 * insert fails and this route returns 503, so the form can say
 * feedback is not open yet instead of faking success.
 */

const MAX_BODY_BYTES = 16_384;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 60 * 1000;

// In-memory, per server instance. Vercel may run several instances,
// so this is a brake, not a hard guarantee; the honeypot and the
// database checks carry the rest.
const recentBySender = new Map<string, number[]>();

function rateLimited(key: string, now: number): boolean {
  const recent = (recentBySender.get(key) ?? []).filter(
    (t) => now - t < RATE_WINDOW_MS,
  );
  if (recent.length >= RATE_LIMIT) {
    recentBySender.set(key, recent);
    return true;
  }
  recent.push(now);
  recentBySender.set(key, recent);
  // Keep the map from growing without bound on a warm instance.
  if (recentBySender.size > 5000) {
    for (const [k, times] of recentBySender) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) {
        recentBySender.delete(k);
      }
    }
  }
  return false;
}

function senderKey(request: Request, userId: string | null): string {
  if (userId) return `user:${userId}`;
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || "unknown";
  return `ip:${ip}`;
}

function hashIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim();
  if (!ip) return null;
  // No fixed fallback salt: it would be public in this repo and
  // the hash reversible. Without the secret, store no IP hash.
  const salt = process.env.FEEDBACK_IP_SALT;
  if (!salt) return null;
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

export async function POST(request: Request) {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "That feedback is too long." },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Feedback could not be read. Please try again." },
      { status: 400 },
    );
  }

  const parsed = parseFeedbackInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  if (parsed.honeypot) {
    // Silent success for bots; nothing is stored.
    return NextResponse.json({ ok: true });
  }

  const supabase = await getServerSupabase();
  if (!supabase) {
    return NextResponse.json(
      { error: "Feedback is not open yet. Please try again later." },
      { status: 503 },
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const userId = user?.id ?? null;

  if (rateLimited(senderKey(request, userId), Date.now())) {
    return NextResponse.json(
      {
        error:
          "You have sent several messages already. Please wait a few minutes before sending more.",
      },
      { status: 429 },
    );
  }

  const row = {
    category: parsed.value.category,
    message: parsed.value.message,
    contact_email: parsed.value.contactEmail ?? user?.email ?? null,
    deal_id: parsed.value.dealId,
    deal_title: parsed.value.dealTitle,
    page_path: parsed.value.pagePath,
    ip_hash: hashIp(request),
    user_agent: (request.headers.get("user-agent") ?? "").slice(0, 300) || null,
  };
  // Preferred path: the security-definer function in
  // supabase/security_lockdown.sql. It forces user_id from the
  // session and rate limits in the database, so the public key
  // cannot insert directly and skip this route. Until that SQL
  // is run, fall back to the old direct insert so feedback keeps
  // working; after it runs, direct inserts are refused by RLS.
  let { error } = await supabase.rpc("submit_feedback", {
    p_category: row.category,
    p_message: row.message,
    p_contact_email: row.contact_email,
    p_deal_id: row.deal_id,
    p_deal_title: row.deal_title,
    p_page_path: row.page_path,
    p_ip_hash: row.ip_hash,
    p_user_agent: row.user_agent,
  });
  if (error && /submit_feedback|function/i.test(error.message)) {
    ({ error } = await supabase
      .from("feedback")
      .insert({ ...row, user_id: userId }));
  }
  if (error && error.message.includes("rate_limited")) {
    return NextResponse.json(
      {
        error:
          "You have sent several messages already. Please wait a few minutes before sending more.",
      },
      { status: 429 },
    );
  }

  if (error) {
    // Most likely cause before launch: supabase/feedback.sql has not
    // been run yet. Say so plainly instead of faking success.
    console.error("[feedback] insert failed:", error.message);
    return NextResponse.json(
      { error: "Feedback is not open yet. Please try again later." },
      { status: 503 },
    );
  }

  return NextResponse.json({ ok: true });
}
