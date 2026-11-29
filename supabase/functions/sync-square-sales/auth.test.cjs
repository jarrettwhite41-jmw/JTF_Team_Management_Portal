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

function createHandler({ user = null, userError = null, access = null, accessError = null } = {}) {
  const queries = [];
  let handler;
  const environment = {
    SUPABASE_URL: 'https://example.invalid',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  };
  const authClient = {
    auth: { getUser: async () => ({ data: { user }, error: userError }) },
  };
  const serviceClient = {
    from(table) {
      queries.push(table);
      const filters = {};
      const query = {
        select() { return this; },
        eq(column, value) { filters[column] = value; return this; },
        async maybeSingle() {
          const matches = access && Object.entries(filters).every(([key, value]) => access[key] === value);
          return { data: matches ? access : null, error: accessError };
        },
        async single() { return { data: null, error: { message: 'Test stops before data access' } }; },
      };
      return query;
    },
  };
  const createClient = (_url, key) => key === environment.SUPABASE_ANON_KEY ? authClient : serviceClient;
  const context = {
    require: () => ({ createClient }),
    exports: {},
    Deno: {
      env: { get: (name) => environment[name] },
      serve: (callback) => { handler = callback; },
    },
    Request,
    Response,
    console,
  };
  vm.runInNewContext(compiled, context, { filename: 'sync-square-sales/index.ts' });
  return { handler, queries };
}

async function invoke(scenario, authorization = 'Bearer test-token') {
  const { handler, queries } = createHandler(scenario);
  const headers = authorization ? { Authorization: authorization } : {};
  const response = await handler(new Request('https://example.invalid', { method: 'POST', headers }));
  return { status: response.status, queries };
}

test('rejects missing and invalid credentials without querying privileged data', async () => {
  assert.deepEqual(await invoke({}, null), { status: 401, queries: [] });
  assert.deepEqual(await invoke({ userError: { message: 'Invalid token' } }), { status: 401, queries: [] });
});

test('denies users without an active Team portal grant', async () => {
  const user = { id: 'user-id' };
  const grant = { auth_user_id: user.id, portal_name: 'team', is_active: true, portal_role: 'admin' };
  assert.deepEqual(await invoke({ user }), { status: 403, queries: ['portal_user_access'] });
  for (const access of [
    { ...grant, is_active: false },
    { ...grant, portal_name: 'cast' },
    { ...grant, auth_user_id: 'another-user' },
  ]) {
    assert.deepEqual(await invoke({ user, access }), { status: 403, queries: ['portal_user_access'] });
  }
});

test('fails closed when the access lookup fails', async () => {
  assert.deepEqual(await invoke({ user: { id: 'user-id' }, accessError: { message: 'Database error' } }), {
    status: 500,
    queries: ['portal_user_access'],
  });
});

test('allows every active Team portal role to reach the integration lookup', async () => {
  for (const portal_role of ['admin', 'manager', 'director', 'teacher', 'cast', 'student', 'crew']) {
    const user = { id: 'user-id' };
    const access = { auth_user_id: user.id, portal_name: 'team', is_active: true, portal_role };
    assert.deepEqual(await invoke({ user, access }), {
      status: 400,
      queries: ['portal_user_access', 'ticketing_integrations'],
    });
  }
});
