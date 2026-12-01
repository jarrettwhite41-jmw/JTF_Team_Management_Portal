const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'services', 'ticketingService.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function createService({ configured = true, result, from } = {}) {
  const calls = [];
  const supabase = {
    functions: {
      invoke: async (name, options) => {
        calls.push({ name, method: options.method, ...(options.body ? { body: options.body } : {}) });
        return typeof result === 'function' ? result(name) : result;
      },
    },
    from: from || (() => { throw new Error('Ticketing sync must not read integration credentials'); }),
  };
  const context = {
    exports: {},
    require: (name) => {
      if (name === './supabaseClient') return { supabase, isSupabaseConfigured: () => configured };
      throw new Error(`Unexpected dependency: ${name}`);
    },
    console,
    Error,
    Response,
  };
  vm.runInNewContext(compiled, context, { filename: 'ticketingService.ts' });
  return { service: context.exports.ticketingService, calls };
}

test('all ticketing syncs use Edge Functions without reading credentials', async () => {
  const { service, calls } = createService({
    result: { data: { success: true, syncedShows: 2, message: 'Sync complete' }, error: null },
  });
  const result = await service.syncTicketingSales();
  assert.equal(result.success, true);
  assert.equal(result.data.syncedShows, 4);
  assert.equal(result.data.message, 'Sync complete Sync complete');
  assert.equal(result.data.hasWarnings, false);
  assert.deepEqual(calls, [
    { name: 'sync-eventbrite-sales', method: 'POST' },
    { name: 'sync-square-sales', method: 'POST' },
  ]);
});

test('ticketing sync warns when Eventbrite events are skipped, missing or inactive', async () => {
  for (const extra of [{ skippedEvents: 2 }, { missingConfirmedEvents: 1 }, { skipped: true }]) {
    const { service } = createService({ result: { data: { success: true, syncedShows: 0, message: 'Review links', ...extra }, error: null } });
    const result = await service.syncTicketingSales('eventbrite');
    assert.equal(result.success, true);
    assert.equal(result.data.hasWarnings, true);
  }
});

test('ticketing sync surfaces configuration, invocation, and response errors', async () => {
  const unconfigured = createService({ configured: false });
  assert.equal((await unconfigured.service.syncTicketingSales()).success, false);
  assert.equal((await unconfigured.service.saveIntegration({ Platform: 'square' })).success, false);
  assert.equal(unconfigured.calls.length, 0);

  const failed = createService({ result: { data: null, error: new Error('Access denied') } });
  const failure = await failed.service.syncTicketingSales('square');
  assert.equal(failure.success, false);
  assert.equal(failure.error, 'square: Access denied');

  const invalid = createService({ result: { data: { success: true }, error: null } });
  assert.equal((await invalid.service.syncTicketingSales('square')).success, false);

  const unsupported = createService();
  assert.equal((await unsupported.service.syncTicketingSales('ticketweb')).success, false);
  assert.equal(unsupported.calls.length, 0);
});

test('all syncs still attempt both providers and report partial failures', async () => {
  const { service, calls } = createService({
    result: (name) => name.includes('eventbrite')
      ? { data: { success: true, syncedShows: 1, message: 'Eventbrite complete' }, error: null }
      : { data: null, error: new Error('Square unavailable') },
  });
  const result = await service.syncTicketingSales();
  assert.equal(result.success, false);
  assert.match(result.error, /Eventbrite complete/);
  assert.match(result.error, /Square unavailable/);
  assert.equal(calls.length, 2);
});

