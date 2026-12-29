-- Security lockdown (Claude review M2 and M3, 29 Dec 2026).
-- Run ONCE in the Supabase dashboard SQL editor for project
-- "alpha-scout" (ref acypvrksprubtcekabzq).
--
-- ORDER: deploy the branch code first, then run this file.
-- The new code calls these functions and falls back to the old
-- direct writes while they do not exist, so feedback and Ask
-- Scout keep working before this runs. Running this file first
-- would break the old code, which inserts directly.
--
-- What it does, without putting the service role key in Vercel:
--   * Feedback: the public key can no longer insert into the
--     feedback table directly, skipping the API route's rate
--     limit and honeypot. It can only call submit_feedback(),
--     which validates, forces user_id from the session, and
--     rate limits in the database.
--   * Ask Scout quotas: users can no longer insert or update
--     their own usage rows, so nobody can reset their own
--     count. consume_model_question() and consume_voice_use()
--     increment by one and enforce the limits atomically.

-- ---------- Feedback ----------

create or replace function public.submit_feedback(
  p_category text,
  p_message text,
  p_contact_email text,
  p_deal_id bigint,
  p_deal_title text,
  p_page_path text,
  p_ip_hash text,
  p_user_agent text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer;
  anon_recent_count integer;
begin
  if p_category not in ('missing','fix','add','remove','broken-link','other') then
    raise exception 'invalid_category';
  end if;
  if char_length(coalesce(p_message,'')) not between 3 and 2000 then
    raise exception 'invalid_message';
  end if;
  select count(*) into recent_count
  from public.feedback
  where created_at > now() - interval '10 minutes'
    and (
      (auth.uid() is not null and user_id = auth.uid())
      or (p_ip_hash is not null and ip_hash = p_ip_hash)
    );
  if recent_count >= 5 then
    raise exception 'rate_limited';
  end if;
  -- The caller supplies p_ip_hash, so a direct caller can send a
  -- fresh fake hash, or none, each time and skip the per-sender
  -- limit above. A total cap across all anonymous senders
  -- bounds that bypass. 60 anonymous submissions per 10 minutes
  -- is far above genuine feedback volume for this site, even
  -- during a share burst, and stops a flood cold.
  if auth.uid() is null then
    select count(*) into anon_recent_count
    from public.feedback
    where created_at > now() - interval '10 minutes'
      and user_id is null;
    if anon_recent_count >= 60 then
      raise exception 'rate_limited';
    end if;
  end if;
  insert into public.feedback (
    category, message, contact_email, user_id, deal_id,
    deal_title, page_path, ip_hash, user_agent
  ) values (
    p_category,
    p_message,
    left(p_contact_email, 254),
    auth.uid(),
    p_deal_id,
    left(p_deal_title, 300),
    left(p_page_path, 300),
    p_ip_hash,
    left(p_user_agent, 300)
  );
end;
$$;

revoke all on function public.submit_feedback(text,text,text,bigint,text,text,text,text) from public;
grant execute on function public.submit_feedback(text,text,text,bigint,text,text,text,text) to anon, authenticated;

-- Close the direct-insert bypass.
drop policy if exists "Anyone can send feedback" on public.feedback;

-- ---------- Ask Scout quotas ----------

create or replace function public.consume_model_question(
  p_limit integer,
  p_min_seconds integer
) returns table (allowed boolean, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Africa/Lagos')::date;
  row public.ask_scout_usage%rowtype;
begin
  if auth.uid() is null then
    return query select false, 'not_signed_in';
    return;
  end if;
  insert into public.ask_scout_usage (user_id, usage_date)
  values (auth.uid(), today)
  on conflict (user_id, usage_date) do nothing;
  select * into row from public.ask_scout_usage
  where user_id = auth.uid() and usage_date = today
  for update;
  if row.last_question_at is not null
     and row.last_question_at > now() - make_interval(secs => p_min_seconds) then
    return query select false, 'too_soon';
    return;
  end if;
  if row.questions >= p_limit then
    return query select false, 'daily_limit';
    return;
  end if;
  update public.ask_scout_usage
  set questions = questions + 1, last_question_at = now()
  where user_id = auth.uid() and usage_date = today;
  return query select true, null::text;
end;
$$;

create or replace function public.consume_voice_use(
  p_kind text,
  p_limit integer
) returns table (allowed boolean, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Africa/Lagos')::date;
  current_count integer;
begin
  if auth.uid() is null then
    return query select false, 'not_signed_in';
    return;
  end if;
  if p_kind not in ('listens','transcriptions') then
    return query select false, 'invalid_kind';
    return;
  end if;
  insert into public.ask_scout_usage (user_id, usage_date)
  values (auth.uid(), today)
  on conflict (user_id, usage_date) do nothing;
  select case when p_kind = 'listens' then listens else transcriptions end
  into current_count
  from public.ask_scout_usage
  where user_id = auth.uid() and usage_date = today
  for update;
  if current_count >= p_limit then
    return query select false, 'daily_limit';
    return;
  end if;
  if p_kind = 'listens' then
    update public.ask_scout_usage set listens = listens + 1
    where user_id = auth.uid() and usage_date = today;
  else
    update public.ask_scout_usage set transcriptions = transcriptions + 1
    where user_id = auth.uid() and usage_date = today;
  end if;
  return query select true, null::text;
end;
$$;

revoke all on function public.consume_model_question(integer,integer) from public;
revoke all on function public.consume_voice_use(text,integer) from public;
grant execute on function public.consume_model_question(integer,integer) to authenticated;
grant execute on function public.consume_voice_use(text,integer) to authenticated;

-- Users keep read-only access to their own usage; writes go
-- through the functions above only.
drop policy if exists "Users can record their own usage" on public.ask_scout_usage;
drop policy if exists "Users can update their own usage" on public.ask_scout_usage;
