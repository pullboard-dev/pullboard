/** @pullboard-test-input source-cell sentinels */
/** The wait audit sees each surface over budget, files one item per cause, and reclaims dead holders [C7]. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { utimesSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fixtureBoard } from '../../../board/tests/fixtures/board.js';
import { temporaryDirectory } from '../../../board/tests/fixtures/board.js';
import { addItem } from '../../../store/index.js';
import { claim } from '../../../store/index.js';
import { register } from '../../../store/index.js';
import { release } from '../../../store/index.js';
import { shout } from '../../../store/index.js';
import { openWaitKey } from '../../index.js';
import { recordWaits } from '../../index.js';
import { judgeWaits } from '../../src/logic/budgets.js';
import { waitBudgets } from '../../index.js';
import { waitItemFields } from '../../index.js';
import { waitKey } from '../../index.js';
import { waitLines } from '../../index.js';
import { waitsSnapshot } from '../../index.js';
import { startServeSentinel } from '../../index.js';
import { localCensus } from '../../src/io/surfaces.js';
import { readHeartbeatClaims } from '../../src/io/surfaces.js';
import { readRunnerJobs } from '../../src/io/surfaces.js';
import { privateFixtureFiles } from '../../../git/tests/fixtures/child.js';
import { waitForCondition } from '../../../gate/tests/fixtures/runner/holders.js';

/** Whether a pid is gone. */
function gone(pid) {
  try { process.kill(pid, 0); return false; } catch { return true; }
}

const MINUTE = 60_000;

/** A real board file, a real repository folder and a machine home, all owned by the test. */
function machine(t) {
  let at = Date.now();
  const board = fixtureBoard(t, { storage: 'file', purpose: 'persistence', clock: { now: () => new Date(at) } });
  const root = temporaryDirectory('pullboard-waits-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const commonDir = join(root, 'repo.git');
  mkdirSync(join(commonDir, 'pullboard'), { recursive: true });
  mkdirSync(join(root, 'home', 'handoff-queue'), { recursive: true });
  const boardFile = board.db.prepare('PRAGMA database_list').get().file;
  const paths = { commonDir, boardFile, machineHome: join(root, 'home'), handoffQueue: join(root, 'home', 'handoff-queue') };
  register(board, { lane: 'coordinator', path: root });
  const children = [];
  t.after(() => { for (const child of children) try { process.kill(child, 'SIGKILL'); } catch { /* Gone already. */ } });
  /** Start a real sleeping process and return its pid. */
  const sleeper = (options = {}) => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore', ...options });
    children.push(child.pid);
    return child;
  };
  /** The ports recordWaits files through: real board moves on the real board file. */
  const ports = (extra = {}) => ({
    openKey: key => openWaitKey(board.db, key),
    // The same fields and validation the CLI's ordered addItem move runs, so a refused item fails here too.
    fileItem: draft => addItem(board, waitItemFields(draft, 'coordinator')),
    shout: text => shout(board, { from: 'sentinel', to: 'coordinator', lanes: [], text }),
    ...extra,
  });
  // Only this test's own processes are in view, so a real orphan or loop elsewhere on the machine is never touched.
  const census = () => new Map([...localCensus()].filter(([pid]) => children.includes(pid)));
  const snapshot = (options = {}) => waitsSnapshot({ paths, budgets: waitBudgets(), hosts: [], census: census(), ...options });
  const items = () => board.db.prepare("SELECT item_id, item_title, item_brief, item_route, item_check FROM item WHERE item_brief LIKE '%Wait key:%'").all();
  return { board, root, paths, sleeper, children, ports, snapshot, census, items, setNow: value => { at = value; } };
}

