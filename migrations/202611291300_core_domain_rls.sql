-- Canonical RLS rollout for core identity, production, and education data.
-- Apply only after the 20261129 portal-access hardening migration.
-- Rollback must be performed as one transaction by disabling RLS only if the
-- legacy clients have been restored; policy-by-policy rollback is not a safe partial state.

create schema if not exists private_jtf;

create or replace function private_jtf.current_personnel_id(
  p_portal_name text
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select p.personnel_id
  from public.portal_user_access p
  where p.auth_user_id = auth.uid()
    and p.portal_name = p_portal_name
    and p.is_active = true
  limit 1;
$$;

create or replace function private_jtf.has_portal_role(
  p_portal_name text,
  p_roles text[]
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
      and p.portal_role = any(p_roles)
  );
$$;

create or replace function private_jtf.current_director_id()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select d.director_id
  from public.directors d
  join public.portal_user_access p
    on p.personnel_id = d.personnel_id
  where p.auth_user_id = auth.uid()
    and p.portal_name = 'director'
    and p.is_active = true
  limit 1;
$$;

create or replace function private_jtf.director_owns_show(
  p_show_id integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.show_information s
    where s.show_id = p_show_id
      and s.director_id = private_jtf.current_director_id()
  );
$$;

create or replace function private_jtf.instructor_teaches_offering(
  p_offering_id integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.class_offerings co
    join public.teachers t on t.teacher_id = co.teacher_id
    join public.portal_user_access p on p.personnel_id = t.personnel_id
    where co.offering_id = p_offering_id
      and p.auth_user_id = auth.uid()
      and p.portal_name = 'instructor'
      and p.is_active = true
  );
$$;

create or replace function private_jtf.instructor_teaches_offering_by_enrollment(
  p_enrollment_id integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.student_enrollments se
    where se.enrollment_id = p_enrollment_id
      and private_jtf.instructor_teaches_offering(se.offering_id)
  );
$$;

create or replace function private_jtf.cast_is_assigned_to_show(
  p_show_id integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.show_performances sp
    where sp.show_id = p_show_id
      and sp.personnel_id = private_jtf.current_personnel_id('cast')
  )
  or exists (
    select 1
    from public.crew_duties cd
    where cd.show_id = p_show_id
      and cd.personnel_id = private_jtf.current_personnel_id('cast')
  );
$$;

create or replace function private_jtf.instructor_can_view_personnel(
  p_personnel_id integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_personnel_id = private_jtf.current_personnel_id('instructor')
    or exists (
      select 1
      from public.student_info si
      join public.student_enrollments se on se.student_id = si.student_id
      where si.personnel_id = p_personnel_id
        and private_jtf.instructor_teaches_offering(se.offering_id)
    )
    or exists (
      select 1
      from public.teachers t
      where t.personnel_id = p_personnel_id
        and t.active is not false
    );
$$;

create or replace function private_jtf.cast_can_view_personnel(
  p_personnel_id integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_personnel_id = private_jtf.current_personnel_id('cast')
    or exists (
      select 1
      from public.show_performances mine
      join public.show_performances peer on peer.show_id = mine.show_id
      where mine.personnel_id = private_jtf.current_personnel_id('cast')
        and peer.personnel_id = p_personnel_id
    );
$$;

revoke all on schema private_jtf from public;
grant usage on schema private_jtf to authenticated;
grant execute on all functions in schema private_jtf to authenticated;
alter default privileges in schema private_jtf grant execute on functions to authenticated;

create or replace function public.list_cast_names()
returns table (
  personnel_id integer,
  full_name text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (
    public.has_active_portal_access('cast')
    or public.has_active_portal_access('director')
    or public.is_team_admin()
  ) then
    raise exception 'Cast directory access requires an active Cast, Director, or Team staff grant.';
  end if;

  return query
    select
      p.personnel_id,
      nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '')
    from public.cast_member_info c
    join public.personnel p on p.personnel_id = c."PersonnelID"
    where p.active is not false
    order by nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '');
end;
$$;

revoke all on function public.list_cast_names() from public;
grant execute on function public.list_cast_names() to authenticated;

create or replace function public.list_show_director_names(
  p_show_ids integer[]
)
returns table (
  show_id integer,
  director_name text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (
    public.has_active_portal_access('cast')
    or public.has_active_portal_access('director')
    or public.is_team_admin()
  ) then
    raise exception 'Director name access requires an active Cast, Director, or Team staff grant.';
  end if;

  return query
    select
      s.show_id,
      nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '')
    from public.show_information s
    join public.directors d on d.director_id = s.director_id
    join public.personnel p on p.personnel_id = d.personnel_id
    where s.show_id = any(coalesce(p_show_ids, array[]::integer[]))
      and (
        public.is_team_admin()
        or private_jtf.director_owns_show(s.show_id)
        or (
          public.has_active_portal_access('cast')
          and (
            (s.cast_signup_enabled = true and s.show_date >= current_date)
            or private_jtf.cast_is_assigned_to_show(s.show_id)
          )
        )
      );
end;
$$;

revoke all on function public.list_show_director_names(integer[]) from public;
grant execute on function public.list_show_director_names(integer[]) to authenticated;

do $$
declare
  v_table text;
  v_policy record;
begin
  foreach v_table in array array[
    'personnel',
    'show_information',
    'show_performances',
    'crew_duties',
    'directors',
    'teachers',
    'cast_member_info',
    'student_info',
    'class_offerings',
    'student_enrollments',
    'class_attendance',
    'class_session_logs',
    'student_progress_notes',
    'student_competencies',
    'class_level_progression'
  ]
  loop
    for v_policy in
      select policyname
      from pg_policies
      where schemaname = 'public'
        and tablename = v_table
    loop
      execute format(
        'drop policy if exists %I on public.%I',
        v_policy.policyname,
        v_table
      );
    end loop;

    execute format('alter table public.%I enable row level security', v_table);
  end loop;
end;
$$;

drop policy if exists "team admin manage personnel" on public.personnel;
drop policy if exists "personnel team admin manage" on public.personnel;
drop policy if exists "personnel instructors read scoped people" on public.personnel;
drop policy if exists "personnel cast read scoped people" on public.personnel;
drop policy if exists "personnel directors read assigned cast" on public.personnel;
drop policy if exists "personnel users manage self" on public.personnel;
drop policy if exists "cast read own personnel" on public.personnel;
drop policy if exists "cast update own personnel" on public.personnel;
drop policy if exists "cast read castmates on shared shows" on public.personnel;
drop policy if exists "cast read upcoming show directors" on public.personnel;
drop policy if exists personnel_open_access on public.personnel;

create policy "personnel team admin manage"
on public.personnel
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "personnel instructors read scoped people"
on public.personnel
for select
to authenticated
using (private_jtf.instructor_can_view_personnel(personnel_id));

create policy "personnel cast read scoped people"
on public.personnel
for select
to authenticated
using (
  public.has_active_portal_access('cast')
  and private_jtf.cast_can_view_personnel(personnel_id)
);

create policy "personnel directors read assigned cast"
on public.personnel
for select
to authenticated
using (
  public.has_active_portal_access('director')
  and (
    personnel_id = private_jtf.current_personnel_id('director')
    or exists (
      select 1
      from public.show_information s
      join public.show_performances sp on sp.show_id = s.show_id
      where s.director_id = private_jtf.current_director_id()
        and sp.personnel_id = personnel.personnel_id
    )
    or exists (
      select 1
      from public.show_information s
      join public.show_availability sa on sa.show_id = s.show_id
      where s.director_id = private_jtf.current_director_id()
        and sa.personnel_id = personnel.personnel_id
    )
    or exists (
      select 1
      from public.show_information s
      join public.crew_duties cd on cd.show_id = s.show_id
      where s.director_id = private_jtf.current_director_id()
        and cd.personnel_id = personnel.personnel_id
    )
  )
);

create policy "personnel crew read self"
on public.personnel
for select
to authenticated
using (personnel_id = private_jtf.current_personnel_id('crew'));

create policy "personnel users manage self"
on public.personnel
for update
to authenticated
using (
  personnel_id = private_jtf.current_personnel_id('cast')
  or personnel_id = private_jtf.current_personnel_id('director')
  or personnel_id = private_jtf.current_personnel_id('instructor')
  or personnel_id = private_jtf.current_personnel_id('crew')
)
with check (
  personnel_id = private_jtf.current_personnel_id('cast')
  or personnel_id = private_jtf.current_personnel_id('director')
  or personnel_id = private_jtf.current_personnel_id('instructor')
  or personnel_id = private_jtf.current_personnel_id('crew')
);

drop policy if exists "show information team admin manage" on public.show_information;
drop policy if exists "show information directors read owned" on public.show_information;
drop policy if exists "show information directors read unassigned" on public.show_information;
drop policy if exists "show information cast read relevant" on public.show_information;

create policy "show information team admin manage"
on public.show_information
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "show information directors read owned"
on public.show_information
for select
to authenticated
using (
  public.has_active_portal_access('director')
  and private_jtf.director_owns_show(show_id)
);

create policy "show information directors read unassigned"
on public.show_information
for select
to authenticated
using (
  public.has_active_portal_access('director')
  and director_id is null
  and show_date >= current_date
);

create policy "show information cast read relevant"
on public.show_information
for select
to authenticated
using (
  public.has_active_portal_access('cast')
  and (
    (cast_signup_enabled = true and show_date >= current_date)
    or exists (
      select 1
      from public.show_performances sp
      where sp.show_id = show_information.show_id
        and sp.personnel_id = private_jtf.current_personnel_id('cast')
    )
    or exists (
      select 1
      from public.crew_duties cd
      where cd.show_id = show_information.show_id
        and cd.personnel_id = private_jtf.current_personnel_id('cast')
    )
  )
);

create policy "show information crew read relevant"
on public.show_information
for select
to authenticated
using (
  public.has_active_portal_access('crew')
  and show_date >= current_date
);

drop policy if exists "show performances team admin manage" on public.show_performances;
drop policy if exists "show performances directors manage owned" on public.show_performances;
drop policy if exists "show performances cast read shared shows" on public.show_performances;

create policy "show performances team admin manage"
on public.show_performances
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "show performances directors manage owned"
on public.show_performances
for all
to authenticated
using (private_jtf.director_owns_show(show_id))
with check (private_jtf.director_owns_show(show_id));

create policy "show performances cast read shared shows"
on public.show_performances
for select
to authenticated
using (
  public.has_active_portal_access('cast')
  and private_jtf.cast_is_assigned_to_show(show_id)
);

drop policy if exists "crew duties team admin manage" on public.crew_duties;
drop policy if exists "crew duties directors manage owned" on public.crew_duties;
drop policy if exists "crew duties cast read own shows" on public.crew_duties;

create policy "crew duties team admin manage"
on public.crew_duties
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "crew duties directors manage owned"
on public.crew_duties
for all
to authenticated
using (private_jtf.director_owns_show(show_id))
with check (private_jtf.director_owns_show(show_id));

create policy "crew duties cast read own shows"
on public.crew_duties
for select
to authenticated
using (
  public.has_active_portal_access('cast')
  and (
    personnel_id = private_jtf.current_personnel_id('cast')
    or private_jtf.cast_is_assigned_to_show(show_id)
  )
);

drop policy if exists "directors team admin manage" on public.directors;
drop policy if exists "directors authenticated read" on public.directors;
create policy "directors team admin manage"
on public.directors
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "directors authenticated read"
on public.directors
for select
to authenticated
using (
  public.has_active_portal_access('director')
  or public.has_active_portal_access('cast')
  or public.has_active_portal_access('instructor')
);

drop policy if exists "teachers team admin manage" on public.teachers;
drop policy if exists "teachers authenticated read" on public.teachers;
create policy "teachers team admin manage"
on public.teachers
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "teachers authenticated read"
on public.teachers
for select
to authenticated
using (public.has_active_portal_access('instructor'));

drop policy if exists "cast member info team admin manage" on public.cast_member_info;
drop policy if exists "cast member info portal read" on public.cast_member_info;
create policy "cast member info team admin manage"
on public.cast_member_info
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "cast member info portal read"
on public.cast_member_info
for select
to authenticated
using (
  public.has_active_portal_access('cast')
  or public.has_active_portal_access('director')
);

drop policy if exists "class offerings team admin manage" on public.class_offerings;
drop policy if exists "class offerings instructors read assigned" on public.class_offerings;
drop policy if exists "class offerings instructors update assigned" on public.class_offerings;
create policy "class offerings team admin manage"
on public.class_offerings
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "class offerings instructors read assigned"
on public.class_offerings
for select
to authenticated
using (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);
create policy "class offerings instructors update assigned"
on public.class_offerings
for update
to authenticated
using (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
)
with check (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);

drop policy if exists "student info team admin manage" on public.student_info;
drop policy if exists "student info instructors read assigned" on public.student_info;
create policy "student info team admin manage"
on public.student_info
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "student info instructors read assigned"
on public.student_info
for select
to authenticated
using (
  private_jtf.instructor_can_view_personnel(personnel_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);

drop policy if exists "student enrollments team admin manage" on public.student_enrollments;
drop policy if exists "student enrollments instructors manage assigned" on public.student_enrollments;
create policy "student enrollments team admin manage"
on public.student_enrollments
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "student enrollments instructors manage assigned"
on public.student_enrollments
for all
to authenticated
using (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
)
with check (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);

drop policy if exists "attendance team admin manage" on public.class_attendance;
drop policy if exists "attendance instructors manage assigned" on public.class_attendance;
create policy "attendance team admin manage"
on public.class_attendance
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "attendance instructors manage assigned"
on public.class_attendance
for all
to authenticated
using (
  exists (
    select 1
    from public.student_enrollments se
    where se.enrollment_id = class_attendance.enrollment_id
      and private_jtf.instructor_teaches_offering(se.offering_id)
  )
)
with check (
  exists (
    select 1
    from public.student_enrollments se
    where se.enrollment_id = class_attendance.enrollment_id
      and private_jtf.instructor_teaches_offering(se.offering_id)
  )
);

drop policy if exists "session logs team admin manage" on public.class_session_logs;
drop policy if exists "session logs instructors manage assigned" on public.class_session_logs;
create policy "session logs team admin manage"
on public.class_session_logs
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "session logs instructors manage assigned"
on public.class_session_logs
for all
to authenticated
using (private_jtf.instructor_teaches_offering(offering_id))
with check (private_jtf.instructor_teaches_offering(offering_id));

drop policy if exists "progress notes team admin manage" on public.student_progress_notes;
drop policy if exists "progress notes instructors manage assigned" on public.student_progress_notes;
create policy "progress notes team admin manage"
on public.student_progress_notes
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "progress notes instructors manage assigned"
on public.student_progress_notes
for all
to authenticated
using (
  exists (
    select 1
    from public.student_enrollments se
    where se.enrollment_id = student_progress_notes.enrollment_id
      and private_jtf.instructor_teaches_offering(se.offering_id)
  )
)
with check (
  exists (
    select 1
    from public.student_enrollments se
    where se.enrollment_id = student_progress_notes.enrollment_id
      and private_jtf.instructor_teaches_offering(se.offering_id)
  )
);

drop policy if exists "competencies team admin manage" on public.student_competencies;
drop policy if exists "competencies instructors manage assigned" on public.student_competencies;
drop policy if exists "instructor read competencies for assigned classes" on public.student_competencies;
drop policy if exists "instructor insert competencies for assigned classes" on public.student_competencies;
drop policy if exists "instructor update competencies for assigned classes" on public.student_competencies;
drop policy if exists "teacher read own class competencies" on public.student_competencies;
drop policy if exists "teacher insert own class competencies" on public.student_competencies;
drop policy if exists "teacher update own class competencies" on public.student_competencies;
create policy "competencies team admin manage"
on public.student_competencies
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "competencies instructors manage assigned"
on public.student_competencies
for all
to authenticated
using (private_jtf.instructor_teaches_offering_by_enrollment(enrollment_id))
with check (private_jtf.instructor_teaches_offering_by_enrollment(enrollment_id));

drop policy if exists "progression team admin manage" on public.class_level_progression;
drop policy if exists "progression instructors read assigned" on public.class_level_progression;
create policy "progression team admin manage"
on public.class_level_progression
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());
create policy "progression instructors read assigned"
on public.class_level_progression
for select
to authenticated
using (
  exists (
    select 1
    from public.student_info si
    join public.student_enrollments se on se.student_id = si.student_id
    where si.student_id = class_level_progression.student_id
      and private_jtf.instructor_teaches_offering(se.offering_id)
  )
);

create or replace function public.claim_show_as_director(
  p_show_id integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_director_id integer := private_jtf.current_director_id();
begin
  if v_director_id is null then
    raise exception 'Active Director portal access is required.';
  end if;

  update public.show_information
  set director_id = v_director_id,
      updated_at = now()
  where show_id = p_show_id
    and director_id is null
    and show_date >= current_date
  returning show_id into p_show_id;

  if not found then
    raise exception 'This show is no longer available to claim.';
  end if;

  return p_show_id;
end;
$$;

create or replace function public.unclaim_show_as_director(
  p_show_id integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_director_id integer := private_jtf.current_director_id();
begin
  if v_director_id is null then
    raise exception 'Active Director portal access is required.';
  end if;

  update public.show_information
  set director_id = null,
      updated_at = now()
  where show_id = p_show_id
    and director_id = v_director_id
    and show_date >= current_date
  returning show_id into p_show_id;

  if not found then
    raise exception 'Only the assigned Director can unclaim an upcoming show.';
  end if;

  return p_show_id;
end;
$$;

revoke all on function public.claim_show_as_director(integer) from public;
revoke all on function public.unclaim_show_as_director(integer) from public;
grant execute on function public.claim_show_as_director(integer) to authenticated;
grant execute on function public.unclaim_show_as_director(integer) to authenticated;

drop policy if exists "bartender_claim_slot" on public.bartender_slot;

create policy "bartender claim own open slot"
on public.bartender_slot
for update
to authenticated
using (
  is_locked = false
  and (
    personnel_id is null
    or personnel_id = private_jtf.current_personnel_id('cast')
    or personnel_id = private_jtf.current_personnel_id('crew')
  )
)
with check (
  is_locked = false
  and (
    personnel_id = private_jtf.current_personnel_id('cast')
    or personnel_id = private_jtf.current_personnel_id('crew')
  )
);
