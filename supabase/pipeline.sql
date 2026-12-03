-- Alpha Scout autonomous pipeline (added 2026-11-30).
-- Applied to project "alpha-scout" (ref acypvrksprubtcekabzq) on
-- 2026-11-30 as migration alpha_scout_pipeline. Safe to re-run.
--
-- These tables are written only by the pipeline in GitHub Actions,
-- using the service role key (which bypasses row level security).
-- RLS is ON with no policies, so the public anon key used by the
-- website cannot read or write any of them.

-- 1. Sources: every place the Harvester reads from.
create table if not exists public.sources (
  id bigserial primary key,
  name text not null,
  url text not null unique,
  -- How to read it: rss = RSS/Atom feed, html = a page listing open
  -- calls, devpost = Devpost's public hackathon JSON.
  kind text not null check (kind in ('rss', 'html', 'devpost')),
  -- official = the funder's own site; lead = a blog/aggregator whose
  -- posts point to the real funder (used for discovery only).
  role text not null default 'lead' check (role in ('official', 'lead')),
  -- candidate = on trial; active = trusted; paused = failing, retried
  -- weekly; retired = dropped.
  status text not null default 'candidate'
    check (status in ('candidate', 'active', 'paused', 'retired')),
  track_hint text,
  etag text,
  last_modified text,
  content_hash text,
  last_checked_at timestamptz,
  last_success_at timestamptz,
  successful_runs integer not null default 0,
  consecutive_failures integer not null default 0,
  -- Candidate runs that worked but found nothing; 5 retire a candidate.
  empty_runs integer not null default 0,
  last_error text,
  items_seen integer not null default 0,
  opportunities_found integer not null default 0,
  added_by text not null default 'seed',
  notes text,
  created_at timestamptz not null default now()
);

-- 2. Opportunities: the listings. The site's deals.json is exported
-- from here by the Guardian.
create sequence if not exists public.opportunity_id_seq start 5000;

create table if not exists public.opportunities (
  id bigint primary key default nextval('public.opportunity_id_seq'),
  title text not null,
  track text not null,
  estimated_value text not null default '',
  value_usd numeric,
  eligibility text not null default '',
  cost_type text not null default 'truly-free'
    check (cost_type in ('truly-free', 'free-tier', 'free-trial-card')),
  expires_on date,
  source_url text not null,
  requirements text not null default '',
  action_steps text not null default '',
  verification text not null default 'pending'
    check (verification in ('verified', 'pending')),
  risk_note text not null default '',
  -- active = published; quarantined = held back (low confidence);
  -- removed = taken out of the feed on purpose (expired, dead link,
  -- closed). Not related to the site's Archive tab (users' saved deals).
  status text not null default 'active'
    check (status in ('active', 'quarantined', 'removed')),
  status_reason text,
  status_changed_at timestamptz not null default now(),
  -- Pinned listings are never dropped by the Guardian except on expiry.
  pinned boolean not null default false,
  fingerprint text not null,
  origin text not null default 'pipeline' check (origin in ('muse', 'pipeline')),
  source_id bigint references public.sources(id) on delete set null,
  lead_url text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_verified_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists opportunities_fingerprint_idx on public.opportunities (fingerprint);
create index if not exists opportunities_status_idx on public.opportunities (status);
create index if not exists opportunities_source_id_idx on public.opportunities (source_id);

-- 3. Banned ids: never published, never re-added.
create table if not exists public.banned_ids (
  id bigint primary key,
  note text,
  created_at timestamptz not null default now()
);

insert into public.banned_ids (id, note) values
  (908, 'banned by Kenneth (carried over from Muse rules)'),
  (824, 'banned by Kenneth (carried over from Muse rules)'),
  (825, 'banned by Kenneth (carried over from Muse rules)'),
  (516, 'banned by Kenneth (carried over from Muse rules)'),
  (725, 'banned by Kenneth (carried over from Muse rules)'),
  (729, 'banned by Kenneth (carried over from Muse rules)'),
  (1053, 'Doppler Finance, excluded from the feed')
