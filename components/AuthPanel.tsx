"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, LogOut, X } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import {
  RESEND_COOLDOWN_SECONDS,
  formatResendCooldown,
  isRateLimitMessage,
  retryAfterSeconds,
} from "@/lib/codeResend";
import { normalizeEmail } from "@/lib/authInput";
import {
  isReauthenticationNeeded,
  passwordUpdateErrorMessage,
} from "@/lib/passwordReset";

type Mode = "signin" | "signup" | "check-email" | "forgot" | "reset";

function friendlyError(message: string): string {
  const m = message.toLowerCase();
  // Rate limits first: "Email rate limit exceeded" must never fall
  // through to the generic email branch below and read as a bad
  // address when the real problem is sending too often.
  if (isRateLimitMessage(message)) {
    const wait = retryAfterSeconds(message);
    return wait
      ? `Too many code requests. Wait ${wait} seconds, then try again. Check spam too.`
      : "Too many code requests right now. Wait a few minutes, then try again. Check spam too.";
  }
  if (m.includes("already confirmed")) {
    return "That email is already confirmed. Sign in instead.";
  }
  if (m.includes("invalid login credentials")) {
    return "That email or password did not match. Tap the eye to check the password, or use Forgot password.";
  }
  if (m.includes("user already registered") || m.includes("already registered")) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (m.includes("not confirmed")) {
    return "That email is not confirmed yet. Enter the code from the signup email.";
  }
  if (m.includes("expired")) {
    return "That code expired. Ask for a new code below.";
  }
  if (m.includes("token") || m.includes("otp") || m.includes("invalid")) {
    return "That code did not match. Check the email and try again.";
  }
  if (m.includes("password")) {
    return "Use a password of at least 8 characters.";
  }
  if (m.includes("email")) {
    return "Enter a valid email address.";
  }
  return message;
}

/**
 * Password input with a show/hide eye toggle (Kenneth, 29 Dec 2026).
 * Hidden by default; the toggle is a plain button so it never
 * submits the form, and the typed value is untouched either way.
 */
function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  inputClass,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder: string;
  inputClass: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="mt-3 block text-xs font-medium text-stone-600">
      {label}
      <span className="relative mt-1 block">
        <input
          className={inputClass + " pr-11"}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-stone-500 hover:text-stone-800 focus-visible:outline-2 focus-visible:outline-green-800"
        >
          {visible ? (
            <EyeOff className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Eye className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </span>
    </label>
  );
}

