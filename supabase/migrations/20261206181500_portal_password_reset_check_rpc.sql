create or replace function public.can_request_portal_password_reset(
  p_email text,
  p_portal_name text
)
returns boolean
language sql
stable
security definer
set search_path = 'public'
as $$
  select exists (
    select 1
    from public.portal_user_access p
    where lower(trim(p.login_email)) = lower(trim(coalesce(p_email, '')))
      and p.portal_name = lower(trim(coalesce(p_portal_name, '')))
      and p.is_active = true
  );
$$;

revoke all on function public.can_request_portal_password_reset(text, text) from public;
grant execute on function public.can_request_portal_password_reset(text, text) to anon, authenticated;
