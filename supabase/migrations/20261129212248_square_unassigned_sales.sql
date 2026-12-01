create table public.square_unassigned_items (
  item_id uuid primary key default gen_random_uuid(),
  order_id text not null,
  line_item_id text not null,
  sale_date date not null,
  item_name text not null,
  quantity integer not null check (quantity > 0),
  amount_cents bigint not null check (amount_cents >= 0),
  revision uuid not null default gen_random_uuid(),
  unique (order_id, line_item_id)
);

create index square_unassigned_items_sale_date_idx on public.square_unassigned_items (sale_date);

create table public.square_item_allocations (
  item_id uuid not null references public.square_unassigned_items(item_id) on delete restrict,
  show_id integer not null references public.show_information(show_id) on delete restrict,
  quantity integer not null check (quantity > 0),
  amount_cents bigint not null check (amount_cents >= 0),
  assigned_by uuid not null,
  assigned_at timestamptz not null default now(),
  primary key (item_id, show_id)
);

create index square_item_allocations_show_id_idx on public.square_item_allocations (show_id);
alter table public.square_unassigned_items enable row level security;
alter table public.square_item_allocations enable row level security;
revoke all on public.square_unassigned_items, public.square_item_allocations from public, anon, authenticated;
grant select, insert, update on public.square_unassigned_items to service_role;
grant select, insert, update, delete on public.square_item_allocations to service_role;

create function public.ingest_square_unassigned_items(p_user_id uuid, p_dates date[], p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item record;
  v_existing record;
begin
  if not exists (
    select 1 from public.portal_user_access
    where auth_user_id = p_user_id and portal_name = 'team' and is_active
  ) then
    raise exception 'Active Team portal access is required.';
  end if;
  if p_dates is null or array_position(p_dates, null) is not null
      or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Invalid Square sales snapshot.';
  end if;
  if (select count(*) <> count(distinct (value->>'order_id', value->>'line_item_id'))
      from jsonb_array_elements(p_items)) then
    raise exception 'Duplicate Square sales items.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('square_unassigned_ingest'));
  if exists (
    select 1 from public.square_unassigned_items i
    where i.sale_date = any(p_dates)
      and not exists (
        select 1 from jsonb_to_recordset(p_items) as p(order_id text, line_item_id text)
        where p.order_id = i.order_id and p.line_item_id = i.line_item_id
      )
  ) then
    raise exception 'A previously recorded Square item is missing. Review is required before syncing.';
  end if;
  for v_item in
    select * from jsonb_to_recordset(p_items) as p(
      order_id text, line_item_id text, sale_date date, item_name text, quantity integer, amount_cents bigint
    ) order by order_id, line_item_id
  loop
    if nullif(btrim(v_item.order_id), '') is null or nullif(btrim(v_item.line_item_id), '') is null
        or nullif(btrim(v_item.item_name), '') is null or v_item.sale_date is null
        or not (v_item.sale_date = any(p_dates)) or v_item.quantity is null or v_item.quantity <= 0
        or v_item.amount_cents is null or v_item.amount_cents < 0 then
      raise exception 'Invalid Square sales item.';
    end if;
    insert into public.square_unassigned_items
      (order_id, line_item_id, sale_date, item_name, quantity, amount_cents)
    values
      (v_item.order_id, v_item.line_item_id, v_item.sale_date, v_item.item_name, v_item.quantity, v_item.amount_cents)
    on conflict (order_id, line_item_id) do nothing;
    select * into v_existing from public.square_unassigned_items
      where order_id = v_item.order_id and line_item_id = v_item.line_item_id for update;
    if v_existing.sale_date is distinct from v_item.sale_date
        or v_existing.item_name is distinct from v_item.item_name
        or v_existing.quantity is distinct from v_item.quantity
        or v_existing.amount_cents is distinct from v_item.amount_cents then
      raise exception 'A recorded Square item changed. Review is required before syncing.';
    end if;
  end loop;
end;
$$;

create function public.allocate_square_item(
  p_user_id uuid, p_item_id uuid, p_expected_revision uuid, p_allocations jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item public.square_unassigned_items%rowtype;
  v_allocation record;
  v_total bigint := 0;
  v_remainder bigint;
  v_revision uuid;
begin
  if not exists (
    select 1 from public.portal_user_access
    where auth_user_id = p_user_id and portal_name = 'team' and is_active
  ) then
    raise exception 'Active Team portal access is required.';
  end if;
  if jsonb_typeof(p_allocations) is distinct from 'array' then
    raise exception 'Invalid Square allocation.';
  end if;
  select * into v_item from public.square_unassigned_items where item_id = p_item_id for update;
  if not found or v_item.revision is distinct from p_expected_revision then
    raise exception 'The Square item changed. Refresh and review it again.';
  end if;
  if (select count(*) <> count(distinct value->>'show_id') from jsonb_array_elements(p_allocations)) then
    raise exception 'Duplicate Square show allocations.';
  end if;
  for v_allocation in
    select * from jsonb_to_recordset(p_allocations) as a(show_id integer, quantity integer) order by show_id
  loop
    if v_allocation.show_id is null or v_allocation.quantity is null or v_allocation.quantity <= 0 then
      raise exception 'Invalid Square allocation.';
    end if;
    perform 1 from public.show_information s
      join public.show_types t on t.show_type_id = s.show_type_id
      where s.show_id = v_allocation.show_id and s.show_date = v_item.sale_date
        and s.program_category is distinct from 'jtf_presents' and lower(btrim(t.show_type_name)) <> 'jtf presents'
      for share of s, t;
    if not found then
      raise exception 'Square tickets can only be assigned to an eligible show on their sale date.';
    end if;
    v_total := v_total + v_allocation.quantity;
  end loop;
  if v_total > v_item.quantity then
    raise exception 'Square allocations exceed the number of tickets in the item.';
  end if;

  delete from public.square_item_allocations where item_id = p_item_id;
  v_remainder := v_item.amount_cents % v_item.quantity;
  for v_allocation in
    select * from jsonb_to_recordset(p_allocations) as a(show_id integer, quantity integer) order by show_id
  loop
    insert into public.square_item_allocations (item_id, show_id, quantity, amount_cents, assigned_by)
    values (p_item_id, v_allocation.show_id, v_allocation.quantity,
      (v_item.amount_cents / v_item.quantity) * v_allocation.quantity
        + least(v_remainder, v_allocation.quantity), p_user_id);
    v_remainder := greatest(0, v_remainder - v_allocation.quantity);
  end loop;
  v_revision := gen_random_uuid();
  update public.square_unassigned_items set revision = v_revision where item_id = p_item_id;
  return v_revision;
end;
$$;

revoke all on function public.ingest_square_unassigned_items(uuid, date[], jsonb) from public, anon, authenticated;
revoke all on function public.allocate_square_item(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_square_unassigned_items(uuid, date[], jsonb) to service_role;
grant execute on function public.allocate_square_item(uuid, uuid, uuid, jsonb) to service_role;