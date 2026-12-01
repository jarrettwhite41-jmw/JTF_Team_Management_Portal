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

function setup({ grant, fetchPage, shows, existing = [{ show_id: 1, external_event_id: 'event-1' }], confirmed = [{ show_id: 1, event_id: 'event-1', event_name: 'Big Show', event_start_local: '2026-12-01T20:00:00', show_date: '2026-12-01', show_time: '20:00:00', show_type_name: 'Big Show' }], blocks = [], writeError = null } = {}) {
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
            ? (shows || [{ show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'Big Show' } }])
            : table === 'eventbrite_confirmed_links' ? confirmed : table === 'eventbrite_auto_match_blocks' ? blocks : existing,
          count: table === 'show_information' ? (shows || [1]).length : table === 'eventbrite_confirmed_links' ? confirmed.length : table === 'eventbrite_auto_match_blocks' ? blocks.length : existing.length,
          error: null,
        }),
        upsert: async (data) => { writes.push({ table, action: 'upsert', data }); return { error: writeError }; },
        update(data) { action = 'update'; values = data; return this; },
        then(resolve) {
          if (action === 'update') {
            writes.push({ table, action, data: values });
            return Promise.resolve({ error: null }).then(resolve);
          }
          return Promise.resolve({ data: confirmed, count: confirmed.length, error: null }).then(resolve);
        },
      };
      return query;
    },
    async rpc(name, data) {
      writes.push({ table: name === 'save_confirmed_eventbrite_sales' ? 'show_ticketing' : name, action: 'rpc', data: data.p_updates || data });
      return { data: null, error: writeError };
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
  const body = await response.json();
  assert.equal(body.syncedShows, 0);
  assert.equal(body.missingConfirmedEvents, 1);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('skips confirmed Eventbrite links without a show in the database', async () => {
  let salesRequests = 0;
  const fetchPage = async (url) => {
    if (url.includes('/organizations/')) {
      return new Response(JSON.stringify({
        events: [{ id: 'event-2', start: { local: '2026-12-01T20:00:00' } }],
        pagination: { has_more_items: false },
      }));
    }
    salesRequests++;
    throw new Error('Unlisted shows must not request Eventbrite sales.');
  };
  const { handler, writes } = setup({
    grant: teamGrant,
    fetchPage,
    shows: [],
    existing: [],
    confirmed: [{
      show_id: 99, event_id: 'event-2', event_name: 'Big Show',
      event_start_local: '2026-12-01T20:00:00', show_date: '2026-12-01',
      show_time: '20:00:00', show_type_name: 'Big Show',
    }],
  });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).skippedEvents, 1);
  assert.equal(salesRequests, 0);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('ignores Eventbrite events that do not match any portal show', async () => {
  let salesRequests = 0;
  const fetchPage = async (url) => {
    if (url.includes('/organizations/')) {
      return new Response(JSON.stringify({
        events: [
          { id: 'unlisted-1', name: { text: 'Workshop' }, start: { local: '2026-12-05T14:00:00' } },
          { id: 'jtfp-1', name: { text: 'JTF Presents' }, start: { local: '2026-12-04T21:30:00' } },
        ],
        pagination: { has_more_items: false },
      }));
    }
    salesRequests++;
    throw new Error('Unmatched Eventbrite events must not fetch orders or attendees.');
  };
  const { handler, writes } = setup({
    grant: teamGrant,
    fetchPage,
    shows: [{ show_id: 10, show_date: '2026-12-04', show_time: '21:30:00', program_category: 'jtf_presents', show_types: { show_type_name: 'JTF Presents' } }],
    existing: [],
    confirmed: [],
  });
  const response = await handler(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.syncedShows, 0);
  assert.equal(body.skippedEvents, 0);
  assert.equal(salesRequests, 0);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('automatically syncs unique date-and-time matches regardless of name', async () => {
  for (const name of [{ text: 'Different event' }, undefined]) {
    const fetchPage = async (url) => new Response(JSON.stringify(url.includes('/organizations/')
      ? { events: [{ id: 'event-1', name, start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }
      : url.includes('/orders/')
        ? { orders: [], pagination: { has_more_items: false } }
        : { attendees: [{}], pagination: { has_more_items: false } }));
    const { handler, writes } = setup({ grant: teamGrant, fetchPage, existing: [], confirmed: [] });
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).syncedShows, 1);
    const sale = writes.find((item) => item.table === 'show_ticketing').data[0];
    assert.equal(sale.automatic_match, true);
    assert.equal(sale.event_name, name ? name.text : 'Unknown event');
  }
});

test('skips ambiguous, blocked, conflicting, or ineligible automatic matches', async () => {
  const event = { id: 'event-1', name: { text: 'Different event' }, start: { local: '2026-12-01T20:00:00' } };
  const show = { show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'Big Show' } };
  const scenarios = [
    { shows: [] },
    { shows: [{ ...show, show_date: '2026-12-02' }] },
    { shows: [{ ...show, show_time: '20:01:00' }] },
    { shows: [{ ...show, show_time: null }] },
    { shows: [{ ...show, program_category: 'jtf_presents' }] },
    { shows: [{ ...show, show_types: { show_type_name: 'JTF Presents' } }] },
    { shows: [show, { ...show, show_id: 2, show_types: { show_type_name: 'Other show' } }] },
    { shows: [show], events: [event, { ...event, id: 'event-2', name: { text: 'Another event' } }] },
    { shows: [show], existing: [{ show_id: 1, external_event_id: 'other-event' }] },
    { shows: [show], existing: [{ show_id: 2, external_event_id: 'event-1' }] },
    { shows: [show], blocks: [{ show_id: 1 }] },
  ];
  for (const scenario of scenarios) {
    const fetchPage = async (url) => {
      assert.match(url, /organizations/);
      return new Response(JSON.stringify({ events: scenario.events || [event], pagination: { has_more_items: false } }));
    };
    const { handler, writes } = setup({ grant: teamGrant, fetchPage, shows: scenario.shows,
      existing: scenario.existing || [], blocks: scenario.blocks || [], confirmed: [] });
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).syncedShows, 0);
    assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  }
});

