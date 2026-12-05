# Alpha Scout pipeline

The code that keeps the listings fresh with nobody involved. It replaces the Muse sync.

```
GitHub Actions, daily 00:17 WAT
  └─ Harvester  reads sources → skips anything unchanged → rules drop obvious misses
  │              → AI (Gemini Flash-Lite) reads only new posts → code accepts / holds back / rejects
  │              → duplicates merged → source health updated
  └─ Scout      4 rotating Tavily searches → result links only → each page
  │              fetched and checked exactly like a source page
  └─ Verifier   opens each due listing's page → dead twice = removed; unchanged = no AI
  │              → AI reads new/changed pages → verified / removed (closed, fee, not for Nigerians)
  │              / moved to the funder's link / left as it is
  └─ Guardian   builds the feed from Supabase → compares with the live deals.json
                 → holds mass deletions, keeps pins, drops expired → writes deals.json
                 → daily report (GitHub run summary, Telegram if set up)
```

The site doesn't change. It still reads `deals.json` from GitHub raw.

## What it costs to run

- **GitHub Actions:** free on a public repo. A run takes a few minutes.
- **Gemini:** capped at `PIPELINE_MAX_AI_CALLS` (default 120) for the Harvester and `VERIFY_MAX_AI_CALLS` (default 60, 3 pages per call) for the Verifier. Unchanged sources cost **zero** calls, because they return a 304 response or the same page hash, and posts already seen are skipped by content hash. Devpost is mapped by code with no AI. A normal day should use a few dozen calls.
- **Supabase:** a few thousand rows, well inside the free tier.

## One-time setup

