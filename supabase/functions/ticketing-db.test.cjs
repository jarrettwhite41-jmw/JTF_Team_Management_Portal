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
  ]);
  try {
    const confirm = (user, show, event, date, old = null) => db.query(
      'select public.confirm_eventbrite_link($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [user, show, event, 'The Big Show', date, '2026-11-28', '21:00', 'The Big Show', old, null],
    );
    await assert.rejects(confirm(member, 1, '100', '2026-11-28T21:00:00'), /admin or manager/);
    await assert.rejects(confirm(admin, 3, '100', '2026-11-28T21:00:00'), /eligible theater show/);
    await assert.rejects(confirm(admin, 1, '100', '2026-11-29T21:00:00'), /same date/);
    await confirm(admin, 1, '100', '2026-11-28T21:00:00');
    await assert.rejects(confirm(admin, 2, '100', '2026-11-28T21:00:00'), /unique constraint/);
    await assert.rejects(confirm(admin, 1, '101', '2026-11-28T21:00:00'), /changed/);
    const sale = { show_id: 1, event_id: '100', event_name: 'The Big Show',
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
    await assert.rejects(save([{ ...sale, sold_count: 20 }, { ...sale, show_id: 2 }]), /no longer confirmed/);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 10);
    await db.exec("update public.show_information set show_time = '22:00' where show_id = 1");
    await assert.rejects(save([sale]), /no longer confirmed/);
    await assert.rejects(db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [member, 1, '100']), /admin or manager/);
    await assert.rejects(db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [admin, 1, 'wrong']), /changed/);
    await db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [admin, 1, '100']);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 10);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.eventbrite_confirmed_links'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('automatic Eventbrite matches are atomic, rechecked, and stay blocked after removal', async () => {
  const db = await database([
    '20261129211517_eventbrite_confirmed_links.sql',
    '20261201013836_eventbrite_verified_sync_state.sql',
    '20261201032635_eventbrite_automatic_matches.sql',
  ]);
  try {
    await db.exec("update public.show_information set show_date = '2026-11-29' where show_id in (2, 5)");
    const sale = { show_id: 1, event_id: '100', event_name: '\tTHE  BIG SHOW\t',
      event_start_local: '2026-11-28T21:00:00', external_event_url: '', total_capacity: 100,
      sold_count: 10, gross_revenue: 125, ticket_status: 'closed',
      automatic_match: true, expected_existing_event_id: null };
    const save = (sales) => db.query('select public.save_confirmed_eventbrite_sales($1, $2::jsonb)',
      [member, JSON.stringify(sales)]);
    await assert.rejects(save([{ ...sale, event_start_local: '2026-11-28T21:00:01' }]), /needs review/);
    await db.exec("update public.show_information set show_date = '2026-11-28' where show_id = 2");
    await assert.rejects(save([sale]), /needs review/);
    await db.exec("update public.show_information set show_date = '2026-11-29' where show_id = 2");
    await assert.rejects(save([sale, { ...sale, show_id: 4, event_id: '101' }]), /needs review/);
    assert.equal((await db.query('select * from public.eventbrite_confirmed_links')).rows.length, 0);
    assert.equal((await db.query('select * from public.show_ticketing')).rows.length, 0);
    await save([sale]);
    let link = (await db.query('select match_method, last_synced_at from public.eventbrite_confirmed_links')).rows[0];
    assert.equal(link.match_method, 'automatic');
    assert.ok(link.last_synced_at);
    await db.query('select public.confirm_eventbrite_link($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [admin, 1, '100', '\tTHE  BIG SHOW\t', '2026-11-28T21:00:00', '2026-11-28', '21:00', 'The Big Show', '100', '100']);
    assert.equal((await db.query('select match_method from public.eventbrite_confirmed_links')).rows[0].match_method, 'manual');
    await db.query('select public.unconfirm_eventbrite_link($1,$2,$3)', [admin, 1, '100']);
    await assert.rejects(save([{ ...sale, expected_existing_event_id: '100' }]), /needs review/);
    assert.equal((await db.query('select sold_count from public.show_ticketing')).rows[0].sold_count, 10);
    await db.query('select public.confirm_eventbrite_link($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [admin, 1, '100', '\tTHE  BIG SHOW\t', '2026-11-28T21:00:00', '2026-11-28', '21:00', 'The Big Show', null, '100']);
    link = (await db.query('select match_method, last_synced_at from public.eventbrite_confirmed_links')).rows[0];
    assert.equal(link.match_method, 'manual');
    assert.equal(link.last_synced_at, null);
    assert.equal((await db.query('select * from public.eventbrite_auto_match_blocks')).rows.length, 0);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.eventbrite_auto_match_blocks'), /permission denied/);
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
