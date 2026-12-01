const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

class FixedDate extends Date {
  constructor(value) { super(value === undefined ? '2026-12-05T12:00:00Z' : value); }
  static now() { return new Date('2026-12-05T12:00:00Z').getTime(); }
}

function setup(fetchPage, writeError = null, shows = [{ show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', venue: null, show_types: null }], fetchRefunds = async () => new Response(JSON.stringify({ refunds: [] })), managed = [], allocations = []) {
  let handler;
  const writes = [];
  const environment = {
    SUPABASE_URL: 'https://example.invalid',
    SUPABASE_ANON_KEY: 'test-anon',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service',
  };
  const authClient = { auth: { getUser: async () => ({ data: { user: { id: 'user-id' } }, error: null }) } };
  const serviceClient = {
    from(table) {
      const query = {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        maybeSingle: async () => ({ data: { access_id: 1 }, error: null }),
        single: async () => ({ data: { api_key: 'test-key', location_id: 'test-location', is_active: true }, error: null }),
        returns: async () => ({
          data: table === 'square_unassigned_items' ? managed : shows,
          count: table === 'square_unassigned_items' ? managed.length : shows.length,
          error: null,
        }),
        upsert: async (data) => { writes.push({ table, data }); return { error: writeError }; },
        update(data) { writes.push({ table, data }); return this; },
        then(resolve) {
          const data = table === 'square_unassigned_items' ? managed : table === 'square_item_allocations' ? allocations : null;
          return Promise.resolve({ data, count: data ? data.length : null, error: null }).then(resolve);
        },
      };
      return query;
    },
    async rpc(name, data) {
      writes.push({ table: name, data });
      return { data: null, error: writeError };
    },
  };
  vm.runInNewContext(compiled, {
    require: () => ({ createClient: (_url, key) => key === environment.SUPABASE_ANON_KEY ? authClient : serviceClient }),
    exports: {},
    Deno: { env: { get: (name) => environment[name] }, serve: (callback) => { handler = callback; } },
    fetch: (url, options) => String(url).includes('/v2/refunds') ? fetchRefunds(url, options) : fetchPage(url, options),
    Request,
    Response,
    URL,
    Date: FixedDate,
    Error,
    console,
  });
  return { handler, writes };
}

const request = () => new Request('https://example.invalid', { method: 'POST', headers: { Authorization: 'Bearer test' } });
const order = (amount) => ({
  id: `order-${amount}`,
  created_at: '2026-12-02T01:00:00Z',
  line_items: [{ uid: `line-${amount}`, name: 'Big Show', quantity: '1', total_money: { amount, currency: 'USD' } }],
});

test('Square totals include every provider page', async () => {
  const pages = [];
  const { handler, writes } = setup(async (_url, options) => {
    const body = JSON.parse(options.body);
    pages.push(body.cursor || 'first');
    return new Response(JSON.stringify(body.cursor
      ? { orders: [order(500)] }
      : { orders: [order(1000)], cursor: 'next' }));
  });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.deepEqual(pages, ['first', 'next']);
  const update = writes.find((item) => item.table === 'show_ticketing');
  assert.equal(update.data[0].sold_count, 2);
  assert.equal(update.data[0].gross_revenue, 15);
});

test('Square page failure causes no writes', async () => {
  const { handler, writes } = setup(async (_url, options) => JSON.parse(options.body).cursor
    ? new Response('Error', { status: 503 })
    : new Response(JSON.stringify({ orders: [order(1000)], cursor: 'next' })));
  assert.equal((await handler(request())).status, 502);
  assert.equal(writes.length, 0);
});

test('Square write failures are not reported as success', async () => {
  const { handler, writes } = setup(
    async () => new Response(JSON.stringify({ orders: [order(1000)] })),
    { message: 'write failed' },
  );
  assert.equal((await handler(request())).status, 500);
  assert.equal(writes.length, 1);
});

test('matches a theater show by date even when a JTF Presents show shares that date', async () => {
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-01', show_time: '22:00:00', program_category: 'jtf_presents', show_types: null },
  ];
  const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [order(1000)] })), null, shows);
  const response = await handler(request());
  assert.equal(response.status, 200);
  const update = writes.find((item) => item.table === 'show_ticketing');
  assert.equal(update.data[0].show_id, 1);
  assert.equal(update.data[0].sold_count, 1);
});