1. **Supabase → SQL editor:** run `supabase/pipeline.sql`.
2. **GitHub → repo Settings → Secrets and variables → Actions → Secrets:**
   - `SUPABASE_URL`: optional; it defaults to the alpha-scout project
   - `SUPABASE_SERVICE_ROLE_KEY`: Supabase → Project Settings → API → `service_role`. Put it only here, never in Vercel or the site.
   - `GEMINI_PIPELINE_KEY`: a Gemini key for the pipeline. If you use your existing key, the pipeline and Ask Scout share one daily quota.
   - Optional `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, for the daily report.
3. **Same page → Variables:** `PIPELINE_MODE` = `shadow`.
4. **Seed the database once:** Actions → *Alpha Scout seed* → Run workflow. Or locally: `npm run pipeline:seed` with the three secrets in your environment.
5. **Actions → *Alpha Scout pipeline* → Run workflow**, to check the first run without waiting for midnight.

## Shadow mode, then switch over

In `shadow` mode the pipeline does everything except publish. It writes `pipeline-output/deals.json` as a run artifact, the report compares it with Muse's live feed, and the site stays on Muse.

When a few days of reports look right:

1. Stop Muse's sync.
2. Run the seed again, to pick up Muse's last feed.
3. Set `PIPELINE_MODE` = `live`.

From then on the pipeline commits `deals.json` itself. `vercel.json` has an `ignoreCommand`, so these feed-only commits don't trigger a Vercel rebuild; the site reads the feed at runtime anyway.

## Day to day: nothing

Here is what handles itself:

- **Expired listings** drop off automatically.
- **Broken sources:** after 3 failures in a row a source is paused and retried on Mondays. A trial source that fails 3 times, or finds nothing in 5 changed runs, is retired.
- **New sources:** a trial (`candidate`) source becomes `active` after 3 good runs that found something.
- **A bad run can't empty the site.** More than 5 (or 3%) unexplained removals are held. A feed that would shrink below 70% isn't published at all, and the run fails, which makes GitHub email you.
- **Listings with unclear eligibility** are saved as `quarantined` and stay off the site.

## Words: "removed" is not the site's Archive

The pipeline's `removed` status only means a listing is taken out of the feed. It has nothing to do with the site's **Archive** tab, which shows a user's own saved deals (with their Google Calendar links). The pipeline never writes saved deals and never adds anything to the Archive tab.

## Optional controls (all in Supabase, table editor)

- **Pin a listing:** `opportunities.pinned = true`. Pinned listings are never removed except on expiry. To lock the value shown on the site, set `pinned_value_usd`; the Guardian always publishes that value (Muse's value guard, 31 listings).
- **Ban a listing forever:** add its id to `banned_ids`.
- **Add a source:** insert into `sources` with `kind` (`rss` / `html` / `devpost`), `role` (`official` for the funder's own site, `lead` for blogs) and `status = candidate`.
- **Remove a listing on purpose:** set `status = removed` and give a `status_reason`.

## Tests

`npm run pipeline:test` runs unit tests and a full end-to-end run (seed → harvest → guardian → harvest again) against fixtures, with no network and no real database. The workflow runs this before every real run.

## Verifier and Re-checker

Every live or held-back listing has a `next_check_at`. Each run checks up to `VERIFY_MAX_CHECKS` (default 150) due listings, most urgent first:

1. New pipeline listings.
2. Listings closing within 7 days.
3. Held-back listings.
4. Pending listings.
5. Verified listings.

How each check ends:

- **Verified:** the funder's own page says it's open, Nigerians are eligible and there's no fee. The listing becomes `verified`, the deadline is filled in, and the "Found via…" note is removed. Held-back listings go live.
- **Removed:** the page says it's closed, asks for a fee, or (on the official page) excludes Nigerians. A 404/410 or a missing domain also removes it, but only on two checks in a row.
- **Moved:** a blog page that links to the funder. The listing switches to the funder's link and is checked again the next night.
- **Left alone:** anything unclear, including 403s, timeouts, robots.txt blocks and JavaScript-only pages. These are retried later, never removed.

**Blocked pages get a second try.** When a page returns 403/429/503 or shows no text without JavaScript, the Verifier tries doors the site publishes for automated readers, respecting robots.txt:

- **The site's RSS/Atom feed.** If the listing is a post in the feed with its full text, the Verifier reads that instead of the page.
- **The site's sitemap.** If the URL is listed there, the page still exists: no dead-link strike, rechecked in a week.

There are no proxies and no disguised requests. Pages blocked by robots.txt are never read another way.

**"Couldn't confirm" badge.** A listing that has been live 30+ days, has been checked, and has never been confirmed is published with `unconfirmed: true`. The site then shows an amber "Couldn't confirm" badge instead of "Not yet vetted".

The schedule is daily when closing within 7 days, every 3 days while pending, and weekly once verified. A page whose text hasn't changed costs no AI call.

Pinned listings are checked but never removed. A run removes at most 8% of live listings (minimum 10); the rest wait for the next run.

`check_note` on each listing says what the last check found.

## Scout (broad web search)

Fixed sources only find what they publish. Each night the Scout asks Tavily, a search API with a free tier (about 1,000 credits a month, no card; key in the `TAVILY_API_KEY` secret), 4 of the 12 questions in `scout-queries.json`, rotating daily. One example: "grants for African startups and entrepreneurs with applications open now". Edit that file to change what it looks for.

The search answer itself is never turned into listings. Only its result links are used:

1. Social sites (LinkedIn, X, Facebook…) are skipped, along with pages already listed or already read with the same content.
2. Each remaining page is fetched politely, respecting robots.txt.
3. The page goes through the same Extractor and rules as any source: open now, free, quoted evidence that Nigerians can apply, and an official link taken only from the page.

Limits: at most 6 pages per search and 5 listings per page. Up to `SCOUT_MAX_AI_CALLS` (default 30) a night, about 4 searches plus page reads. New finds start `pending` and go through the Verifier like everything else.

If Tavily is unavailable (no key, monthly limit reached, service down), the Scout skips, the run carries on with the fixed sources, and the daily report flags it. Gemini's Google Search grounding isn't used: its terms don't allow storing grounded results, and a feed pipeline stores links.

Social-only posts (X, Instagram) can't be read without logging in, so the Scout covers the open web, not social feeds.

## Internships: placement, industry and the 30-day rule

- Every internship carries `placement` ("nigeria" or "international": where the work happens; NYSC, SIWES and remote work for a Nigerian employer count as Nigeria) and `industry` ("oil-gas", "engineering", "ai-tech", "banking-finance", "other"). The site's Internships sub-sections use them.
- `postedOn` is the date the posting was published, when shown.
- **30-day rule (agreed 2026-12-03):** a job-board internship with no stated deadline drops off 30 days after it was posted, unless it was re-confirmed in the last 30 days (confirmed on its page, or posted again with a newer date). With no posting date, the date it was first seen counts. Old postings are not added in the first place, and the Verifier drops the rest each night ("job-board internship… (30-day rule)").

## Remote and Nigerian jobs beyond AI annotation

Four We Work Remotely category feeds (customer support, design, sales and
marketing, all other roles) are candidate sources. Each post carries a
region; posts limited to places that exclude Nigeria ("USA Only", "UK
Only") are skipped before any AI. We Work Remotely is a board, so it is
only a lead: a listing is published from the employer's own careers or
application page, never from the board. The Scout also rotates queries for
remote support, data, content, design, operations and sales roles, and for
graduate trainee and entry-level roles at Nigerian employers.

## Grants (5 Dec 2026)

Grant sources: 27 grant sources feed the pipeline (Grants.gov and EU Funding & Tenders connectors, funder pages such as Wellcome, IDRC, AECF, TWAS, Gates Grand Challenges, IKI, SMEDAN, Pollination Project, Africa's Business Heroes, and lead sites such as Terra Viva, UNIMA, Global South Opportunities, VC4A), plus GSMA Innovation Fund, Cambridge-Africa, ADEA and an Opportunities for Africans grants feed added on 5 Dec. fundsforNGOs answers HTTP 403 to automated readers every night, so it is retired rather than worked around; the Scout's grant searches still surface its posts as leads.

Three Verifier steps exist for grants (and other funding listings):
- **Funder-page search.** A listing whose only link is a blog, aggregator or social post gets a web search (up to 12 a night, Tavily credits) for the funder's own page. A result replaces the link only if the AI reading confirms it is the official page for the same opportunity; the old link is kept as `lead_url`.
- **Who can apply.** When the funder's page is open but silent on eligibility, the Verifier reads the funder's own eligibility / guidelines / FAQ page too (up to 15 a night). Pages that never say are flagged `eligibility-not-stated` in the report for Kenneth's call; they are not removed.
- **EU portal topics** (`.../topic-details/<ID>`) are read through the portal's search API (deadline, budget, conditions), since the topic pages need JavaScript.

`finds/new-finds.json` marks each find `readyToAdd` (verified on the funder's page, funder link, who-can-apply settled, card fields filled) and lists ready ones first; the rest carry `notReadyBecause`.

## Deadline calendar (official programme pages)

Most scholarships, fellowships and programmes come round every year on the organiser's own page. `pipeline/calendar.ts` (step "Calendar", after the Harvester) remembers each one:

- Every listing with a deadline on an organiser's page (live feed or pipeline; not aggregators, job boards, social links or forms) is on the calendar (`calendar` table). While its cycle is open it is **waiting**; when the deadline passes it becomes **watching**: an expiring listing turns into a watch for its next cycle.
- A watching page is first checked 150 days before its expected next deadline (last deadline + 1 year), then weekly, then every 2 days in the last 45 days, until 30 days after. Closest expected deadline first; at most 60 pages and 15 AI calls a night (4 pages per call). Unchanged pages cost no AI.
- A listing on the page with a later deadline than the last cycle is the next cycle: saved like any other find (deduped; a closed listing's new cycle is a new listing, not a duplicate) and checked by the Verifier.
- A cycle that never appears counts as a miss and the entry rolls on a year; two misses in a row retire it.
- Seeded on 2026-12-03 from the live feed and from listings in the feed's history since 16 Nov 2026.

### Starter list (5 Dec 2026)

Thirteen annual programmes were added by hand (`added_by = manual`), each
with its last cycle's deadline as read on the organiser's own page and a
first check set a few weeks before the next window usually opens: TEF
Entrepreneurship Programme, Türkiye Scholarships, PTDF Overseas Scholarship,
WBG Pioneers, World Bank Legal Internship, AfDB Internship, Schwarzman,
MEXT (Embassy of Japan in Nigeria), Rhodes West Africa, Knight-Hennessy,
Fulbright Foreign Student Program (Nigeria; date flagged as unconfirmed),
Chevening (Nigeria) and World Bank YPP. A new round found on these pages is
saved as a new listing, never merged into the closed one.

## Shared new-finds file

Each night (shadow mode) the pipeline commits `finds/new-finds.json`: its live listings that are not in the live feed, in feed format plus `pipelineId`, `isNew`, `firstSeen`, `foundBy` and `leadUrl`. Muse checks it before adding anything. It is never `deals.json`; the site never reads it, and changes to `finds/` don't trigger a Vercel build.

## Tips inbox

Open an issue in the repo (the GitHub app works) whose title starts with **Tip**, and paste the link and/or the post's text. Each night the pipeline reads tips from the repo's owner, members and collaborators only:

- links to any page except social sites are fetched and checked with every rule;
- a social link (LinkedIn, X, Facebook, WhatsApp...) is never opened: the tip's text is used to search the web for the organiser's page instead;
- the pipeline comments on the issue with what it added, already had, or turned down (and why), then closes it. A tip it couldn't read stays open and is tried again (3 nights).

## Category contract (approved 5 Dec 2026)

- **Scholarships** cover Nigeria and International (two sub-sections): `placement` is `"nigeria"` for study at a Nigerian institution, otherwise `"international"`. The international-only rule no longer stands.
- **Internships** are placements with a start and end (internships, SIWES, NYSC): `placement` `"nigeria"` / `"international"`.
- **Jobs** are paid roles, remote or Nigeria-based, including structured graduate trainee programmes: `placement` `"nigeria"` (on site in Nigeria) or `"remote"`, plus `industry`. The 30-day rule applies to job-board jobs too.
- **Fellowships** have their own raw track, `fellowships` (since 5 Dec 2026): mid-career and professional fellowships, research and visiting fellowships, and residencies that are not degree study. Degree-study fellowships stay `scholarships`; paid work fellowships stay `jobs` or `internships`. Muse's retags arrive through the nightly import and are kept as they are; the category check never moves a `fellowships` listing back.
