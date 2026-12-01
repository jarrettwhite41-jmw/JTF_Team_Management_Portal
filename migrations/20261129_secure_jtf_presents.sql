-- Secure the cast-led JTF Presents workflow without allowing cast clients to delete approved shows.
-- Rollback: restore direct client updates only after the cast workflow is redesigned; do not restore show deletion.

alter table public.jtf_presents_requests
  drop constraint if exists jtf_presents_requests_request_status_check;

alter table public.jtf_presents_requests
  add constraint jtf_presents_requests_request_status_check
  check (request_status in ('pending', 'approved', 'rejected', 'needs_changes', 'cancelled'));

alter table public.jtf_presents_requests
  add column if not exists requested_performer_personnel_ids integer[] null;

create or replace function public.cancel_jtf_presents_request(
  p_request_id uuid
)
returns public.jtf_presents_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.jtf_presents_requests;
  v_can_cancel boolean;
  v_next_status text;
  v_rejection_note text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  select exists (
    select 1
    from public.jtf_presents_requests r
    join public.portal_user_access p
      on p.personnel_id = r.requested_by_personnel_id
    where r.request_id = p_request_id
      and p.auth_user_id = auth.uid()
      and p.portal_name = 'cast'
      and p.is_active = true
  ) into v_can_cancel;

  if not v_can_cancel then
    raise exception 'Only the requesting cast member can cancel this request.';
  end if;

  select *
  into v_request
  from public.jtf_presents_requests
  where request_id = p_request_id
  for update;

  if v_request.request_status in ('rejected', 'cancelled') then
    raise exception 'This request is no longer cancellable.';
  end if;

  if v_request.request_status = 'approved' then
    v_next_status := 'needs_changes';
    v_rejection_note := 'Cancellation requested by cast member. Team review required before removing the approved show.';
  else
    v_next_status := 'cancelled';
    v_rejection_note := 'Cancelled by requesting cast member.';
  end if;

  update public.jtf_presents_requests
  set request_status = v_next_status,
      rejection_note = v_rejection_note,
      updated_at = now()
  where request_id = p_request_id
  returning * into v_request;

  return v_request;
end;
$$;

revoke all on function public.cancel_jtf_presents_request(uuid) from public;
grant execute on function public.cancel_jtf_presents_request(uuid) to authenticated;

create or replace function public.update_jtf_presents_request(
  p_request_id uuid,
  p_requested_show_name text,
  p_requested_show_date date,
  p_requested_show_details text,
  p_requested_performers text default null,
  p_requested_performer_personnel_ids integer[] default null,
  p_requested_tech text default null,
  p_requested_crew_notes text default null
)
returns public.jtf_presents_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.jtf_presents_requests;
  v_next_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  select r.*
  into v_request
  from public.jtf_presents_requests r
  join public.portal_user_access p
    on p.personnel_id = r.requested_by_personnel_id
  where r.request_id = p_request_id
    and p.auth_user_id = auth.uid()
    and p.portal_name = 'cast'
    and p.is_active = true
  for update of r;

  if v_request.request_id is null then
    raise exception 'Only the requesting cast member can update this request.';
  end if;

  if v_request.request_status not in ('pending', 'approved', 'needs_changes') then
    raise exception 'This request can no longer be edited.';
  end if;

  v_next_status := case
    when v_request.request_status = 'approved' then 'needs_changes'
    else v_request.request_status
  end;

  update public.jtf_presents_requests
  set requested_show_name = p_requested_show_name,
      requested_show_date = p_requested_show_date,
      requested_show_details = p_requested_show_details,
      requested_performers = p_requested_performers,
      requested_performer_personnel_ids = p_requested_performer_personnel_ids,
      requested_tech = p_requested_tech,
      requested_crew_notes = p_requested_crew_notes,
      request_status = v_next_status,
      updated_at = now()
  where request_id = p_request_id
  returning * into v_request;

  return v_request;
end;
$$;

revoke all on function public.update_jtf_presents_request(
  uuid,
  text,
  date,
  text,
  text,
  integer[],
  text,
  text
) from public;
grant execute on function public.update_jtf_presents_request(
  uuid,
  text,
  date,
  text,
  text,
  integer[],
  text,
  text
) to authenticated;

alter table public.jtf_presents_open_dates enable row level security;
alter table public.jtf_presents_requests enable row level security;

drop policy if exists "team manage presents open dates" on public.jtf_presents_open_dates;
drop policy if exists "cast read presents open dates" on public.jtf_presents_open_dates;
drop policy if exists "team manage presents requests" on public.jtf_presents_requests;
drop policy if exists "cast read own presents requests" on public.jtf_presents_requests;
drop policy if exists "cast insert own presents requests" on public.jtf_presents_requests;
drop policy if exists "cast update own presents requests" on public.jtf_presents_requests;

create policy "team manage presents open dates"
on public.jtf_presents_open_dates
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "cast read presents open dates"
on public.jtf_presents_open_dates
for select
to authenticated
using (is_open = true and public.has_active_portal_access('cast'));

create policy "team manage presents requests"
on public.jtf_presents_requests
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "cast read own presents requests"
on public.jtf_presents_requests
for select
to authenticated
using (
  exists (
    select 1
    from public.portal_user_access p
    where p.auth_user_id = auth.uid()
      and p.portal_name = 'cast'
      and p.is_active = true
      and p.personnel_id = jtf_presents_requests.requested_by_personnel_id
  )
);

create policy "cast insert own presents requests"
on public.jtf_presents_requests
for insert
to authenticated
with check (
  request_status = 'pending'
  and approved_show_id is null
  and approved_by_personnel_id is null
  and approved_at is null
  and rejected_by_personnel_id is null
  and rejected_at is null
  and exists (
    select 1
    from public.portal_user_access p
    where p.auth_user_id = auth.uid()
      and p.portal_name = 'cast'
      and p.is_active = true
      and p.personnel_id = jtf_presents_requests.requested_by_personnel_id
  )
);

