-- Apply before deploying division-aware edge functions.
begin;
alter table public.ftc_events
  add column if not exists parent_event_code text,
  add column if not exists field_count integer;
create index if not exists ftc_events_parent_lookup
  on public.ftc_events(season_year,parent_event_code)
  where parent_event_code is not null;

create or replace function public.enqueue_verified_event_recording()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  vid text;
begin
  if new.verified is not true or new.recording_type is distinct from 'competition' then
    return new;
  end if;
  vid := substring(new.youtube_url from '^https://www[.]youtube[.]com/watch[?]v=([A-Za-z0-9_-]{11})$');
  if vid is null then return new; end if;
  if exists (
    select 1 from public.ftc_matches m join public.ftc_match_videos v on v.match_id=m.id
    where m.season_year=new.season_year and m.event_code=new.event_code and v.youtube_video_id=vid
  ) then return new; end if;
  insert into public.ftc_video_processing_jobs
    (season_year,event_code,event_name,video_url,youtube_video_id)
  select new.season_year,new.event_code,e.event_name,new.youtube_url,vid
  from public.ftc_events e
  where e.season_year=new.season_year and e.event_code=new.event_code
  on conflict do nothing;
  return new;
end;
$$;
revoke execute on function public.enqueue_verified_event_recording() from public, anon, authenticated;
drop trigger if exists enqueue_verified_event_recording on public.ftc_event_videos;
create trigger enqueue_verified_event_recording
after insert or update of verified,recording_type,youtube_url,event_code on public.ftc_event_videos
for each row execute function public.enqueue_verified_event_recording();
commit;
