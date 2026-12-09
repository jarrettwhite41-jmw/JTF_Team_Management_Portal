alter table if exists public.show_information
  add column if not exists guest_director_personnel_id integer references public.personnel(personnel_id) on delete set null;

create index if not exists idx_show_information_guest_director_personnel_id
  on public.show_information (guest_director_personnel_id)
  where guest_director_personnel_id is not null;

create or replace function public.list_show_director_names(p_show_ids integer[])
returns table(show_id integer, director_name text)
language plpgsql
security definer
set search_path to 'public'
as $function$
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
    left join public.directors d on d.director_id = s.director_id
    join public.personnel p on p.personnel_id = coalesce(d.personnel_id, s.guest_director_personnel_id)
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
$function$;
