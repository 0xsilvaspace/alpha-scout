import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * Server Supabase client for route handlers, cookie based.
 * Pass the redirect response when the handler returns one, so
 * session cookies set during an auth exchange are written onto
 * that exact response and reach the browser. Without this a
 * recovery session created in the route can be lost on the
 * redirect, leaving an old signed-in session, or none, behind
 * the set-a-new-password form (Kenneth, 30 Dec 2026).
 */
export async function getServerSupabase(response?: NextResponse) {
  if (!url || !anonKey) return null;
  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          response?.cookies.set(name, value, options);
          try {
            cookieStore.set(name, value, options);
          } catch {
            // Called from a Server Component: setting cookies is not allowed.
          }
        });
      },
    },
  });
}
