/**
 * Honest wording for password update failures (Kenneth,
 * 30 Dec 2026). Every updateUser error used to read as an
 * expired reset link, even when the code was fresh and the
 * real problem was a reused password, a session that was not
 * a recovery session, or secure password change asking for
 * reauthentication. Map by Supabase error code first, then by
 * message, and only call a link expired when it truly is.
 */
export interface AuthErrorLike {
  code?: string | null;
  message?: string | null;
}

export function isReauthenticationNeeded(error: AuthErrorLike): boolean {
  return (
    error.code === "reauthentication_needed" ||
    (error.message ?? "").toLowerCase().includes("requires reauthentication")
  );
}

export function passwordUpdateErrorMessage(error: AuthErrorLike): string {
  const code = error.code ?? "";
  const message = (error.message ?? "").toLowerCase();

  if (code === "same_password" || message.includes("different from the old")) {
    return "That is already your password. Choose a different one, or sign in with it.";
  }
  if (isReauthenticationNeeded(error)) {
    return "For security, enter the confirmation code we just emailed you, then set the password again.";
  }
  if (
    code === "reauthentication_not_valid" ||
    message.includes("reauthentication") ||
    message.includes("nonce")
  ) {
    return "That confirmation code did not match or has expired. Request a new code below.";
  }
  if (
    code === "current_password_required" ||
    code === "current_password_mismatch" ||
    code === "current_password_invalid" ||
    message.includes("current password")
  ) {
    return "This session is not a password reset session. Sign out, then request a fresh reset code from Forgot password.";
  }
  if (
    code === "weak_password" ||
    message.includes("weak") ||
    message.includes("leaked") ||
    message.includes("at least")
  ) {
    return "Choose a longer, less common password of at least 8 characters.";
  }
  if (
    code === "otp_expired" ||
    code === "session_not_found" ||
    code === "refresh_token_not_found" ||
    message.includes("auth session missing") ||
    message.includes("session missing") ||
    message.includes("expired") ||
    message.includes("invalid or has expired")
  ) {
    return "That reset code or link has expired or was already used. Request a new one from Forgot password.";
  }
  return "Your password could not be updated. Try again, or request a fresh reset code from Forgot password.";
}