test('settings save reports partial failures and refuses to save before settings load', async () => {
  const React = require('react');
  const pageSource = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'pages', 'TicketingManagement.tsx'), 'utf8');
  const pageCompiled = ts.transpileModule(pageSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;

  for (const settingsLoaded of [false, true]) {
    let stateIndex = 0;
    const messages = [];
    const saves = [];
    const fakeReact = {
      ...React, __esModule: true, default: React,
      useState: (initial) => {
        const index = stateIndex++;
        const value = index === 0 ? 'settings' : index === 2 ? [{ Platform: 'square', Settings: { custom: true } }]
          : index === 3 ? false : index === 32 ? settingsLoaded : initial;
        return [value, (next) => { if (index === 7) messages.push(next); }];
      },
      useEffect: () => {},
      useMemo: (fn) => fn(),
    };
    const service = {
      computeOverviewStats: createService().service.computeOverviewStats,
      saveIntegration: async (integration) => {
        const { Platform } = integration;
        saves.push(integration);
        return Platform === 'square' ? { success: false, error: 'Square save denied' } : { success: true };
      },
    };
    const context = {
      exports: {}, console,
      require(name) {
        if (name === 'react') return fakeReact;
        if (name === '../services/ticketingService') return { ticketingService: service };
        if (name.startsWith('../components/')) return {};
        throw new Error(`Unexpected dependency: ${name}`);
      },
    };
    vm.runInNewContext(pageCompiled, context, { filename: 'TicketingManagement.tsx' });
    const tree = context.exports.TicketingManagement();
    const findButton = (element) => {
      if (!element || typeof element !== 'object') return null;
      if (element.type === 'button' && element.props.children === 'Save API Settings') return element;
      return React.Children.toArray(element.props?.children).map(findButton).find(Boolean) || null;
    };
    const button = findButton(tree);
    assert.ok(button);
    await button.props.onClick();
    assert.equal(messages.at(-1).type, 'error');
    assert.match(messages.at(-1).text, settingsLoaded ? /Square save denied/ : /could not be loaded/);
    assert.equal(saves.length, settingsLoaded ? 3 : 0);
    if (settingsLoaded) assert.equal(saves[2].Settings.custom, true);
  }
});

test('JTF Presents records do not contribute to ticketing summaries', async () => {
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-01', program_category: 'jtf_presents' },
    { show_id: 3, show_date: '2026-12-01', show_types: { show_type_name: 'JTF Presents' } },
  ];
  const rows = [
    { show_id: 1, platform: 'eventbrite', external_event_id: 'confirmed', sold_count: 2, gross_revenue: 50 },
    { show_id: 2, platform: 'eventbrite', sold_count: 10, gross_revenue: 100 },
    { show_id: 3, platform: 'square', sold_count: 5, gross_revenue: 125 },
  ];
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: shows.length, error: null }) };
      return Promise.resolve({ data: rows, count: rows.length, error: null });
    },
  });
  const { service } = createService({ from, result: { data: { success: true, items: [], allocations: [],
    links: [{ show_id: 1, event_id: 'confirmed', show_date: '2026-12-01', show_time: null, show_type_name: 'Big Show', last_synced_at: '2026-12-01T00:00:00Z' }] }, error: null } });
  const result = await service.getShowTicketingSummaries();
  assert.equal(result.success, true);
  assert.equal(result.data.length, 1);
  assert.equal(result.data[0].ShowID, 1);
  assert.equal(result.data[0].TotalSold, 2);
  assert.equal(result.data[0].TotalGrossRevenue, 50);
  assert.equal(result.data[0].RemainingCapacity, 98);
  assert.equal(result.data[0].EventbritePreviousSales, undefined);
});

test('Eventbrite link review uses read-only mode and surfaces errors', async () => {
  const { service, calls } = createService({
    result: { data: { success: true, events: [], missingEvents: [] }, error: null },
  });

  const result = await service.reviewEventbriteLinks();
  assert.equal(result.success, true);
  assert.equal(calls[0].name, 'sync-eventbrite-sales');
  assert.equal(calls[0].body.mode, 'review');

  const failed = createService({ result: { data: null, error: new Error('Review unavailable') } });
  assert.equal((await failed.service.reviewEventbriteLinks()).error, 'Review unavailable');
  const invalid = createService({ result: { data: { success: true }, error: null } });
  assert.equal((await invalid.service.reviewEventbriteLinks()).success, false);
  const httpError = Object.assign(new Error('Request failed'), {
    context: new Response(JSON.stringify({ error: 'Only Team admins and managers can review Eventbrite links.' })),
  });
  const denied = createService({ result: { data: null, error: httpError } });
  assert.match((await denied.service.reviewEventbriteLinks()).error, /Only Team admins and managers/);
});

