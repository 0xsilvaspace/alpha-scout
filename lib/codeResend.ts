/**
 * Verification code resend cooldown (Kenneth, 30 Dec 2026).
 * Supabase allows one signup confirmation email per user per
 * 60 seconds. The UI waits 120 seconds so delivery has time to
 * land and repeated taps do not burn the daily email allowance
 * or invalidate the code the user is about to type.
 */
export const RESEND_COOLDOWN_SECONDS = 120;

/** Countdown label for the resend button, for example "1:59". */
export function formatResendCooldown(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** True when a Supabase auth error is a send rate limit. */
export function isRateLimitMessage(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("rate limit") ||
    m.includes("too many") ||
    m.includes("for security purposes") ||
    m.includes("only request this after")
  );
}

/**
 * Seconds Supabase asks the user to wait, parsed from messages
 * like "you can only request this after 54 seconds". Returns
 * null when the message carries no wait time.
 */
export function retryAfterSeconds(message: string): number | null {
  const match = message.match(/after\s+(\d+)\s+seconds?/i);
  if (!match) return null;
  const seconds = Number.parseInt(match[1], 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}
