/** A red publish names its failing tests with file:line and title, or says it can name none and shows why the run exited; never "0 failing tests" (GitHub #59). */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { test } from 'node:test';
import { createE2eHelpers } from '../../../fixtures/e2e.js';
import { fixtureProjectPolicy } from '../../../fixtures/testkit.js';

const e2e = createE2eHelpers();
after(e2e.cleanup);

/** A coloured Node spec report of one browser test that timed out, as a run with colour forced prints it. */
const SPEC = `process.stdout.write([
  '\\u001b[31m\\u2716 loads the page \\u001b[90m(30012.5ms)\\u001b[39m\\u001b[39m',
  '\\u001b[34m\\u2139 tests 2\\u001b[39m',
  '\\u001b[34m\\u2139 fail 1\\u001b[39m',
  '',
  '\\u001b[31m\\u2716 failing tests:\\u001b[39m',
  '',
  'test at test/ui.test.js:7:3',
  '\\u001b[31m\\u2716 loads the page \\u001b[90m(30012.5ms)\\u001b[39m\\u001b[39m',
  "  'test timed out after 30000ms'",
  '',
].join('\\n'));
process.exit(1);
`;

/** A runner whose output follows no reporter Pullboard reads: only its last lines say what failed. */
const PLAIN = `console.log('starting browser suite');
console.log('  1) [chromium] checkout flow: Test timeout of 30000ms exceeded.');
console.log('browser suite: 1 failed');
process.exit(1);
`;

/** A coordinator project whose gate is `node test/gate.js` with the given script, on a bare remote, ready for publish. */
function redProject(script, gateId) {
  const box = e2e.sandbox();
  delete box.env.NODE_TEST_CONTEXT;
  const { repo } = e2e.project('node test/gate.js', box, { withWorktree: false });
  mkdirSync(join(repo, 'test'));
  writeFileSync(join(repo, 'test/gate.js'), script);
  const config = JSON.parse(readFileSync(join(repo, 'pullboard.json'), 'utf8'));
  config.landing = { ...config.landing, manualOverride: true, publish: 'separate' };
  fixtureProjectPolicy(repo, { config });
  box.git(repo, 'add', '-A');
  box.git(repo, 'commit', '-qm', `test: a red publish gate ${gateId}`);
  const remote = join(box.dir, 'remote.git');
  box.git(box.dir, 'init', '--bare', '-q', remote);
  box.git(repo, 'remote', 'add', 'origin', remote);
  return { box, repo, remote };
}

/** publish.json as the red publish left it. */
function publishState(repo) {
  return JSON.parse(readFileSync(join(repo, '.git', 'pullboard', 'publish.json'), 'utf8'));
}

test('cli.io-commands-publish-red.names-failing-test-file-line: clause 1: a red publish of a coloured spec report names the failing test by file:line and title, in its refusal and in publish.json [C7,GH59]', { timeout: 120_000 }, async () => {
  const { box, repo, remote } = redProject(SPEC, 'spec');
  const published = await box.runIn(repo, 'publish');
  const said = published.out + published.err;
  assert.equal(published.code, 1, said);
  assert.match(said, /is red and was not pushed; 1 failing test:/u);
  assert.match(said, /test\/ui\.test\.js:7: loads the page;/u);
  assert.doesNotMatch(said, /0 failing tests/u);
  const state = publishState(repo);
  assert.deepEqual(state.failures.map(({ file, line, name }) => ({ file, line, name })), [{ file: 'test/ui.test.js', line: 7, name: 'loads the page' }]);
  assert.equal(box.git(remote, 'for-each-ref').trim(), '', 'the red head was not pushed');
});

test('cli.io-commands-publish-red.unnamed-red-shows-exit-lines: clause 2: a red publish whose output names no test says so, prints the lines that explain its exit and keeps the whole output at a path publish.json records [C7,GH59]', { timeout: 120_000 }, async () => {
  const { box, repo } = redProject(PLAIN, 'plain');
  const published = await box.runIn(repo, 'publish');
  const said = published.out + published.err;
  assert.equal(published.code, 1, said);
  assert.doesNotMatch(said, /0 failing tests/u);
  assert.match(said, /is red and was not pushed; its output names no failing test Pullboard can read; its last lines:/u);
  assert.match(said, /\[chromium\] checkout flow: Test timeout of 30000ms exceeded\./u);
  const state = publishState(repo);
  assert.deepEqual(state.failures, []);
  assert.ok(state.exit.some(line => line.includes('browser suite: 1 failed')), JSON.stringify(state.exit));
  assert.ok(state.log && existsSync(state.log), `publish.json names a kept log: ${state.log}`);
  assert.match(readFileSync(state.log, 'utf8'), /checkout flow: Test timeout/u);
  assert.match(said, new RegExp(`full output: ${state.log.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'u'));
});
