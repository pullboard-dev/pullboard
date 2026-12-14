/** The footer's offline words ask about this machine's view, the one place the page reads from [H5]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { pageScriptPart1 } from '../../index.js';

/** The generated page's own footer function, run alone. */
function offlineLine(error) {
  const script = pageScriptPart1({ connection: '{}', paths: {}, privateCost: false, readOnly: false, snapshot: false });
  const from = script.indexOf('function offlineLine(');
  assert.ok(from >= 0, 'the generated page carries its footer function');
  const to = script.indexOf('\n}\n', from) + 3;
  return runInNewContext(script.slice(from, to) + '; offlineLine', {})(error);
}

test('view.footer.asks-local-view: clause 1: the footer asks about the local view only when the page reads from it [H5]', () => {
  assert.equal(offlineLine(new Error('Failed to fetch')), 'offline: is pullboard view still running?');
});
