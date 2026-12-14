/** @pullboard-test-input apps/cli/src/io/resident/board.js */
/** @pullboard-world-pin: the client-sends-its-caller case reads the resident board source to prove it serves each command's own caller [B3,C7,#49]. */
/** The claim beater binds to the agent session and keeps a seat's claims alive [B3,B4,C7]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { privateFixtureFiles } from '../../../../packages/gate/tests/fixtures/child.js';
import { runFixtureGit } from '../fixtures/child.js';
import { policyRepository } from '../../../../packages/store/tests/fixtures/submit.js';
import { main } from '../../src/io/entry.js';
import { wipRef } from '../../src/io/item/wip.js';
import { agentSession } from '../../src/io/beater.js';
import { processTable } from '../../src/io/beater.js';
import { runBeater } from '../../src/io/beater.js';
import { startClaimBeater } from '../../src/io/beater.js';
import { runBoardBeater } from '../../src/io/beater.js';
import { DatabaseSync } from 'node:sqlite';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

test('cli.io-beater.worker-not-ancestor: clause 1: PULLBOARD_AGENT_PID wins, and a second seat under an ancestor another live beater watches is recorded as shared [B4,C7]', async () => {
  const named = agentSession({ env: { get: (name) => (name === 'PULLBOARD_AGENT_PID' ? '4242' : undefined) }, table: new Map([[4242, { ppid: 1, start: 'Thu Nov 20 01:19:00 2026', comm: 'claude' }]]) });
  assert.deepEqual(named, { pid: 4242, start: 'Thu Nov 20 01:19:00 2026', named: true }, 'the named worker wins over any ancestor');
  const root = privateFixtureFiles('beater-shared-').root;
  const board = join(root, 'board.sqlite');
  const ancestor = { pid: 900, start: 'Thu Nov 20 01:19:00 2026' };
  const env = { get: () => undefined, all: () => ({}) };
  const launched = [];
  const launch = (entry, { args }) => { launched.push(JSON.parse(args[0])); return 5000 + launched.length; };
  const first = await startClaimBeater(root, { seat: 'core-1', board }, { env, session: () => ancestor, launch, alive: () => true });
  const second = await startClaimBeater(root, { seat: 'core-2', board }, { env, session: () => ancestor, launch, alive: () => true });
  assert.equal(first.shared, false, 'the first seat under the ancestor is not shared');
  assert.equal(second.shared, true, 'the second seat under the same ancestor is recorded as shared');
  assert.equal(launched.length, 1, 'the second seat joins the board beater the first started (#51)');
  const locks = readdirLocks(join(root, 'beaters'));
  assert.deepEqual(locks.map((lock) => lock.shared).sort(), [false, true], 'two live beaters whose locks do not both depend only on the ancestor');
});

const SESSION_START = 'Thu Nov 20 01:19:00 2026';
/** One fake ps row; sess is the session id, 0 where ps reports none (macOS prints 0 for every process). */
const row = (ppid, comm, sess = 0) => ({ ppid, sess, start: SESSION_START, comm });
const noEnv = { get: () => undefined };

test('cli.io-beater.subreaper-is-never-the-agent: clause 1: agentSession returns null when the walk reaches the process that adopted an orphaned shell, whatever its name [B3,C7]', () => {
  for (const adopter of ['systemd', 'tini', 'containerd-shim', 'dumb-init', 'launchd-helper']) {
    // The dead agent 850 led the session the orphans still carry; the adopter leads its own.
    const orphanedShell = new Map([[1, row(0, 'init', 1)], [900, row(1, adopter, 900)], [901, row(900, 'bash', 850)], [902, row(901, 'node', 850)]]);
    assert.equal(agentSession({ env: noEnv, pid: 902, ppid: 901, table: orphanedShell }), null, `${adopter} adopted the shell and is not the agent`);
    const orphanedCli = new Map([[1, row(0, 'init', 1)], [900, row(1, adopter, 900)], [902, row(900, 'node', 850)]]);
    assert.equal(agentSession({ env: noEnv, pid: 902, ppid: 900, table: orphanedCli }), null, `${adopter} adopted the CLI itself`);
    const deeper = new Map([[1, row(0, 'init', 1)], [700, row(1, 'systemd', 700)], [900, row(700, adopter, 900)], [901, row(900, 'bash', 851)], [902, row(901, 'node', 851)]]);
    assert.equal(agentSession({ env: noEnv, pid: 902, ppid: 901, table: deeper }), null, `${adopter} below pid 1 adopted the shell and is not the agent`);
  }
  const toInit = new Map([[1, row(0, 'init')], [901, row(1, 'bash')]]);
  assert.equal(agentSession({ env: noEnv, ppid: 901, table: toInit }), null, 'shells up to pid 1 still return null');
});

