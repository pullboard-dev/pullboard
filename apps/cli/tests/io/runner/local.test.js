/** A submit beside a live local runner whose heartbeat is late starts no second runner: the board host keeps exactly one (GitHub #66) [P7,C7]. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { test } from 'node:test';
import { createE2eHelpers } from '../../fixtures/e2e.js';
import { CLI_ENTRY } from '../../fixtures/runner/entry.js';
import { fixtureRunnerFolder } from '../../fixtures/runner/local-start.js';
import { startFixtureLocalRunner } from '../../fixtures/runner/local-start.js';
import { fileFixtureItem } from '../../fixtures/testkit.js';

const helpers = createE2eHelpers();
after(helpers.cleanup);
// Budget: the whole case (file, claim, build, submit) ends well inside the file's kill.
const CASE_MS = 90_000;

/** Require native CLI success and read its JSON reply. */
function document(result) {
  assert.equal(result.code, 0, `${result.err}\n${result.out}`);
  return JSON.parse(result.out);
}

/** The runner folder's files whose names match `pattern`. */
function folderFiles(folder, pattern) {
  return existsSync(folder) ? readdirSync(folder).filter(name => pattern.test(name)) : [];
}

/** The pids of every `runner local` process on this machine whose working folder lies in the box: the board host's local runners. */
function boxRunnerPids(box) {
  const candidates = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
    .map(line => line.trim().match(/^(\d+)\s+(.*)$/u)).filter(match => match && / runner local$/u.test(match[2])).map(match => Number(match[1]));
  if (!candidates.length) return [];
  let listed = '';
  try { listed = execFileSync('lsof', ['-a', '-p', candidates.join(','), '-d', 'cwd', '-Fpn'], { encoding: 'utf8' }); } catch (error) { listed = String(error.stdout ?? ''); }
  const roots = [box.dir, realpathSync(box.dir)];
  const pids = [];
  let pid = null;
  for (const line of listed.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && roots.some(root => line.slice(1) === root || line.slice(1).startsWith(`${root}/`))) pids.push(pid);
  }
  return pids.sort((a, b) => a - b);
}

test('cli.io-runner-local.stalled-runner-one-process: clause 1: with a live local runner whose heartbeat is 60 s old, a submit through apps/cli/pullboard.js leaves exactly one runner local process (GitHub #66) [P7,C7]', { timeout: CASE_MS }, async t => {
  const box = helpers.project('true');
  const item = await fileFixtureItem(box, box.repo, { lane: 'web', title: 'Stalled runner page', criterion: 'The page file exists.', args: ['--specs', 'G1'], run: box.runAsync });
  const id = item.item_id;
  document(await box.runAsync(box.web, 'claim', String(id), '--json'));
  const built = helpers.commitFile(box, box.web, 'web/stalled.txt', 'stalled\n', 'feat(web): stalled runner page [G1]');
  assert.equal(built.status, 0, built.failure ?? built.stderr);
  const { pid } = startFixtureLocalRunner(box.env, box.repo, { entry: CLI_ENTRY });
  assert.deepEqual(boxRunnerPids(box), [pid], 'one local runner serves the box before the submit');
  // The runner stalls, as a board host's event loop did for 37 s in #66: stopped, it writes no heartbeat, and its last one is 60 s old.
  process.kill(pid, 'SIGSTOP');
  t.after(() => { try { process.kill(pid, 'SIGCONT'); } catch { /* it has exited */ } });
  const folder = fixtureRunnerFolder(box.env);
  const states = folderFiles(folder, /^state(-[0-9a-f]{12})?\.json$/u);
  assert.ok(states.length > 0, 'the runner wrote its state');
  for (const name of states) {
    const state = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    if (state.pid === pid) writeFileSync(join(folder, name), JSON.stringify({ ...state, heartbeatAt: Date.now() - 60_000 }));
  }
  // No start is on its way either: the marker an earlier command left would hide a second start for 30 s.
  for (const name of folderFiles(folder, /^starting(-[0-9a-f]{12})?\.json$/u)) writeFileSync(join(folder, name), JSON.stringify({ pid, startedAt: Date.now() - 60_000 }));
  box.env.PULLBOARD_FIXTURE_UNSETTLED = '1';
  try { document(await box.runAsync(box.web, 'submit', String(id), '--no-next', '--json')); } finally { delete box.env.PULLBOARD_FIXTURE_UNSETTLED; }
  assert.deepEqual(boxRunnerPids(box), [pid], 'the submit left exactly one runner local process, the stalled one');
  for (const name of folderFiles(folder, /^starting(-[0-9a-f]{12})?\.json$/u)) {
    assert.equal(JSON.parse(readFileSync(join(folder, name), 'utf8')).pid, pid, 'the submit started no second runner');
  }
});
