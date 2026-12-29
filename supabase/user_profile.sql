-- My Profile matching (added 2026-12-29, pre-share sprint).
-- Run once in the Supabase dashboard SQL editor for project
-- "alpha-scout" (ref acypvrksprubtcekabzq). One row per user: the
-- optional questionnaire answers behind the For You ranking.
-- Until this is run, profiles are stored only in localStorage on
-- each device; the app code handles the missing table gracefully.
--
-- Who can do what:
--   * A signed-in user can read, save, update and delete only
--     their own row (owner-only RLS on every operation).
--   * Nobody else can read profile data through the public anon
--     key. Profiles are never shown publicly.

create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  profile jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

drop policy if exists "Users can view their own profile"
  on public.user_profiles;
create policy "Users can view their own profile"
  on public.user_profiles for select
  using (auth.uid() = user_id);

drop policy if exists "Users can save their own profile"
  on public.user_profiles;
create policy "Users can save their own profile"
  on public.user_profiles for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own profile"
  on public.user_profiles;
create policy "Users can update their own profile"
  on public.user_profiles for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own profile"
  on public.user_profiles;
create policy "Users can delete their own profile"
  on public.user_profiles for delete
  using (auth.uid() = user_id);
