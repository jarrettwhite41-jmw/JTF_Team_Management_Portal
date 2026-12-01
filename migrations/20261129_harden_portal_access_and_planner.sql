-- Canonical security hardening for portal access and season planning.
-- Rollback requires restoring the previous RLS policies from the historical migrations.

create or replace function public.is_team_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.portal_user_access p
    where p.auth_user_id = auth.uid()
      and p.portal_name = 'team'
      and p.is_active = true
      and p.portal_role in ('admin', 'manager')
  );
$$;

revoke all on function public.is_team_admin() from public;
grant execute on function public.is_team_admin() to authenticated;

create or replace function public.has_active_portal_access(
  p_portal_name text,
  p_portal_roles text[] default null
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.portal_user_access p
    where p.auth_user_id = auth.uid()
      and p.portal_name = p_portal_name
      and p.is_active = true
      and (
        p_portal_roles is null
        or p.portal_role = any(p_portal_roles)
      )
  );
$$;

revoke all on function public.has_active_portal_access(text, text[]) from public;
grant execute on function public.has_active_portal_access(text, text[]) to authenticated;

create or replace function public.link_portal_user_access(
  p_portal_name text
)
returns public.portal_user_access
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_row public.portal_user_access;
begin
  if auth.uid() is null or v_email = '' then
    raise exception 'Authentication with a verified email is required.';
  end if;

  if not exists (
    select 1
    from public.portal_user_access p
    where p.portal_name = p_portal_name
      and lower(p.login_email) = v_email
      and p.is_active = true
  ) then
    raise exception 'No active portal access matches this account.';
  end if;

  update public.portal_user_access p
  set auth_user_id = auth.uid(),
      updated_at = now()
  where p.portal_name = p_portal_name
    and lower(p.login_email) = v_email
    and p.is_active = true
    and (p.auth_user_id is null or p.auth_user_id = auth.uid())
  returning p.* into v_row;

  if v_row.access_id is null then
    raise exception 'Portal access is already linked to another account.';
  end if;

  return v_row;
end;
$$;

revoke all on function public.link_portal_user_access(text) from public;
grant execute on function public.link_portal_user_access(text) to authenticated;

alter table public.portal_user_access enable row level security;

drop policy if exists "portal_user_access_open_access" on public.portal_user_access;
drop policy if exists "pua read own by auth user" on public.portal_user_access;
drop policy if exists "pua read own by email" on public.portal_user_access;
drop policy if exists "pua self-link auth user by email" on public.portal_user_access;
drop policy if exists "team admin manage portal user access" on public.portal_user_access;

create policy "pua read own by auth user"
on public.portal_user_access
for select
to authenticated
using (auth_user_id = auth.uid());

create policy "team admin manage portal user access"
on public.portal_user_access
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "Allow authenticated read planning_seasons" on public.planning_seasons;
drop policy if exists "Allow authenticated manage planning_seasons" on public.planning_seasons;
drop policy if exists "Allow anon read planning_seasons" on public.planning_seasons;
drop policy if exists "Allow anon manage planning_seasons" on public.planning_seasons;
drop policy if exists "team manage planning seasons" on public.planning_seasons;
drop policy if exists "instructors read planning seasons" on public.planning_seasons;

create policy "team manage planning seasons"
on public.planning_seasons
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "instructors read planning seasons"
on public.planning_seasons
for select
to authenticated
using (public.has_active_portal_access('instructor'));

drop policy if exists "Allow authenticated read planning_items" on public.planning_items;
drop policy if exists "Allow authenticated manage planning_items" on public.planning_items;
drop policy if exists "Allow anon read planning_items" on public.planning_items;
drop policy if exists "Allow anon manage planning_items" on public.planning_items;
drop policy if exists "team manage planning items" on public.planning_items;

create policy "team manage planning items"
on public.planning_items
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "Allow authenticated read class_instructor_availability" on public.class_instructor_availability;
drop policy if exists "Allow authenticated manage class_instructor_availability" on public.class_instructor_availability;
drop policy if exists "Allow anon read class_instructor_availability" on public.class_instructor_availability;
drop policy if exists "Allow anon manage class_instructor_availability" on public.class_instructor_availability;
drop policy if exists "team manage instructor availability" on public.class_instructor_availability;
drop policy if exists "instructors manage own availability" on public.class_instructor_availability;

create policy "team manage instructor availability"
on public.class_instructor_availability
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "instructors manage own availability"
on public.class_instructor_availability
for all
to authenticated
using (
  exists (
    select 1
    from public.portal_user_access p
    where p.auth_user_id = auth.uid()
      and p.portal_name = 'instructor'
      and p.is_active = true
      and p.personnel_id = class_instructor_availability.personnel_id
  )
)
with check (
  exists (
    select 1
    from public.portal_user_access p
    where p.auth_user_id = auth.uid()
      and p.portal_name = 'instructor'
      and p.is_active = true
      and p.personnel_id = class_instructor_availability.personnel_id
  )
);

do $$
begin
  if exists (
    select 1
    from public.class_instructor_availability
    group by personnel_id, day_of_week
    having count(*) > 1
  ) then
    raise exception 'Duplicate instructor availability rows must be reconciled before enabling the person/day uniqueness constraint.';
  end if;
end;
$$;

create unique index if not exists idx_class_instructor_availability_person_day
  on public.class_instructor_availability (personnel_id, day_of_week);
