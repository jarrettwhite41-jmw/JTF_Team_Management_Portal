begin;

do $$
begin
  if (select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'portal_user_access') <> 4
     or not exists (select 1 from pg_policies
       where schemaname = 'public' and tablename = 'portal_user_access'
         and policyname = 'pua self-link auth user by email' and cmd = 'UPDATE')
     or not exists (select 1 from pg_policies
       where schemaname = 'public' and tablename = 'portal_user_access'
         and policyname = 'team admin manage portal user access'
         and cmd = 'ALL' and qual = 'is_team_admin()'
         and with_check = 'is_team_admin()') then
    raise exception 'Portal access policies differ from the audited baseline; review before applying.';
  end if;
end;
$$;

-- Existing linked users retain access; first-time linking is unavailable until
-- a narrowly authorized replacement is deployed.
drop policy "pua self-link auth user by email" on public.portal_user_access;

commit;