test('collects all Eventbrite pages before writing totals', async () => {
  const fetchPage = async (url) => {
    const parsed = new URL(url);
    const continuation = parsed.searchParams.get('continuation');
    let data;
    if (parsed.pathname.includes('/organizations/')) {
      data = continuation
        ? { events: [], pagination: { has_more_items: false } }
        : { events: [{ id: 'event-1', name: { text: 'Big Show' }, start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: true, continuation: 'events-next' } };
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
    ? new Response(JSON.stringify({ events: [{ id: 'event-1', name: { text: 'Big Show' }, start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }))
    : new Response('Error', { status: 503 });
  const { handler, writes } = setup({ grant: teamGrant, fetchPage });
  assert.equal((await handler(request())).status, 500);
  assert.equal(writes.length, 0);
});

test('skips shows with cancelled or refunded attendees while syncing other valid shows', async () => {
  const fetchPage = async (url) => {
    if (url.includes('/organizations/')) {
      return new Response(JSON.stringify({
        events: [
          { id: 'event-1', name: { text: 'Show 1' }, start: { local: '2026-12-01T20:00:00' } },
          { id: 'event-2', name: { text: 'Show 2' }, start: { local: '2026-12-02T20:00:00' } },
        ],
        pagination: { has_more_items: false },
      }));
    }
    if (url.includes('/event-1/orders/')) {
      return new Response(JSON.stringify({ orders: [], pagination: { has_more_items: false } }));
    }
    if (url.includes('/event-1/attendees/')) {
      return new Response(JSON.stringify({ attendees: [{ refunded: true }], pagination: { has_more_items: false } }));
    }
    if (url.includes('/event-2/orders/')) {
      return new Response(JSON.stringify({ orders: [{ costs: { gross: { major_value: '25.00' } } }], pagination: { has_more_items: false } }));
    }
    return new Response(JSON.stringify({ attendees: [{}], pagination: { has_more_items: false } }));
  };
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-02', show_time: '20:00:00', show_types: { show_type_name: 'FNL' } },
  ];
  const { handler, writes } = setup({ grant: teamGrant, fetchPage, shows, existing: [], confirmed: [] });
  const response = await handler(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.syncedShows, 1);
  assert.equal(body.refundReviewCount, 1);
  assert.match(body.message, /cancelled or refunded/);
  const saved = writes.find((item) => item.table === 'show_ticketing').data;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].show_id, 2);
});

test('does not overwrite totals for cancelled or refunded attendees', async () => {
  for (const attendee of [{ cancelled: true }, { refunded: true }]) {
    const fetchPage = async (url) => new Response(JSON.stringify(url.includes('/organizations/')
      ? { events: [{ id: 'event-1', name: { text: 'Big Show' }, start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }
      : url.includes('/orders/')
        ? { orders: [], pagination: { has_more_items: false } }
        : { attendees: [attendee], pagination: { has_more_items: false } }));
    const { handler, writes } = setup({ grant: teamGrant, fetchPage });
    const response = await handler(request());
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /cancelled or refunded/);
    assert.equal(writes.length, 0);
  }
});

test('does not trust duplicate unconfirmed legacy links', async () => {
  const fetchPage = async () => new Response(JSON.stringify({
    events: [{ id: 'event-1', start: { local: '2026-12-01T20:00:00' } }],
    pagination: { has_more_items: false },
  }));
  const shows = [1, 2].map((show_id) => ({ show_id }));
  const existing = shows.map(({ show_id }) => ({ show_id, external_event_id: 'event-1' }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage, shows, existing, confirmed: [] });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).skippedEvents, 2);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('does not report success when saving ticketing data fails', async () => {
  const fetchPage = async (url) => new Response(JSON.stringify(url.includes('/organizations/')
    ? { events: [{ id: 'event-1', name: { text: 'Big Show' }, start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }
    : url.includes('/orders/')
      ? { orders: [], pagination: { has_more_items: false } }
      : { attendees: [], pagination: { has_more_items: false } }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage, writeError: { message: 'write failed' } });
  assert.equal((await handler(request())).status, 500);
  assert.equal(writes.length, 1);
});

test('skips linked events on the wrong date and JTF Presents shows without writes', async () => {
  for (const show of [
    { show_id: 1, show_date: '2026-12-02', show_types: null },
    { show_id: 1, show_date: '2026-12-01', program_category: 'jtf_presents', show_types: null },
    { show_id: 1, show_date: '2026-12-01', show_types: { show_type_name: 'JTF Presents' } },
  ]) {
    const fetchPage = async () => new Response(JSON.stringify({
      events: [{ id: 'event-1', start: { local: '2026-12-01T20:00:00' } }],
      pagination: { has_more_items: false },
    }));
    const { handler, writes } = setup({ grant: teamGrant, fetchPage, shows: [show] });
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).skippedEvents, 1);
    assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
  }
});

test('only Team admins and managers can preview Eventbrite links', async () => {
  const { handler, writes } = setup({ grant: teamGrant });
  const response = await handler(new Request('https://example.invalid', {
    method: 'POST',
    headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'review' }),
  }));
  assert.equal(response.status, 403);
  assert.equal(writes.length, 0);
});

test('review compares provider events with linked and same-date shows without writes', async () => {
  const events = [
    { id: 'event-1', name: { text: 'Deathmatch' }, start: { local: '2026-12-01T21:00:00' } },
    { id: 'event-2', name: { text: 'Big Show' }, start: { local: '2026-12-02T21:00:00' } },
  ];
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: '21:30:00', venue: 'Spotlight', program_category: 'jtf_presents', show_types: { show_type_name: 'JTF Presents' } },
    { show_id: 2, show_date: '2026-12-02', show_time: '21:00:00', venue: 'Main', show_types: { show_type_name: 'Big Show' } },
  ];
  const fetchPage = async () => new Response(JSON.stringify({ events, pagination: { has_more_items: false } }));
  const existing = [{ show_id: 1, external_event_id: 'event-1' }, { show_id: 2, external_event_id: 'missing-event' }];
  const { handler, writes } = setup({ grant: { ...teamGrant, portal_role: 'manager' }, fetchPage, shows, existing });
  const response = await handler(new Request('https://example.invalid', {
    method: 'POST',
    headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'review' }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.events[0].linkedShows[0].name, 'JTF Presents');
  assert.equal(body.events[0].linkedShows[0].excluded, true);
  assert.equal(body.events[0].startsAt, '2026-12-01T21:00:00');
  assert.equal(body.events[0].linkedShows[0].time, '21:30:00');
  assert.equal(body.events[1].linkedShows.length, 0);
  assert.equal(body.events[1].dateCandidates[0].showId, 2);
  assert.equal(body.missingEvents[0].eventId, 'missing-event');
  assert.equal(writes.length, 0);
});

