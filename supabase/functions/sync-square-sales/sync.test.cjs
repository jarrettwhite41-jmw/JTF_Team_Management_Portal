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

function setup(fetchPage, writeError = null) {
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
          data: [{ show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', venue: null, show_types: null }],
          count: 1,
          error: null,
        }),
        upsert: async (data) => { writes.push({ table, data }); return { error: writeError }; },
        update(data) { writes.push({ table, data }); return this; },
        then(resolve) { return Promise.resolve({ error: null }).then(resolve); },
      };
      return query;
    },
  };
  vm.runInNewContext(compiled, {
    require: () => ({ createClient: (_url, key) => key === environment.SUPABASE_ANON_KEY ? authClient : serviceClient }),
    exports: {},
    Deno: { env: { get: (name) => environment[name] }, serve: (callback) => { handler = callback; } },
    fetch: fetchPage,
    Request,
    Response,
    Error,
    console,
  });
  return { handler, writes };
}

const request = () => new Request('https://example.invalid', { method: 'POST', headers: { Authorization: 'Bearer test' } });
const order = (amount) => ({
  created_at: '2026-12-02T01:00:00Z',
  line_items: [{ name: 'Show ticket', quantity: '1', total_money: { amount } }],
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