/** A resource database with the queue's holder and waiter columns the audit reads. */
function resourceDatabase(file, holders, waiters) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE holder (token TEXT PRIMARY KEY, name TEXT, pid INTEGER, agent TEXT, since TEXT, item TEXT DEFAULT '', kind TEXT DEFAULT '');
    CREATE TABLE waiter (ticket INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT, name TEXT, pid INTEGER, agent TEXT, since TEXT, item TEXT DEFAULT '', kind TEXT DEFAULT '', runner_wait_reasons TEXT DEFAULT '[]');
    CREATE TABLE runner_unavailable (host TEXT PRIMARY KEY, since TEXT, detail TEXT DEFAULT '')`);
  for (const [index, row] of holders.entries()) db.prepare('INSERT INTO holder (token, name, pid, agent, since) VALUES (?, ?, ?, ?, ?)').run(`h${index}`, row.name, row.pid, row.agent, row.since);
  for (const [index, row] of waiters.entries()) db.prepare('INSERT INTO waiter (token, name, pid, agent, since, runner_wait_reasons) VALUES (?, ?, ?, ?, ?, ?)').run(`w${index}`, row.name, row.pid, row.agent, row.since, row.reasons ?? '[]');
  db.close();
}

test('sentinels.waits.checkout-lease-filed-once-then-deduped: a checkout lease held past budget while commands wait is filed once, then deduplicated, and a dead holder is pruned [C7]', async t => {
  const m = machine(t);
  const holder = m.sleeper(), waiter = m.sleeper();
  const ago = minutes => new Date(Date.now() - minutes * MINUTE).toISOString();
  resourceDatabase(join(m.paths.commonDir, 'pullboard', 'resources.sqlite'),
    [{ name: 'checkout-session:abc', pid: holder.pid, agent: 'coordinator', since: ago(27) }],
    [{ name: 'checkout-session:abc', pid: waiter.pid, agent: 'core-1', since: ago(12) }]);
  const first = await m.snapshot();
  const row = first.rows.find(entry => entry.surface === 'checkout-lease');
  assert.equal(row.breach, true, 'a 27 minute lease with a 12 minute waiter is over budget');
  assert.equal(row.waiters[0].pid, waiter.pid);
  assert.match(waitLines(first).join('\n'), /OVER {2}checkout-lease/u);
  const recorded = await recordWaits(first, m.ports());
  assert.equal(recorded.filed.length, 1);
  const [item] = m.items();
  assert.match(item.item_brief, new RegExp(`pid ${holder.pid}`, 'u'), 'the item names the holder');
  assert.match(item.item_brief, /core-1 \(pid \d+\): waited 12 min/u, 'and the waiter with its age');
  assert.match(item.item_brief, /Evidence: .*resources\.sqlite/u, 'and the evidence path');
  const again = await recordWaits(await m.snapshot(), m.ports());
  assert.equal(again.filed.length, 0, 'the same cause files no second item');
  assert.equal(again.deduplicated.length, 1);
  process.kill(holder.pid, 'SIGKILL');
  await waitForCondition(() => gone(holder.pid), 'the killed holder exits');
  const pruned = [];
  const dead = await recordWaits(await m.snapshot(), m.ports({ prunePools: scope => pruned.push(scope) }));
  assert.deepEqual(pruned, ['repo'], 'a gone holder is reclaimed through the queue\'s own prune');
  assert.ok(dead.reclaimed.some(line => /pruned/u.test(line)));
});

test('sentinels.waits.queue-wait-not-pool-hold: clause 1: a gate waiter queued behind busy runners is a queue wait, not a pool hold, so that wait ends within budget [C7,#6857]', async t => {
  const m = machine(t);
  const waiter = m.sleeper();
  const ago = minutes => new Date(Date.now() - minutes * MINUTE).toISOString();
  const busy = JSON.stringify([{ host: 'a', reason: 'busy' }, { host: 'b', reason: 'busy' }]);
  resourceDatabase(join(m.paths.commonDir, 'pullboard', 'resources.sqlite'), [],
    [{ name: 'gate', pid: waiter.pid, agent: 'view-1', since: ago(5), reasons: busy }]);
  assert.equal((await m.snapshot()).rows.some(entry => entry.surface === 'pool'), false, 'a gate waiter behind busy runners files nothing');
});

test('sentinels.waits.cause-fixed-queue-wait-within-budget: clause 1: the cause is fixed: a gate wait behind runners that each name a cause (busy, quarantined, kept, overloaded) is a queue wait, within budget [C7,#8023]', async t => {
  const m = machine(t);
  const waiter = m.sleeper();
  const ago = minutes => new Date(Date.now() - minutes * MINUTE).toISOString();
  const named = JSON.stringify([{ host: 'a', reason: 'busy' }, { host: 'b', reason: 'unavailable (cleanup or draining); idle proof: waiting' },
    { host: 'c', reason: 'kept for timed checks (lent only when every other runner is full)' }, { host: 'd', reason: 'overloaded (load 9.0 on 4 cores, above 1.5x)' }]);
  resourceDatabase(join(m.paths.commonDir, 'pullboard', 'resources.sqlite'), [],
    [{ name: 'gate', pid: waiter.pid, agent: 'coordinator', since: ago(5), reasons: named }]);
  assert.equal((await m.snapshot()).rows.some(entry => entry.surface === 'pool'), false, 'a waiter whose every runner names its cause files no pool hold');
});

test('sentinels.waits.static-waiter-quarantined-ends-within-budget: clause 2: the hold reproduced from the evidence (static waiter, no holder, one runner quarantined) ends within budget [C7,#8023]', async t => {
  const m = machine(t);
  const waiter = m.sleeper();
  const ago = minutes => new Date(Date.now() - minutes * MINUTE).toISOString();
  const named = JSON.stringify([{ host: 'a', reason: 'busy' }, { host: 'b', reason: 'unavailable (cleanup or draining); idle proof: waiting' },
    { host: 'c', reason: 'kept for timed checks (lent only when every other runner is full)' }, { host: 'd', reason: 'overloaded (load 9.0 on 4 cores, above 1.5x)' }]);
  resourceDatabase(join(m.paths.commonDir, 'pullboard', 'resources.sqlite'), [],
    [{ name: 'gate', pid: waiter.pid, agent: 'coordinator', since: ago(5), reasons: named }]);
  assert.equal((await m.snapshot()).rows.some(entry => entry.surface === 'pool'), false, 'a waiter whose every runner names its cause files no pool hold');
});

test('sentinels.waits.free-runner-no-holder-over-budget: clause 2: the hold reproduced from the evidence: a gate waiter with a free runner and no holder is still over budget [C7,#6857]', async t => {
  const m = machine(t);
  const stuck = m.sleeper();
  const ago = minutes => new Date(Date.now() - minutes * MINUTE).toISOString();
  resourceDatabase(join(m.paths.commonDir, 'pullboard', 'resources.sqlite'), [],
    [{ name: 'gate', pid: stuck.pid, agent: 'view-2', since: ago(5), reasons: JSON.stringify([{ host: 'a', reason: 'available' }]) }]);
  const row = (await m.snapshot()).rows.find(entry => entry.surface === 'pool');
  assert.equal(row.breach, true, 'a gate waiter with a free runner and no holder is still over budget');
});

test('sentinels.waits.board-writer-breach-dead-marker-removed: a board writer holding past two seconds is a breach and a dead writer marker is removed [C7]', async t => {
  const m = machine(t);
  const directory = `${m.paths.boardFile}.write-holders`;
  mkdirSync(directory, { recursive: true });
  const live = m.sleeper();
  await waitForCondition(() => !gone(live.pid), 'the writer runs');
  writeFileSync(join(directory, `${live.pid}-00000000-0000-0000-0000-000000000001.json`), JSON.stringify({ version: 1, pid: live.pid,
    started: '', processSha256: 'a'.repeat(64), command: 'merged', seat: 'coordinator', acquiredAt: Date.now() - 5_000, contender: true }));
  const deadMarker = join(directory, '4194301-00000000-0000-0000-0000-000000000002.json');
  writeFileSync(deadMarker, JSON.stringify({ version: 1, pid: 4194301, started: 'x', processSha256: 'b'.repeat(64), command: 'add', seat: 'core-2', acquiredAt: Date.now() - 60_000 }));
  const snapshot = await m.snapshot();
  const row = snapshot.rows.find(entry => entry.surface === 'board-write' && entry.pid === live.pid);
  assert.equal(row.breach, true, 'five seconds against the two second board-write budget');
  assert.equal(row.holder, 'merged by coordinator');
  const recorded = await recordWaits(snapshot, m.ports());
  assert.equal(existsSync(deadMarker), false, 'the dead pid\'s marker is reclaimed at once');
  assert.equal(recorded.filed.length, 1);
  assert.match(m.items()[0].item_brief, /Doing: node/u, 'the item says what the holder was doing');
});

test('sentinels.waits.resource-queue-filed-dead-lock-reclaimed: a resource write queue whose writer holds past budget is filed, and a dead writer lock is reclaimed [C7]', async t => {
  const m = machine(t);
  const queue = join(m.paths.machineHome, 'resources.sqlite.writes');
  mkdirSync(queue, { recursive: true });
  const live = m.sleeper();
  writeFileSync(join(queue, 'writer.lock'), `${live.pid} ${Date.now() - 4_000} owner`);
  writeFileSync(join(queue, `${'1'.padStart(24, '0')}-000000-release-${live.pid}-0-abcdef12`), '{}');
  const held = await m.snapshot();
  assert.equal(held.rows.find(entry => entry.surface === 'resource-write').breach, true);
  assert.equal((await recordWaits(held, m.ports())).filed.length, 1);
  writeFileSync(join(queue, 'writer.lock'), `4194301 ${Date.now() - 4_000} owner`);
  const dead = await recordWaits(await m.snapshot(), m.ports());
  assert.equal(existsSync(join(queue, 'writer.lock')), false, 'a lock naming a gone pid is removed');
  assert.ok(dead.reclaimed.some(line => /writer\.lock/u.test(line)));
});

test('sentinels.waits.handoff-place-filed-gone-reservation-dropped: a hand-off place waiting past budget is filed and a reservation of a gone submitter is dropped [C7]', async t => {
  const m = machine(t);
  const place = join(m.paths.handoffQueue, '000000000001-job-a.json');
  writeFileSync(place, '{}');
  const old = (Date.now() - 5 * MINUTE) / 1000;
  utimesSync(place, old, old);
  const reserved = join(m.paths.handoffQueue, '000000000002-job-b.reserved');
  writeFileSync(reserved, JSON.stringify({ pid: 4194301, started: 'x' }));
  const snapshot = await m.snapshot();
  assert.equal(snapshot.rows.find(entry => entry.surface === 'handoff-queue').breach, true);
  const recorded = await recordWaits(snapshot, m.ports());
  assert.equal(existsSync(reserved), false);
  assert.equal(recorded.filed.length, 0, 'the row was reclaimed this pass; the next pass files the remaining wait');
  assert.equal((await recordWaits(await m.snapshot(), m.ports())).filed.length, 1);
});

test('sentinels.waits.gate-and-landing-filed-per-cause: a gate with no span progress past five minutes and a landing run past fifteen are filed per cause [C7]', async t => {
  const m = machine(t);
  const now = Date.now();
  const job = m.board.db.prepare('INSERT INTO job (job_id, job_kind, job_item, job_step, job_lease_owner, job_lease_until, job_created, job_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  job.run('handoff-drive-1', 'gate', 41, 'shard.started', 'fallback:status:4194301', now + MINUTE, now - 60 * MINUTE, now);
  m.board.db.prepare('INSERT INTO job_step (job_step_job, job_step_name, job_step_at) VALUES (?, ?, ?)').run('handoff-drive-1', 'running', now - 50 * MINUTE);
  job.run('gate-drive:fresh', 'gate-drive', 42, 'gate.progress', 'gate-driver:x', now + MINUTE, now - 60 * MINUTE, now);
  mkdirSync(join(m.paths.commonDir, 'pullboard', 'gate-spans'), { recursive: true });
  writeFileSync(join(m.paths.commonDir, 'pullboard', 'gate-spans', `${new Date(now).toISOString().slice(0, 10)}.jsonl`),
    JSON.stringify({ v: 1, job: 'fresh', phase: 'run', start: new Date(now - 2_000).toISOString(), end: new Date(now - 1_000).toISOString() }) + '\n');
  job.run('land:run:1', 'landing-run', null, 'started', 'pid-4194301', now + MINUTE, now - 20 * MINUTE, now);
  const snapshot = await m.snapshot();
  const gates = snapshot.rows.filter(entry => entry.surface === 'gate');
  assert.deepEqual(gates.map(entry => [entry.holder.split(' ')[0], entry.breach]).sort(), [['#41', true], ['#42', false]], 'a span keeps a gate in budget');
  assert.match(gates.find(entry => entry.breach).detail, /\(gone\)/u, 'the lease owner\'s gone pid is named');
  assert.equal(snapshot.rows.find(entry => entry.surface === 'landing-run').breach, true);
  const recorded = await recordWaits(snapshot, m.ports());
  assert.equal(recorded.filed.length, 2);
  assert.equal(m.board.db.prepare("SELECT COUNT(*) AS n FROM event WHERE event_kind = 'shout'").get().n >= 1, true, 'the run is recorded on the board');
});

test('sentinels.waits.running-worker-runner-busy-not-unavailable: clause 1 [test]: a runner whose worker is running a job is busy, not unavailable, so no runner-unavailable row is judged or filed [C7,#7626]', async t => {
  const m = machine(t);
  const since = new Date(Date.now() - 20 * MINUTE).toISOString();
  const file = join(m.paths.machineHome, 'resources.sqlite');
  resourceDatabase(file, [], []);
  const db = new DatabaseSync(file);
  for (const host of ['busy@10.0.0.53', 'idle@10.0.0.54']) db.prepare('INSERT INTO runner_unavailable (host, since, detail) VALUES (?, ?, ?)').run(host, since, 'CLEANUP_UNVERIFIED');
  db.close();
  const ps = ['  500   90  01:00 /u/bin/node /Users/example/.pullboard-runner/runtime/abc/src/runner-worker.js',
    '  501  500     00:50 /u/bin/node /Users/example/.pullboard-runner/jobs/job-1/checkout/test/a.test.js'].join('\n');
  const exec = (command, args, options, done) => done(null, args.includes('busy@10.0.0.53') ? `${ps}\n__CWD__\n` : '\n__CWD__\n');
  const snapshot = await m.snapshot({ hosts: ['busy@10.0.0.53', 'idle@10.0.0.54'], readers: { runners: (hosts, now, options) => readRunnerJobs(hosts, now, { ...options, exec }) } });
  const down = snapshot.rows.filter(entry => entry.surface === 'runner-unavailable');
  assert.deepEqual(down.map(entry => entry.holder), ['idle@10.0.0.54']);
  assert.equal(down[0].breach, true);
});

test('sentinels.waits.runner-job-past-twenty-minutes-filed: a runner job past twenty minutes is filed with its host, job folder and test [C7]', async t => {
  const m = machine(t);
  const ps = ['  500   90  11:32:22 /u/bin/node /Users/example/.pullboard-runner/runtime/abc/src/runner-worker.js',
    '  501  500     11:32:00 /u/bin/node /Users/example/.pullboard-runner/jobs/job-1/checkout/test/relay-client.test.js',
    '  600    1     03:00 /u/bin/node /Users/example/.pullboard-runner/runtime/abc/src/runner-worker.js'].join('\n');
  const cwd = 'p501\nfcwd\nn/Users/example/.pullboard-runner/jobs/job-1/checkout\n';
  const exec = (command, args, options, done) => done(null, `${ps}\n__CWD__\n${cwd}`);
  const snapshot = await m.snapshot({ hosts: ['runner@10.0.0.53'], readers: { runners: (hosts, now, options) => readRunnerJobs(hosts, now, { ...options, exec }) } });
  const jobs = snapshot.rows.filter(entry => entry.surface === 'runner-job');
  const hung = jobs.find(entry => entry.pid === 500);
  assert.equal(hung.breach, true);
  assert.match(hung.holder, /relay-client\.test\.js/u);
  assert.match(hung.detail, /jobs\/job-1/u);
  assert.equal(jobs.find(entry => entry.pid === 600).breach, false);
  assert.match(jobs.find(entry => entry.pid === 600).detail, /orphaned/u);
  assert.equal((await recordWaits(snapshot, m.ports())).filed.length, 1);
});

test('sentinels.waits.orphan-process-stopped-by-pid: an orphaned Pullboard process past five minutes is stopped by exact pid with SIGTERM [C7]', async t => {
  const m = machine(t);
  const folder = privateFixtureFiles('pullboard-orphan-').root;
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const script = join(folder, 'leaked-dispatcher.js');
  writeFileSync(script, 'setTimeout(() => {}, 600000);\n');
  const pidFile = join(folder, 'pid');
  // The parent shell exits at once, so the leaked process is reparented exactly as a leaked dispatcher is.
  execFileSync('/bin/sh', ['-c', `"${process.execPath}" "${script}" >/dev/null 2>&1 & echo $! > "${pidFile}"`]);
  const pid = Number(execFileSync('/bin/cat', [pidFile], { encoding: 'utf8' }).trim());
  m.children.push(pid);
  await waitForCondition(() => execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid='], { encoding: 'utf8' }).trim() !== '', 'the leaked process runs');
  if (execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid='], { encoding: 'utf8' }).trim() !== '1' || !/\/(?:T|tmp)\/pullboard-/u.test(script)) {
    t.skip('this platform reparents to a subreaper or keeps temp folders elsewhere');
    return;
  }
  // The census reads it as ten minutes old, so the five minute budget is past without a wait.
  const aged = new Map([...m.census()].map(([key, row]) => [key, { ...row, ageMs: row.ageMs + 10 * MINUTE }]));
  const snapshot = await m.snapshot({ census: aged });
  const row = snapshot.rows.find(entry => entry.surface === 'orphan' && entry.pid === pid);
  assert.equal(row.breach, true);
  const recorded = await recordWaits(snapshot, m.ports());
  assert.ok(recorded.reclaimed.some(line => line.includes(`SIGTERM pid ${pid}`)));
  await waitForCondition(() => gone(pid), 'the orphan exits on SIGTERM');
});

test('sentinels.waits.orphan-heartbeat-claim-returned: a claim kept alive only by an orphaned heartbeat loop is a breach: the loop stops and the claim returns to the board [C7]', async t => {
  const m = machine(t);
  const worktree = join(m.root, 'seat');
  mkdirSync(worktree);
  m.setNow(Date.now() - 45 * MINUTE);
  const seat = register(m.board, { lane: 'core', path: worktree });
  const id = addItem(m.board, { by: 'coordinator', lane: 'core', title: 'Held work', criterion: 'It works.' });
  claim(m.board, id, { agentId: seat, lane: 'core', leaseMs: 4 * 3_600_000, head: 'a'.repeat(40),
    freeze: item => ({ text: JSON.stringify({ title: item.item_title, criterion: 'work', check: 'true', rows: [] }), digest: 'fixture' }) });
  m.setNow(Date.now());
  const presence = new DatabaseSync(`${m.paths.boardFile}.presence.sqlite`);
  presence.exec('CREATE TABLE IF NOT EXISTS heartbeat(seat TEXT PRIMARY KEY, at TEXT NOT NULL)');
  presence.prepare('INSERT OR REPLACE INTO heartbeat (seat, at) VALUES (?, ?)').run(seat, new Date().toISOString());
  presence.close();
  const pidFile = join(m.root, 'loop.pid');
  // Only the loop goes to the background, with every stream closed, so this launch returns as soon as the shell exits.
  execFileSync('/bin/sh', ['-c', `/bin/sh -c 'while true; do echo heartbeat >/dev/null; sleep 1; done' </dev/null >/dev/null 2>&1 & echo $! > "${pidFile}"`],
    { cwd: worktree, stdio: 'ignore' });
  const loop = Number(execFileSync('/bin/cat', [pidFile], { encoding: 'utf8' }).trim());
  m.children.push(loop);
  const snapshot = await m.snapshot({ readers: { heartbeat: { commitMs: () => 0 } } });
  const row = snapshot.rows.find(entry => entry.surface === 'heartbeat-claim');
  assert.equal(row.breach, true, 'forty-five quiet minutes behind a fresh heartbeat');
  if (!row.heartbeat.loops.length || !row.heartbeat.loops.every(entry => entry.orphaned)) {
    t.skip('lsof could not name the loop\'s folder, or the loop kept a live parent here');
    return;
  }
  const recorded = await recordWaits(snapshot, m.ports({ release: async claimRow => {
    release(m.board, claimRow.item, 'coordinator', '', { seat: claimRow.seat, lastSeen: claimRow.lastSeen }, 'BLOCKED');
    return true;
  } }));
  await waitForCondition(() => gone(loop), 'the heartbeat loop stops');
  assert.equal(m.board.db.prepare('SELECT item_status FROM item WHERE item_id = ?').get(id).item_status, 'open', 'next can hand the item to a live seat');
  assert.ok(recorded.reclaimed.some(line => line.includes(`#${id}: released`)));
});

