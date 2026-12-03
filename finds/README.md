# Pipeline finds (shadow mode)

`new-finds.json` is written by the pipeline every night (pipeline/guardian.ts) and committed here while the pipeline runs in shadow mode.

- It lists the pipeline's live listings that are **not** in the live feed (`deals.json`), in the same shape as the feed, plus `pipelineId`, `isNew` (first seen in the last 36 hours), `firstSeen`, `foundBy` and `leadUrl`.
- New finds come first, then the closest deadline.
- `verification: "verified"` means the pipeline confirmed it on the organiser's page; `"pending"` means not yet.
- Muse checks this file before adding anything, so the two don't find the same listing twice. Check the official page before adding; assign your own site id.
- The site never reads this folder, and changes here don't trigger a Vercel build.
