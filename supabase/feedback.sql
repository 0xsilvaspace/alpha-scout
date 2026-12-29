-- User feedback (added 2026-12-29, pre-share fix sprint).
-- Run once in the Supabase dashboard SQL editor for project
-- "alpha-scout" (ref acypvrksprubtcekabzq) BEFORE deploying the
-- feedback section. Until this is run, /api/feedback returns 503
-- and the form tells users feedback is not open yet; nothing is
-- silently dropped or faked.
--
-- Who can do what:
--   * Anyone (signed in or not) can INSERT through the API route,
--     which validates, rate limits and attaches the signed-in
--     user id when there is one.
--   * Nobody can SELECT through the public anon key. Kenneth reads
--     feedback in the Supabase dashboard (Table editor, feedback)
--     or with the service role key, never from the browser.

create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  category text not null check (
    category in ('missing', 'fix', 'add', 'remove', 'broken-link', 'other')
  ),
  message text not null check (char_length(message) between 3 and 2000),
  contact_email text check (
    contact_email is null or char_length(contact_email) <= 254
  ),
  user_id uuid references auth.users(id) on delete set null,
  deal_id bigint,
  deal_title text check (deal_title is null or char_length(deal_title) <= 300),
  page_path text check (page_path is null or char_length(page_path) <= 300),
  ip_hash text,
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  status text not null default 'new' check (
    status in ('new', 'read', 'done', 'spam')
  )
);

create index if not exists feedback_created_at_idx
  on public.feedback (created_at desc);
create index if not exists feedback_status_idx
  on public.feedback (status, created_at desc);

alter table public.feedback enable row level security;

-- Insert only. No select, update or delete policy for anon or
-- authenticated roles, so feedback is write-only from the site.
drop policy if exists "Anyone can send feedback" on public.feedback;
create policy "Anyone can send feedback"
  on public.feedback for insert
  to anon, authenticated
  with check (
    -- A signed-in sender can only attach their own user id.
    (user_id is null or user_id = auth.uid())
  );