test('Eventbrite confirmation sends the details that were reviewed', async () => {
  const { service, calls } = createService({ result: { data: { success: true }, error: null } });
  const event = { eventId: '123', name: 'Big Show', startsAt: '2026-12-01T20:00:00' };
  const show = { showId: 1, date: '2026-12-01', time: '20:30:00', name: 'Big Show',
    existingEventId: 'old', confirmedEventId: null };
  assert.equal((await service.confirmEventbriteLink(event, show)).success, true);
  assert.equal(calls[0].body.mode, 'confirm');
  assert.equal(calls[0].body.showTime, '20:30:00');
  assert.equal(calls[0].body.existingEventId, 'old');
});

test('hides existing Square totals on dates with multiple theater shows without changing other platforms', async () => {
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-01', show_types: { show_type_name: 'FNL' } },
    { show_id: 3, show_date: '2026-12-02', show_types: { show_type_name: 'Big Show' } },
    { show_id: 4, show_date: '2026-12-02', program_category: 'jtf_presents' },
  ];
  const rows = [
    { show_id: 1, platform: 'square', sold_count: 7, gross_revenue: 140 },
    { show_id: 1, platform: 'eventbrite', external_event_id: 'confirmed', sold_count: 2, gross_revenue: 40 },
    { show_id: 2, platform: 'square', sold_count: 3, gross_revenue: 60 },
    { show_id: 3, platform: 'square', sold_count: 4, gross_revenue: 80 },
  ];
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: shows.length, error: null }) };
      return Promise.resolve({ data: rows, count: rows.length, error: null });
    },
  });
  const pot = {
    success: true,
    links: [{ show_id: 1, event_id: 'confirmed', show_date: '2026-12-01', show_time: null, show_type_name: 'Big Show', last_synced_at: '2026-12-01T00:00:00Z' }],
    items: [
      { item_id: 'a', sale_date: '2026-12-01', quantity: 3, amount_cents: 6000, revision: 'r1' },
      { item_id: 'b', sale_date: '2026-12-02', quantity: 2, amount_cents: 3000, revision: 'r2' },
    ],
    allocations: [
      { item_id: 'a', show_id: 1, quantity: 1, amount_cents: 2000 },
      { item_id: 'a', show_id: 2, quantity: 2, amount_cents: 4000 },
      { item_id: 'b', show_id: 3, quantity: 1, amount_cents: 1500 },
    ],
  };
  const { service } = createService({ from, result: { data: pot, error: null } });
  const result = await service.getShowTicketingSummaries();
  assert.equal(result.success, true);
  assert.equal(result.data[0].SquareSold, 1);
  assert.equal(result.data[0].TotalSold, 3);
  assert.equal(result.data[0].TotalGrossRevenue, 60);
  assert.equal(result.data[0].RemainingCapacity, 97);
  assert.equal(result.data[1].SquareSold, 2);
  assert.equal(result.data[2].SquareSold, 1);
  assert.equal(result.data[2].SquareRevenue, 15);
});

test('preserves unverified Eventbrite figures separately from confirmed totals and capacity', async () => {
  const shows = [{ show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'Big Show' } }];
  const rows = [{ show_id: 1, platform: 'eventbrite', external_event_id: 'event', sold_count: 10, gross_revenue: 100 }];
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: shows.length, error: null }) };
      return Promise.resolve({ data: rows, count: rows.length, error: null });
    },
  });
  for (const links of [
    [],
    [{ show_id: 1, event_id: 'event', show_date: '2026-12-01', show_time: '21:00:00', show_type_name: 'Big Show', last_synced_at: '2026-12-01T00:00:00Z' }],
    [{ show_id: 1, event_id: 'event', show_date: '2026-12-01', show_time: '20:00:00', show_type_name: 'Big Show', last_synced_at: null }],
  ]) {
    const { service } = createService({ from, result: { data: { success: true, items: [], allocations: [], links }, error: null } });
    const result = await service.getShowTicketingSummaries();
    assert.equal(result.success, true);
    assert.equal(result.data[0].EventbriteSold, 0);
    assert.equal(result.data[0].EventbriteRevenue, 0);
    assert.equal(result.data[0].EventbritePreviousSales.sold, 10);
    assert.equal(result.data[0].EventbritePreviousSales.revenue, 100);
    assert.equal(result.data[0].TotalSold, 0);
    assert.equal(service.computeOverviewStats(result.data).eventbriteSold, 0);
    assert.equal(service.computeOverviewStats(result.data).eventbriteRevenue, 0);
    assert.equal(result.data[0].RemainingCapacity, null);
    if (!links.length || links[0].show_time !== shows[0].show_time) assert.equal(result.data[0].EventbriteEventUrl, undefined);
    assert.equal(service.computeOverviewStats(result.data).soldOutShowsCount, 0);
  }
});