export default function AuthPanel({
  open,
  onClose,
  userEmail,
  onSignedOut,
  onSignedUp,
  startInReset = false,
  resetLinkExpired = false,
}: {
  open: boolean;
  onClose: () => void;
  userEmail: string | null;
  onSignedOut: () => void;
  /** Called when a brand-new account finishes email verification. */
  onSignedUp?: () => void;
  /** Open straight into set-a-new-password (returning from a reset email). */
  startInReset?: boolean;
  /** The reset link could not be exchanged; offer a fresh request. */
  resetLinkExpired?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  // True while a signup is waiting for its email code, so a
  // successful verification can be told apart from a sign-in
  // that needed the same code screen.
  const [pendingSignup, setPendingSignup] = useState(false);
  // Seconds left before another code may be requested. Starts at
  // 120 when a code is first sent and after each successful
  // resend (Kenneth, 30 Dec 2026). Kept across mode switches and
  // panel closes so it cannot be bypassed by reopening the panel.
  const [resendCooldown, setResendCooldown] = useState(0);
  // Same two minute wait for password reset emails, so the user
  // can see a code was requested and repeated taps cannot burn
  // the daily email allowance or invalidate the newest code
  // (Kenneth, 30 Dec 2026).
  const [resetCooldown, setResetCooldown] = useState(0);
  const [resetSent, setResetSent] = useState(false);
  // Secure password change can ask for a reauthentication nonce
  // when the session is not fresh. Collect it in the reset panel
  // instead of failing with a misleading expired message.
  const [needsReauth, setNeedsReauth] = useState(false);
  const [reauthCode, setReauthCode] = useState("");
  // Synchronous guard: busy state alone lets a fast double tap or
  // Enter plus click fire twice before React re-renders, which
  // can consume a one-time code or repeat a password update and
  // surface the second call's error over the first success.
  const resetInFlight = useRef(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResetCooldown((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resetCooldown]);

  const startResendCooldown = (seconds = RESEND_COOLDOWN_SECONDS) => {
    setResendCooldown((current) => Math.max(current, seconds));
  };

  const startResetCooldown = (seconds = RESEND_COOLDOWN_SECONDS) => {
    setResetCooldown((current) => Math.max(current, seconds));
  };

  // Clear every field whenever the panel opens, and whenever the
  // user switches between sign-in and sign-up. On a shared device
  // this is what stops one person's email and password from still
  // sitting in the form when the next person opens sign-up.
  const clearForm = () => {
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setCode("");
    setError("");
    setNotice("");
    setNeedsReauth(false);
    setReauthCode("");
  };

  const switchMode = (next: Mode) => {
    clearForm();
    setPendingSignup(false);
    setMode(next);
  };

  useEffect(() => {
    if (!open) return;
    if (startInReset) {
      clearForm();
      setMode("reset");
      return;
    }
    if (resetLinkExpired) {
      clearForm();
      setMode("forgot");
      setError(
        "That reset link has expired or was already used. Request a new one below.",
      );
      return;
    }
    // Fresh, empty sign-in form on every open when signed out.
    if (!userEmail) switchMode("signin");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startInReset, resetLinkExpired]);

  if (!open) return null;

  const supabase = getBrowserSupabase();

  const resetMessages = () => {
    setError("");
    setNotice("");
  };

  const handleSignUp = async () => {
    if (busy) return;
    resetMessages();
    if (!supabase) {
      setError("Sign up is not set up yet. Try again later.");
      return;
    }
    if (password.length < 8) {
      setError("Use a password of at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match. Enter the same password in both fields.");
      return;
    }
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email: normalizeEmail(email),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    setBusy(false);
    if (error) {
      setError(friendlyError(error.message));
      return;
    }
    // Supabase answers an already-registered email with a fake
    // success and sends nothing, to avoid revealing accounts. The
    // returned user has no identities in that case. Sending the
    // person to the code screen would strand them waiting for an
    // email that never comes, so say what to do instead.
    if (data.user && (data.user.identities?.length ?? 0) === 0) {
      setError(
        "An account with this email already exists. Sign in instead, or use Forgot password.",
      );
      return;
    }
    setPendingSignup(true);
    // New-account marker for the dashboard: a brand-new user
    // starts the interest picker empty, while an existing user
    // starts with every category selected. Stored here, at
    // sign-up time, so the timing of the session change cannot
    // lose it.
    try {
      window.localStorage.setItem("alpha-scout-just-signed-up", "1");
    } catch {
      // Ignore: the picker falls back to the existing-user default.
    }
    setMode("check-email");
    setCode("");
    startResendCooldown();
    setNotice(
      `We sent a 6-digit code to ${email}. It can take a minute to arrive. Check spam too.`,
    );
  };

  const handleVerifyCode = async () => {
    if (busy) return;
    resetMessages();
    if (!supabase) return;
    if (code.trim().length !== 6) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({
      email: normalizeEmail(email),
      token: code.trim(),
      type: "signup",
    });
    setBusy(false);
    if (error) {
      setError(friendlyError(error.message));
      return;
    }
    const wasSignup = pendingSignup;
    setPendingSignup(false);
    clearForm();
    onClose();
    if (wasSignup) onSignedUp?.();
  };

  const handleResend = async () => {
    if (busy || resendCooldown > 0) return;
    resetMessages();
    if (!supabase) {
      setError("Code sending is not set up yet. Try again later.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: normalizeEmail(email),
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    setBusy(false);
    if (error) {
      // No success wording on failure. If Supabase is rate
      // limiting, honour its wait time in the countdown too.
      const wait = retryAfterSeconds(error.message);
      if (wait) startResendCooldown(wait);
      setError(friendlyError(error.message));
      return;
    }
    startResendCooldown();
    setNotice(
      `A new code is on its way to ${email}. It can take a minute to arrive. Check spam too. Only the newest code works.`,
    );
  };

  const handleSignIn = async () => {
    if (busy) return;
    resetMessages();
    if (!supabase) {
      setError("Sign in is not set up yet. Try again later.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: normalizeEmail(email),
      password,
    });
    setBusy(false);
    if (error) {
      if (error.message.toLowerCase().includes("not confirmed")) {
        setPendingSignup(false);
        setMode("check-email");
        setCode("");
        // Actually send a fresh code. The notice used to claim one
        // was sent without any resend call, stranding the user on
        // the code screen with nothing in their inbox.
        const { error: resendError } = await supabase.auth.resend({
          type: "signup",
          email: normalizeEmail(email),
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (resendError) {
          const wait = retryAfterSeconds(resendError.message);
          if (wait) startResendCooldown(wait);
          setError(friendlyError(resendError.message));
        } else {
          startResendCooldown();
          setNotice(
            `That email is not confirmed yet. We sent a code to ${email}. It can take a minute to arrive. Check spam too.`,
          );
        }
        return;
      }
      setError(friendlyError(error.message));
      return;
    }
    clearForm();
    onClose();
  };

  const handleForgotPassword = async () => {
    if (busy || resetCooldown > 0 || resetInFlight.current) return;
    resetMessages();
    if (!supabase) {
      setError("Password reset is not set up yet. Try again later.");
      return;
    }
    if (!email) {
      setError("Enter your email address first.");
      return;
    }
    resetInFlight.current = true;
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(normalizeEmail(email), {
      redirectTo: `${window.location.origin}/auth/reset`,
    });
    resetInFlight.current = false;
    setBusy(false);
    if (error) {
      // Rate limits and provider errors are safe to show; account
      // existence is never revealed either way. Honour any wait
      // Supabase asks for in the countdown too.
      const wait = retryAfterSeconds(error.message);
      if (wait) startResetCooldown(wait);
      setError(friendlyError(error.message));
      return;
    }
    setResetSent(true);
    startResetCooldown();
    setNotice(
      "If an account exists for that email, a password reset email is on its way. It can take a minute to arrive. Check spam too. Enter the code below, or open the link. Only the newest code works.",
    );
  };

  const handleResetCode = async () => {
    if (busy || resetInFlight.current) return;
    resetMessages();
    if (!supabase) {
      setError("Password reset is not set up yet. Try again later.");
      return;
    }
    if (!email || code.trim().length !== 6) {
      setError("Enter your email and the 6-digit code from the reset email.");
      return;
    }
    resetInFlight.current = true;
    setBusy(true);
    // Clear any existing signed-in session first. Verifying a
    // recovery code on top of an old session can leave that old
    // session in place, and the password update then fails as
    // not a recovery session or asks for reauthentication,
    // which used to surface as a false expired message.
    const { data: existing } = await supabase.auth.getSession();
    if (existing.session) {
      await supabase.auth.signOut({ scope: "local" });
    }
    const { data, error } = await supabase.auth.verifyOtp({
      email: normalizeEmail(email),
      token: code.trim(),
      type: "recovery",
    });
    resetInFlight.current = false;
    setBusy(false);
    if (error) {
      setError(friendlyError(error.message));
      return;
    }
    if (!data.session) {
      setError(
        "That code was accepted but no reset session started. Request a new code and try again.",
      );
      return;
    }
    setCode("");
    setNeedsReauth(false);
    setReauthCode("");
    setMode("reset");
  };

  const handleResendReauth = async () => {
    if (busy || resetCooldown > 0 || resetInFlight.current) return;
    resetMessages();
    if (!supabase) return;
    resetInFlight.current = true;
    setBusy(true);
    const { error } = await supabase.auth.reauthenticate();
    resetInFlight.current = false;
    setBusy(false);
    if (error) {
      const wait = retryAfterSeconds(error.message);
      if (wait) startResetCooldown(wait);
      setError(friendlyError(error.message));
      return;
    }
    startResetCooldown();
    setNotice(
      "A new confirmation code is on its way to your email. It can take a minute to arrive. Check spam too. Only the newest code works.",
    );
  };

  const handleSetNewPassword = async () => {
    if (busy || resetInFlight.current) return;
    resetMessages();
    if (!supabase) {
      setError("Password reset is not set up yet. Try again later.");
      return;
    }
    if (password.length < 8) {
      setError("Use a password of at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match. Enter the same password in both fields.");
      return;
    }
    if (needsReauth && reauthCode.trim().length !== 6) {
      setError("Enter the 6-digit confirmation code from your email.");
      return;
    }
    resetInFlight.current = true;
    setBusy(true);
    // Confirm a session actually exists before updating, so a
    // lost recovery session gets fresh-code guidance instead of
    // a generic failure.
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      resetInFlight.current = false;
      setBusy(false);
      if (!email && userEmail) setEmail(userEmail);
      setMode("forgot");
      setError(
        "That reset session has ended. Request a new code below and use it straight away.",
      );
      return;
    }
    const { error } = await supabase.auth.updateUser(
      needsReauth
        ? { password, nonce: reauthCode.trim() }
        : { password },
    );
    if (error && isReauthenticationNeeded(error) && !needsReauth) {
      // Secure password change with a session that is not fresh:
      // email a nonce and collect it here, then retry the update
      // with it. The reset code itself was fine.
      const { error: reauthError } = await supabase.auth.reauthenticate();
      resetInFlight.current = false;
      setBusy(false);
      setNeedsReauth(true);
      setReauthCode("");
      if (reauthError) {
        const wait = retryAfterSeconds(reauthError.message);
        if (wait) startResetCooldown(wait);
        setError(friendlyError(reauthError.message));
      } else {
        startResetCooldown();
        setError(passwordUpdateErrorMessage(error));
      }
      return;
    }
    resetInFlight.current = false;
    setBusy(false);
    if (error) {
      setError(passwordUpdateErrorMessage(error));
      return;
    }
    clearForm();
    setResetSent(false);
    setNotice("Your password has been updated. You are signed in.");
    setMode("signin");
    onClose();
  };

  const handleSignOut = async () => {
    if (supabase) await supabase.auth.signOut();
    onSignedOut();
    onClose();
  };

  const inputClass =
    "w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-green-800";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-stone-900/40 p-4 pt-10 sm:pt-24"
      role="dialog"
      aria-label="Account"
      onClick={onClose}
    >
      <div
        className="w-full min-w-0 max-w-full rounded-lg sm:max-w-sm border border-stone-200 bg-white p-5 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-stone-900">
            {mode === "reset"
              ? "Set a new password"
              : mode === "forgot"
                ? "Forgot password"
                : userEmail
                  ? "Your account"
                  : mode === "signup"
                    ? "Create an account"
                    : mode === "check-email"
                      ? "Check your email"
                      : "Sign in"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-stone-400 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {mode === "forgot" ? (
          <div className="mt-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleForgotPassword();
            }}
          >
            <p className="text-sm leading-relaxed text-stone-600">
              We will email you a reset link and code. Open the link
              in this browser, or enter the code here on any device.
            </p>
            <label className="mt-3 block text-xs font-medium text-stone-600">
              Email
              <input
                className={inputClass + " mt-1"}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
            {notice ? (
              <p className="mt-2 text-sm text-green-800">{notice}</p>
            ) : null}
            {error ? (
              <p className="mt-2 text-sm text-red-700">{error}</p>
            ) : null}
            <button
              type="submit"
              disabled={busy || !email || resetCooldown > 0}
              className="mt-4 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 disabled:opacity-50"
            >
              {busy
                ? "Please wait..."
                : resetCooldown > 0
                  ? `Send a new reset email in ${formatResendCooldown(resetCooldown)}`
                  : resetSent
                    ? "Send a new reset email"
                    : "Send reset email"}
            </button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleResetCode();
            }}
          >
            <label className="mt-4 block text-xs font-medium text-stone-600">
              Code from the reset email
              <input
                className={inputClass + " mt-1"}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                }
                placeholder="6-digit code"
              />
            </label>
            <button
              type="submit"
              disabled={busy || !email || code.trim().length !== 6}
              className="mt-2 w-full rounded-md border border-green-800 px-4 py-2.5 text-sm font-medium text-green-800 hover:bg-green-50 disabled:opacity-50"
            >
              Use code instead
            </button>
          </form>
            <div className="mt-4 border-t border-stone-200 pt-3 text-center text-sm text-stone-600">
              Remembered it?{" "}
              <button
                type="button"
                className="font-medium text-green-800 hover:underline"
                onClick={() => switchMode("signin")}
              >
                Sign in
              </button>
            </div>
          </div>
        ) : mode === "reset" ? (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSetNewPassword();
            }}
          >
            <p className="text-sm leading-relaxed text-stone-600">
              Choose a new password.
            </p>
            <PasswordField
              key="reset-password"
              label="New password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              inputClass={inputClass}
            />
            <PasswordField
              key="reset-confirm"
              label="Confirm new password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              autoComplete="new-password"
              placeholder="Enter the same password again"
              inputClass={inputClass}
            />
            {needsReauth ? (
              <>
                <label className="mt-3 block text-xs font-medium text-stone-600">
                  Confirmation code from your email
                  <input
                    className={inputClass + " mt-1"}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={reauthCode}
                    onChange={(e) =>
                      setReauthCode(
                        e.target.value.replace(/[^0-9]/g, "").slice(0, 6),
                      )
                    }
                    placeholder="6-digit code"
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || resetCooldown > 0}
                  onClick={() => void handleResendReauth()}
                  className="mt-2 w-full rounded-md border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50"
                >
                  {resetCooldown > 0
                    ? `Send a new code in ${formatResendCooldown(resetCooldown)}`
                    : "Send a new code"}
                </button>
              </>
            ) : null}
            {notice ? (
              <p className="mt-2 text-sm text-green-800">{notice}</p>
            ) : null}
            {error ? (
              <p className="mt-2 text-sm text-red-700">{error}</p>
            ) : null}
            <button
              type="submit"
              disabled={
                busy ||
                !password ||
                !confirmPassword ||
                (needsReauth && reauthCode.trim().length !== 6)
              }
              className="mt-4 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 disabled:opacity-50"
            >
              {busy ? "Please wait..." : "Set new password"}
            </button>
          </form>
        ) : userEmail ? (
          <div className="mt-4">
            <p className="text-sm text-stone-600">
              Signed in as{" "}
              <span className="font-medium text-stone-900">{userEmail}</span>
            </p>
            <p className="mt-1 text-sm text-stone-500">
              Your saved archive follows this account.
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-4 inline-flex items-center gap-2 rounded-md border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:border-stone-400"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        ) : mode === "check-email" ? (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && code.length === 6) void handleVerifyCode();
            }}
          >
            {notice ? (
              <p className="text-sm leading-relaxed text-stone-600">{notice}</p>
            ) : null}
            <label className="mt-3 block text-xs font-medium text-stone-600">
              Verification code
              <input
                className={inputClass + " mt-1"}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                }
                placeholder="123456"
              />
            </label>
            {error ? (
              <p className="mt-2 text-sm text-red-700">{error}</p>
            ) : null}
            <button
              type="submit"
              disabled={busy || code.length !== 6}
              className="mt-4 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 disabled:opacity-50"
            >
              {busy ? "Please wait..." : "Verify code"}
            </button>
            <button
              type="button"
              onClick={handleResend}
              disabled={busy || resendCooldown > 0}
              className="mt-2 w-full rounded-md border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50"
            >
              {resendCooldown > 0
                ? `Send a new code in ${formatResendCooldown(resendCooldown)}`
                : "Send a new code"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900"
            >
              Done
            </button>
          </form>
        ) : (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || !email || !password) return;
              if (mode === "signup" && !confirmPassword) return;
              void (mode === "signup" ? handleSignUp() : handleSignIn());
            }}
          >
            <p className="text-sm leading-relaxed text-stone-600">
              {mode === "signup"
                ? "Free account. Save listings, get personalised matches and Ask Scout."
                : "Your saved listings, personalised matches and Ask Scout."}
            </p>
            <label className="mt-3 block text-xs font-medium text-stone-600">
              Email
              <input
                className={inputClass + " mt-1"}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
            <PasswordField
              key={mode + "-password"}
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
              placeholder="At least 8 characters"
              inputClass={inputClass}
            />
            {mode === "signup" ? (
              <PasswordField
                key="signup-confirm"
                label="Confirm password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="new-password"
                placeholder="Enter the same password again"
                inputClass={inputClass}
              />
            ) : null}
            {error ? (
              <p className="mt-2 text-sm text-red-700">{error}</p>
            ) : null}
            <button
              type="submit"
              disabled={
                busy ||
                !email ||
                !password ||
                (mode === "signup" && !confirmPassword)
              }
              className="mt-4 w-full rounded-md bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 disabled:opacity-50"
            >
              {busy
                ? "Please wait..."
                : mode === "signup"
                  ? "Proceed"
                  : "Sign in"}
            </button>
            {mode === "signup" ? (
              <p className="mt-2 text-center text-xs leading-relaxed text-stone-500">
                Proceeding sends a 6-digit verification code to your email.
              </p>
            ) : (
              <div className="mt-2 text-right">
                <button
                  type="button"
                  className="text-xs font-medium text-green-800 hover:underline"
                  onClick={() => {
                    // Keep the email already typed; clear the rest.
                    setPassword("");
                    setConfirmPassword("");
                    setError("");
                    setNotice("");
                    setMode("forgot");
                  }}
                >
                  Forgot password?
                </button>
              </div>
            )}
            <div className="mt-4 border-t border-stone-200 pt-3 text-center text-sm text-stone-600">
              {mode === "signup" ? (
                <>
                  Already have an account?{" "}
                  <button
                    type="button"
                    className="font-medium text-green-800 hover:underline"
                    onClick={() => switchMode("signin")}
                  >
                    Sign in
                  </button>
                </>
              ) : (
                <>
                  Don’t have an account yet?{" "}
                  <button
                    type="button"
                    className="font-medium text-green-800 hover:underline"
                    onClick={() => switchMode("signup")}
                  >
                    Create an account
                  </button>
                </>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