/**
 * The held wait as its audit row recorded it: two agent tool shells, each a zsh whose command loops on `pullboard
 * heartbeat`, both in an agent's scratch workspace that no claimed seat lives in, with a live parent, 7 minutes old.
 * The claimed seat gets the same pair, so a real duplicate is still caught.
 */
function heldScratchLoops(t) {
  const m = machine(t);
  const scratch = join(m.root, 'scratch-workspaces', 'scratch-2026-11-18-d9f11e');
  const worktree = join(m.root, 'seat');
  mkdirSync(scratch, { recursive: true });
  mkdirSync(worktree);
  const seat = register(m.board, { lane: 'core', path: worktree });
  const id = addItem(m.board, { by: 'coordinator', lane: 'core', title: 'Held work', criterion: 'It works.' });
  claim(m.board, id, { agentId: seat, lane: 'core', leaseMs: 4 * 3_600_000, head: 'a'.repeat(40),
    freeze: item => ({ text: JSON.stringify({ title: item.item_title, criterion: 'work', check: 'true', rows: [] }), digest: 'fixture' }) });
  const command = '/bin/zsh -c source /home/user/.claude/shell-snapshots/snapshot-zsh-1.sh 2>/dev/null || true && '
    + '{ while true; do pullboard heartbeat; sleep 60; done }';
  const parent = { pid: 900_000, ppid: 1, ageMs: 60 * MINUTE, started: 'Fri Nov 20 19:00:00 2026', command: '/usr/local/bin/claude' };
  const shell = (pid, ageMs) => ({ pid, ppid: parent.pid, ageMs, started: 'Fri Nov 20 19:50:04 2026', command });
  const census = new Map([parent, shell(900_001, 7 * MINUTE), shell(900_002, 7 * MINUTE), shell(900_003, 7 * MINUTE),
    shell(900_004, 7 * MINUTE)].map(row => [row.pid, row]));
  const cwd = new Map([[900_001, scratch], [900_002, scratch], [900_003, worktree], [900_004, worktree]]);
  const rows = readHeartbeatClaims(m.paths.boardFile, Date.now(), census, { cwds: pids => new Map(pids.filter(pid => cwd.has(pid))
    .map(pid => [pid, cwd.get(pid)])), commitMs: () => Date.now() });
  return { rows, seat, scratch };
}