test('cli.io-beater.named-and-real-agent-still-bind: clause 2: PULLBOARD_AGENT_PID still names the agent session and a real agent behind its shells still binds [B3,C7]', () => {
  const table = new Map([[1, row(0, 'init')], [800, row(1, 'terminal')], [850, row(800, 'claude')], [851, row(850, 'zsh')], [852, row(851, 'bash')]]);
  assert.deepEqual(agentSession({ env: noEnv, ppid: 852, table }), { pid: 850, start: SESSION_START }, 'the agent behind its shells binds');
  const linux = new Map([[1, row(0, 'init', 1)], [700, row(1, 'systemd', 700)], [800, row(700, 'gnome-terminal-', 700)], [810, row(800, 'bash', 810)],
    [850, row(810, 'claude', 810)], [851, row(850, 'bash', 851)], [852, row(851, 'bash', 851)], [853, row(852, 'node', 851)]]);
  assert.deepEqual(agentSession({ env: noEnv, pid: 853, ppid: 852, table: linux }), { pid: 850, start: SESSION_START }, 'a forked Linux tree whose session leaders are all on the chain binds');
  const named = agentSession({ env: { get: (name) => (name === 'PULLBOARD_AGENT_PID' ? '900' : undefined) }, ppid: 852, table: new Map([...table, [900, row(1, 'codex')]]) });
  assert.deepEqual(named, { pid: 900, start: SESSION_START, named: true }, 'the named pid wins even when init is its parent');
});

test('cli.io-beater.launchd-child-host-binds: clause 2: a real agent host whose parent is launchd or init binds, on macOS and on Linux [B3,C7]', () => {
  for (const host of ['Terminal', 'iTerm2', 'Claude', 'Electron']) {
    const mac = new Map([[1, row(0, 'launchd')], [600, row(1, `/Applications/${host}.app/Contents/MacOS/${host}`)], [601, row(600, '-zsh')], [602, row(601, 'node')]]);
    assert.deepEqual(agentSession({ env: noEnv, pid: 602, ppid: 601, table: mac }), { pid: 600, start: SESSION_START }, `${host} under launchd binds`);
    const direct = new Map([[1, row(0, 'launchd')], [600, row(1, host)], [602, row(600, 'node')]]);
    assert.deepEqual(agentSession({ env: noEnv, pid: 602, ppid: 600, table: direct }), { pid: 600, start: SESSION_START }, `${host} under launchd running the CLI with no shell binds`);
  }
  const container = new Map([[1, row(0, 'tini', 1)], [40, row(1, 'claude', 1)], [41, row(40, 'bash', 41)], [42, row(41, 'node', 41)]]);
  assert.deepEqual(agentSession({ env: noEnv, pid: 42, ppid: 41, table: container }), { pid: 40, start: SESSION_START }, 'an agent whose parent is pid 1 binds when no link was adopted');
  const real = processTable();
  assert.equal(real?.get(process.pid)?.ppid, process.ppid, `this ${process.platform} machine's ps rows parse with the session column`);
  assert.ok(Number.isSafeInteger(real.get(process.pid).sess), 'the session id reads as a number (0 on macOS)');
});

/** The issue's Linux tree: systemd --user (1506) started the resident (2000); the agent 3000 runs the CLI client 3002 through bash. */
const residentTree = () => new Map([[1, row(0, 'systemd', 1)], [1506, row(1, '/usr/lib/systemd/systemd', 1506)], [2000, row(1506, 'node', 2000)],
  [2900, row(1506, 'tmux: server', 2900)], [2950, row(2900, 'bash', 2950)], [3000, row(2950, 'claude', 2950)], [3001, row(3000, 'bash', 3001)], [3002, row(3001, 'node', 3001)]]);