test('review ranks same-date candidates by time and name without linking them', async () => {
  const events = [{ id: 'event-1', name: { text: ' THE  BIG SHOW ' }, start: { local: '2026-12-01T21:00:00' } }];
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'The Big Show' } },
    { show_id: 2, show_date: '2026-12-01', show_time: '21:00:00', show_types: { show_type_name: 'Other Show' } },
    { show_id: 3, show_date: '2026-12-01', show_time: '21:00:00', show_types: { show_type_name: 'The Big Show' } },
    { show_id: 4, show_date: '2026-12-01', show_time: null, show_types: null },
    { show_id: 5, show_date: '2026-12-02', show_time: '21:00:00', show_types: { show_type_name: 'The Big Show' } },
  ];
  const fetchPage = async () => new Response(JSON.stringify({ events, pagination: { has_more_items: false } }));
  const { handler, writes } = setup({ grant: { ...teamGrant, portal_role: 'admin' }, fetchPage, shows, existing: [], confirmed: [] });
  const response = await handler(new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test' }, body: JSON.stringify({ mode: 'review' }),
  }));
  const candidates = (await response.json()).events[0].dateCandidates;
  assert.deepEqual(candidates.map((candidate) => candidate.showId), [3, 2, 1, 4]);
  assert.equal(candidates[0].nameMatches, true);
  assert.equal(candidates[0].timeMatches, true);
  assert.equal(candidates[1].nameMatches, false);
  assert.equal(candidates[2].timeMatches, false);
  assert.equal(candidates[3].nameMatches, null);
  assert.equal(candidates[3].timeMatches, null);
  assert.equal(writes.length, 0);
});

