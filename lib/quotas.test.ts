import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkModelQuota, checkVoiceQuota } from "./quotas";
import { feedbackStarterMessage } from "./feedback";

function fakeSupabase(rpcResult: unknown): SupabaseClient {
  return {
    rpc: async () => rpcResult,
    from: () => {
      throw new Error("legacy path should not run");
    },
  } as unknown as SupabaseClient;
}

test("quota rpc denial is honoured", async () => {
  const supabase = fakeSupabase({
    data: [{ allowed: false, reason: "daily_limit" }],
    error: null,
  });
  const decision = await checkModelQuota(supabase, "user-1");
  assert.equal(decision.allowed, false);
});

test("quota rpc error fails closed, never open", async () => {
  const supabase = fakeSupabase({
    data: null,
    error: { message: "connection reset" },
  });
  assert.equal((await checkModelQuota(supabase, "user-1")).allowed, false);
  assert.equal(
    (await checkVoiceQuota(supabase, "user-1", "listens")).allowed,
    false,
  );
});

test("feedback starter never carries an em dash from the title", () => {
  const starter = feedbackStarterMessage("NPGS 2027-28 — Fully Funded");
  assert.equal(starter.includes("—"), false);
  assert.match(starter, /NPGS 2027-28 - Fully Funded/);
});