test('cli.io-beater.resident-binds-to-the-caller: clause 1: a claim the resident board process serves binds its beater to the calling agent session the client sent, never to the resident\'s parent [B3,C7,#49]', () => {
  const table = residentTree();
  assert.equal(agentSession({ env: noEnv, pid: 2000, ppid: 1506, table, served: null }), null, 'walking from the resident itself never binds systemd --user');
  assert.deepEqual(agentSession({ env: noEnv, pid: 2000, ppid: 1506, table, served: () => ({ pid: 3002, ppid: 3001 }) }), { pid: 3000, start: SESSION_START }, 'the served claim binds the caller\'s agent');
  const named = { get: (name) => (name === 'PULLBOARD_AGENT_PID' ? '3000' : undefined) };
  assert.deepEqual(agentSession({ env: named, pid: 2000, ppid: 1506, table, served: () => ({ pid: 3002, ppid: 3001 }) }), { pid: 3000, start: SESSION_START, named: true }, 'the caller\'s PULLBOARD_AGENT_PID, sent in its environment, still names the session');
});

test('cli.io-beater.resident-without-caller-starts-none: clause 2: with no agent session behind a served request (no caller, a dead caller, a caller under no agent), no beater starts [B3,C7,#49]', async () => {
  const table = residentTree();
  for (const caller of [null, undefined, {}, { pid: 1, ppid: 0 }, { pid: '3002', ppid: 3001 }]) {
    assert.equal(agentSession({ env: noEnv, pid: 2000, ppid: 1506, table, served: () => caller }), null, `caller ${JSON.stringify(caller)} has no session`);
  }
  assert.equal(agentSession({ env: noEnv, pid: 2000, ppid: 1506, table, served: () => ({ pid: 4444, ppid: 3001 }) }), null, 'a caller no longer in the process table has no session');
  const unattended = new Map([...table, [5001, row(1506, 'sh', 5001)], [5002, row(5001, 'node', 5001)]]);
  assert.equal(agentSession({ env: noEnv, pid: 2000, ppid: 1506, table: unattended, served: () => ({ pid: 5002, ppid: 5001 }) }), null, 'a caller run by a shell under systemd --user has no agent');
  const launched = [];
  const result = await startClaimBeater('/nowhere', { seat: 'core-1', board: '/nowhere/board.sqlite' },
    { env: { get: () => undefined, all: () => ({}) }, session: () => agentSession({ env: noEnv, pid: 2000, ppid: 1506, table, served: () => null }), launch: (...args) => { launched.push(args); return 1; } });
  assert.deepEqual(result, { started: false, reason: 'no agent session' });
  assert.deepEqual(launched, [], 'no beater launched');
});

test('cli.io-beater.never-binds-init-or-resident-ancestor: clause 3: a beater never binds to pid 1, systemd --user or another init or subreaper, or to the resident\'s own ancestors [B3,C7,#49]', () => {
  for (const init of ['/usr/lib/systemd/systemd', 'systemd', 'init', 'launchd', 'tini', 'dumb-init', 'containerd-shim', 'catatonit', 's6-svscan']) {
    // A forked chain (sessions all on it), so only the name guard can refuse it.
    const forked = new Map([[1, row(0, 'init', 1)], [700, row(1, init, 700)], [701, row(700, 'bash', 700)], [702, row(701, 'node', 700)]]);
    assert.equal(agentSession({ env: noEnv, pid: 702, ppid: 701, table: forked }), null, `${init} is never the agent session`);
    const named = { get: (name) => (name === 'PULLBOARD_AGENT_PID' ? '700' : undefined) };
    assert.equal(agentSession({ env: named, pid: 702, ppid: 701, table: forked }), null, `PULLBOARD_AGENT_PID naming ${init} binds nothing`);
  }
  assert.equal(agentSession({ env: { get: (name) => (name === 'PULLBOARD_AGENT_PID' ? '1' : undefined) }, ppid: 701, table: new Map([[1, row(0, 'claude')], [701, row(1, 'bash')]]) }), null, 'pid 1 never binds, whatever its name');
  // The resident's parent is an ordinary process that also has the caller below it: it is the resident's ancestor, so it never binds.
  const shared = new Map([[1, row(0, 'launchd')], [1400, row(1, 'codex')], [2000, row(1400, 'node')], [3001, row(1400, 'bash')], [3002, row(3001, 'node')]]);
  assert.equal(agentSession({ env: noEnv, pid: 2000, ppid: 1400, table: shared, served: () => ({ pid: 3002, ppid: 3001 }) }), null, 'the resident\'s own parent is never the served caller\'s session');
  const namedAncestor = { get: (name) => (name === 'PULLBOARD_AGENT_PID' ? '1400' : undefined) };
  assert.equal(agentSession({ env: namedAncestor, pid: 2000, ppid: 1400, table: shared, served: () => ({ pid: 3002, ppid: 3001 }) }), null, 'nor when PULLBOARD_AGENT_PID names it');
});

