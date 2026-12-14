/** @pullboard-test-input source-cell packages/drive */
/** A local runner started moments ago counts as on its way until it writes its own state, so a second command starts no second one [P7,C7,#10709]. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { localRunnerStarting } from '../../index.js';
import { localRunnerState } from '../../index.js';
import { serveLocalRunner } from '../../index.js';
import { serveRunner } from '../../index.js';
import { startLocalRunner } from '../../index.js';
import { testGit } from '../fixtures/git.js';
import { temporaryDirectory } from '../../../board/tests/fixtures/board.js';

/** A private runner folder, removed after the test. */
function folder(t) {
  const root = temporaryDirectory('pullboard-local-starting-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('drive.local.a-runner-started-moments-ago-is-starting: clause 1: a runner started moments ago, alive and with no state written yet, is reported as starting with its pid [P7,C7,#10709]', async t => {
  const root = folder(t);
  // This test process stands in for the started runner: alive, and it never writes the folder's state.
  const pid = await startLocalRunner(root, ['runner', 'local'], { cwd: root, env: {}, spawn: async () => ({ pid: process.pid }) });
  assert.equal(pid, process.pid);
  assert.equal(localRunnerState(root), null, 'the runner has written no state yet');
  assert.equal(localRunnerStarting(root), process.pid);
});

test('drive.local.a-dead-or-old-start-is-not-starting: clause 2: a start whose process is gone, or that is older than the 30 s stale budget, is not starting, so the next command starts a runner again [P7,C7,#10709]', async t => {
  const root = folder(t);
  await startLocalRunner(root, ['runner', 'local'], { cwd: root, env: {}, spawn: async () => ({ pid: process.pid }) });
  assert.equal(localRunnerStarting(root, Date.now() + 31_000), null, 'a start 31 s old is stale');
  const gone = folder(t);
  await startLocalRunner(gone, ['runner', 'local'], { cwd: gone, env: {}, spawn: async () => ({ pid: 2 ** 31 - 2 }) });
  assert.equal(localRunnerStarting(gone), null, 'a pid that names no process is not starting');
  const none = folder(t);
  assert.equal(await startLocalRunner(none, ['runner', 'local'], { cwd: none, env: {}, spawn: async () => ({ pid: null }) }), null);
  assert.equal(localRunnerStarting(none), null, 'a start that gave no pid leaves no marker');
});

/** Serve the folder under one home with no boards, until the returned stop() is called; running settles with serveLocalRunner's answer. */
async function serveUnder(root, home) {
  const stop = new AbortController();
  const open = async () => ({ origin: 'http://127.0.0.1:9', key: 'k', boards: () => [], close: async () => {} });
  const running = serveLocalRunner({ folder: root, open, capabilities: [], git: testGit, signal: stop.signal, home, timing: { heartbeatMs: 600_000 } });
  // serveLocalRunner takes its lock and writes its state before its first await, so the state is there on return.
  return { running, stop: async () => { stop.abort(); return running; } };
}

test('drive.io-local.lock-per-home: clause 1: a runner and a starting marker of one PULLBOARD_HOME are not a live runner for another home on the same machine folder, and each home takes its own lock [P7,C7]', async t => {
  const root = folder(t);
  const a = await serveUnder(root, '/homes/a');
  assert.ok(localRunnerState(root, Date.now(), '/homes/a'), 'the home it started under sees it live');
  assert.equal(localRunnerState(root, Date.now(), '/homes/b'), null, 'another home sees no live runner');
  assert.equal(localRunnerState(root), null, 'a reader with no home sees none either');
  const b = await serveUnder(root, '/homes/b');
  assert.ok(localRunnerState(root, Date.now(), '/homes/b'), 'the second home took its own lock and runs');
  await a.stop();
  await b.stop();
  await startLocalRunner(root, ['runner', 'local'], { cwd: root, env: {}, home: '/homes/a', spawn: async () => ({ pid: process.pid }) });
  assert.equal(localRunnerStarting(root, Date.now(), '/homes/a'), process.pid);
  assert.equal(localRunnerStarting(root, Date.now(), '/homes/b'), null, 'another home is not starting');
});

test('drive.io-local.same-home-refusal-typed: clause 2: serveLocalRunner returns served false with a refusal code and a next line when the same home already holds the lock [P7,C7]', async t => {
  const root = folder(t);
  const first = await serveUnder(root, '/homes/a');
  const second = await serveLocalRunner({ folder: root, open: async () => assert.fail('a refused runner opens no API'), capabilities: [], git: testGit, signal: new AbortController().signal, home: '/homes/a' });
  assert.equal(second.served, false);
  assert.equal(second.code, 'LOCAL_RUNNER_RUNNING');
  assert.match(second.next, /pullboard runner list/u);
  assert.equal(second.pid, process.pid);
  assert.deepEqual(await first.stop(), { served: true, pid: process.pid });
});

test('drive.io-local.late-heartbeat-still-running: clause 1: a runner whose pid is alive reads as running however late its heartbeat, so a second runner on the folder is refused and none is started beside it (#66) [P7,C7]', async t => {
  const root = folder(t);
  const first = await serveUnder(root, null);
  // The live runner stalls: its last heartbeat is 60 s old, twice the 30 s budget, while its pid (this process) is alive.
  const state = JSON.parse(readFileSync(join(root, 'state.json'), 'utf8'));
  writeFileSync(join(root, 'state.json'), JSON.stringify({ ...state, heartbeatAt: Date.now() - 60_000 }));
  assert.equal(localRunnerState(root)?.pid, process.pid, 'the stalled runner still reads as running');
  assert.equal(localRunnerState(root, Date.now() + 3_600_000)?.pid, process.pid, 'an hour later it still reads as running');
  const second = await serveLocalRunner({ folder: root, open: async () => assert.fail('no second runner opens an API'), capabilities: [], git: testGit, signal: new AbortController().signal });
  assert.equal(second.served, false, 'no second runner starts beside the stalled one');
  assert.equal(second.code, 'LOCAL_RUNNER_RUNNING');
  assert.deepEqual(await first.stop(), { served: true, pid: process.pid });
  writeFileSync(join(root, 'state.json'), JSON.stringify({ ...state, pid: 2 ** 31 - 2, heartbeatAt: Date.now() }));
  assert.equal(localRunnerState(root), null, 'a state whose pid names no process is no runner, however fresh its heartbeat');
});

/** Set or clear PULLBOARD_RUNNER_JOBS for one test, restoring the host's value after. */
function runnerJobs(t, value) {
  const before = process.env.PULLBOARD_RUNNER_JOBS;
  if (value === undefined) delete process.env.PULLBOARD_RUNNER_JOBS; else process.env.PULLBOARD_RUNNER_JOBS = value;
  t.after(() => { if (before === undefined) delete process.env.PULLBOARD_RUNNER_JOBS; else process.env.PULLBOARD_RUNNER_JOBS = before; });
}

/**
 * Run the local runner over two boards with a serve that only records the options each board was served with, until
 * both are served; then stop it. Answers each board's options.
 */
async function servedOptions(root, extra = {}) {
  const stop = new AbortController(), served = [];
  let both;
  const ready = new Promise(resolve => { both = resolve; });
  const serve = async options => { served.push(options); if (served.length === 2) both(); await new Promise(resolve => options.signal.addEventListener('abort', resolve, { once: true })); return { jobs: [], waits: [], slots: options.jobs }; };
  const boards = [{ root: `${root}/one`, id: 'one' }, { root: `${root}/two`, id: 'two' }];
  const open = async () => ({ origin: 'http://127.0.0.1:9', key: 'k', boards: () => boards, close: async () => {} });
  const running = serveLocalRunner({ folder: root, open, capabilities: [], git: testGit, signal: stop.signal, timing: { heartbeatMs: 600_000 }, serve, ...extra });
  await ready;
  stop.abort();
  await running;
  return served;
}

test('drive.io-local.honours-runner-jobs: clause 1: honours PULLBOARD_RUNNER_JOBS: runner local serves each board with that many job slots [P7,C7,#39]', async t => {
  runnerJobs(t, '4');
  const served = await servedOptions(folder(t));
  assert.deepEqual(served.map(options => options.jobs), [4, 4], 'each board is served with four slots');
});

test('drive.io-local.defaults-to-one-job: clause 2: defaults to one job per board: with no PULLBOARD_RUNNER_JOBS and no short slots, runner local serves each board one job at a time [P7,C7,#5805,#39]', async t => {
  runnerJobs(t, undefined);
  const admit = () => true;
  const served = await servedOptions(folder(t), { admit });
  assert.deepEqual(served.map(options => options.jobs), [1, 1], 'each board is served with one slot');
  assert.ok(served.every(options => options.admit === admit), 'the admission is the caller\'s own, unwrapped');
});

/** A fake board queue whose claim honours kinds and except as claimJob does; every claim body is kept. */
function queue(rows, changed) {
  const open = [...rows], claims = [];
  const fetchImpl = async (_url, { body }) => {
    const call = JSON.parse(body);
    if (call.action === 'claim') {
      claims.push(call);
      queueMicrotask(changed);
      const at = open.findIndex(row => (!call.kinds || call.kinds.includes(row.kind)) && !(call.except ?? []).includes(row.kind));
      const claim = at < 0 ? null : { ...open.splice(at, 1)[0], needs: [], run: [], candidate: null, base: null, attempt: 1, token: 't' };
      return { status: 200, json: async () => ({ trunk: 'unused', claim }) };
    }
    return { status: 200, json: async () => (call.action === 'renew' ? { renewed: true } : { recorded: true }) };
  };
  return { fetchImpl, claims, open };
}

test('drive.io-local.short-slot-test-job: clause 3: short slot runs a named-file test job beside a long gate: with gate.shortSlots 1, a board whose one ordinary slot holds a gate still claims and runs a test job, and no second gate [P7,C7,#39]', { timeout: 30_000 }, async t => {
  runnerJobs(t, undefined);
  const root = folder(t);
  const waits = [];
  const changed = () => { for (const wait of [...waits]) if (wait.check()) { waits.splice(waits.indexOf(wait), 1); wait.resolve(); } };
  const until = check => new Promise(resolve => { waits.push({ check, resolve }); changed(); });
  const board = queue([{ job: 'gate:1:a', kind: 'gate' }, { job: 'gate:2:b', kind: 'gate' }, { job: 'test:3:c', kind: 'test' }], changed);
  const started = [], gates = new Map();
  const hold = async claim => { started.push(claim.job); changed(); await new Promise(resolve => gates.set(claim.job, resolve)); return { outcome: 'green' }; };
  const serve = options => serveRunner({ ...options, fetchImpl: board.fetchImpl, timing: { idleMs: 5 }, trunkPack: async () => {} });
  const stop = new AbortController();
  const open = async () => ({ origin: 'http://board.invalid', key: 'k', boards: () => [{ root: `${root}/one`, id: 'one' }], close: async () => {} });
  const running = serveLocalRunner({ folder: root, open, capabilities: [], git: testGit, signal: stop.signal, timing: { heartbeatMs: 600_000 }, handlers: { gate: hold, test: hold }, shortSlots: 1, serve });
  await until(() => started.length === 2);
  assert.deepEqual(started, ['gate:1:a', 'test:3:c'], 'the test job ran beside the held gate');
  assert.deepEqual(board.claims[0].jobs, 2, 'the board is served with its ordinary slot plus one short slot');
  assert.deepEqual(board.claims[1].kinds, ['test'], 'with the ordinary slot busy the claim takes only test jobs');
  assert.deepEqual(board.open.map(row => row.job), ['gate:2:b'], 'the second gate waits for the ordinary slot');
  for (const job of started) gates.get(job)?.();
  await until(() => started.length === 3);
  assert.equal(started[2], 'gate:2:b', 'the second gate runs once the ordinary slot is free');
  gates.get('gate:2:b')?.();
  stop.abort();
  await running;
});

test('drive.io-local.second-runner-exits-at-once: clause 1: a second local runner that gets the folder lock anyway exits at once, leaving the live runner its state and lock (#66) [P7,C7]', async t => {
  const root = folder(t);
  const first = await serveUnder(root, null);
  const live = JSON.parse(readFileSync(join(root, 'state.json'), 'utf8'));
  // The live runner's lock is gone (a stale-heartbeat takeover or a hand removal), so a second start gets the lock.
  rmSync(join(root, 'lock'), { recursive: true, force: true });
  const second = await serveLocalRunner({ folder: root, open: async () => assert.fail('the second runner opens no API'), capabilities: [], git: testGit, signal: new AbortController().signal });
  assert.equal(second.served, false, 'the second runner exits at once');
  assert.equal(second.code, 'LOCAL_RUNNER_RUNNING');
  assert.equal(second.pid, process.pid);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'state.json'), 'utf8')), live, 'the live runner keeps its state');
  assert.ok(existsSync(join(root, 'lock')), 'the lock stays for the live runner');
  assert.deepEqual(await first.stop(), { served: true, pid: process.pid });
});

