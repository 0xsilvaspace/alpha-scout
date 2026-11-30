-- Personal dashboard interests (added 2026-11-30).
-- Run once in the Supabase dashboard SQL editor for project
-- "alpha-scout" (ref acypvrksprubtcekabzq). One row per user: the
-- display tracks they chose in onboarding / "Edit my choices".
-- Until this is run, interests are stored only in localStorage on
-- each device; the app code handles the missing table gracefully.
-- RLS: a signed-in user can only read and write their own row.

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  interests text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;

create policy "Users can view their own preferences"
  on public.user_preferences for select
  using (auth.uid() = user_id);

create policy "Users can save their own preferences"
  on public.user_preferences for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own preferences"
  on public.user_preferences for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