test('does not guess between multiple theater shows on the same date', async () => {
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-01', show_types: { show_type_name: 'Friday Night Live' } },
  ];
  const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [order(1000)] })), null, shows);
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /1 ticket items were sent to the unassigned sales pot/);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  assert.equal(writes.find((item) => item.table === 'ingest_square_unassigned_items').data.p_items[0].order_id, 'order-1000');
});

test('does not attribute Square sales to a JTF Presents show', async () => {
  const shows = [{ show_id: 2, show_date: '2026-12-01', program_category: 'jtf_presents' }];
  const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [order(1000)] })), null, shows);
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).syncedShows, 0);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  assert.equal(writes.some((item) => item.table === 'ingest_square_unassigned_items'), false);
});

test('ignores Square orders on dates without an eligible portal show', async () => {
  const shows = [{ show_id: 1, show_date: '2026-12-02', show_time: '20:00:00', show_types: { show_type_name: 'Big Show' } }];
  const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [order(1000)] })), null, shows);
  const response = await handler(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.syncedShows, 0);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  assert.equal(writes.some((item) => item.table === 'ingest_square_unassigned_items'), false);
});

test('does not write sales when a Square order contains a refund or return', async () => {
  for (const field of ['refunds', 'returns']) {
    const refunded = { ...order(1000), [field]: [{}] };
    const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [order(500), refunded] })));
    const response = await handler(request());
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /refund or return/);
    assert.equal(writes.length, 0);
  }
});

test('ignores refunds for non-theater items or unlisted show dates', async () => {
  const { handler, writes } = setup(
    async () => new Response(JSON.stringify({ orders: [order(1000)] })),
    null,
    undefined,
    async () => new Response(JSON.stringify({ refunds: [{ status: 'COMPLETED', order_id: 'unrelated-bar-order' }] })),
  );
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(writes.find((item) => item.table === 'show_ticketing').data[0].sold_count, 1);
});

test('stops without writes when a separate refund affects an order', async () => {
  const { handler, writes } = setup(
    async () => new Response(JSON.stringify({ orders: [order(1000)] })),
    null,
    undefined,
    async () => new Response(JSON.stringify({ refunds: [{ status: 'COMPLETED', order_id: 'order-1000' }] })),
  );
  const response = await handler(request());
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /refund needing review/);
  assert.equal(writes.length, 0);
});

test('excludes refunds only when a current order contains exclusively JTF Presents items', async () => {
  const excluded = { ...order(500), line_items: [
    { uid: 'presents', name: 'JTF Presents', quantity: '1', total_money: { amount: 500, currency: 'USD' } },
  ], refunds: [{}] };
  const refunds = async () => new Response(JSON.stringify({
    refunds: [{ status: 'COMPLETED', order_id: excluded.id }],
  }));
  const fetchOrders = async () => new Response(JSON.stringify({ orders: [order(1000), excluded] }));
  const { handler, writes } = setup(fetchOrders, null, undefined, refunds);
  assert.equal((await handler(request())).status, 200);
  assert.equal(writes.find((item) => item.table === 'show_ticketing').data[0].sold_count, 1);

  const tracked = setup(fetchOrders, null, undefined, refunds, [{ sale_date: '2026-12-01', order_id: excluded.id }]);
  assert.equal((await tracked.handler(request())).status, 500);
  assert.equal(tracked.writes.length, 0);

  const exchange = setup(async () => new Response(JSON.stringify({
    orders: [{ ...excluded, returns: [{ source_order_id: 'theater-order' }] }],
  })), null, undefined, refunds);
  assert.equal((await exchange.handler(request())).status, 500);
  assert.equal(exchange.writes.length, 0);
});

test('checks every refund page and stops if lookup fails', async () => {
  for (const failure of ['second-page', 'permission']) {
    let calls = 0;
    const { handler, writes } = setup(
      async () => new Response(JSON.stringify({ orders: [order(1000)] })),
      null,
      undefined,
      async () => {
        calls++;
        if (failure === 'permission') return new Response('', { status: 403 });
        return new Response(JSON.stringify(calls === 1
          ? { refunds: [], cursor: 'next' }
          : { refunds: [{ status: 'PENDING', order_id: 'order-1000' }] }));
      },
    );
    const response = await handler(request());
    assert.equal(response.status, 500);
    assert.equal(calls, failure === 'permission' ? 1 : 2);
    assert.equal(writes.length, 0);
  }
});