test('keeps verified Eventbrite totals when a show is renamed', async () => {
  const shows = [{ show_id: 1, show_date: '2026-12-01', show_time: '20:00:00', show_types: { show_type_name: 'Renamed show' } }];
  const rows = [{ show_id: 1, platform: 'eventbrite', external_event_id: 'event', sold_count: 10, gross_revenue: 100 }];
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: shows.length, error: null }) };
      return Promise.resolve({ data: rows, count: rows.length, error: null });
    },
  });
  const links = [{ show_id: 1, event_id: 'event', show_date: '2026-12-01', show_time: '20:00:00',
    show_type_name: 'Original show', last_synced_at: '2026-12-01T00:00:00Z' }];
  const { service } = createService({ from, result: { data: { success: true, items: [], allocations: [], links }, error: null } });
  const result = await service.getShowTicketingSummaries();
  assert.equal(result.success, true);
  assert.equal(result.data[0].EventbriteSold, 10);
  assert.equal(result.data[0].EventbriteRevenue, 100);
  assert.equal(result.data[0].EventbritePreviousSales, undefined);
});

test('unassigned Square tickets make every show on the date unavailable until assigned', async () => {
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'FNL' } },
  ];
  const rows = shows.map((show) => ({
    show_id: show.show_id, platform: 'eventbrite', external_event_id: `event-${show.show_id}`, sold_count: 2,
  }));
  const links = shows.map((show) => ({
    show_id: show.show_id, event_id: `event-${show.show_id}`, show_date: show.show_date,
    show_time: null, show_type_name: show.show_types.show_type_name, last_synced_at: '2026-12-01T00:00:00Z',
  }));
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: shows.length, error: null }) };
      return Promise.resolve({ data: rows, count: rows.length, error: null });
    },
  });
  const item = { item_id: 'a', sale_date: '2026-12-01', quantity: 3, amount_cents: 6000, revision: 'r1' };
  for (const [quantity, expected] of [[2, null], [3, 95]]) {
    const resultData = { success: true, links, items: [item],
      allocations: [{ item_id: 'a', show_id: 1, quantity, amount_cents: quantity * 2000 }] };
    const { service } = createService({ from, result: { data: resultData, error: null } });
    const result = await service.getShowTicketingSummaries();
    assert.equal(result.data[0].RemainingCapacity, expected);
    assert.equal(result.data[1].RemainingCapacity, quantity === 2 ? null : 98);
  }
});

test('historical Square totals stay unverified when no replacement items have been collected', async () => {
  const shows = [
    { show_id: 1, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'Big Show' } },
    { show_id: 2, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'FNL' } },
  ];
  const rows = [
    { show_id: 1, platform: 'square', sold_count: 7 },
    { show_id: 1, platform: 'eventbrite', external_event_id: 'event', sold_count: 2 },
  ];
  const links = [{ show_id: 1, event_id: 'event', show_date: '2026-12-01', show_time: null, show_type_name: 'Big Show', last_synced_at: '2026-12-01T00:00:00Z' }];
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: shows.length, error: null }) };
      return Promise.resolve({ data: rows, count: rows.length, error: null });
    },
  });
  const { service } = createService({ from, result: { data: { success: true, items: [], allocations: [], links }, error: null } });
  const result = await service.getShowTicketingSummaries();
  assert.equal(result.data[0].RemainingCapacity, null);
  assert.ok(result.data[0].SalesReviewReasons.includes('Earlier Square totals need review'));
});

test('missing Eventbrite links cannot produce a known remaining capacity', async () => {
  const shows = [{ show_id: 1, show_date: '2026-11-28', show_time: null, show_types: { show_type_name: 'Big Show' } }];
  const from = (table) => ({
    select() {
      if (table === 'show_information') return { order: async () => ({ data: shows, count: 1, error: null }) };
      return Promise.resolve({ data: [], count: 0, error: null });
    },
  });
  const { service } = createService({ from, result: { data: { success: true, items: [], allocations: [], links: [] }, error: null } });
  const result = await service.getShowTicketingSummaries();
  assert.equal(result.data[0].RemainingCapacity, null);
  assert.ok(result.data[0].SalesReviewReasons.includes('Eventbrite link missing or unconfirmed'));
});

