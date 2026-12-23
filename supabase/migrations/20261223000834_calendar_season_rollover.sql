do $migration$
begin
  -- Serialize season changes for one skier, including calls from installed 1.1.0.
  -- The partial unique index is immediate. A single UPDATE that changes both
  -- rows can visit the new active row first and fail.
  create or replace function public.set_active_season_atomic(p_season_id uuid)
  returns void language plpgsql security invoker set search_path = '' as $activate$
  declare
    owner_id uuid := auth.uid();
  begin
    if owner_id is null then
      raise exception 'Not authenticated' using errcode = '42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 1));
    perform 1 from public.seasons where id = p_season_id and user_id = owner_id for update;
    if not found then
      raise exception 'Season not found or not owned by user' using errcode = '42501';
    end if;
    update public.seasons set is_active = false
      where user_id = owner_id and is_active and id <> p_season_id;
    update public.seasons set is_active = true
      where user_id = owner_id and id = p_season_id and not is_active;
  end;
  $activate$;
  revoke execute on function public.set_active_season_atomic(uuid) from public, anon;
  grant execute on function public.set_active_season_atomic(uuid) to authenticated;

  -- Legacy clients insert a new active season before calling set_active_season_atomic.
  -- A failed insert also rolls back the deactivation.
  create or replace function public.prepare_active_season_insert()
  returns trigger language plpgsql security invoker set search_path = '' as $prepare$
  begin
    if new.user_id = auth.uid() then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 1));
      update public.seasons set is_active = false
        where user_id = new.user_id and is_active
          and extract(year from start_date) <> extract(year from new.start_date);
    end if;
    return new;
  end;
  $prepare$;
  revoke execute on function public.prepare_active_season_insert() from public, anon, authenticated;
  create or replace trigger prepare_active_season_insert before insert on public.seasons
    for each row when (new.is_active) execute function public.prepare_active_season_insert();

  create or replace function public.ensure_calendar_season(p_year integer, p_activate boolean)
  returns public.seasons language plpgsql security invoker set search_path = '' as $ensure$
  declare
    owner_id uuid := auth.uid();
    season public.seasons;
    first_day date := make_date(p_year, 1, 1);
    last_day date := make_date(p_year, 12, 31);
  begin
    if owner_id is null then
      raise exception 'Not authenticated' using errcode = '42501';
    end if;
    if p_year is null or p_year not between 1 and 9999 then
      raise exception 'Invalid season year' using errcode = '22023';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 1));
    select * into season from public.seasons
      where user_id = owner_id and start_date between first_day and last_day
      order by is_active desc, created_at, id limit 1 for update;
    if not found then
      insert into public.seasons(user_id, name, start_date, end_date, is_active)
        values (owner_id, p_year::text || ' Season', first_day, last_day, false)
        returning * into season;
    end if;
    if p_activate and not season.is_active then
      perform public.set_active_season_atomic(season.id);
      season.is_active := true;
    end if;
    return season;
  end;
  $ensure$;
  revoke execute on function public.ensure_calendar_season(integer, boolean) from public, anon;
  grant execute on function public.ensure_calendar_season(integer, boolean) to authenticated;
end;
$migration$;