test('sync reports confirmed events that Eventbrite did not return', async () => {
  const fetchPage = async () => new Response(JSON.stringify({ events: [], pagination: { has_more_items: false } }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage });
  const response = await handler(request());
  const body = await response.json();
  assert.equal(body.missingConfirmedEvents, 1);
  assert.match(body.message, /confirmed events were not returned/);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), false);
});

test('rejects invalid or repeated provider event IDs before reviewing or syncing', async () => {
  for (const events of [[{}], [{ id: 'event-1' }, { id: 'event-1' }]]) {
    for (const mode of [undefined, 'review']) {
      const fetchPage = async () => new Response(JSON.stringify({ events, pagination: { has_more_items: false } }));
      const { handler, writes } = setup({ grant: { ...teamGrant, portal_role: 'admin' }, fetchPage });
      const response = await handler(new Request('https://example.invalid', {
        method: 'POST',
        headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
        body: JSON.stringify(mode ? { mode } : {}),
      }));
      assert.equal(response.status, 500);
      assert.match((await response.json()).error, /invalid or duplicate event IDs/);
      assert.equal(writes.length, 0);
    }
  }
});

test('only an active Team admin or manager can confirm a current provider event', async () => {
  const event = { id: 'event-1', name: { text: 'Big Show' }, start: { local: '2026-12-01T20:00:00' } };
  const payload = {
    mode: 'confirm', eventId: event.id, showId: 1, showDate: '2026-12-01',
    showTime: '20:00:00', showName: 'Big Show',
    existingEventId: 'event-1', confirmedEventId: null,
  };
  const makeRequest = (body) => new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const fetchPage = async () => new Response(JSON.stringify({ events: [event], pagination: { has_more_items: false } }));
  const denied = setup({ grant: teamGrant, fetchPage, confirmed: [] });
  assert.equal((await denied.handler(makeRequest(payload))).status, 403);
  assert.equal(denied.writes.length, 0);

  const renamed = setup({
    grant: { ...teamGrant, portal_role: 'manager' },
    fetchPage: async () => new Response(JSON.stringify({
      events: [{ ...event, name: { text: 'Renamed event' } }], pagination: { has_more_items: false },
    })),
    confirmed: [],
  });
  assert.equal((await renamed.handler(makeRequest(payload))).status, 200);
  assert.equal(renamed.writes[0].data.p_event_name, 'Renamed event');

  const wrongTime = setup({ grant: { ...teamGrant, portal_role: 'manager' }, fetchPage, confirmed: [] });
  const mismatchResponse = await wrongTime.handler(makeRequest({ ...payload, showTime: '19:00:00' }));
  assert.equal(mismatchResponse.status, 409);
  assert.equal(wrongTime.writes.length, 0);

  const allowed = setup({ grant: { ...teamGrant, portal_role: 'manager' }, fetchPage, confirmed: [] });
  assert.equal((await allowed.handler(makeRequest(payload))).status, 200);
  assert.equal(allowed.writes.length, 1);
  assert.equal(allowed.writes[0].table, 'confirm_eventbrite_link');
  assert.equal(allowed.writes[0].data.p_expected_show_time, '20:00:00');
  assert.equal(allowed.writes[0].data.p_expected_existing_event_id, 'event-1');
});

