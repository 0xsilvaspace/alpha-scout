import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Handles the confirmation link sent in the sign-up email. Supabase
 * appends a `code` to this URL; exchanging it creates the session and
 * signs the user in, then sends them back to the home page.
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const next = req.nextUrl.searchParams.get("next") ?? "/";
  const home = new URL(next.startsWith("/") ? next : "/", req.url);
  // Session cookies from the exchange go on this exact response,
  // so they survive the redirect home.
  const response = NextResponse.redirect(home);

  if (code) {
    const supabase = await getServerSupabase(response);
    if (supabase) {
      await supabase.auth.exchangeCodeForSession(code);
    }
  }

  // No code, or the exchange failed: send the user home. The header
  // still shows Sign in, so they can try again from there.
  return response;
}
