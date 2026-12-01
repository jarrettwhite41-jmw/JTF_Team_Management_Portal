const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const admin = '00000000-0000-0000-0000-000000000001';
const member = '00000000-0000-0000-0000-000000000002';
const inactive = '00000000-0000-0000-0000-000000000003';

async function database(migration) {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.portal_user_access (auth_user_id uuid, portal_name text, is_active boolean, portal_role text);
    create table public.show_types (show_type_id integer primary key, show_type_name text);
    create table public.show_information (show_id integer primary key, show_date date, show_time time,
      program_category text, show_type_id integer references public.show_types);
    create table public.show_ticketing (show_id integer, platform text, external_event_id text,
      external_event_url text, total_capacity integer, sold_count integer, gross_revenue numeric,
      ticket_status text, updated_at timestamptz, unique (show_id, platform));
    insert into public.show_types values (1, 'The Big Show'), (2, 'JTF Presents');
    insert into public.show_information values
      (1, '2026-11-28', '21:00', 'standard', 1),
      (2, '2026-11-28', '21:00', 'standard', 1),
      (3, '2026-11-28', '21:00', 'jtf_presents', 2),
      (4, '2026-11-29', '21:00', 'standard', 1),
      (5, '2026-11-28', '21:00', null, 1);
    insert into public.portal_user_access values
      ('${admin}', 'team', true, 'admin'),
      ('${member}', 'team', true, 'cast'),
      ('${inactive}', 'team', false, 'admin');
    grant select on public.portal_user_access to service_role;
    grant select, update on public.show_types, public.show_information to service_role;
    grant select, insert, update on public.show_ticketing to service_role;
  `);
  for (const file of Array.isArray(migration) ? migration : [migration]) {
    await db.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations', file), 'utf8'));
  }
  await db.exec('set role service_role');
  return db;
}

test('Eventbrite confirmation is authorized, unique and rechecked atomically', async () => {
  const db = await database([
    '20261129211517_eventbrite_confirmed_links.sql',
    '20261201013836_eventbrite_verified_sync_state.sql',
    '20261201032635_eventbrite_automatic_matches.sql',
    '20261201041351_eventbrite_date_time_sync_eligibility.sql',
  ]);
  try {
    const confirm = (user, show, event, date, old = null) => db.query(
      'select public.confirm_eventbrite_link($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [user, show, event, 'The Big Show', date, '2026-11-28', '21:00', 'The Big Show', old, null],
    );
    await assert.rejects(confirm(member, 1, '100', '2026-11-28T21:00:00'), /admin or manager/);
    await assert.rejects(confirm(admin, 3, '100', '2026-11-28T21:00:00'), /eligible theater show/);
    await assert.rejects(confirm(admin, 1, '100', '2026-11-29T21:00:00'), /same date/);
    await assert.rejects(confirm(admin, 1, '100', '2026-11-28T20:00:00'), /same date and time/);
    await confirm(admin, 1, '100', '2026-11-28T21:00:00');
    await assert.rejects(confirm(admin, 2, '100', '2026-11-28T21:00:00'), /unique constraint/);
    await assert.rejects(confirm(admin, 1, '101', '2026-11-28T21:00:00'), /changed/);
    const sale = { show_id: 1, event_id: '100',
      event_start_local: '2026-11-28T21:00:00', external_event_url: '', total_capacity: 100,
      sold_count: 10, gross_revenue: 125, ticket_status: 'closed' };
    const save = (sales) => db.query('select public.save_confirmed_eventbrite_sales($1, $2::jsonb)',
      [member, JSON.stringify(sales)]);
    await save([sale]);
    assert.ok((await db.query('select last_synced_at from public.eventbrite_confirmed_links')).rows[0].last_synced_at);
    await db.query('select public.confirm_eventbrite_link($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [admin, 1, '100', 'The Big Show', '2026-11-28T21:00:00', '2026-11-28', '21:00', 'The Big Show', '100', '100']);
    assert.equal((await db.query('select last_synced_at from public.eventbrite_confirmed_links')).rows[0].last_synced_at, null);
    await save([sale]);
    await db.exec("update public.show_types set show_type_name = 'Renamed show' where show_type_id = 1");
    await save([{ ...sale, event_start_local: '2026-11-28T21:00:30', sold_count: 11 }]);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 11);
    await assert.rejects(save([{ ...sale, event_start_local: '2026-11-28T21:01:00' }]), /no longer confirmed/);
    await assert.rejects(save([{ ...sale, sold_count: 20 }, { ...sale, show_id: 2 }]), /no longer confirmed/);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 11);
    await db.exec("update public.show_information set show_time = '22:00' where show_id = 1");
    await assert.rejects(save([sale]), /no longer confirmed/);
    await assert.rejects(db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [member, 1, '100']), /admin or manager/);
    await assert.rejects(db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [admin, 1, 'wrong']), /changed/);
    await db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [admin, 1, '100']);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 11);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.eventbrite_confirmed_links'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('automatic Eventbrite matches use unique date and time and respect removals', async () => {
  const db = await database([
    '20261129211517_eventbrite_confirmed_links.sql',
    '20261201013836_eventbrite_verified_sync_state.sql',
    '20261201032635_eventbrite_automatic_matches.sql',
    '20261201041351_eventbrite_date_time_sync_eligibility.sql',
  ]);
  try {
    const sale = { show_id: 1, event_id: '100', event_name: 'Different title',
      event_start_local: '2026-11-28T21:00:00', external_event_url: '', total_capacity: 100,
      sold_count: 10, gross_revenue: 125, ticket_status: 'closed',
      automatic_match: true, expected_existing_event_id: null };
    const save = (update) => db.query('select public.save_confirmed_eventbrite_sales($1, $2::jsonb)',
      [member, JSON.stringify([update])]);
    await assert.rejects(save(sale), /automatic Eventbrite match/);
    await db.exec("update public.show_information set show_date = '2026-11-30' where show_id in (2, 5)");
    await assert.rejects(save({ ...sale, event_start_local: '2026-11-28T20:00:00' }), /automatic Eventbrite match/);
    await save(sale);
    assert.equal((await db.query('select match_method from public.eventbrite_confirmed_links')).rows[0].match_method, 'automatic');
    await db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [admin, 1, '100']);
    await assert.rejects(save({ ...sale, expected_existing_event_id: '100' }), /automatic Eventbrite match/);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 10);
  } finally {
    await db.close();
  }
});

test('Square allocations preserve item totals and reject stale, invalid or unauthorized edits', async () => {
  const db = await database('20261129212248_square_unassigned_sales.sql');
  try {
    const items = [{ order_id: 'order1', line_item_id: 'line1', sale_date: '2026-11-28',
      item_name: 'Show ticket', quantity: 3, amount_cents: 100 }];
    const ingest = (actor, values = items) => db.query(
      'select public.ingest_square_unassigned_items($1,$2::date[],$3::jsonb)',
      [actor, ['2026-11-28'], JSON.stringify(values)]);
    await assert.rejects(ingest(inactive), /Active Team/);
    await ingest(member);
    await ingest(member);
    await assert.rejects(ingest(member, [items[0], items[0]]), /Duplicate/);
    await assert.rejects(ingest(member, [{ ...items[0], amount_cents: 99 }]), /changed/);
    await assert.rejects(ingest(member, []), /missing/);
    let item = (await db.query('select * from public.square_unassigned_items')).rows[0];
    const allocate = (revision, values) => db.query(
      'select public.allocate_square_item($1,$2,$3,$4::jsonb)',
      [member, item.item_id, revision, JSON.stringify(values)]);
    await assert.rejects(allocate(item.revision, [{ show_id: 1, quantity: 4 }]), /exceed/);
    await assert.rejects(allocate(item.revision, [{ show_id: 3, quantity: 1 }]), /eligible show/);
    await assert.rejects(allocate(item.revision, [{ show_id: 4, quantity: 1 }]), /eligible show/);
    await allocate(item.revision, [{ show_id: 5, quantity: 1 }]);
    item = (await db.query('select * from public.square_unassigned_items')).rows[0];
    await allocate(item.revision, [{ show_id: 1, quantity: 1 }, { show_id: 2, quantity: 2 }]);
    const rows = (await db.query('select show_id, quantity, amount_cents from public.square_item_allocations order by show_id')).rows;
    assert.deepEqual(rows.map((r) => [r.show_id, r.quantity, Number(r.amount_cents)]), [[1, 1, 34], [2, 2, 66]]);
    await assert.rejects(allocate(item.revision, []), /changed/);
    item = (await db.query('select * from public.square_unassigned_items')).rows[0];
    await allocate(item.revision, [{ show_id: 2, quantity: 1 }]);
    const remaining = (await db.query('select quantity, amount_cents from public.square_item_allocations')).rows;
    assert.equal(remaining[0].quantity, 1);
    assert.equal(Number(remaining[0].amount_cents), 34);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.square_unassigned_items'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('ticketing records are limited to active Team users and cannot be truncated', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      create table public.portal_user_access (auth_user_id uuid, portal_name text, is_active boolean);
      insert into public.portal_user_access values
        ('${member}', 'team', true), ('${inactive}', 'team', false),
        ('${admin}', 'cast', true);
      alter table public.portal_user_access enable row level security;
      grant select on public.portal_user_access to authenticated;
      create policy own_access on public.portal_user_access for select to authenticated using (auth_user_id = auth.uid());
      create table public.show_ticketing (show_id integer primary key, sold_count integer);
      insert into public.show_ticketing values (1, 10);
      alter table public.show_ticketing enable row level security;
      grant all on public.show_ticketing to anon, authenticated, service_role;
      create policy "Allow authenticated manage show_ticketing" on public.show_ticketing for all to anon, authenticated using (true) with check (true);
      create policy "Allow authenticated read show_ticketing" on public.show_ticketing for select to anon, authenticated using (true);
    `);
    const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20261129214500_restrict_show_ticketing_access.sql'), 'utf8');
    await db.exec('create policy unexpected on public.show_ticketing for select to authenticated using (true)');
    await assert.rejects(db.exec(migration), /Unexpected show_ticketing policies/);
    assert.equal((await db.query("select count(*)::int as count from pg_policies where tablename = 'show_ticketing'")).rows[0].count, 3);
    await db.exec('drop policy unexpected on public.show_ticketing');
    await db.exec(migration);
    assert.equal((await db.query("select has_table_privilege('authenticated', 'public.show_ticketing', 'TRUNCATE') as allowed")).rows[0].allowed, false);
    assert.equal((await db.query("select has_table_privilege('anon', 'public.show_ticketing', 'TRUNCATE') as allowed")).rows[0].allowed, false);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.show_ticketing'), /permission denied/);
    await db.exec('reset role; set role authenticated');
    for (const [user, expected] of [[member, 1], [inactive, 0], [admin, 0], ['00000000-0000-0000-0000-000000000004', 0]]) {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
      assert.equal((await db.query('select * from public.show_ticketing')).rows.length, expected);
      if (!expected) {
        assert.equal((await db.query('update public.show_ticketing set sold_count = 99 where show_id = 1')).affectedRows, 0);
      }
    }
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [member]);
    await db.query('update public.show_ticketing set sold_count = 11 where show_id = 1');
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 11);
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 11);
  } finally {
    await db.close();
  }
});
