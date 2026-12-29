import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFeedbackInput } from "./feedback";

test("accepts a normal feedback submission", () => {
  const parsed = parseFeedbackInput({
    category: "missing",
    message: "There are no nursing scholarships for Nigerians here.",
    contactEmail: "reader@example.com",
    pagePath: "/",
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.honeypot, false);
    assert.equal(parsed.value.category, "missing");
    assert.equal(parsed.value.contactEmail, "reader@example.com");
  }
});

test("rejects unknown categories and short messages", () => {
  assert.equal(
    parseFeedbackInput({ category: "spam", message: "hello there friend" }).ok,
    false,
  );
  assert.equal(
    parseFeedbackInput({ category: "fix", message: "bad" }).ok,
    false,
  );
});

test("broken link reports can be short and carry the listing", () => {
  const parsed = parseFeedbackInput({
    category: "broken-link",
    message: "Link is dead",
    dealId: 545,
    dealTitle: "Appen / CrowdGen",
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.value.dealId, 545);
});

test("rejects a malformed contact email", () => {
  assert.equal(
    parseFeedbackInput({
      category: "add",
      message: "Please add the new fellowship that opened today.",
      contactEmail: "not-an-email",
    }).ok,
    false,
  );
});

test("honeypot submissions are flagged, not stored", () => {
  const parsed = parseFeedbackInput({
    category: "other",
    message: "Buy followers cheap, best prices guaranteed today.",
    website: "https://spam.example",
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.honeypot, true);
});
