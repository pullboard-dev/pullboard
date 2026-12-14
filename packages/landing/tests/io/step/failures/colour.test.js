/** A coloured spec report or a TAP location still names each red with its file and, on request, its line (GitHub #59). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { landingFailures } from '../../../../src/io/step/failures.js';

const ROOT = '/work/checkout';

/** Node's spec reporter footer with colour forced: every line wrapped in escape codes, the location a file:// URL. */
const SPEC = [
  '\u001b[31m✖ failing tests:\u001b[39m',
  '',
  `\u001b[90mtest at file://${ROOT}/test/browser/login.test.js:12:5\u001b[39m`,
  '\u001b[31m✖ shows the form \u001b[90m(30001.2ms)\u001b[39m\u001b[39m',
  "  'test timed out after 30000ms'",
].join('\n');

/** A TAP red with its YAML location. */
const TAP = `TAP version 13
# Subtest: saves
not ok 1 - saves
  ---
  location: '${ROOT}/test/save.test.js:21:3'
  error: 'test timed out after 30000ms'
  ...
`;

test('landing.failures-colour.coloured-spec-names-file-line: a coloured spec report with a file:// location names the red by file, line and title [C7,GH59]', () => {
  assert.deepEqual(landingFailures(SPEC, ROOT, { lines: true }).map(({ file, line, name }) => ({ file, line, name })),
    [{ file: 'test/browser/login.test.js', line: 12, name: 'shows the form' }]);
});

test('landing.failures-colour.lines-only-on-request: a TAP location gives its line only with lines on; the default rows keep their shape [C7,GH59]', () => {
  const [withLine] = landingFailures(TAP, ROOT, { lines: true });
  assert.equal(withLine.file, 'test/save.test.js');
  assert.equal(withLine.line, 21);
  const [plain] = landingFailures(TAP, ROOT);
  assert.equal(plain.file, 'test/save.test.js');
  assert.equal('line' in plain, false);
});
