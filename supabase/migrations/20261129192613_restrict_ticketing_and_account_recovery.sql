begin;

do $$
begin
  if (select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'ticketing_integrations') <> 2
     or not exists (select 1 from pg_policies
       where schemaname = 'public' and tablename = 'ticketing_integrations'
         and policyname = 'Allow authenticated manage ticketing_integrations')
     or not exists (select 1 from pg_policies
       where schemaname = 'public' and tablename = 'ticketing_integrations'
         and policyname = 'Allow authenticated read ticketing_integrations') then
    raise exception 'Ticketing policies differ from the audited baseline; review before applying.';
  end if;
end;
$$;

-- Emergency containment: account recovery is disabled until it is redesigned
-- with verified authorization and a safe authentication update workflow.
revoke execute on function public.get_account_mismatches()
  from public, anon, authenticated;
revoke execute on function public.fix_auth_email_mismatch(uuid, integer)
  from public, anon, authenticated;

-- Preserve service-role access for the Square sync function. Browser access is
-- limited to active Team admins and managers until credentials are moved out
-- of the browser-facing table.
drop policy if exists "Allow authenticated manage ticketing_integrations"
  on public.ticketing_integrations;
drop policy if exists "Allow authenticated read ticketing_integrations"
  on public.ticketing_integrations;

create policy "team admins manage ticketing integrations"
  on public.ticketing_integrations
  for all
  to authenticated
  using (public.is_team_admin())
  with check (public.is_team_admin());

commit;