test('drive.io-local.running-runner-gives-way: clause 1: a running local runner that finds another live runner\'s state at its heartbeat stops at once and leaves that runner its state and lock, so one of two runners started together exits (#66) [P7,C7]', { timeout: 10_000 }, async t => {
  const root = folder(t);
  const stop = new AbortController();
  let opened;
  const ready = new Promise(resolve => { opened = resolve; });
  const open = async () => { opened(); return { origin: 'http://127.0.0.1:9', key: 'k', boards: () => [], close: async () => {} }; };
  const running = serveLocalRunner({ folder: root, open, capabilities: [], git: testGit, signal: stop.signal, timing: { heartbeatMs: 20 } });
  await ready;
  // A second runner started at the same moment wrote its own state over this one's; this process stands in for it, alive.
  const second = { pid: process.pid, runner: 'local-second', url: null, token: 'second', heartbeatAt: Date.now() };
  writeFileSync(join(root, 'state.json'), JSON.stringify(second));
  const answer = await running;
  t.after(() => stop.abort());
  assert.equal(answer.served, false, 'the first runner gave way without being stopped');
  assert.equal(answer.code, 'LOCAL_RUNNER_RUNNING');
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'state.json'), 'utf8')), second, 'the other runner keeps its state');
  assert.ok(existsSync(join(root, 'lock')), 'the lock stays for the other runner');
});