test('duplicate platform holds require review instead of reporting a potentially wrong capacity', async () => {
  const shows = [{ show_id: 1, show_date: '2026-12-01', show_time: null, show_types: { show_type_name: 'Big Show' } }];
  const links = [{ show_id: 1, event_id: 'event', show_date: '2026-12-01', show_time: null, show_type_name: 'Big Show', last_synced_at: '2026-12-01T00:00:00Z' }];
  for (const [secondHold, expected] of [[4, null], [0, 96]]) {
    const rows = [
      { show_id: 1, platform: 'ticketweb', held_count: 4 },
      { show_id: 1, platform: 'eventbrite', external_event_id: 'event', held_count: secondHold },
    ];
    const from = (table) => ({
      select() {
        if (table === 'show_information') return { order: async () => ({ data: shows, count: 1, error: null }) };
        return Promise.resolve({ data: rows, count: rows.length, error: null });
      },
    });
    const { service } = createService({ from, result: { data: { success: true, items: [], allocations: [], links }, error: null } });
    const result = await service.getShowTicketingSummaries();
    assert.equal(result.data[0].RemainingCapacity, expected);
    if (expected === null) assert.ok(result.data[0].SalesReviewReasons.includes('Held seats need review'));
  }
});

test('ticketing views show review instead of an invented remaining count', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const pageSource = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'pages', 'TicketingManagement.tsx'), 'utf8');
  const pageCompiled = ts.transpileModule(pageSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const show = {
    ShowID: 1, ShowDate: '2099-12-01', ShowTime: '20:00:00', ShowTypeName: 'Big Show',
    Venue: 'Main', Status: 'Scheduled', TotalCapacity: 100, TotalSold: 1, TotalHeld: 0,
    TotalGrossRevenue: 20, TicketWebSold: 0, TicketWebRevenue: 0, EventbriteSold: 0,
    EventbriteRevenue: 0, EventbritePreviousSales: { sold: 10, revenue: 100 }, SquareSold: 1, SquareRevenue: 20, DoorWalkupCount: 0,
    DoorWalkupRevenue: 0, CheckedInCount: 0, RemainingCapacity: null, TicketStatus: 'open',
    PlatformsLinked: ['square'], SalesReviewReasons: ['Square sales need assignment', 'Eventbrite link missing or unconfirmed'],
  };
  for (const [tab, platform] of [['shows', 'all'], ['shows', 'eventbrite'], ['boxoffice', 'all']]) {
    let stateIndex = 0;
    const fakeReact = {
      ...React, __esModule: true, default: React,
      useState: (initial) => {
        const index = stateIndex++;
        return [index === 0 ? tab : index === 1 ? [show] : index === 3 ? false : index === 11 ? platform : initial, () => {}];
      },
      useEffect: () => {},
      useMemo: (fn) => fn(),
    };
    const service = createService().service;
    const context = {
      exports: {}, console,
      require: (name) => {
        if (name === 'react') return fakeReact;
        if (name === '../services/ticketingService') return { ticketingService: service };
        if (name.startsWith('../components/')) return {};
        throw new Error(`Unexpected dependency: ${name}`);
      },
    };
    vm.runInNewContext(pageCompiled, context, { filename: 'TicketingManagement.tsx' });
    const html = renderToStaticMarkup(React.createElement(context.exports.TicketingManagement));
    assert.match(html, /Needs review/);
    assert.doesNotMatch(html, /99 remaining|Auto-balanced/);
    if (tab === 'shows') {
      assert.match(html, /Availability needs review/);
      assert.match(html, /Square sales need assignment/);
      assert.match(html, /Previous: 10 sold \/ \$100 \(unverified\)/);
      assert.match(html, /Previously recorded, unverified: 10 tickets \/ \$100 \(excluded from totals\)/);
    } else {
      assert.match(html, /Seats Left:/);
    }
  }
});
