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

function createService({ configured = true, result } = {}) {
  const calls = [];
  const supabase = {
    functions: {
      invoke: async (name, options) => {
        calls.push({ name, method: options.method });
        return typeof result === 'function' ? result(name) : result;
      },
    },
    from: () => { throw new Error('Square sync must not read integration credentials'); },
  };
  const context = {
    exports: {},
    require: (name) => {
      if (name === './supabaseClient') return { supabase, isSupabaseConfigured: () => configured };
      throw new Error(`Unexpected dependency: ${name}`);
    },
    console,
    Error,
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
  assert.deepEqual(calls, [
    { name: 'sync-eventbrite-sales', method: 'POST' },
    { name: 'sync-square-sales', method: 'POST' },
  ]);
});

test('ticketing sync surfaces configuration, invocation, and response errors', async () => {
  const unconfigured = createService({ configured: false });
  assert.equal((await unconfigured.service.syncTicketingSales()).success, false);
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
