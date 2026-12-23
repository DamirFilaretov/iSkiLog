do $migration$
begin
  -- Only new clients supply a key. Keep create_set_with_subtype unchanged for 1.1.0.
  alter table public.sets add column if not exists client_request_id uuid;
  create unique index if not exists sets_owner_request on public.sets (user_id, client_request_id)
    where client_request_id is not null;

  create or replace function public.create_set_once(p_request_id uuid, p_payload jsonb)
  returns jsonb language plpgsql security invoker set search_path = '' as $save$
  declare
    owner_id uuid := auth.uid();
    saved_id uuid;
    saved_event public.event_type;
  begin
    if owner_id is null then
      raise exception 'Not authenticated' using errcode = '42501';
    end if;
    if p_request_id is null then
      raise exception 'Missing request ID' using errcode = '22023';
    end if;

    -- A second POST can arrive while the first is still writing its subtype.
    -- Wait for that transaction to finish before testing for an existing row.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(owner_id::text || ':' || p_request_id::text, 0)
    );
    select id, event_type into saved_id, saved_event from public.sets
      where user_id = owner_id and client_request_id = p_request_id;
    if found then
      return jsonb_build_object('id', saved_id, 'event', saved_event, 'replayed', true);
    end if;

    saved_id := public.create_set_with_subtype(
      p_season_id => (p_payload->>'p_season_id')::uuid,
      p_is_favorite => (p_payload->>'p_is_favorite')::boolean,
      p_event_type => p_payload->>'p_event_type',
      p_date => (p_payload->>'p_date')::date,
      p_time_of_day => (p_payload->>'p_time_of_day')::time,
      p_notes => p_payload->'p_notes',
      p_buoys => (p_payload->>'p_buoys')::numeric,
      p_rope_length => p_payload->>'p_rope_length',
      p_speed => (p_payload->>'p_speed')::numeric,
      p_passes_count => (p_payload->>'p_passes_count')::integer,
      p_duration_minutes => (p_payload->>'p_duration_minutes')::integer,
      p_trick_type => p_payload->>'p_trick_type',
      p_subevent => p_payload->>'p_subevent',
      p_attempts => (p_payload->>'p_attempts')::integer,
      p_passed => (p_payload->>'p_passed')::integer,
      p_made => (p_payload->>'p_made')::integer,
      p_distance => (p_payload->>'p_distance')::numeric,
      p_cuts_type => p_payload->>'p_cuts_type',
      p_cuts_count => (p_payload->>'p_cuts_count')::integer,
      p_other_name => p_payload->>'p_other_name',
      p_other_duration_minutes => (p_payload->>'p_other_duration_minutes')::integer
    );
    update public.sets set client_request_id = p_request_id
      where id = saved_id and user_id = owner_id returning event_type into strict saved_event;
    return jsonb_build_object('id', saved_id, 'event', saved_event, 'replayed', false);
  end;
  $save$;
  revoke execute on function public.create_set_once(uuid, jsonb) from public, anon;
  grant execute on function public.create_set_once(uuid, jsonb) to authenticated;
end;
$migration$;