on conflict (id) do nothing;

-- 4. Source items: every post/page the Harvester has seen, with a
-- content hash, so unchanged items are never sent to the AI twice.
create table if not exists public.source_items (
  id bigserial primary key,
  source_id bigint not null references public.sources(id) on delete cascade,
  item_key text not null,
  content_hash text not null,
  title text,
  outcome text check (outcome in ('opportunity', 'duplicate', 'irrelevant', 'rejected', 'error', 'skipped')),
  outcome_reason text,
  opportunity_id bigint references public.opportunities(id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (source_id, item_key)
);

create index if not exists source_items_opportunity_id_idx on public.source_items (opportunity_id);

-- 5. Pipeline runs: one row per stage per run, for the daily report.
create table if not exists public.pipeline_runs (
  id bigserial primary key,
  stage text not null,
  mode text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  stats jsonb not null default '{}'::jsonb,
  notes text
);

alter table public.sources enable row level security;
alter table public.opportunities enable row level security;
alter table public.banned_ids enable row level security;
alter table public.source_items enable row level security;
alter table public.pipeline_runs enable row level security;

-- 6. Verifier / Re-checker columns (added 2026-11-30, migration
-- pipeline_verifier_columns).
alter table public.opportunities
  add column if not exists last_checked_at timestamptz,
  add column if not exists next_check_at timestamptz,
  add column if not exists page_hash text,
  add column if not exists dead_checks integer not null default 0,
  add column if not exists check_note text;
create index if not exists opportunities_next_check_idx on public.opportunities (next_check_at);

-- 7. Watched pages and discovery-only sources (added 2026-12-01,
-- migration sources_watch_and_cite_rules).
alter table public.sources add column if not exists cite_allowed boolean not null default true;
alter table public.sources drop constraint if exists sources_kind_check;
alter table public.sources add constraint sources_kind_check check (kind in ('rss', 'html', 'devpost', 'watch'));

-- 8. Pins with locked values, "archived" renamed "removed", Scout source
-- (added 2026-12-01, migration pins_removed_status_scout).
alter table public.opportunities drop constraint if exists opportunities_status_check;
update public.opportunities set status = 'removed' where status = 'archived';
alter table public.opportunities add constraint opportunities_status_check check (status in ('active', 'quarantined', 'removed'));
alter table public.opportunities add column if not exists pinned_value_usd numeric;
alter table public.sources drop constraint if exists sources_kind_check;
alter table public.sources add constraint sources_kind_check check (kind in ('rss', 'html', 'devpost', 'watch', 'search'));
insert into public.sources (name, url, kind, role, status, added_by, notes)
values ('Web search (Scout)', 'scout://google-search', 'search', 'lead', 'active', 'seed',
        'Daily Google Search via Gemini grounding; every result page is fetched and checked like any other source.')
on conflict (url) do nothing;

-- 9. Grants.gov adapter (added 2026-12-02, migration sources_grantsgov).
alter table public.sources drop constraint if exists sources_kind_check;
alter table public.sources add constraint sources_kind_check check (kind in ('rss', 'html', 'devpost', 'watch', 'search', 'grantsgov'));

-- 10. EU Funding & Tenders adapter (added 2026-12-02, migration sources_eufunding).
alter table public.sources drop constraint if exists sources_kind_check;
alter table public.sources add constraint sources_kind_check check (kind in ('rss', 'html', 'devpost', 'watch', 'search', 'grantsgov', 'eufunding'));

-- 11. Internship placement and industry (2026-12-03) ---------------------
-- Where the work happens ("nigeria" incl. NYSC/SIWES and remote for a
-- Nigerian employer) and the industry, for the Internships sub-sections.
alter table opportunities
  add column if not exists placement text check (placement in ('nigeria','international')),
  add column if not exists industry text check (industry in ('oil-gas','engineering','ai-tech','banking-finance','other'));

-- 12. Posting date, for the 30-day rule on job-board internships (2026-12-03)
alter table opportunities add column if not exists posted_on date;