test('cli.io-beater.client-sends-its-caller: clause 1: the resident client\'s request names the calling process, which the resident serves its claims for [B3,C7,#49]', async () => {
  const { residentRequest } = await import('../../src/io/resident/client.js');
  const line = residentRequest({ code: 'v', argv: ['claim', '5'], cwd: '/w', env: {}, stdout: {}, stderr: {} });
  assert.deepEqual(JSON.parse(line).caller, { pid: process.pid, ppid: process.ppid }, 'the request carries this process and its parent');
  const source = readFileSync(new URL('../../src/io/resident/board.js', import.meta.url), 'utf8');
  assert.match(source, /serveCallers\(\(\) => running\?\.caller \?\? null\)/u, 'the resident serves each command\'s own caller');
});

/** A minimal board file: the tables and rows the beater reads, and the board id the presence write keys on. */
function fakeBoard(root, seats) {
  const board = join(root, 'pullboard', 'board.sqlite');
  mkdirSync(join(root, 'pullboard'), { recursive: true });
  const db = new DatabaseSync(board);
  db.exec(`CREATE TABLE board_meta(meta_key TEXT PRIMARY KEY, meta_value TEXT); CREATE TABLE agent(agent_id TEXT PRIMARY KEY, agent_path TEXT);
    CREATE TABLE item(item_id INTEGER PRIMARY KEY, item_status TEXT, item_owner TEXT, item_review_by TEXT, item_review_until TEXT); CREATE TABLE event(event_id INTEGER PRIMARY KEY, event_by TEXT, event_kind TEXT, event_at TEXT);`);
  db.prepare("INSERT INTO board_meta VALUES ('board_id', ?)").run('0123456789abcdef0123456789abcdef');
  seats.forEach((seat, index) => {
    const path = join(root, seat);
    mkdirSync(path, { recursive: true });
    db.prepare('INSERT INTO agent VALUES (?, ?)').run(seat, path);
    db.prepare("INSERT INTO item (item_id, item_status, item_owner) VALUES (?, 'claimed', ?)").run(100 + index, seat);
  });
  db.close();
  return board;
}

/** The seats the presence sidecar holds a beat for. */
function beatSeats(board) {
  const db = new DatabaseSync(`${board}.presence.sqlite`, { readOnly: true });
  try { return db.prepare('SELECT seat FROM heartbeat').all().map((row) => JSON.parse(row.seat)[1]).sort(); } finally { db.close(); }
}

