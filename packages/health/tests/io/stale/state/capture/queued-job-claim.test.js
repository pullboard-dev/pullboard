/** A gate, check or test job of the item that waits in the runner queue behind long gates, or runs, keeps its live holder's claim from the idle release (#55) [C7,B4]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { utimesSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { addItem } from '../../../../../../store/index.js';
import { claim } from '../../../../../../store/index.js';
import { logEvent } from '../../../../../../store/index.js';
import { register } from '../../../../../../store/index.js';
import { fixtureBoard } from '../../../../../../board/tests/fixtures/board.js';
import { policyRepository } from '../../../../../../store/tests/fixtures/submit.js';
import { privateFixtureFiles } from '../../../../../../gate/tests/fixtures/child.js';
import { runFixtureGit } from '../../../../../../gate/tests/fixtures/child.js';
import { fixtureMachineSettings } from '../../../../../../gate/tests/fixtures/testkit.js';
import { captureLapsedClaims } from '../../../../../index.js';

const MINUTE = 60_000;

/**
 * A real board: one seat with an idle item folder, claimed `claimedAgo` minutes ago on a two-hour lease, its seat
 * heartbeating now, and a helper seat that runs the capture. `runnerWaitMs` is this machine's gate.runnerWaitMs, unset when null.
 */
