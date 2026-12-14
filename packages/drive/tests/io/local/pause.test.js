/** @pullboard-test-input source-cell packages/drive */
/** A paused local runner claims no new job and lets its running jobs finish; the pause outlives a restart, a hold ends with its process [P7,C7,#58]. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { localRunnerPause } from '../../../index.js';
import { pauseLocalRunner } from '../../../index.js';
import { pausedAdmit } from '../../../index.js';
import { resumeLocalRunner } from '../../../index.js';
import { temporaryDirectory } from '../../../../board/tests/fixtures/board.js';

/** A pid that names no process. */
const GONE = 2 ** 31 - 2;

/** A private runner folder, removed after the test. */
function folder(t) {
  const root = temporaryDirectory('pullboard-local-pause-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('drive.io-local-pause.person-pause-until-resume: clause 1: a person\'s pause holds until resumeLocalRunner, is keyed to its PULLBOARD_HOME, and resuming leaves no marker [P7,C7,#58]', t => {
  const root = folder(t);
  assert.equal(localRunnerPause(root, '/homes/a'), null, 'a new folder is not paused');
  assert.deepEqual(pauseLocalRunner(root, { home: '/homes/a' }).pause, { person: true, holds: [] });
  assert.deepEqual(localRunnerPause(root, '/homes/a'), { person: true, holds: [] }, 'the pause is a file, so a restarted runner reads it too');
  assert.equal(localRunnerPause(root, '/homes/b'), null, 'another home is not paused');
  assert.equal(resumeLocalRunner(root, { home: '/homes/a' }), null);
  assert.equal(localRunnerPause(root, '/homes/a'), null);
});

test('drive.io-local-pause.hold-ends-with-release-or-process: clause 2: a command\'s hold pauses the runner until its release or until its process is gone, and a person\'s resume does not lift a live hold [P7,C7,#58]', t => {
  const root = folder(t);
  const held = pauseLocalRunner(root, { pid: process.pid, reason: 'pullboard publish' });
  assert.deepEqual(localRunnerPause(root)?.holds.map(hold => [hold.pid, hold.reason]), [[process.pid, 'pullboard publish']]);
  assert.deepEqual(resumeLocalRunner(root)?.holds.map(hold => hold.pid), [process.pid], 'resume names the live hold that still pauses it');
  held.release();
  held.release();
  assert.equal(localRunnerPause(root), null, 'the release lifts it, once');
  pauseLocalRunner(root, { pid: GONE, reason: 'pullboard publish' });
  assert.equal(localRunnerPause(root), null, 'a hold whose process died pauses nothing');
});

test('drive.io-local-pause.admit-says-no-while-paused: clause 3: while paused the local runner\'s admission says no before asking the load admission, and says what the load admission says once resumed, logging each change once [P7,C7,#58]', t => {
  const root = folder(t);
  const changes = [];
  let asked = 0;
  const admit = pausedAdmit(root, null, () => { asked += 1; return { except: ['check-baseline'] }; }, { onChange: paused => changes.push(paused) });
  assert.deepEqual(admit({ running: 0, held: [] }), { except: ['check-baseline'] });
  pauseLocalRunner(root);
  assert.equal(admit({ running: 1, held: [] }), false);
  assert.equal(admit({ running: 0, held: [] }), false);
  assert.equal(asked, 1, 'a paused runner never asks the load admission');
  resumeLocalRunner(root);
  assert.deepEqual(admit({ running: 0, held: [] }), { except: ['check-baseline'] });
  assert.deepEqual(changes, [true, false]);
});
