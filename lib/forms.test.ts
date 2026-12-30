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
  // Sign in/up, signup code, forgot send, forgot code entry and
  // set new password. Code entry is its own form so Enter there
  // uses the code instead of sending a fresh email.
  assert.equal((auth.match(/<form/g) ?? []).length, 5);
  assert.equal((auth.match(/type="submit"/g) ?? []).length, 5);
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
  assert.match(auth, /resetPasswordForEmail\(normalizeEmail\(email\)/);
  assert.match(auth, /\/auth\/reset/);
  assert.match(auth, /If an account exists for that email/);
  assert.match(auth, /updateUser\(/);
  assert.match(auth, /passwordUpdateErrorMessage\(error\)/);
});

test("unconfirmed sign-in actually resends a verification code", () => {
  const auth = component("AuthPanel.tsx");
  // The not-confirmed branch must call resend before claiming a
  // code was sent, and resend must target this origin's callback
  // so preview sign-ups do not land on the production Site URL.
  assert.match(auth, /not confirmed[\s\S]*auth\.resend\(/);
  assert.equal((auth.match(/emailRedirectTo:/g) ?? []).length, 3);
});

test("every password field has a show/hide eye toggle", () => {
  const auth = component("AuthPanel.tsx");
  // Sign in, sign up, sign-up confirm, reset new, reset confirm
  // render through one shared field component: 4 usages, since
  // sign in and sign up share the main password field.
  assert.equal((auth.match(/<PasswordField/g) ?? []).length, 4);
  // Hidden by default, toggle switches the input type.
  assert.match(auth, /const \[visible, setVisible\] = useState\(false\)/);
  assert.match(auth, /type=\{visible \? "text" : "password"\}/);
  // Accessible label and state, icon changes with visibility.
  assert.match(auth, /aria-label=\{visible \? "Hide password" : "Show password"\}/);
  assert.match(auth, /aria-pressed=\{visible\}/);
  assert.match(auth, /<EyeOff/);
  assert.match(auth, /<Eye /);
  // The toggle must never submit the form.
  assert.match(auth, /type="button"\s*\n\s*onClick=\{\(\) => setVisible/);
  // No raw password input left outside the shared component.
  assert.equal((auth.match(/type="password"/g) ?? []).length, 0);
});
