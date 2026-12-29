import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closeFeedbackPanel,
  feedbackStarterMessage,
  initialFeedbackPanelState,
  openFeedbackPanel,
  parseFeedbackInput,
  resetFeedbackPanel,
} from "./feedback";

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

test("report for listing B after closing listing A shows B, not A", () => {
  // Kenneth, 29 Dec 2026: report on one listing, close with the X,
  // report on another listing, panel still showed the first listing.
  let panel = openFeedbackPanel(initialFeedbackPanelState, {
    category: "broken-link",
    dealId: 101,
    dealTitle: "Listing A",
  });
  assert.equal(panel.deal?.id, 101);
  assert.equal(panel.message, feedbackStarterMessage("Listing A"));

  panel = closeFeedbackPanel(panel);
  assert.equal(panel.deal, null);
  assert.equal(panel.message, "");

  panel = openFeedbackPanel(panel, {
    category: "broken-link",
    dealId: 202,
    dealTitle: "Listing B",
  });
  assert.equal(panel.category, "broken-link");
  assert.deepEqual(panel.deal, { id: 202, title: "Listing B" });
  assert.equal(panel.message, feedbackStarterMessage("Listing B"));
  assert.ok(!panel.message.includes("Listing A"));
});

test("generic open after closing a report carries no stale listing", () => {
  let panel = openFeedbackPanel(initialFeedbackPanelState, {
    category: "broken-link",
    dealId: 101,
    dealTitle: "Listing A",
  });
  // User adds their own words, then closes without sending.
  panel = { ...panel, message: panel.message + "The apply page 404s." };
  panel = closeFeedbackPanel(panel);
  panel = openFeedbackPanel(panel, null);
  assert.equal(panel.deal, null);
  assert.equal(panel.category, "missing");
  // Their draft survives, the generated starter naming A does not.
  assert.equal(panel.message, "The apply page 404s.");
});

test("reset after a successful send clears everything", () => {
  const panel = resetFeedbackPanel();
  assert.deepEqual(panel, initialFeedbackPanelState);
  const reopened = openFeedbackPanel(panel, null);
  assert.equal(reopened.deal, null);
  assert.equal(reopened.message, "");
  assert.equal(reopened.category, "missing");
});
