const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '..', 'services', 'supabaseService.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText.replaceAll('import.meta.env', '{}');

function createService() {
  const writes = [];
  const row = {
    show_id: 1, show_date: '2026-12-01', show_time: '20:00', show_type_id: 2,
    director_id: null, venue: 'Main', status: 'Scheduled',
    cast_signup_enabled: false, cast_signup_deadline_at: '2026-11-30T12:00:00Z',
    show_types: { show_type_name: 'Big Show' }, show_performances: [], crew_duties: [],
  };
  const client = {
    from(table) {
      return {
        select() { return this; },
        order: async () => ({ data: [row], error: null }),
        in: async () => ({ data: [], error: null }),
        insert(payload) { writes.push({ table, payload: payload[0] }); return this; },
        update(payload) { writes.push({ table, payload }); return this; },
        eq() { return this; },
        single: async () => ({ data: row, error: null }),
      };
    },
  };
  const context = {
    exports: {}, console,
    require(name) {
      if (name === './supabaseClient') return { isSupabaseConfigured: () => true, supabase: client };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  };
  vm.runInNewContext(compiled, context, { filename: 'supabaseService.ts' });
  return { service: context.exports.supabaseService, writes };
}

test('show list returns cast signup settings in both list paths', async () => {
  const { service } = createService();
  for (const result of [await service.getAllShows(), await service.getShowsWithDetails()]) {
    assert.equal(result.success, true);
    assert.equal(result.data[0].CastSignupEnabled, false);
    assert.equal(result.data[0].CastSignupDeadlineAt, '2026-11-30T12:00:00Z');
  }
});

test('show creation and updates persist explicit signup settings without resetting omitted fields', async () => {
  const { service, writes } = createService();
  const show = {
    ShowDate: '2026-12-01', ShowTime: '20:00', ShowTypeID: 2, DirectorID: null,
    Venue: 'Main', Status: 'Scheduled', CastSignupEnabled: false, CastSignupDeadlineAt: null,
  };
  assert.equal((await service.createShow(show)).success, true);
  assert.equal(writes[0].payload.cast_signup_enabled, false);
  assert.equal(writes[0].payload.cast_signup_deadline_at, null);
  assert.equal((await service.updateShow(1, { CastSignupEnabled: true })).success, true);
  assert.equal(writes[1].payload.cast_signup_enabled, true);
  assert.equal('cast_signup_deadline_at' in writes[1].payload, false);
  assert.equal((await service.updateShow(1, { CastSignupDeadlineAt: null })).success, true);
  assert.equal(writes[2].payload.cast_signup_deadline_at, null);
});

test('show editor preserves an unchanged deadline and clears it when requested', async () => {
  const React = require('react');
  const editorSource = fs.readFileSync(path.join(__dirname, '..', 'components', 'shows', 'ShowEditModal.tsx'), 'utf8');
  const editorCompiled = ts.transpileModule(editorSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const deadline = '2026-11-30T12:00:30Z';
  const date = new Date(deadline);
  const localDeadline = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  for (const [input, expected] of [[localDeadline, undefined], ['', null]]) {
    let saved;
    let stateIndex = 0;
    const fakeReact = {
      ...React, __esModule: true, default: React,
      useState(initial) {
        return [stateIndex++ === 0 ? {
          ShowDate: '2026-12-01', ShowTime: '20:00', ShowTypeID: '2', DirectorID: '',
          Venue: 'Main', Status: 'Scheduled', ProgramCategory: 'standard', AttendanceEstimate: '',
          Notes: '', CastSignupEnabled: false, CastSignupDeadlineAt: input,
        } : initial, () => {}];
      },
      useEffect: () => {},
    };
    const context = {
      exports: {}, console, Date,
      require(name) {
        if (name === 'react') return fakeReact;
        if (name === '../common/Message') return { Message: () => null };
        if (name === '../../services/googleAppsScript') return { gasService: {
          updateShow: async (_id, payload) => { saved = payload; return { success: true }; },
        } };
        throw new Error(`Unexpected dependency: ${name}`);
      },
    };
    vm.runInNewContext(editorCompiled, context, { filename: 'ShowEditModal.tsx' });
    const tree = context.exports.ShowEditModal({
      isOpen: true,
      show: { ShowID: 1, CastSignupEnabled: false, CastSignupDeadlineAt: deadline },
      onClose() {}, onSaved() {},
    });
    const findForm = (element) => {
      if (!element || typeof element !== 'object') return null;
      if (element.type === 'form') return element;
      return React.Children.toArray(element.props?.children).map(findForm).find(Boolean) || null;
    };
    const form = findForm(tree);
    assert.ok(form);
    await form.props.onSubmit({ preventDefault() {} });
    assert.equal(saved.CastSignupEnabled, false);
    assert.equal(saved.CastSignupDeadlineAt, expected);
  }
});