test('sync eligibility uses the confirmed show date and time, not event names', async () => {
  const fetchPage = async (url) => new Response(JSON.stringify(url.includes('/organizations/')
    ? { events: [{ id: 'event-1', name: { text: 'Renamed event' }, start: { local: '2026-12-01T20:00:00' } }], pagination: { has_more_items: false } }
    : url.includes('/orders/')
      ? { orders: [], pagination: { has_more_items: false } }
      : { attendees: [], pagination: { has_more_items: false } }));
  const { handler, writes } = setup({ grant: teamGrant, fetchPage });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).syncedShows, 1);
  assert.equal(writes.some((item) => item.table === 'show_ticketing'), true);

  const wrongTimeFetch = async (url) => new Response(JSON.stringify(url.includes('/organizations/')
    ? { events: [{ id: 'event-1', name: { text: 'Big Show' }, start: { local: '2026-12-01T20:01:00' } }], pagination: { has_more_items: false } }
    : url.includes('/orders/')
      ? { orders: [], pagination: { has_more_items: false } }
      : { attendees: [], pagination: { has_more_items: false } }));
  const wrongTime = setup({ grant: teamGrant, fetchPage: wrongTimeFetch });
  const wrongTimeResponse = await wrongTime.handler(request());
  assert.equal(wrongTimeResponse.status, 200);
  assert.equal((await wrongTimeResponse.json()).skippedEvents, 1);
  assert.equal(wrongTime.writes.some((item) => item.table === 'show_ticketing'), false);
});

test('allows managers to remove a confirmation without contacting Eventbrite', async () => {
  const { handler, writes } = setup({ grant: { ...teamGrant, portal_role: 'manager' } });
  const response = await handler(new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'unconfirm', showId: 1, eventId: 'event-1' }),
  }));
  assert.equal(response.status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].table, 'unconfirm_eventbrite_link');
});

test('allows active Team users to read confirmed-link summaries without provider access', async () => {
  const { handler, writes } = setup({ grant: teamGrant });
  const response = await handler(new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'summary' }),
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).links[0].event_id, 'event-1');
  assert.equal(writes.length, 0);
});
