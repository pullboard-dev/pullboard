/** @pullboard-test-input source-cell api */
/** A main-test job for a timing file carries checkTiming in its request data, and the p95 native split is a timing row [C7]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixtureBoard } from '../../../board/tests/fixtures/board.js';
import { cellRepo } from '../../../store/tests/fixtures/cell.js';
import { tryGit } from '../../../git/index.js';
import { createJob } from '../../../jobs/index.js';
import { writeStep } from '../../../jobs/index.js';
import { offeredRequest } from '../../src/io/jobs.js';
import { offerMainTests } from '../../src/io/recheck.js';
import { sameTimingRed } from '../../src/logic/gate/timing-reds.js';
import { TIMING_ROWS } from '../../src/logic/gate/timing-reds.js';

const COMMAND = 'node --test --test-reporter=tap';
const SOURCES = {
  'timed.test.js': '/** @pullboard-test-input a.js */\n/** @pullboard-test-timing */\nimport { test } from \'node:test\';\n',
  'plain.test.js': 'import { test } from \'node:test\';\n',
  'late.test.js': 'import { test } from \'node:test\';\n// @pullboard-test-timing\n',
};

test('api.main-test-timing.timing-file-holds-runner: a main-test job whose file declares @pullboard-test-timing carries checkTiming: true in its request data; a plain file or a tag after code carries none [C7]', t => {
  const repo = cellRepo(t, { real: true });
  for (const [file, body] of Object.entries(SOURCES)) repo.put(file, body);
  repo.commitAll();
  const tree = tryGit(repo.root, ['rev-parse', 'HEAD^{tree}']).stdout;
  const { db } = fixtureBoard(t);
  for (const file of Object.keys(SOURCES)) {
    createJob(db, { id: `main-test:${file}`, kind: 'main-test', base: tree, now: 1000 });
    writeStep(db, `main-test:${file}`, 'queued', { tree, file, command: COMMAND }, { now: 1000 });
  }
  assert.deepEqual(offerMainTests({ db, gitRoot: repo.root }, { now: 2000 }).sort(), Object.keys(SOURCES).map(file => `main-test:${file}`).sort(), 'every job is offered');
  const data = file => offeredRequest(db, `main-test:${file}`)?.input?.data ?? null;
  assert.deepEqual(data('timed.test.js'), { checkTiming: true }, 'the timing file asks its runner to hold it alone');
  assert.equal(data('plain.test.js'), null, 'a plain file shares its runner');
  assert.equal(data('late.test.js'), null, 'a tag after the first code line is not a declaration');
});

test('api.main-test-timing.p95-native-is-a-timing-row: TIMING_ROWS names the admission-loans p95 native split beside its landing split, so either split failing on gate and main reads as one timing red [C7]', () => {
  const rows = TIMING_ROWS.filter(row => row.file.startsWith('packages/gate/tests/io/main/admission-loans-p95-')).map(row => row.file).sort();
  assert.deepEqual(rows, ['packages/gate/tests/io/main/admission-loans-p95-landing', 'packages/gate/tests/io/main/admission-loans-p95-native']);
  for (const split of ['landing', 'native']) {
    const gate = { file: `packages/gate/tests/io/main/admission-loans-p95-${split}.test.js`, name: 'p95 stays below twice standalone', signature: 'a' };
    assert.equal(sameTimingRed(gate, { ...gate, signature: 'b' }), true, `${split}: the same p95 case on gate and main is one timing red`);
  }
});
