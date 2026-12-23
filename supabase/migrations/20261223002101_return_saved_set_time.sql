-- The app already writes and reads time_of_day. Without this field in the
-- response, reopening an existing set and saving an edit clears its time.
-- PostgreSQL requires replacing the function to extend its table result.
do $migration$
begin
  drop function public.fetch_sets_hydrated();
  create function public.fetch_sets_hydrated()
  returns table (
    set_id uuid, event_type text, date date, season_id uuid, is_favorite boolean,
    notes_summary text, notes_worked_on text, notes_mistakes text,
    notes_what_helped text, notes_next_set text, notes_other text,
    buoys numeric, rope_length text, speed numeric, passes_count integer,
    duration_minutes integer, trick_type text, jump_subevent text,
    jump_attempts integer, jump_passed integer, jump_made integer,
    jump_distance numeric, jump_cuts_type text, jump_cuts_count integer,
    other_name text, other_duration_minutes integer, time_of_day text
  ) language sql stable security invoker set search_path = '' as $fetch$
    select
      s.id as set_id,
      s.event_type::text as event_type,
      s.date,
      s.season_id,
      s.is_favorite,
      coalesce(sn.summary, '') as notes_summary,
      coalesce(sn.worked_on, '') as notes_worked_on,
      coalesce(sn.mistakes, '') as notes_mistakes,
      coalesce(sn.what_helped, '') as notes_what_helped,
      coalesce(sn.next_set, '') as notes_next_set,
      coalesce(sn.other, '') as notes_other,
      sl.buoys,
      sl.rope_length,
      sl.speed,
      sl.passes_count,
      tr.duration_minutes,
      tr.trick_type,
      jp.subevent as jump_subevent,
      jp.attempts as jump_attempts,
      jp.passed as jump_passed,
      jp.made as jump_made,
      jp.distance as jump_distance,
      jp.cuts_type as jump_cuts_type,
      jp.cuts_count as jump_cuts_count,
      ot.name as other_name,
      ot.duration_minutes as other_duration_minutes,
      case when extract(second from s.time_of_day) = 0 then to_char(s.time_of_day, 'HH24:MI')
           else s.time_of_day::text end as time_of_day
    from public.sets s
    left join public.set_notes sn on sn.set_id = s.id
    left join public.slalom_sets sl on sl.set_id = s.id
    left join public.tricks_sets tr on tr.set_id = s.id
    left join public.jump_sets jp on jp.set_id = s.id
    left join public.other_sets ot on ot.set_id = s.id
    where s.user_id = auth.uid()
    order by s.updated_at desc nulls last, s.date desc, s.created_at desc;
  $fetch$;
  revoke execute on function public.fetch_sets_hydrated() from public, anon;
  grant execute on function public.fetch_sets_hydrated() to authenticated, service_role;
end;
$migration$;
