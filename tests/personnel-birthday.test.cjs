const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const React = require('react');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '..', 'components', 'personnel', 'PersonnelModal.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
}).outputText;

function renderModal(mode, birthday) {
  let stateIndex = 0;
  const fakeReact = {
    ...React,
    __esModule: true,
    default: React,
    useState(initial) {
      return [stateIndex++ === 0 ? { Birthday: birthday } : initial, () => {}];
    },
    useEffect() {},
  };
  const context = {
    exports: {}, Date,
    require(name) {
      if (name === 'react') return fakeReact;
      if (name === '../common/Loader') return { Loader: () => null };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  };
  vm.runInNewContext(compiled, context, { filename: 'PersonnelModal.tsx' });
  return context.exports.PersonnelModal({ isOpen: true, mode, onClose() {}, onSave() {} });
}

function find(element, predicate) {
  if (!element || typeof element !== 'object') return null;
  if (predicate(element)) return element;
  return React.Children.toArray(element.props?.children).map(child => find(child, predicate)).find(Boolean) || null;
}

test('personnel birthday displays the saved calendar date in different time zones', () => {
  const originalTimezone = process.env.TZ;
  try {
    for (const timezone of ['America/New_York', 'Pacific/Honolulu', 'Pacific/Kiritimati']) {
      process.env.TZ = timezone;
      const expected = new Date(1990, 0, 15).toLocaleDateString();
      const view = renderModal('view', '1990-01-15');
      assert.ok(find(view, element => element.type === 'p' && element.props.children === expected), timezone);

      const edit = renderModal('edit', '1990-01-15');
      const input = find(edit, element => element.type === 'input' && element.props.type === 'date');
      assert.equal(input.props.value, '1990-01-15', timezone);
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});