test('cli.io-beater.several-claims-start-one-beater: clause 1: claims by several seats on one board, each under its own agent, start one beater process, and later claims join it [B3,C7,#51]', async (t) => {
  const root = privateFixtureFiles('beater-board-').root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const board = join(root, 'pullboard', 'board.sqlite');
  const env = { get: () => undefined, all: () => ({}) };
  const live = new Set();
  const launched = [];
  const launch = (entry, { args }) => { launched.push({ entry, spec: JSON.parse(args[0]) }); const pid = 7000 + launched.length; live.add(pid); return pid; };
  const alive = ({ pid }) => live.has(pid);
  const results = [];
  for (const [index, seat] of ['core-1', 'core-2', 'core-3', 'core-4'].entries()) {
    results.push(await startClaimBeater(join(root, seat), { seat, board }, { env, session: () => ({ pid: 800 + index, start: SESSION_START }), launch, alive }));
  }
  assert.equal(launched.length, 1, 'four claims launched one beater');
  assert.match(launched[0].entry, /beater[\\/]run\.js$/u);
  assert.equal(launched[0].spec.board, board, 'the beater is the board\'s');
  assert.deepEqual(results.map((result) => result.pid), [7001, 7001, 7001, 7001], 'every claim names the one beater');
  assert.deepEqual(results.slice(1).map((result) => result.joined), [true, true, true], 'the later claims joined it');
  assert.deepEqual(readdirSync(join(root, 'pullboard', 'beaters')).sort(), ['core-1.json', 'core-2.json', 'core-3.json', 'core-4.json'], 'each seat is registered with it');
  assert.equal(JSON.parse(readFileSync(join(root, 'pullboard', 'board-beater.json'), 'utf8')).pid, 7001, 'the board records its beater');
  const again = await startClaimBeater(join(root, 'core-2'), { seat: 'core-2', board }, { env, session: () => ({ pid: 801, start: SESSION_START }), launch, alive });
  assert.deepEqual(again, { started: false, reason: 'running', pid: 7001 }, 'a repeat claim under the same session keeps its registration');
  live.clear();
  await startClaimBeater(join(root, 'core-5'), { seat: 'core-5', board }, { env, session: () => ({ pid: 805, start: SESSION_START }), launch, alive });
  assert.equal(launched.length, 2, 'once the beater is gone, the next claim starts one again');
});

test('cli.io-beater.one-process-beats-every-claim: clause 1: one board beater process beats every registered seat each tick, drops a seat whose claim ended, and exits when none is left [B3,C7,#51]', async (t) => {
  const root = privateFixtureFiles('beater-run-').root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const seats = ['core-1', 'core-2', 'core-3'];
  const board = fakeBoard(root, seats);
  const env = { get: () => undefined, all: () => ({}) };
  const launch = () => process.pid;
  for (const [index, seat] of seats.entries()) {
    await startClaimBeater(join(root, seat), { seat, board }, { env, session: () => ({ pid: 900 + index, start: null }), launch, alive: () => true });
  }
  const ticks = [];
  const result = await runBoardBeater({ board, everyMs: 5 }, { pid: process.pid, start: 'self', alive: ({ pid }) => pid === process.pid || pid >= 900,
    lastEvent: async () => null, lastFileChange: () => null, wip: { claimed: async () => [] },
    wait: async (ms) => {
      ticks.push(ms);
      if (ticks.length === 1) assert.deepEqual(beatSeats(board), seats, 'the first tick beat all three seats from this one process');
      const db = new DatabaseSync(board);
      // After two ticks core-2's claim ends; after four every claim has ended.
      if (ticks.length === 2) db.prepare("UPDATE item SET item_status='done' WHERE item_owner='core-2'").run();
      if (ticks.length === 4) db.exec("UPDATE item SET item_status='done'");
      db.close();
      if (ticks.length === 3) assert.deepEqual(readdirSync(join(root, 'pullboard', 'beaters')).sort(), ['core-1.json', 'core-3.json'], 'the ended seat was dropped');
    } });
  assert.equal(result.beats, 3 + 3 + 2 + 2, 'three seats beat on the first two ticks, two on the next two');
  assert.equal(result.ticks, 5, 'the fifth tick found no claim left');
  assert.deepEqual(readdirSync(join(root, 'pullboard', 'beaters')), [], 'every registration was dropped');
  assert.equal(existsSync(join(root, 'pullboard', 'board-beater.json')), false, 'the beater gave up the board when it exited');
  writeFileSync(join(root, 'pullboard', 'board-beater.json'), JSON.stringify({ version: 1, pid: 4242, start: null }));
  const second = await runBoardBeater({ board, everyMs: 5 }, { pid: process.pid, start: 'self', alive: () => true });
  assert.deepEqual(second, { ran: false, beats: 0, ticks: 0 }, 'a second beater for a board with a live one exits at once');
});