test('sentinels.waits.scratch-loops-hold-nothing: clause 1: duplicate heartbeat loops in a folder no claimed seat lives in are no heartbeat-loop wait, while duplicates in a claimed seat still are [C7]', t => {
  const { rows, seat } = heldScratchLoops(t);
  const loops = rows.filter(row => row.surface === 'heartbeat-loop');
  assert.deepEqual(loops.map(row => row.key), [`heartbeat-loop:${seat}`], 'only the claimed seat\'s duplicate is a wait');
  assert.equal(loops[0].pid, 900_004);
  assert.equal(loops[0].detail, 'duplicate: 2 loops in this worktree');
});

test('sentinels.waits.scratch-loops-within-budget: clause 2: the held scratch-workspace heartbeat loops from the audit evidence end within their orphanMs budget [C7]', t => {
  const { rows, scratch } = heldScratchLoops(t);
  const judged = judgeWaits(rows, waitBudgets());
  const held = judged.filter(row => row.surface === 'heartbeat-loop' && row.key.includes(scratch));
  assert.deepEqual(held, [], 'the scratch-workspace loops hold no wait, so none can stay over orphanMs');
  const seatDuplicate = judged.find(row => row.surface === 'heartbeat-loop');
  assert.ok(seatDuplicate, 'the claimed seat\'s duplicate is still judged');
});

