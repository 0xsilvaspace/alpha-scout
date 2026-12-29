import { test } from "node:test";
import assert from "node:assert/strict";
import { jobKindFor } from "./classify";
import type { Deal } from "./deals";

function deal(title: string, sourceUrl: string): Deal {
  return {
    id: 1,
    title,
    track: "jobs",
    estimatedValue: "",
    valueUsd: null,
    eligibility: "",
    costType: "truly-free",
    expiresOn: null,
    sourceUrl,
    requirements: "",
    actionSteps: "",
    verification: "verified",
    riskNote: "",
    status: "active",
  };
}

test("platform brands are AI training, however senior the title", () => {
  assert.equal(
    jobKindFor(
      deal(
        "Mercor, Software and Firmware Engineering Experts, $100-$120/hr Remote",
        "https://work.mercor.com/jobs/list_x/software",
      ),
    ),
    "ai-training",
  );
  assert.equal(
    jobKindFor(
      deal(
        "micro1, Principal Engineer / Professor, Technical Expert, Remote",
        "https://jobs.micro1.ai/post/x",
      ),
    ),
    "ai-training",
  );
  assert.equal(
    jobKindFor(
      deal(
        "Turing, Senior Software Engineer, Python, Remote",
        "https://work.turing.com/r/x",
      ),
    ),
    "ai-training",
  );
});

test("annotation wording is AI training even without a known brand", () => {
  assert.equal(
    jobKindFor(
      deal(
        "Generalist AI Trainer, Remote, Nigeria",
        "https://example.com/jobs/1",
      ),
    ),
    "ai-training",
  );
});

test("direct employer roles stay direct", () => {
  assert.equal(
    jobKindFor(
      deal(
        "Canonical, Graduate Software Engineer, Open Source and Linux (Globally Remote)",
        "https://job-boards.greenhouse.io/canonical/jobs/8379825",
      ),
    ),
    "direct",
  );
  assert.equal(
    jobKindFor(
      deal(
        "Director of Research and AI, Community Health Impact Coalition (CHIC) (Remote)",
        "https://joinchic.org/jobs/director-of-research-and-ai/",
      ),
    ),
    "direct",
  );
});

test("marketplace tutor gigs are flagged, not direct employer roles", async () => {
  const { isMarketplaceJob } = await import("./classify");
  assert.equal(
    isMarketplaceJob(
      deal("Superprof Nigeria Tutor, Physics and Maths, Set Own Rate $20/hr", "http://www.superprof.ng/tutor/"),
    ),
    true,
  );
  assert.equal(
    isMarketplaceJob(
      deal("Canonical, Graduate Software Engineer (Globally Remote)", "https://job-boards.greenhouse.io/canonical/jobs/1"),
    ),
    false,
  );
});
