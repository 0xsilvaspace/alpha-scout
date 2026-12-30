import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isReauthenticationNeeded,
  passwordUpdateErrorMessage,
} from "./passwordReset";

test("fresh code failures are not mislabelled as expired links", () => {
  // Kenneth, 30 Dec 2026: code used within a minute, panel said
  // expired. Each real cause now gets its own honest wording.
  assert.match(
    passwordUpdateErrorMessage({ code: "same_password" }),
    /already your password/,
  );
  assert.match(
    passwordUpdateErrorMessage({ code: "weak_password" }),
    /longer, less common/,
  );
  assert.match(
    passwordUpdateErrorMessage({ code: "current_password_required" }),
    /not a password reset session/,
  );
  assert.match(
    passwordUpdateErrorMessage({ code: "reauthentication_not_valid" }),
    /confirmation code did not match/,
  );
  assert.doesNotMatch(
    passwordUpdateErrorMessage({ code: "same_password" }),
    /expired/,
  );
});

test("reauthentication is detected by code and by message", () => {
  assert.equal(
    isReauthenticationNeeded({ code: "reauthentication_needed" }),
    true,
  );
  assert.equal(
    isReauthenticationNeeded({
      message: "Password update requires reauthentication",
    }),
    true,
  );
  assert.equal(isReauthenticationNeeded({ code: "same_password" }), false);
  assert.match(
    passwordUpdateErrorMessage({ code: "reauthentication_needed" }),
    /confirmation code we just emailed/,
  );
});

test("only true expiry and missing sessions read as expired", () => {
  assert.match(
    passwordUpdateErrorMessage({ code: "otp_expired" }),
    /expired or was already used/,
  );
  assert.match(
    passwordUpdateErrorMessage({ message: "Auth session missing!" }),
    /expired or was already used/,
  );
  assert.match(
    passwordUpdateErrorMessage({ code: "session_not_found" }),
    /expired or was already used/,
  );
});

test("reset send has a two minute timer and code entry cannot resend", () => {
  const auth = readFileSync(
    join(process.cwd(), "components", "AuthPanel.tsx"),
    "utf8",
  );
  // Reset email send starts the same 120 second cooldown as signup.
  assert.match(auth, /resetCooldown/);
  assert.match(auth, /Send a new reset email in \$\{formatResendCooldown/);
  assert.match(auth, /Only the newest code works/);
  // Entering the code is its own form, so pressing Enter in the
  // code field uses the code instead of sending a new email that
  // would invalidate the code just typed.
  assert.match(auth, /handleResetCode\(\)/);
  // A signed-in session is cleared before the recovery code is
  // verified, so the new session is a true recovery session.
  assert.match(auth, /signOut\(\{ scope: "local" \}\)[\s\S]*type: "recovery"/);
  // Double submits cannot consume the code or repeat the update.
  assert.match(auth, /resetInFlight/);
  // Errors are mapped honestly, never blanket expired.
  assert.match(auth, /passwordUpdateErrorMessage\(error\)/);
});