/**
 * Leave a hot rollback journal on the SQLite file `file`, as a writer killed mid-transaction does: a writer on a copy
 * spills a large uncommitted insert to disk, and the copy's pages and journal are put back at `file` while that
 * transaction is still open, so neither its commit nor its rollback ever reaches them; no child process is launched [P7,#41].
 */
function leaveHotJournal(file) {
  const work = `${file}.writer`;
  copyFileSync(file, work);
  const writer = new DatabaseSync(work);
  try {
    writer.exec('PRAGMA cache_size=1; BEGIN');
    const insert = writer.prepare('INSERT INTO heartbeat(seat,at) VALUES (?,?)');
    for (let i = 0; i < 20000; i++) insert.run(`killed-writer-${i}`, 'x'.repeat(200));
    copyFileSync(work, file);
    copyFileSync(`${work}-journal`, `${file}-journal`);
  } finally {
    writer.close();
    rmSync(work, { force: true });
    rmSync(`${work}-journal`, { force: true });
  }
}

test('sentinels.waits.heartbeat-claim-hot-journal: a hot rollback journal on the presence sidecar is rolled back, and the claim\'s fresh heartbeat still reads [P7,#41]', t => {
  const m = machine(t);
  const worktree = join(m.root, 'seat');
  mkdirSync(worktree);
  const seat = register(m.board, { lane: 'core', path: worktree });
  const id = addItem(m.board, { by: 'coordinator', lane: 'core', title: 'Held work', criterion: 'It works.' });
  claim(m.board, id, { agentId: seat, lane: 'core', leaseMs: 4 * 3_600_000, head: 'a'.repeat(40),
    freeze: item => ({ text: JSON.stringify({ title: item.item_title, criterion: 'work', check: 'true', rows: [] }), digest: 'fixture' }) });
  const sidecar = `${m.paths.boardFile}.presence.sqlite`;
  const presence = new DatabaseSync(sidecar);
  presence.exec('CREATE TABLE IF NOT EXISTS heartbeat(seat TEXT PRIMARY KEY, at TEXT NOT NULL)');
  presence.prepare('INSERT OR REPLACE INTO heartbeat (seat, at) VALUES (?, ?)').run(seat, new Date().toISOString());
  presence.close();
  // A writer killed mid-transaction leaves its rollback journal, which a read-only open cannot replay.
  leaveHotJournal(sidecar);
  assert.ok(existsSync(`${sidecar}-journal`), 'the killed writer left a hot journal');
  const rows = readHeartbeatClaims(m.paths.boardFile, Date.now(), new Map(), { cwds: () => new Map(), commitMs: () => 0 });
  assert.deepEqual(rows.filter(row => row.surface === 'heartbeat-claim').map(row => row.key), [`heartbeat-claim:${seat}`],
    'the fresh heartbeat is read, not lost to the journal');
  assert.equal(existsSync(`${sidecar}-journal`), false, 'the read rolled the journal back');
});

