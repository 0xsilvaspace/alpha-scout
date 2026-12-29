import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_FEED_URL, resolveFeedUrl } from "./feed";

// Regression, 2026-12-29: the preview deployment showed production
// data (728 deals from main) under the branch's new UI, because the
// feed URL was hard-coded to main for every deployment. Preview must
// read its own commit's feed, or the bundled snapshot, never main.

test("production reads the main-branch live feed", () => {
  assert.equal(resolveFeedUrl({ vercelEnv: "production" }), LIVE_FEED_URL);
  assert.equal(
    resolveFeedUrl({
      vercelEnv: "production",
      commitSha: "abc123",
      hostname: "alphascout.silvaspace.me",
    }),
    LIVE_FEED_URL,
  );
});

test("preview reads the previewed commit's feed, never main", () => {
  const url = resolveFeedUrl({ vercelEnv: "preview", commitSha: "abc123" });
  assert.equal(
    url,
    "https://raw.githubusercontent.com/0xsilvaspace/alpha-scout/abc123/deals.json",
  );
  assert.notEqual(url, LIVE_FEED_URL);
});

test("preview without a known commit keeps the bundled snapshot", () => {
  assert.equal(resolveFeedUrl({ vercelEnv: "preview" }), null);
  assert.equal(
    resolveFeedUrl({
      vercelEnv: "preview",
      hostname: "alpha-scout-vercel-git-alpha-scout-pre-share-fixes-silvaspace.vercel.app",
    }),
    null,
  );
});

test("development keeps the bundled snapshot", () => {
  assert.equal(resolveFeedUrl({ vercelEnv: "development" }), null);
  assert.equal(
    resolveFeedUrl({ vercelEnv: "development", hostname: "localhost" }),
    null,
  );
});

test("unknown environment falls back to hostname", () => {
  // Production hosts keep the live feed even if system env vars are
  // not exposed to the deployment.
  assert.equal(
    resolveFeedUrl({ hostname: "alphascout.silvaspace.me" }),
    LIVE_FEED_URL,
  );
  assert.equal(
    resolveFeedUrl({ hostname: "alpha-scout-vercel.vercel.app" }),
    LIVE_FEED_URL,
  );
  // Preview deployment URLs and localhost keep the bundled snapshot.
  assert.equal(
    resolveFeedUrl({
      hostname:
        "alpha-scout-vercel-git-alpha-scout-pre-share-fixes-silvaspace.vercel.app",
    }),
    null,
  );
  assert.equal(
    resolveFeedUrl({ hostname: "alpha-scout-vercel-bgmpt4qcz-silvaspace.vercel.app" }),
    null,
  );
  assert.equal(resolveFeedUrl({ hostname: "localhost" }), null);
});

test("no signal at all keeps the historic live feed", () => {
  assert.equal(resolveFeedUrl(), LIVE_FEED_URL);
  assert.equal(resolveFeedUrl({}), LIVE_FEED_URL);
});
