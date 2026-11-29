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

function setup({ grant, fetchPage, shows, existing = [{ show_id: 1, external_event_id: 'event-1' }], writeError = null } = {}) {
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
      const filters = {};
      let action = 'select';
      let values;
      const query = {
        select() { return this; },
        eq(key, value) { filters[key] = value; return this; },
        maybeSingle: async () => {
          if (table === 'portal_user_access') {
            const matches = grant && Object.entries(filters).every(([key, value]) => grant[key] === value);
            return { data: matches ? grant : null, error: null };
          }
          return { data: { is_active: true, api_key: 'test-key', organization_id: 'test-org' }, error: null };
        },
        returns: async () => ({
          data: table === 'show_information'
            ? (shows || [{ show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: null }])
            : existing,
          count: table === 'show_information' ? (shows || [1]).length : existing.length,
          error: null,
        }),
        upsert: async (data) => { writes.push({ table, action: 'upsert', data }); return { error: writeError }; },
        update(data) { action = 'update'; values = data; return this; },
        then(resolve) {
          writes.push({ table, action, data: values });
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return query;
    },
  };
  const context = {
    require: () => ({ createClient: (_url, key) => key === environment.SUPABASE_ANON_KEY ? authClient : serviceClient }),
    exports: {},
    Deno: { env: { get: (name) => environment[name] }, serve: (callback) => { handler = callback; } },
    fetch: fetchPage || (() => { throw new Error('Unexpected provider call'); }),
    Request,
    Response,
    URL,
    Error,
    console,
  };
  vm.runInNewContext(compiled, context, { filename: 'sync-eventbrite-sales/index.ts' });
  return { handler, writes };
}

const teamGrant = { auth_user_id: 'user-id', portal_name: 'team', is_active: true, portal_role: 'teacher' };
const request = () => new Request('https://example.invalid', { method: 'POST', headers: { Authorization: 'Bearer test' } });

test('requires an active Team grant regardless of other portal grants', async () => {
  for (const grant of [
    undefined,
    { ...teamGrant, is_active: false },
    { ...teamGrant, portal_name: 'cast' },
    { ...teamGrant, auth_user_id: 'another-user' },
  ]) {
    const { handler, writes } = setup({ grant });
    assert.equal((await handler(request())).status, 403);
    assert.equal(writes.length, 0);
  }
});

test('skips an unlinked event even when its date matches a show', async () => {
  const fetchPage = async () => new Response(JSON.stringify({
    events: [{ id: 'event-2', start: { local: '2026-12-01T20:00:00' } }],
    pagination: { has_more_items: false },
  }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).skippedEvents, 1);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('collects all Eventbrite pages before writing totals', async () => {
  const fetchPage = async (url) => {
    const parsed = new URL(url);
    const continuation = parsed.searchParams.get('continuation');
    let data;
    if (parsed.pathname.includes('/organizations/')) {
      data = continuation
        ? { events: [], pagination: { has_more_items: false } }
        : { events: [{ id: 'event-1', start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: true, continuation: 'events-next' } };
    } else if (parsed.pathname.endsWith('/orders/')) {
      data = continuation
        ? { orders: [{ costs: { gross: { major_value: '5.00' } } }], pagination: { has_more_items: false } }
        : { orders: [{ costs: { gross: { major_value: '10.00' } } }], pagination: { has_more_items: true, continuation: 'orders-next' } };
    } else {
      data = { attendees: [{}, {}], pagination: { has_more_items: false } };
    }
    return new Response(JSON.stringify(data), { status: 200 });
  };
  const { handler, writes } = setup({ grant: teamGrant, fetchPage });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).syncedShows, 1);
  const update = writes.find((item) => item.table === 'show_ticketing');
  assert.equal(update.data[0].gross_revenue, 15);
  assert.equal(update.data[0].sold_count, 2);
});

test('does not overwrite ticketing data when a provider request fails', async () => {
  const fetchPage = async (url) => url.includes('/organizations/')
    ? new Response(JSON.stringify({ events: [{ id: 'event-1', start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }))
    : new Response('Error', { status: 503 });
  const { handler, writes } = setup({ grant: teamGrant, fetchPage });
  assert.equal((await handler(request())).status, 500);
  assert.equal(writes.length, 0);
});

test('fails without writing when an event is linked to multiple shows', async () => {
  const fetchPage = async () => new Response(JSON.stringify({
    events: [{ id: 'event-1', start: { local: '2026-12-01T20:00:00' } }],
    pagination: { has_more_items: false },
  }));
  const shows = [1, 2].map((show_id) => ({ show_id }));
  const existing = shows.map(({ show_id }) => ({ show_id, external_event_id: 'event-1' }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage, shows, existing });
  const response = await handler(request());
  assert.equal(response.status, 500);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('does not report success when saving ticketing data fails', async () => {
  const fetchPage = async (url) => new Response(JSON.stringify(url.includes('/organizations/')
    ? { events: [{ id: 'event-1', start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }
    : url.includes('/orders/')
      ? { orders: [], pagination: { has_more_items: false } }
      : { attendees: [], pagination: { has_more_items: false } }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage, writeError: { message: 'write failed' } });
  assert.equal((await handler(request())).status, 500);
  assert.equal(writes.length, 1);
});
