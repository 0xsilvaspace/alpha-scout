/**
 * Auth input consistency (Kenneth, 30 Dec 2026).
 *
 * Email is normalised the same way on every path, sign-in,
 * sign-up, code verification and password reset, so stray
 * spaces or capital letters typed on one device cannot point
 * at a different-looking address on another.
 *
 * Passwords are never transformed here. No trimming, no case
 * folding, no Unicode normalisation: the exact string typed is
 * the exact string sent on sign-up, sign-in and password
 * update. Any difference between those paths would make a
 * correct password fail, so this module deliberately offers
 * no password helper at all.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
