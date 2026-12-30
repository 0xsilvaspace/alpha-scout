import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * Landing for the password reset email link (Kenneth, 29 Dec 2026).
 * Supabase appends a `code`; exchanging it creates a recovery
 * session, then the home page opens the set-a-new-password form.
 * A failed or missing code lands home with an expired marker so
 * the panel can offer a fresh reset request.
 *
 * Dashboard step: this exact URL must be in the Supabase project's
 * Auth redirect URL allow list for each host that sends reset
 * emails (production and the branch preview), or Supabase sends
 * the user to the Site URL instead.
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const tokenHash = req.nextUrl.searchParams.get("token_hash");
  // One response object for both outcomes: session cookies set
  // during the exchange are written onto it, so the recovery
  // session survives the redirect to the home page.
  const response = NextResponse.redirect(
    new URL("/?reset-password=1", req.url),
  );
  if (code || tokenHash) {
    const supabase = await getServerSupabase(response);
    if (supabase) {
      // Clear any existing signed-in session first, so the
      // exchange creates a true recovery session instead of
      // leaving an old session behind the reset form.
      const { data: existing } = await supabase.auth.getSession();
      if (existing.session) {
        await supabase.auth.signOut({ scope: "local" });
      }
      // token_hash links work on any device. Plain code links are
      // PKCE and only work in the browser that requested them.
      const { error } = tokenHash
        ? await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: "recovery",
          })
        : await supabase.auth.exchangeCodeForSession(code as string);
      if (!error) {
        return response;
      }
    }
  }
  response.headers.set(
    "location",
    new URL("/?reset-password=expired", req.url).toString(),
  );
  return response;
}