test('sentinels.waits.view-runs-audit-every-minute: the view runs the wait audit every minute, one pass at a time per board [C7]', async () => {
  const timers = [], audited = [];
  const observer = startServeSentinel({ projects: () => [{ root: '/one' }, { root: '/one' }], enabled: () => true,
    every: () => ({ unref() {} }), cancel: () => {},
    liveEvery: (callback, ms) => { timers.push({ callback, ms }); return { unref() {} }; }, liveCancel: () => {},
    run: async () => {}, runCanary: async () => {}, canary: () => ({ close: async () => {} }), recover: async () => false,
    audit: async root => { audited.push(root); } });
  const audit = timers.find(timer => timer.callback.name === 'auditTick');
  assert.ok(audit.ms <= 60_000, 'the audit runs at least once a minute');
  await audit.callback();
  assert.deepEqual(audited, ['/one']);
  await observer.close();
});

test('sentinels.waits.sixty-breaches-one-shout-line: with sixty breaches the run records one shout line under 400 characters on the real board [C7]', async t => {
  const m = machine(t);
  const rows = Array.from({ length: 60 }, (_, index) => ({ surface: 'gate', key: `gate:#${1000 + index}:gate`, holder: `#${1000 + index} gate shard.started ${'x'.repeat(80)}`,
    pid: null, ageMs: 40 * 3_600_000, budgetName: 'gateProgressMs', budgetMs: 300_000, breach: true, waiters: [], oldestWaiterMs: 0,
    context: null, detail: 'lease owner fallback:status:1 (gone)', evidence: '/repo/.git/pullboard/board.sqlite' }));
  const said = [];
  const recorded = await recordWaits({ budgets: waitBudgets(), rows, notes: [] },
    m.ports({ shout: text => { said.push(text); return shout(m.board, { from: 'sentinel', to: 'coordinator', lanes: [], text }); } }));
  assert.equal(recorded.filed.length, 60, 'each cause still gets its own item with the detail');
  assert.equal(said.length, 1);
  assert.ok(said[0].length < 400, `the shout is ${said[0].length} characters`);
  assert.doesNotMatch(said[0], /\n/u, 'one line');
  // Short ids may all fit; long ones end in "and N more". Either way the line keeps its shape.
  assert.match(said[0], new RegExp(`^waits: 60 over budget, filed #${recorded.filed[0].id} #${recorded.filed[1].id} [#\\d ]*(?:and \\d+ more)?, reclaimed 0; pullboard waits for detail$`, 'u'));
});

test('sentinels.waits.record-files-accepted-by-add: waits record files a mid item add accepts: Files: naming the holder\'s source, a Test: line and a check [C7]', async t => {
  const m = machine(t);
  const holder = m.sleeper(), waiter = m.sleeper();
  const ago = minutes => new Date(Date.now() - minutes * MINUTE).toISOString();
  resourceDatabase(join(m.paths.commonDir, 'pullboard', 'resources.sqlite'),
    [{ name: 'checkout-session:abc', pid: holder.pid, agent: 'coordinator', since: ago(27) }],
    [{ name: 'checkout-session:abc', pid: waiter.pid, agent: 'core-1', since: ago(12) }]);
  const snapshot = await m.snapshot();
  // The holder's command line names the CLI command that held the lease, as `merged` did on 9 Nov.
  const row = { ...snapshot.rows.find(entry => entry.surface === 'checkout-lease'), context: 'node /repo/bin/pullboard.js merged 3930 a6a7674098' };
  const recorded = await recordWaits({ ...snapshot, rows: [row] }, m.ports());
  assert.equal(recorded.filed.length, 1, 'the real add validation accepts the item');
  const [item] = m.items();
  assert.equal(item.item_route, 'mid', 'routed so a Sonnet builds it cold');
  assert.match(item.item_brief, /^Files:\n- apps\/cli\/src\/io\/commands\/merged\.js\n- packages\/seats\/src\/io\/agent\/session\.js$/mu, 'the holder\'s source and the surface code');
  assert.match(item.item_brief, /^Test: /mu);
  assert.equal(item.item_check, "node apps/cli/pullboard.js waits check 'checkout-lease:repo:checkout-session:abc:coordinator'", 'its check is the audit for this one cause');
  const bare = { by: 'coordinator', lane: 'core', title: 'bare', criterion: '1. It holds. [test]', brief: 'no sections', route: 'mid', check: item.item_check };
  assert.throws(() => addItem(m.board, bare), /NO_BRIEF|Files:/u, 'a brief without Files: and Test: is the refusal this guards against');
});

