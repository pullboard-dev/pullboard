/** pullboard runner pause and resume keep this machine's local runner from taking new jobs; publish holds it while its proof runs [P7,C7,#58]. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { apiHttpFixture } from '../../../fixtures/api.js';
import { runCliInProcess } from '../../../fixtures/process.js';
import { localRunnerPause } from '../../../../../../packages/drive/index.js';
import { pauseLocalRunner } from '../../../../../../packages/drive/index.js';
import { resumeLocalRunner } from '../../../../../../packages/drive/index.js';
import { privateFixtureFiles } from '../../../../../../packages/gate/tests/fixtures/child.js';
import { holdLocalRunner } from '../../../../src/io/commands/publish.js';
import { localAdmission } from '../../../../src/io/runner/local/serve.js';

test('cli.io-commands-runner-pause.pause-and-resume: clause 1: runner pause leaves the local runner paused (no new job, running jobs finish) and runner resume lifts it; runner pause with an argument is a usage refusal [P7,C7,#58]', async t => {
  const box = apiHttpFixture(t);
  const folder = join(box.env.PULLBOARD_MACHINE_HOME, 'local-runner'), home = box.env.PULLBOARD_HOME || null;
  const paused = await runCliInProcess(['runner', 'pause'], { cwd: box.root, env: box.env });
  assert.equal(paused.status, 0, paused.stdout + paused.stderr);
  assert.match(paused.stdout, /paused the local runner: it takes no new job and its running jobs finish/u);
  assert.deepEqual(localRunnerPause(folder, home), { person: true, holds: [] });
  const resumed = await runCliInProcess(['runner', 'resume', '--json'], { cwd: box.root, env: box.env });
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.equal(JSON.parse(resumed.stdout).paused, false);
  assert.equal(localRunnerPause(folder, home), null);
  const usage = await runCliInProcess(['runner', 'pause', 'somehost'], { cwd: box.root, env: box.env });
  assert.notEqual(usage.status, 0);
  assert.match(usage.stdout + usage.stderr, /pullboard runner pause/u);
});

test('cli.io-commands-runner-pause.resume-names-a-live-hold: clause 2: runner resume while a live publish holds the pause says the runner stays paused until that publish ends [P7,C7,#58]', async t => {
  const box = apiHttpFixture(t);
  const folder = join(box.env.PULLBOARD_MACHINE_HOME, 'local-runner'), home = box.env.PULLBOARD_HOME || null;
  const held = pauseLocalRunner(folder, { home, pid: process.pid, reason: 'pullboard publish' });
  t.after(held.release);
  const resumed = await runCliInProcess(['runner', 'resume'], { cwd: box.root, env: box.env });
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.match(resumed.stdout, new RegExp(`stays paused while pullboard publish \\(pid ${process.pid}\\) runs`, 'u'));
  assert.notEqual(localRunnerPause(folder, home), null);
});

test('cli.io-commands-runner-pause.publish-holds-the-runner: clause 3: publish\'s hold pauses the local runner under its own pid and its release lifts it, leaving a person\'s pause alone [P7,C7,#58]', t => {
  const files = privateFixtureFiles('pullboard-publish-hold-');
  t.after(() => rmSync(files.root, { recursive: true, force: true }));
  const folder = join(files.root, 'local-runner');
  const said = [];
  const hold = holdLocalRunner({ say: line => said.push(line) }, { folder, home: null, pid: process.pid });
  assert.deepEqual(localRunnerPause(folder)?.holds.map(entry => [entry.pid, entry.reason]), [[process.pid, 'pullboard publish']]);
  assert.deepEqual(said, [], 'with no live local runner publish says nothing about it');
  hold.release();
  assert.equal(localRunnerPause(folder), null);
  pauseLocalRunner(folder);
  holdLocalRunner({ say: () => {} }, { folder, home: null, pid: process.pid }).release();
  assert.deepEqual(localRunnerPause(folder), { person: true, holds: [] }, 'the person\'s pause stays');
});

test('cli.io-commands-runner-pause.local-runner-admits-nothing-while-paused: clause 4: the admission runner local serves with refuses every claim while paused, admits an idle runner again after resume, and logs each change once [P7,C7,#58]', t => {
  const files = privateFixtureFiles('pullboard-local-admission-');
  t.after(() => rmSync(files.root, { recursive: true, force: true }));
  const folder = join(files.root, 'local-runner'), lines = [];
  const admit = localAdmission(folder, '/fixture/home', line => lines.push(line));
  pauseLocalRunner(folder, { home: '/fixture/home' });
  assert.equal(admit({ running: 0, held: [] }), false, 'an idle paused runner, which the load share would admit, takes nothing');
  assert.equal(admit({ running: 1, held: [] }), false);
  resumeLocalRunner(folder, { home: '/fixture/home' });
  assert.ok(admit({ running: 0, held: [] }), 'resumed, an idle runner takes a job at any load');
  assert.deepEqual(lines, ['paused: taking no new job; running jobs finish', 'resumed: taking jobs again']);
});