test('cli.io-beater.board-beater-heap-flat: clause 1: the board beater\'s heap stays flat over thousands of real beats of eight seats: nothing builds up per beat [B3,C7,#51]', async (t) => {
  const root = privateFixtureFiles('beater-heap-').root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const seats = Array.from({ length: 8 }, (_, index) => `core-${index + 1}`);
  const board = fakeBoard(root, seats);
  const env = { get: () => undefined, all: () => ({}) };
  for (const seat of seats) await startClaimBeater(join(root, seat), { seat, board }, { env, session: () => ({ pid: 900, start: null }), launch: () => process.pid, alive: () => true });
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc');
  const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed / 1048576; };
  const marks = {};
  let ticks = 0;
  const result = await runBoardBeater({ board, everyMs: 0 }, { pid: process.pid, start: 'self', alive: () => true, wip: { claimed: async () => [] },
    wait: async () => {
      ticks += 1;
      if ([500, 1500, 3000].includes(ticks)) marks[ticks] = heap();
      if (ticks === 3000) { const db = new DatabaseSync(board); db.exec("UPDATE item SET item_status='done'"); db.close(); }
    } });
  assert.equal(result.beats, 3000 * 8, 'eight seats beat on each of 3000 ticks, every beat a real board read and presence write');
  console.log(`BOARD-BEATER-HEAP 8 seats: after 500 ticks ${marks[500].toFixed(2)} MB, 1500 ${marks[1500].toFixed(2)} MB, 3000 ${marks[3000].toFixed(2)} MB`);
  assert.ok(marks[3000] - marks[500] < 2, `the heap stayed flat: ${marks[500].toFixed(2)} -> ${marks[3000].toFixed(2)} MB`);
});

function readdirLocks(dir) {
  return readdirSyncNames(dir).map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')));
}
function readdirSyncNames(dir) { return readdirSync(dir); }

test('cli.io-beater.quiet-seat-stops: clause 2: a beater stops and drops its lock once its seat is quiet for the stale interval, and a recent event or file change keeps its beats [B4,C7]', async () => {
  const root = privateFixtureFiles('beater-quiet-').root;
  const MIN = 60_000;
  const run = async ({ event, file }) => {
    const lock = join(root, 'lock-' + Math.random().toString(16).slice(2));
    writeFileSync(lock, JSON.stringify({ pid: process.pid }));
    let clock = 0;
    const beats = [];
    const result = await runBeater(
      { cwd: root, seat: 'core-1', board: '/nowhere/board.sqlite', lock, agent: { pid: 1, start: null }, everyMs: 10 * MIN, quietMs: 30 * MIN },
      { alive: () => true, now: () => clock, lastEvent: async () => event(clock), lastFileChange: () => file(clock),
        seatOf: () => ({ seat: 'core-1', file: '/nowhere/board.sqlite' }), held: async () => true, beat: async () => { beats.push(clock); },
        wait: async (ms) => { clock += ms; } },
    );
    return { result, beats, lockLeft: existsSync(lock) };
  };
  const quiet = await run({ event: () => null, file: () => null });
  assert.deepEqual(quiet.beats, [0, 10 * MIN, 20 * MIN], 'it beat until the quiet interval ran out, then stopped though the watched pid lives');
  assert.equal(quiet.lockLeft, false, 'it dropped its lock');
  const eventful = await run({ event: (clock) => (clock >= 40 * MIN ? null : clock), file: () => null });
  assert.ok(eventful.beats.length > 5, 'a recent board event keeps the beats going');
  const filed = await run({ event: () => null, file: (clock) => (clock >= 50 * MIN ? null : clock) });
  assert.ok(filed.beats.length > 6, 'a recent file change in the item folder keeps the beats going');
});

/** An item folder with one commit and one uncommitted file, and a git runner for it. */
function claimedFolder(t) {
  const root = privateFixtureFiles('beater-wip-').root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'item-folder');
  mkdirSync(folder);
  policyRepository(folder);
  const git = (...args) => runFixtureGit(args, { cwd: folder });
  writeFileSync(join(folder, 'tracked.txt'), 'one\n');
  git('add', 'tracked.txt');
  git('-c', 'core.hooksPath=/dev/null', '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-q', '-m', 'tracked');
  writeFileSync(join(folder, 'work.txt'), 'uncommitted work\n');
  return { folder, git };
}