/** #6121's gate job: claimed by a runner, no step or span for six minutes while its phases ran, lease renewed a moment ago. */
function runnerHeldGate(m, now) {
  m.board.db.prepare('INSERT INTO job (job_id, job_kind, job_item, job_step, job_lease_owner, job_lease_until, job_created, job_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('gate:6121:ae14aa8fd0f8:x', 'gate', 6121, 'claimed', 'pool-53-anvil-50f9f9', now + 110_000, now - 6 * MINUTE, now);
  m.board.db.prepare('INSERT INTO job_step (job_step_job, job_step_name, job_step_at) VALUES (?, ?, ?)').run('gate:6121:ae14aa8fd0f8:x', 'claimed', now - 6 * MINUTE);
}

test('sentinels.waits.runner-held-gate-renewing-lease-no-item: clause 1: the audit files no stall item for a runner-held gate whose lease renews through a six-minute claim [C7]', async t => {
  const m = machine(t);
  runnerHeldGate(m, Date.now());
  const snapshot = await m.snapshot();
  const [gate] = snapshot.rows.filter(entry => entry.surface === 'gate');
  assert.equal(gate.breach, false, `a live lease is progress: ${gate.ageMs} ms old`);
  const recorded = await recordWaits(snapshot, m.ports());
  assert.deepEqual(recorded.filed, [], 'no item is filed for a hold that is still renewing its lease');
  assert.deepEqual(m.items(), [], 'the board holds no waits: item for it');
});

test('sentinels.waits.job-age-from-last-renewal: clause 2: the hold read from #6121\'s job ends within budget: its age counts from the last lease renewal [C7]', async t => {
  const m = machine(t);
  runnerHeldGate(m, Date.now());
  const [gate] = (await m.snapshot()).rows.filter(entry => entry.surface === 'gate');
  assert.ok(gate.ageMs < gate.budgetMs, `${gate.ageMs} ms is inside the ${gate.budgetMs} ms gate progress budget`);
  assert.ok(gate.ageMs < 60_000, 'it is a renewal old, not the six minutes since the claim');
});

test('sentinels.waits.runner-unavailable-within-waiter-no-breach: clause 1: a runner unavailable inside waiterMs is no breach, one past it is, and no audited runnerUnavailableMs row exists [C7]', () => {
  const budgets = waitBudgets();
  assert.equal(budgets.runnerUnavailableMs, undefined, 'the audited five-minute row is gone');
  assert.equal(budgets.waiterMs, 120_000, 'the handoff queue keeps its two-minute budget');
  const row = ageMs => ({ surface: 'runner-unavailable', key: 'h', holder: 'h', pid: null, ageMs, waiters: [] });
  const [inside, past] = judgeWaits([row(119_000), row(121_000)], budgets);
  assert.equal(inside.breach, false);
  assert.equal(inside.budgetName, 'waiterMs');
  assert.equal(past.breach, true);
});

test('sentinels.waits.board-write-2-5s-breaches: a board write held 2.5 s breaches the two second boardWriteMs budget, never the old audited 10 s row [C7,#8147]', () => {
  const budgets = waitBudgets();
  assert.equal(budgets.boardWriteMs, 2_000, 'the row is lowered to the 2 s budget and never raised');
  assert.ok(budgets.boardWriteMs <= budgets.databaseMs, 'a board write has no looser budget than the database');
  const row = (surface, ageMs) => ({ surface, key: 'k', holder: 'h', pid: null, ageMs, waiters: [] });
  const [inside, past, resource] = judgeWaits([row('board-write', 1_900), row('board-write', 2_500), row('resource-write', 2_500)], budgets);
  assert.equal(inside.breach, false);
  assert.equal(past.breach, true);
  assert.equal(past.budgetName, 'boardWriteMs');
  assert.equal(resource.breach, true, 'the resource write queue keeps databaseMs');
});

test('sentinels.waits.key-is-repo-relative: a wait key is repo-relative, so a checkout path with a space never reaches a filed bar [C7,#6763]', () => {
  const key = waitKey({ surface: 'board-write', key: '/Users/user/Code/Open Source/pullboard-local/.git/pullboard/board.sqlite:edit' });
  assert.equal(key, 'board-write:.git/pullboard/board.sqlite:edit');
  assert.doesNotMatch(key, /Open Source|\/Users\b/u, 'no absolute path or space survives');
  assert.equal(waitKey({ surface: 'gate', key: 'gate:#7:gate' }), 'gate:gate:#7:gate', 'a key without a path is unchanged');
});

test('sentinels.waits.board-write-recorded-holds: clause 2: waitsSnapshot attaches to a board-write row only the board-writes.jsonl rows over budget whose hold overlaps the marker age [C7,#11022]', async t => {
  const m = machine(t);
  const priorHome = process.env.PULLBOARD_MACHINE_HOME;
  process.env.PULLBOARD_MACHINE_HOME = m.paths.machineHome;
  t.after(() => { if (priorHome === undefined) delete process.env.PULLBOARD_MACHINE_HOME; else process.env.PULLBOARD_MACHINE_HOME = priorHome; });
  const directory = `${m.paths.boardFile}.write-holders`;
  mkdirSync(directory, { recursive: true });
  const live = m.sleeper();
  await waitForCondition(() => !gone(live.pid), 'the contender runs');
  const now = Date.now();
  writeFileSync(join(directory, `${live.pid}-00000000-0000-0000-0000-000000000003.json`), JSON.stringify({ version: 1, pid: live.pid,
    started: '', processSha256: 'a'.repeat(64), command: 'next', seat: 'core-9', acquiredAt: now - 9_000, contender: true }));
  const write = (agoMs, heldMs, extra = {}) => JSON.stringify({ version: 1, at: new Date(now - agoMs).toISOString(), command: 'merged', seat: 'coordinator', item: 7,
    heldMs, durationMs: heldMs, pid: 4242, outcome: 'released', boardFile: m.paths.boardFile, phase: 'native-move', phaseMs: heldMs, move: 'merged', step: 'rewrite', stepMs: heldMs, ...extra });
  writeFileSync(join(m.paths.machineHome, 'board-writes.jsonl'), [
    write(8_500, 5_000),
    write(3_000, 500),
    write(60_000, 3_000),
    write(8_000, 4_000, { boardFile: '/elsewhere/board.sqlite' }),
    'not json',
  ].join('\n') + '\n');
  const row = (await m.snapshot()).rows.find(entry => entry.surface === 'board-write' && entry.pid === live.pid);
  assert.equal(row.breach, true);
  assert.deepEqual(row.recordedHolds.map(hold => hold.heldMs), [5_000], 'only the over-budget write overlapping the marker age, on this board');
  assert.equal(row.recordedHolds[0].command, 'merged');
  assert.equal(row.recordedHolds[0].step, 'rewrite');
  const missing = machine(t);
  mkdirSync(`${missing.paths.boardFile}.write-holders`, { recursive: true });
  const other = missing.sleeper();
  await waitForCondition(() => !gone(other.pid), 'the contender runs');
  writeFileSync(join(`${missing.paths.boardFile}.write-holders`, `${other.pid}-00000000-0000-0000-0000-000000000004.json`), JSON.stringify({ version: 1, pid: other.pid,
    started: '', processSha256: 'a'.repeat(64), command: 'next', seat: 'core-9', acquiredAt: now - 9_000, contender: true }));
  const bare = (await missing.snapshot()).rows.find(entry => entry.surface === 'board-write' && entry.pid === other.pid);
  assert.deepEqual(bare.recordedHolds, [], 'no log means no recorded holds, never a failed audit');
});

/** A checkout-writer record file under the repository's common dir, named as the runtime names them. */
function writerRecord(commonDir, pid, id) {
  const directory = join(commonDir, 'pullboard-checkout-writers');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `00000000-0000-0000-0000-00000000000${id}.json`);
  writeFileSync(file, JSON.stringify({ pid, at: Date.now() - 60_000 }));
  return file;
}

