import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Enter-to-submit regression (Kenneth, 29 Dec 2026): the auth panel
 * was divs and type="button" buttons, so pressing Enter after the
 * email and password did nothing. There is no DOM test setup, so
 * this pins the form structure that makes Enter submit natively.
 */
function component(name: string): string {
  return readFileSync(join(process.cwd(), "components", name), "utf8");
}

test("auth panel sign-in, sign-up and code entry are real forms", () => {
  const auth = component("AuthPanel.tsx");
  assert.equal((auth.match(/<form/g) ?? []).length, 4);
  assert.equal((auth.match(/type="submit"/g) ?? []).length, 4);
  assert.match(auth, /onSubmit=\{\(e\) => \{\s*e\.preventDefault\(\);/);
  // Double-submit guard while a request is in flight.
  assert.match(auth, /if \(busy\) return;/);
});

test("feedback panel is a form and its message stays a textarea", () => {
  const feedback = component("FeedbackSection.tsx");
  assert.match(feedback, /<form/);
  assert.match(feedback, /type="submit"/);
  // Textarea keeps Enter for new lines.
  assert.match(feedback, /<textarea/);
});

test("search filters live and Enter only dismisses the keyboard", () => {
  const filterBar = component("FilterBar.tsx");
  assert.match(filterBar, /onChange=\{\(e\) => onSearchChange\(e\.target\.value\)\}/);
  assert.match(filterBar, /e\.key === "Enter"/);
});

test("forgot password uses Supabase reset flow without revealing accounts", () => {
  const auth = component("AuthPanel.tsx");
  assert.match(auth, /Forgot password\?/);
  assert.match(auth, /resetPasswordForEmail\(email/);
  assert.match(auth, /\/auth\/reset/);
  assert.match(auth, /If an account exists for that email/);
  assert.match(auth, /updateUser\(\{ password \}\)/);
});

test("unconfirmed sign-in actually resends a verification code", () => {
  const auth = component("AuthPanel.tsx");
  // The not-confirmed branch must call resend before claiming a
  // code was sent, and resend must target this origin's callback
  // so preview sign-ups do not land on the production Site URL.
  assert.match(auth, /not confirmed[\s\S]*auth\.resend\(/);
  assert.equal((auth.match(/emailRedirectTo:/g) ?? []).length, 3);
});