function fixture(t, { claimedAgo = 40, runnerWaitMs = null } = {}) {
  const files = privateFixtureFiles('pullboard-queued-job-claim-');
  t.after(() => rmSync(files.root, { recursive: true, force: true }));
  const home = join(files.root, 'machine');
  mkdirSync(home);
  if (runnerWaitMs !== null) fixtureMachineSettings(home, { gate: { runnerWaitMs } });
  const before = process.env.PULLBOARD_MACHINE_HOME;
  process.env.PULLBOARD_MACHINE_HOME = home;
  t.after(() => { if (before === undefined) delete process.env.PULLBOARD_MACHINE_HOME; else process.env.PULLBOARD_MACHINE_HOME = before; });
  let now = Date.now() - claimedAgo * MINUTE;
  const old = new Date(now);
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.test',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.test', GIT_AUTHOR_DATE: old.toISOString(), GIT_COMMITTER_DATE: old.toISOString() };
  const git = (cwd, ...args) => runFixtureGit(args, { cwd, env });
  const board = fixtureBoard(t, { clock: { now: () => new Date(now) } });
  register(board, { lane: 'coordinator', path: join(files.root, 'coordinator') });
  const root = join(files.root, 'seat');
  mkdirSync(root);
  policyRepository(root);
  writeFileSync(join(root, 'work.txt'), 'base\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'fixture');
  const holder = register(board, { lane: 'core', path: root, route: 'strong' });
  const id = addItem(board, { by: 'coordinator', lane: 'core', title: 'Work', criterion: 'Work' });
  claim(board, id, { agentId: holder, lane: 'core', leaseMs: 2 * 60 * MINUTE, freeze: () => ({ text: 'Work', digest: 'bar' }) });
  const itemRoot = `${root}-item-${id}`;
  git(root, 'worktree', 'add', '-q', '--detach', itemRoot);
  const log = git(itemRoot, 'rev-parse', '--git-path', 'logs/HEAD').trim();
  for (const path of [join(root, 'work.txt'), join(root, '.git/logs/HEAD'), join(itemRoot, 'work.txt'), join(itemRoot, 'pullboard.json'), log]) utimesSync(path, old, old);
  const helper = register(board, { lane: 'core', path: join(files.root, 'helper'), route: 'strong' });
  now = Date.now();
  // The seat is alive: it heartbeats, which is presence and never work.
  logEvent(board, holder, 'heartbeat', id, {});
  /** One job row on the item as the jobs cell writes it: queued when it has no owner, else held under the given lease. */
  const job = ({ kind, step, createdAgo, owner = null, leaseUntil = 0, item = id }) => {
    const jobId = `${kind}:${item}:${step}:${createdAgo}`;
    const created = now - createdAgo * MINUTE;
    board.db.prepare(`INSERT INTO job (job_id, job_kind, job_item, job_step, job_lease_owner, job_lease_until, job_created, job_updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(jobId, kind, item, step, owner, leaseUntil, created, created);
  };
  const rows = () => (captureLapsedClaims({ clock: { now: () => new Date(now) }, config: {}, keepClaimWhileRunning: false }, board, helper)?.claims ?? [])
    .map(row => [row.id, row.idle]);
  return { id, job, rows, now: () => now };
}

test('health.io-stale-state-queued-job.queued-check-keeps-claim: clause 1: a live seat idle 40 minutes whose check or test job has waited 25 minutes in the runner queue keeps its claim while gate.runnerWaitMs is 30 minutes [C7,#55,clause 1]', t => {
  const quiet = fixture(t, { runnerWaitMs: 30 * MINUTE });
  assert.deepEqual(quiet.rows(), [[quiet.id, 'release']], 'control: with nothing in flight the idle claim is released');
  const waiting = fixture(t, { runnerWaitMs: 30 * MINUTE });
  waiting.job({ kind: 'test', step: 'offered', createdAgo: 25 });
  assert.deepEqual(waiting.rows(), [], 'a check queued behind the gates is the holder\'s work');
});

test('health.io-stale-state-queued-job.running-check-keeps-claim: clause 2: a live seat idle 40 minutes whose check runs on a runner under a live lease keeps its claim with claim.keepWhileRunning off [C7,#55,clause 1]', t => {
  const f = fixture(t);
  f.job({ kind: 'test', step: 'claimed', createdAgo: 10, owner: 'runner-1', leaseUntil: f.now() + 2 * MINUTE });
  assert.deepEqual(f.rows(), []);
});

test('health.io-stale-state-queued-job.queued-gate-keeps-claim: clause 2: a live seat idle 50 minutes whose pulled gate has waited 45 minutes in the runner queue keeps its claim [C7,#55,clause 1]', t => {
  const f = fixture(t, { claimedAgo: 50 });
  f.job({ kind: 'gate', step: 'offered', createdAgo: 45 });
  assert.deepEqual(f.rows(), []);
});

test('health.io-stale-state-queued-job.ended-wait-releases: clause 3: a check queued past gate.runnerWaitMs, or past 15 minutes with the default wait, one finished, one whose runner lease lapsed, or one queued before the claim does not keep an idle claim [C7,#55,clause 2]', t => {
  const past = fixture(t, { runnerWaitMs: 30 * MINUTE });
  past.job({ kind: 'test', step: 'offered', createdAgo: 35 });
  assert.deepEqual(past.rows(), [[past.id, 'release']], 'the waiter gave up at gate.runnerWaitMs');
  const short = fixture(t);
  short.job({ kind: 'test', step: 'offered', createdAgo: 25 });
  assert.deepEqual(short.rows(), [[short.id, 'release']], 'with the default 5-minute wait a check counts for 15 minutes');
  const dead = fixture(t, { runnerWaitMs: 30 * MINUTE });
  dead.job({ kind: 'test', step: 'done', createdAgo: 20 });
  dead.job({ kind: 'test', step: 'claimed', createdAgo: 20, owner: 'runner-dead', leaseUntil: dead.now() - MINUTE });
  dead.job({ kind: 'test', step: 'offered', createdAgo: 45 });
  assert.deepEqual(dead.rows(), [[dead.id, 'release']]);
  // Inside the 60-minute wait window (45 < 60) but queued before the 40-minute-old claim: only the claim time decides it.
  const before = fixture(t, { claimedAgo: 40, runnerWaitMs: 60 * MINUTE });
  before.job({ kind: 'test', step: 'offered', createdAgo: 45 });
  assert.deepEqual(before.rows(), [[before.id, 'release']], 'a job queued before the claim is not the holder\'s work');
  const after = fixture(t, { claimedAgo: 40, runnerWaitMs: 60 * MINUTE });
  after.job({ kind: 'test', step: 'offered', createdAgo: 35 });
  assert.deepEqual(after.rows(), [], 'control: the same wait window keeps a job queued after the claim');
});

test('health.io-stale-state-queued-job.queued-check-keeps-claim-while-runner-up: clause 1: a live seat idle 50 minutes whose check job has waited 45 minutes unleased with the default wait keeps its claim while a runner holds a live lease [C7,#55]', t => {
  const f = fixture(t, { claimedAgo: 50 });
  f.job({ kind: 'test', step: 'offered', createdAgo: 45 });
  f.job({ kind: 'gate-shard', step: 'claimed', createdAgo: 20, owner: 'runner-1', leaseUntil: f.now() + 2 * MINUTE });
  assert.deepEqual(f.rows(), [], 'a check waiting behind a busy runner is the holder\'s work however long it waits');
});

test('health.io-stale-state-queued-job.queued-check-released-with-no-runner: clause 2: the same 45-minute queued check releases the idle claim when no runner holds a live lease [C7,#55]', t => {
  const f = fixture(t, { claimedAgo: 50 });
  f.job({ kind: 'test', step: 'offered', createdAgo: 45 });
  f.job({ kind: 'gate-shard', step: 'claimed', createdAgo: 20, owner: 'runner-1', leaseUntil: f.now() - MINUTE });
  assert.deepEqual(f.rows(), [[f.id, 'release']], 'with every runner lease lapsed the queue is not moving, so the 15-minute bound stands');
});
