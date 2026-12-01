do $$
begin
  if (select count(*) from pg_catalog.pg_policies
      where schemaname = 'public' and tablename = 'show_ticketing') <> 2
    or not exists (
      select 1 from pg_catalog.pg_policies
      where schemaname = 'public' and tablename = 'show_ticketing'
        and policyname = 'Allow authenticated manage show_ticketing'
        and roles @> array['anon', 'authenticated']::name[]
        and cardinality(roles) = 2 and cmd = 'ALL'
        and qual = 'true' and with_check = 'true'
    )
    or not exists (
      select 1 from pg_catalog.pg_policies
      where schemaname = 'public' and tablename = 'show_ticketing'
        and policyname = 'Allow authenticated read show_ticketing'
        and roles @> array['anon', 'authenticated']::name[]
        and cardinality(roles) = 2 and cmd = 'SELECT' and qual = 'true'
    ) then
    raise exception 'Unexpected show_ticketing policies; review access before applying this migration.';
  end if;
end;
$$;

drop policy "Allow authenticated manage show_ticketing" on public.show_ticketing;
drop policy "Allow authenticated read show_ticketing" on public.show_ticketing;

revoke all on public.show_ticketing from public, anon, authenticated;
grant select, insert, update, delete on public.show_ticketing to authenticated;

create policy "active team access to show ticketing"
on public.show_ticketing
for all
to authenticated
using (
  exists (
    select 1 from public.portal_user_access p
    where p.auth_user_id = (select auth.uid()) and p.portal_name = 'team' and p.is_active
  )
)
with check (
  exists (
    select 1 from public.portal_user_access p
    where p.auth_user_id = (select auth.uid()) and p.portal_name = 'team' and p.is_active
  )
);