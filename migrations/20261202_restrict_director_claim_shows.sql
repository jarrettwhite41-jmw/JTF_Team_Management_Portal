-- Prevent directors from claiming JTF Presents or Student shows via RPC.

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

  update public.show_information si
  set director_id = v_director_id,
      updated_at = now()
  where si.show_id = p_show_id
    and si.director_id is null
    and si.show_date >= current_date
    and coalesce(lower(trim(si.program_category)), 'standard') <> 'jtf_presents'
    and coalesce(lower(trim(si.workflow_profile)), 'default') <> 'jtf_presents'
    and not exists (
      select 1
      from public.show_types st
      where st.show_type_id = si.show_type_id
        and (
          lower(trim(st.show_type_name)) like '%jtf presents%'
          or lower(trim(st.show_type_name)) like '%student%'
        )
    )
  returning si.show_id into p_show_id;

  if not found then
    raise exception 'This show is no longer available to claim or cannot be claimed by a director.';
  end if;

  return p_show_id;
end;
$$;

revoke all on function public.claim_show_as_director(integer) from public;
grant execute on function public.claim_show_as_director(integer) to authenticated;