test('cli.io-beater.tick-snapshots-claimed-folder: clause 1: one claim beater tick for a seat holding a claimed item calls snapshotWip, and refs/pullboard/wip/<item> then holds the uncommitted change [C7,#12568]', async (t) => {
  const { folder, git } = claimedFolder(t);
  let held = true;
  await runBeater(
    { cwd: folder, seat: 'core-1', board: '/nowhere/board.sqlite', lock: join(folder, 'no-lock'), agent: { pid: 1, start: null }, everyMs: 10 },
    { alive: () => true, now: () => 1_000_000, lastEvent: async () => null, lastFileChange: () => null,
      seatOf: () => ({ seat: 'core-1', file: '/nowhere/board.sqlite' }), held: async () => { const was = held; held = false; return was; }, beat: async () => {}, wait: async () => {},
      wip: { claimed: async () => [{ item: 12597, folder }], now: () => 1_000_000 } },
  );
  assert.equal(String(git('show', `${wipRef(12597)}:work.txt`)).trim(), 'uncommitted work', 'the tick left the uncommitted change on the wip ref');
  held = true;
  const failing = await runBeater(
    { cwd: folder, seat: 'core-1', board: '/nowhere/board.sqlite', lock: join(folder, 'no-lock'), agent: { pid: 1, start: null }, everyMs: 10 },
    { alive: () => true, now: () => 2_000_000, lastEvent: async () => null, lastFileChange: () => null,
      seatOf: () => ({ seat: 'core-1', file: '/nowhere/board.sqlite' }), held: async () => { const was = held; held = false; return was; }, beat: async () => {}, wait: async () => {},
      wip: { claimed: async () => { throw new Error('board unreadable'); }, snapshot: () => { throw new Error('snapshot failed'); } } },
  );
  assert.equal(failing.beats, 1, 'a failing snapshot never fails the tick');
});

test('cli.io-beater.board-call-snapshots-claimed-folder: clause 2: a board call the claiming seat makes through entry.js snapshots its claimed item folder at most once a minute per item, and a seat with no claim snapshots nothing [C7,#12568]', async (t) => {
  const { folder, git } = claimedFolder(t);
  let clock = 5_000_000;
  const snapshots = [];
  const wip = { seatOf: () => ({ seat: 'core-1', board: '/nowhere/board.sqlite' }), now: () => clock,
    claimed: async () => [{ item: 12597, folder }], snapshot: (path, item) => snapshots.push([path, item]) };
  const streams = { cwd: folder, stdout: { write() {} }, stderr: { write() {} }, wip };
  await main(['--version'], streams);
  assert.deepEqual(snapshots, [[folder, 12597]], 'the first board call snapshotted the claimed folder');
  clock += 30_000;
  await main(['--version'], streams);
  assert.equal(snapshots.length, 1, 'a second call inside the minute snapshotted nothing');
  clock += 31_000;
  await main(['--version'], streams);
  assert.equal(snapshots.length, 2, 'a call a minute later snapshotted again');
  const bare = [];
  await main(['--version'], { ...streams, wip: { ...wip, claimed: async () => [], snapshot: (...args) => bare.push(args) } });
  assert.deepEqual(bare, [], 'a seat with no claim snapshots nothing');
  assert.equal(git('rev-parse', '--verify', '-q', 'HEAD').length > 0, true, 'the folder is a real repository');
});

test('cli.io-beater.board-call-cost-measured: measurement: a board call adds under 20 ms when no snapshot is due, and the real snapshot cost is printed [C7,#12568]', async (t) => {
  const { folder } = claimedFolder(t);
  const { snapshotOnBoardCall } = await import('../../src/io/beater.js');
  const wip = { seatOf: () => ({ seat: 'core-1', board: '/nowhere/board.sqlite' }), now: () => 9_000_000, claimed: async () => [{ item: 12597, folder }] };
  const real = process.hrtime.bigint();
  await snapshotOnBoardCall(folder, wip);
  const snapshotMs = Number(process.hrtime.bigint() - real) / 1e6;
  const idle = process.hrtime.bigint();
  await snapshotOnBoardCall(folder, wip);
  const idleMs = Number(process.hrtime.bigint() - idle) / 1e6;
  console.log(`BOARD-CALL-COST no-snapshot-due ${idleMs.toFixed(1)} ms; real-snapshot ${snapshotMs.toFixed(1)} ms`);
  assert.ok(idleMs < 20, `no snapshot due added ${idleMs.toFixed(1)} ms`);
  // The real snapshot cost is printed, not asserted: #12746 owns taking it off the command path.
});
