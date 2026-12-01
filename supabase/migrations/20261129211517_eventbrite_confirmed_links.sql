create table public.eventbrite_confirmed_links (
  show_id integer primary key references public.show_information(show_id) on delete cascade,
  event_id text not null unique check (length(btrim(event_id)) > 0),
  event_name text not null check (length(btrim(event_name)) > 0),
  event_start_local text not null check (length(event_start_local) >= 16),
  show_date date not null,
  show_time time,
  show_type_name text not null,
  confirmed_by uuid not null,
  confirmed_at timestamptz not null default now()
);

alter table public.eventbrite_confirmed_links enable row level security;
revoke all on public.eventbrite_confirmed_links from public, anon, authenticated;
grant select, insert, update, delete on public.eventbrite_confirmed_links to service_role;

create function public.confirm_eventbrite_link(
  p_user_id uuid,
  p_show_id integer,
  p_event_id text,
  p_event_name text,
  p_event_start_local text,
  p_expected_show_date date,
  p_expected_show_time time,
  p_expected_show_type_name text,
  p_expected_confirmed_event_id text,
  p_expected_existing_event_id text
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_show record;
  v_confirmed_event_id text;
  v_existing_event_id text;
begin
  if not exists (
    select 1 from public.portal_user_access
    where auth_user_id = p_user_id and portal_name = 'team' and is_active
      and portal_role in ('admin', 'manager')
  ) then
    raise exception 'Active Team admin or manager access is required.';
  end if;

  if nullif(btrim(p_event_id), '') is null or nullif(btrim(p_event_name), '') is null
      or p_event_start_local is null or length(p_event_start_local) < 16 then
    raise exception 'Eventbrite event identity, name, and start time are required.';
  end if;

  select s.show_date, s.show_time, s.program_category, t.show_type_name
    into v_show
    from public.show_information s
    join public.show_types t on t.show_type_id = s.show_type_id
    where s.show_id = p_show_id
    for update of s for share of t;
  if not found or v_show.program_category = 'jtf_presents'
      or lower(btrim(v_show.show_type_name)) = 'jtf presents' then
    raise exception 'An eligible theater show is required.';
  end if;
  if left(p_event_start_local, 10) <> v_show.show_date::text then
    raise exception 'The Eventbrite event and show must have the same date.';
  end if;
  if v_show.show_date is distinct from p_expected_show_date
      or v_show.show_time is distinct from p_expected_show_time
      or v_show.show_type_name is distinct from p_expected_show_type_name then
    raise exception 'The show changed. Refresh and review it again.';
  end if;

  select event_id into v_confirmed_event_id
    from public.eventbrite_confirmed_links where show_id = p_show_id for update;
  if v_confirmed_event_id is distinct from p_expected_confirmed_event_id then
    raise exception 'The confirmed link changed. Refresh and review it again.';
  end if;
  select external_event_id into v_existing_event_id
    from public.show_ticketing
    where show_id = p_show_id and platform = 'eventbrite' for update;
  if v_existing_event_id is distinct from p_expected_existing_event_id then
    raise exception 'The existing link changed. Refresh and review it again.';
  end if;

  insert into public.eventbrite_confirmed_links
    (show_id, event_id, event_name, event_start_local, show_date, show_time, show_type_name, confirmed_by)
  values
    (p_show_id, p_event_id, p_event_name, p_event_start_local,
     v_show.show_date, v_show.show_time, v_show.show_type_name, p_user_id)
  on conflict (show_id) do update set
    event_id = excluded.event_id,
    event_name = excluded.event_name,
    event_start_local = excluded.event_start_local,
    show_date = excluded.show_date,
    show_time = excluded.show_time,
    show_type_name = excluded.show_type_name,
    confirmed_by = excluded.confirmed_by,
    confirmed_at = now();
end;
$$;

revoke all on function public.confirm_eventbrite_link(uuid, integer, text, text, text, date, time, text, text, text)
  from public, anon, authenticated;
grant execute on function public.confirm_eventbrite_link(uuid, integer, text, text, text, date, time, text, text, text)
  to service_role;

create function public.unconfirm_eventbrite_link(p_user_id uuid, p_show_id integer, p_expected_event_id text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.portal_user_access
    where auth_user_id = p_user_id and portal_name = 'team' and is_active
      and portal_role in ('admin', 'manager')
  ) then
    raise exception 'Active Team admin or manager access is required.';
  end if;
  perform 1 from public.show_information where show_id = p_show_id for update;
  delete from public.eventbrite_confirmed_links
    where show_id = p_show_id and event_id = p_expected_event_id;
  if not found then
    raise exception 'The confirmed link changed. Refresh and review it again.';
  end if;
end;
$$;

revoke all on function public.unconfirm_eventbrite_link(uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.unconfirm_eventbrite_link(uuid, integer, text) to service_role;

create function public.save_confirmed_eventbrite_sales(p_user_id uuid, p_updates jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_update record;
  v_saved integer := 0;
begin
  if not exists (
    select 1 from public.portal_user_access
    where auth_user_id = p_user_id and portal_name = 'team' and is_active
  ) then
    raise exception 'Active Team portal access is required.';
  end if;
  if jsonb_typeof(p_updates) is distinct from 'array' then
    raise exception 'Invalid Eventbrite sales update.';
  end if;
  if (select count(*) <> count(distinct value->>'show_id')
      from jsonb_array_elements(p_updates)) then
    raise exception 'Duplicate Eventbrite show updates.';
  end if;

  for v_update in
    select * from jsonb_to_recordset(p_updates) as u(
      show_id integer, event_id text, event_name text, event_start_local text,
      external_event_url text, total_capacity integer, sold_count integer,
      gross_revenue numeric, ticket_status text
    ) order by show_id
  loop
    if v_update.show_id is null or v_update.event_id is null
        or v_update.event_name is null or v_update.event_start_local is null
        or v_update.total_capacity is null or v_update.total_capacity < 0
        or v_update.sold_count is null or v_update.sold_count < 0
        or v_update.gross_revenue is null or v_update.gross_revenue < 0
        or v_update.ticket_status not in ('open', 'closed')
        or v_update.ticket_status is null then
      raise exception 'Invalid Eventbrite sales update.';
    end if;

    perform 1 from public.show_information s
      join public.show_types t on t.show_type_id = s.show_type_id
      where s.show_id = v_update.show_id for update of s for share of t;
    if not exists (
      select 1
      from public.eventbrite_confirmed_links c
      join public.show_information s on s.show_id = c.show_id
      join public.show_types t on t.show_type_id = s.show_type_id
      where c.show_id = v_update.show_id and c.event_id = v_update.event_id
        and c.event_name = v_update.event_name and c.event_start_local = v_update.event_start_local
        and c.show_date = s.show_date and c.show_time is not distinct from s.show_time
        and c.show_type_name = t.show_type_name and s.program_category <> 'jtf_presents'
        and lower(btrim(t.show_type_name)) <> 'jtf presents'
        and left(v_update.event_start_local, 10) = s.show_date::text
    ) then
      raise exception 'An Eventbrite link changed or is no longer confirmed.';
    end if;

    insert into public.show_ticketing
      (show_id, platform, external_event_id, external_event_url, total_capacity,
       sold_count, gross_revenue, ticket_status, updated_at)
    values
      (v_update.show_id, 'eventbrite', v_update.event_id, v_update.external_event_url,
       v_update.total_capacity, v_update.sold_count, v_update.gross_revenue, v_update.ticket_status, now())
    on conflict (show_id, platform) do update set
      external_event_id = excluded.external_event_id,
      external_event_url = excluded.external_event_url,
      total_capacity = excluded.total_capacity,
      sold_count = excluded.sold_count,
      gross_revenue = excluded.gross_revenue,
      ticket_status = excluded.ticket_status,
      updated_at = excluded.updated_at;
    v_saved := v_saved + 1;
  end loop;
  return v_saved;
end;
$$;

revoke all on function public.save_confirmed_eventbrite_sales(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_confirmed_eventbrite_sales(uuid, jsonb)
  to service_role;