test('sentinels.waits.snapshot-clears-dead-checkout-writer: waitsSnapshot removes a gone pid\'s checkout-writer record and lists no row for it, while a live pid\'s record stays and is listed [C7]', async t => {
  const m = machine(t);
  const live = m.sleeper();
  await waitForCondition(() => !gone(live.pid), 'the writer runs');
  const dead = m.sleeper();
  await waitForCondition(() => !gone(dead.pid), 'the second process runs');
  process.kill(dead.pid, 'SIGKILL');
  await waitForCondition(() => gone(dead.pid), 'the second process is gone');
  const liveFile = writerRecord(m.paths.commonDir, live.pid, 1);
  const deadFile = writerRecord(m.paths.commonDir, dead.pid, 2);
  const snapshot = await m.snapshot();
  const writers = snapshot.rows.filter(row => row.surface === 'checkout-writer');
  assert.deepEqual(writers.map(row => row.pid), [live.pid], 'only the live writer is listed');
  assert.equal(existsSync(deadFile), false, 'the gone pid\'s record file is removed');
  assert.equal(existsSync(liveFile), true, 'the live pid\'s record stays');
});

test('sentinels.waits.snapshot-read-has-no-dead-writer: waitsSnapshot called as the plain waits command calls it, with budgets, runnerTimeoutMs and hosts, yields no DEAD line for a gone pid\'s checkout-writer record [C7]', async t => {
  const m = machine(t);
  const dead = m.sleeper();
  await waitForCondition(() => !gone(dead.pid), 'the process runs');
  process.kill(dead.pid, 'SIGKILL');
  await waitForCondition(() => gone(dead.pid), 'the process is gone');
  writerRecord(m.paths.commonDir, dead.pid, 3);
  const snapshot = await waitsSnapshot({ budgets: waitBudgets(), runnerTimeoutMs: 500, hosts: [], paths: m.paths, census: m.census() });
  assert.equal(snapshot.rows.some(row => row.surface === 'checkout-writer'), false, 'no checkout-writer row');
  assert.doesNotMatch(waitLines(snapshot).join('\n'), /DEAD\s+checkout-writer/u);
});

/** A machine-wide runner-unavailable row for one host, twenty minutes old. */
function unavailableHost(m, host) {
  const file = join(m.paths.machineHome, 'resources.sqlite');
  resourceDatabase(file, [], []);
  const db = new DatabaseSync(file);
  db.prepare('INSERT INTO runner_unavailable (host, since, detail) VALUES (?, ?, ?)').run(host, new Date(Date.now() - 20 * MINUTE).toISOString(), 'CLEANUP_UNVERIFIED');
  db.close();
}

test('sentinels.io-waits.foreign-runner-not-filed: clause 1: recordWaits files no item for a runner-unavailable row whose host the board has no gate job or item for, while waitLines still prints the row [test] [C7]', async t => {
  const m = machine(t);
  unavailableHost(m, 'other@10.0.0.77');
  const snapshot = await m.snapshot({ hosts: [], boardUsedHost: host => host === 'mine@10.0.0.1' });
  const row = snapshot.rows.find(entry => entry.surface === 'runner-unavailable');
  assert.equal(row.breach, true, 'the row is still judged over budget');
  assert.equal(row.machine, true, 'and marked machine-level');
  assert.ok(waitLines(snapshot).some(line => line.includes('other@10.0.0.77')), 'the table still prints it');
  const outcome = await recordWaits(snapshot, m.ports());
  assert.deepEqual(outcome.filed, []);
  assert.equal(m.items().length, 0);
});

test('sentinels.io-waits.no-missing-lane-or-row: clause 2: waitItemFields returns null on a board with no core lane and cites no spec row the board lacks, so recordWaits files none and notes why [test] [C7]', async t => {
  const m = machine(t);
  unavailableHost(m, 'mine@10.0.0.1');
  const snapshot = await m.snapshot({ hosts: [], boardUsedHost: () => true });
  assert.equal(snapshot.rows.find(entry => entry.surface === 'runner-unavailable').machine, undefined, 'a host the board used stays its wait');
  const draft = { title: 't', criterion: 'c', brief: 'b', route: 'mid', check: 'true' };
  assert.equal(waitItemFields(draft, 'coordinator', { hasLane: false, specIds: ['C7'] }), null);
  assert.deepEqual(waitItemFields(draft, 'coordinator', { hasLane: true, specIds: [] }).specIds, []);
  assert.deepEqual(waitItemFields(draft, 'coordinator', { hasLane: true, specIds: ['C7'] }).specIds, ['C7']);
  const outcome = await recordWaits(snapshot, m.ports({ fileItem: draftItem => { const fields = waitItemFields(draftItem, 'coordinator', { hasLane: false, specIds: [] }); return fields ? addItem(m.board, fields) : null; } }));
  assert.deepEqual(outcome.filed, []);
  assert.match(outcome.notes.join('\n'), /no core lane/u);
  assert.equal(m.items().length, 0);
});
