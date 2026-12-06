-- 1. Ensure show_information supports 'student_show' and class_offering_id link
alter table if exists public.show_information
  add column if not exists class_offering_id integer references public.class_offerings(offering_id) on delete set null;

alter table if exists public.show_information
  drop constraint if exists show_information_program_category_check;

alter table if exists public.show_information
  add constraint show_information_program_category_check
  check (program_category in ('standard', 'jtf_presents', 'student_show'));

create index if not exists idx_show_information_class_offering_id
  on public.show_information (class_offering_id)
  where class_offering_id is not null;

-- 2. Helper functions in private_jtf
create or replace function private_jtf.current_teacher_id()
returns integer
language sql
stable security definer
set search_path to 'public'
as $$
  select t.teacher_id
  from public.teachers t
  join public.portal_user_access p on p.personnel_id = t.personnel_id
  where p.auth_user_id = auth.uid()
    and p.portal_name = 'instructor'
    and p.is_active = true
    and t.active is not false
  limit 1;
$$;

create or replace function private_jtf.instructor_is_regular_teacher(p_offering_id integer)
returns boolean
language sql
stable security definer
set search_path to 'public'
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

-- 3. Create class_meetings table for per-date handoff, substitute tracking, and teaching confirmation
create table if not exists public.class_meetings (
  meeting_id integer generated always as identity primary key,
  offering_id integer not null references public.class_offerings(offering_id) on delete cascade,
  meeting_date date not null,
  meeting_status text not null default 'scheduled'
    check (meeting_status in ('scheduled', 'completed', 'cancelled', 'rescheduled')),
  rescheduled_to_date date null,
  scheduled_teacher_id integer null references public.teachers(teacher_id) on delete set null,
  assigned_substitute_teacher_id integer null references public.teachers(teacher_id) on delete set null,
  actual_teacher_id integer null references public.teachers(teacher_id) on delete set null,
  is_substitute_taught boolean not null default false,
  day_plan text null,
  handoff_notes text null,
  sub_update_notes text null,
  sub_update_submitted_at timestamptz null,
  sub_update_by_personnel_id integer null references public.personnel(personnel_id) on delete set null,
  teaching_confirmed boolean not null default false,
  teaching_confirmed_at timestamptz null,
  teaching_confirmed_by_personnel_id integer null references public.personnel(personnel_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (offering_id, meeting_date)
);

create index if not exists idx_class_meetings_offering_date
  on public.class_meetings (offering_id, meeting_date);

create index if not exists idx_class_meetings_sub_teacher
  on public.class_meetings (assigned_substitute_teacher_id)
  where assigned_substitute_teacher_id is not null;

create index if not exists idx_class_meetings_actual_teacher
  on public.class_meetings (actual_teacher_id, meeting_date)
  where actual_teacher_id is not null;

-- 4. Update instructor_teaches_offering so assigned substitutes also gain scoped access while assigned
create or replace function private_jtf.instructor_teaches_offering(p_offering_id integer)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $$
  select
    private_jtf.instructor_is_regular_teacher(p_offering_id)
    or exists (
      select 1
      from public.class_meetings cm
      join public.teachers t on t.teacher_id = cm.assigned_substitute_teacher_id
      join public.portal_user_access p on p.personnel_id = t.personnel_id
      where cm.offering_id = p_offering_id
        and p.auth_user_id = auth.uid()
        and p.portal_name = 'instructor'
        and p.is_active = true
    )
    or exists (
      select 1
      from public.class_session_substitutes css
      join public.portal_user_access p on (
        p.personnel_id = css.personnel_id
        or exists (
          select 1 from public.teachers t
          where t.teacher_id = css.teacher_id
            and t.personnel_id = p.personnel_id
        )
      )
      where css.offering_id = p_offering_id
        and p.auth_user_id = auth.uid()
        and p.portal_name = 'instructor'
        and p.is_active = true
    );
$$;

-- 5. Trigger to enforce cancelled/rescheduled and team-only substitute assignment rules on class_meetings
create or replace function private_jtf.enforce_class_meeting_rules()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_caller_teacher_id integer;
  v_is_admin boolean;
begin
  new.updated_at := now();
  v_is_admin := public.is_team_admin();

  -- If meeting is cancelled or rescheduled, it cannot count as taught
  if new.meeting_status in ('cancelled', 'rescheduled') then
    new.teaching_confirmed := false;
    new.teaching_confirmed_at := null;
    new.teaching_confirmed_by_personnel_id := null;
    new.actual_teacher_id := null;
    new.is_substitute_taught := false;
  end if;

  if not v_is_admin then
    -- Only Team can assign or change a substitute
    if tg_op = 'INSERT' and new.assigned_substitute_teacher_id is not null then
      raise exception 'Only Team administrators can assign a substitute.';
    end if;
    if tg_op = 'UPDATE' and new.assigned_substitute_teacher_id is distinct from old.assigned_substitute_teacher_id then
      raise exception 'Only Team administrators can assign or change a substitute.';
    end if;

    -- Instructors can only confirm their own teaching record
    if new.teaching_confirmed = true and (
      tg_op = 'INSERT'
      or old.teaching_confirmed is distinct from new.teaching_confirmed
      or old.actual_teacher_id is distinct from new.actual_teacher_id
    ) then
      v_caller_teacher_id := private_jtf.current_teacher_id();
      if v_caller_teacher_id is null or new.actual_teacher_id is distinct from v_caller_teacher_id then
        raise exception 'Instructors can only confirm their own teaching record.';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_class_meeting_rules on public.class_meetings;
create trigger trg_enforce_class_meeting_rules
before insert or update on public.class_meetings
for each row
execute function private_jtf.enforce_class_meeting_rules();

-- 6. RLS on class_meetings
alter table public.class_meetings enable row level security;

drop policy if exists "class meetings team admin manage" on public.class_meetings;
create policy "class meetings team admin manage"
on public.class_meetings
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

drop policy if exists "class meetings instructors read assigned" on public.class_meetings;
create policy "class meetings instructors read assigned"
on public.class_meetings
for select
to authenticated
using (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);

drop policy if exists "class meetings instructors insert assigned" on public.class_meetings;
create policy "class meetings instructors insert assigned"
on public.class_meetings
for insert
to authenticated
with check (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);

drop policy if exists "class meetings instructors update assigned" on public.class_meetings;
create policy "class meetings instructors update assigned"
on public.class_meetings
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

-- 7. Tighten class_session_substitutes RLS (team-only write, scoped instructor read)
alter table public.class_session_substitutes enable row level security;

drop policy if exists "Allow authenticated users full access to class_session_substitu" on public.class_session_substitutes;
drop policy if exists "class session substitutes team admin manage" on public.class_session_substitutes;
drop policy if exists "class session substitutes instructors read relevant" on public.class_session_substitutes;

create policy "class session substitutes team admin manage"
on public.class_session_substitutes
for all
to authenticated
using (public.is_team_admin())
with check (public.is_team_admin());

create policy "class session substitutes instructors read relevant"
on public.class_session_substitutes
for select
to authenticated
using (
  private_jtf.instructor_teaches_offering(offering_id)
  or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
);

-- 8. Allow instructors to read linked student showcases on show_information
drop policy if exists "show information instructors read linked student showcase" on public.show_information;
create policy "show information instructors read linked student showcase"
on public.show_information
for select
to authenticated
using (
  class_offering_id is not null
  and (
    private_jtf.instructor_teaches_offering(class_offering_id)
    or private_jtf.has_portal_role('instructor', array['admin', 'manager'])
  )
);

-- 9. Grant table permissions to authenticated role for class_meetings
grant select, insert, update, delete on public.class_meetings to authenticated;
grant usage, select on sequence public.class_meetings_meeting_id_seq to authenticated;
