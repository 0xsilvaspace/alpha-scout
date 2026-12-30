import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RESEND_COOLDOWN_SECONDS,
  formatResendCooldown,
  isRateLimitMessage,
  retryAfterSeconds,
} from "./codeResend";

test("resend cooldown is two minutes with a readable countdown", () => {
  assert.equal(RESEND_COOLDOWN_SECONDS, 120);
  assert.equal(formatResendCooldown(120), "2:00");
  assert.equal(formatResendCooldown(119), "1:59");
  assert.equal(formatResendCooldown(61), "1:01");
  assert.equal(formatResendCooldown(9), "0:09");
  assert.equal(formatResendCooldown(0), "0:00");
  assert.equal(formatResendCooldown(-5), "0:00");
});

test("rate limit errors are recognised before generic email wording", () => {
  assert.equal(isRateLimitMessage("Email rate limit exceeded"), true);
  assert.equal(
    isRateLimitMessage(
      "For security purposes, you can only request this after 54 seconds.",
    ),
    true,
  );
  assert.equal(isRateLimitMessage("Too many requests"), true);
  assert.equal(isRateLimitMessage("Enter a valid email address"), false);
  assert.equal(
    retryAfterSeconds(
      "For security purposes, you can only request this after 54 seconds.",
    ),
    54,
  );
  assert.equal(retryAfterSeconds("Email rate limit exceeded"), null);
});

test("auth panel wires the cooldown and never claims a failed send", () => {
  const auth = readFileSync(
    join(process.cwd(), "components", "AuthPanel.tsx"),
    "utf8",
  );
  // Cooldown starts on first send and on each successful resend.
  assert.ok(
    (auth.match(/startResendCooldown\(\)/g) ?? []).length >= 3,
    "cooldown should start after signup, unconfirmed sign-in resend and manual resend",
  );
  // Button disabled with countdown text during cooldown.
  assert.match(auth, /disabled=\{busy \|\| resendCooldown > 0\}/);
  assert.match(auth, /Send a new code in \$\{formatResendCooldown/);
  // Resend handler guards against taps during cooldown.
  assert.match(auth, /if \(busy \|\| resendCooldown > 0\) return;/);
  // Rate limit wording is checked before the generic email branch.
  assert.ok(
    auth.indexOf("isRateLimitMessage") < auth.indexOf('m.includes("email")'),
  );
  // Existing-account signup must not strand the user on the code
  // screen with no email coming.
  assert.match(auth, /identities/);
});