test('reports items excluded by the current ticket-name classifier', async () => {
  const { handler, writes } = setup(async () => new Response(JSON.stringify({
    orders: [{ ...order(1000), line_items: [{ name: 'General Admission', quantity: '1', total_money: { amount: 1000 } }] }],
  })));
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /1 other or unrecognized line items were not included/);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('counts the confirmed theater item names but excludes JTF Presents', async () => {
  const names = [' Dale Improv ', 'fnl', 'BIG SHOW', 'JTF Presents', 'JTF Presents Ticket'];
  const items = names.map((name, i) => ({
    uid: `line-${i}`, name, quantity: '1', total_money: { amount: 1000, currency: 'USD' },
  }));
  const { handler, writes } = setup(async () => new Response(JSON.stringify({
    orders: [{ ...order(1000), line_items: items }],
  })));
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /2 other or unrecognized line items were not included/);
  const update = writes.find((item) => item.table === 'show_ticketing');
  assert.equal(update.data[0].sold_count, 3);
  assert.equal(update.data[0].gross_revenue, 30);
});

test('rejects invalid quantities and non-USD amounts instead of saving totals', async () => {
  for (const change of [
    { quantity: '0' }, { quantity: '1.5' }, { quantity: '-1' },
    { total_money: { amount: -100, currency: 'USD' } },
    { total_money: { amount: 100, currency: 'CAD' } },
  ]) {
    const item = { ...order(1000).line_items[0], ...change };
    const { handler, writes } = setup(async () => new Response(JSON.stringify({
      orders: [{ ...order(1000), line_items: [item] }],
    })));
    assert.equal((await handler(request())).status, 500);
    assert.equal(writes.length, 0);
  }
});

test('allows an active Team user to review and split Square items without calling Square', async () => {
  const items = [{ item_id: 'item', sale_date: '2026-12-01' }];
  const allocations = [{ item_id: 'item', show_id: 1, quantity: 1, amount_cents: 500 }];
  const { handler, writes } = setup(() => { throw new Error('Unexpected Square request'); }, null, undefined, undefined, items, allocations);
  const makeRequest = (body) => new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const review = await handler(makeRequest({ mode: 'review' }));
  assert.equal(review.status, 200);
  assert.equal((await review.json()).items[0].item_id, 'item');
  assert.equal(writes.length, 0);
  const save = await handler(makeRequest({ mode: 'allocate', itemId: 'item', revision: 'revision',
    allocations: [{ show_id: 1, quantity: 1 }, { show_id: 2, quantity: 1 }] }));
  assert.equal(save.status, 200);
  assert.equal(writes[0].table, 'allocate_square_item');
  assert.equal(writes[0].data.p_allocations.length, 2);
});

test('continues collecting a managed date even if only one show remains', async () => {
  const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [order(1000)] })),
    null, undefined, undefined, [{ sale_date: '2026-12-01' }]);
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  assert.equal(writes.find((item) => item.table === 'ingest_square_unassigned_items').data.p_items.length, 1);
});

test('does not ignore a refund for a previously collected order outside the current order window', async () => {
  let refundStart;
  const { handler, writes } = setup(
    async () => new Response(JSON.stringify({ orders: [] })),
    null, undefined,
    async (url) => {
      refundStart = url.searchParams.get('begin_time');
      return new Response(JSON.stringify({ refunds: [{ status: 'COMPLETED', order_id: 'old-order' }] }));
    },
    [{ sale_date: '2025-01-01', order_id: 'old-order' }],
  );
  const response = await handler(request());
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /refund needing review/);
  assert.equal(writes.length, 0);
  assert.equal(refundStart, '2024-12-31T00:00:00.000Z');
});

test('does not attribute orders from the partially queried boundary date', async () => {
  const boundaryOrder = { ...order(1000), created_at: '2026-09-06T23:00:00Z' };
  const shows = [{ show_id: 1, show_date: '2026-09-06', show_types: { show_type_name: 'Big Show' } }];
  const { handler, writes } = setup(async () => new Response(JSON.stringify({ orders: [boundaryOrder] })), null, shows);
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  assert.equal(writes.some((item) => item.table === 'ingest_square_unassigned_items'), false);
});
