import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeEmail } from "./authInput";

test("email is normalised identically on every auth path", () => {
  assert.equal(normalizeEmail("  User@Example.COM "), "user@example.com");
  assert.equal(normalizeEmail("user@example.com"), "user@example.com");
});

test("password is sent exactly as typed on signup, signin and reset", () => {
  // Kenneth, 30 Dec 2026: reset said new password equals old,
  // then sign-in with what he believed was that password failed.
  // No path may transform the password differently from another.
  const auth = readFileSync(
    join(process.cwd(), "components", "AuthPanel.tsx"),
    "utf8",
  );
  assert.doesNotMatch(auth, /password\.trim\(\)/);
  assert.doesNotMatch(auth, /password\.toLowerCase\(\)/);
  assert.doesNotMatch(auth, /password\.normalize\(/);
  assert.doesNotMatch(auth, /confirmPassword\.trim\(\)/);
  // Confirm comparison is exact, same as the value sent.
  assert.match(auth, /password !== confirmPassword/);
  // Every auth call normalises email the same way.
  const calls = auth.match(/normalizeEmail\(email\)/g) ?? [];
  assert.ok(calls.length >= 7, `expected 7+ normalised calls, got ${calls.length}`);
});

test("mobile keyboards cannot rewrite email or visible password", () => {
  const auth = readFileSync(
    join(process.cwd(), "components", "AuthPanel.tsx"),
    "utf8",
  );
  // Eye toggle turns the field into text; without these, iOS
  // autocapitalise and autocorrect can change the first letter
  // or a word while the user edits a visible password.
  assert.match(auth, /autoCapitalize="none"/);
  assert.match(auth, /autoCorrect="off"/);
  assert.match(auth, /spellCheck=\{false\}/);
  assert.match(auth, /Tap the eye to check the password/);
});
