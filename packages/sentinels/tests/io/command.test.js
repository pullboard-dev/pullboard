/** The one-minute lapsed pass re-sweeps the derived-state table when main has moved, behind health.derivedState [C7,#3010]. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixtureCommittedGraph } from '../../../gate/tests/fixtures/testkit.js';
import { fixtureMachineSettings } from '../../../gate/tests/fixtures/testkit.js';
import { trunkRef } from '../../../git/light.js';
import { readDerivedState } from '../../../health/index.js';
import { temporaryDirectory } from '../../../board/tests/fixtures/board.js';
import { fixtureBoard } from '../../../board/tests/fixtures/board.js';
import { gateAtHead } from '../../../store/index.js';
import { listItems } from '../../../store/index.js';
import { sentinelCommand } from '../../index.js';
import { proposeSentinel } from '../../src/io/main.js';
import { decideSentinel } from '../../src/io/main.js';
import { scanHealthSentinel } from '../../src/io/findings.js';
import { PERSON } from '../../../store/index.js';

const MAIN = 'a'.repeat(40);

/** Run the lapsed-only pass on an empty board with the derived-state ports replaced, and return what the sweep was called with. */
async function lapsedPass(t, enabled) {
  const board = fixtureBoard(t);
  const calls = [];
  const said = [];
  const ctx = { info: { root: '/scratch', isMain: false }, config: {}, clock: board.clock, io: { say: line => said.push(line) } };
  const derived = { enabled: () => enabled, mainCommit: () => MAIN, sweep: (swept, options) => { calls.push({ board: swept, options }); return null; } };
  const code = await sentinelCommand({ ctx, words: ['run'], values: { 'lapsed-only': true }, withBoard: (_ctx, work) => work(board),
    whoAmI: () => ({ id: 'coordinator' }), ordered: async () => {}, trunkRef: () => 'refs/heads/main', derived });
  return { code, calls, said, board };
}

test('sentinels.io-command.lapsed-pass-sweeps-derived-at-main: clause 1: the lapsed-only pass calls sweepDerivedAtMain once with the current main commit when derivedStateEnabled is true [C7,#3010]', async t => {
  const { code, calls, said, board } = await lapsedPass(t, true);
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].board, board);
  assert.equal(calls[0].options.mainCommit, MAIN);
  assert.equal(calls[0].options.enabled, true);
  assert.deepEqual(said, ['Lapsed claims swept.']);
});

test('sentinels.io-command.lapsed-pass-no-sweep-when-off: clause 1: the lapsed-only pass does not call sweepDerivedAtMain when derivedStateEnabled is false [C7,#3010]', async t => {
  const { code, calls } = await lapsedPass(t, false);
  assert.equal(code, 0);
  assert.equal(calls.length, 0);
});

test('sentinels.io-command.lapsed-pass-readers-are-the-real-ones: clause 2: the sweep gets the store item and gate readers and a verdict reader that answers per item [C7,#3010]', async t => {
  const { calls } = await lapsedPass(t, true);
  const { readers } = calls[0].options;
  assert.equal(readers.listItems, listItems);
  assert.equal(readers.gateAtHead, gateAtHead);
  assert.equal(typeof readers.verdictState, 'function');
});

test('sentinels.io-command.lapsed-pass-real-path-fills-the-table: clause 3: with health.derivedState on, one lapsed pass after main moves leaves the table readable at the new main [C7,#3010]', async t => {
  const root = temporaryDirectory('pullboard-sentinel-derived-');
  const saved = process.env.PULLBOARD_MACHINE_HOME;
  process.env.PULLBOARD_MACHINE_HOME = join(root, 'machine-home');
  mkdirSync(process.env.PULLBOARD_MACHINE_HOME, { recursive: true });
  fixtureMachineSettings(process.env.PULLBOARD_MACHINE_HOME, { health: { derivedState: true } });
  t.after(() => {
    if (saved === undefined) delete process.env.PULLBOARD_MACHINE_HOME; else process.env.PULLBOARD_MACHINE_HOME = saved;
    rmSync(root, { recursive: true, force: true });
  });
  const graph = fixtureCommittedGraph('pb-sentinel-derived-');
  graph.put('a.txt', 'one');
  const first = graph.commit();
  const board = fixtureBoard(t, { storage: 'file', purpose: 'persistence' });
  const pass = async () => {
    const ctx = { info: { root: graph.root, isMain: false }, config: {}, clock: board.clock, io: { say: () => {} } };
    return sentinelCommand({ ctx, words: ['run'], values: { 'lapsed-only': true }, withBoard: (_ctx, work) => work(board),
      whoAmI: () => ({ id: 'coordinator' }), ordered: async () => {}, trunkRef });
  };
  const at = commit => readDerivedState(board, { mainCommit: commit, enabled: true });
  assert.equal(at(first), null, 'nothing is swept before the first pass');
  assert.equal(await pass(), 0);
  assert.notEqual(at(first), null);
  graph.put('a.txt', 'two');
  const second = graph.commit();
  assert.notEqual(second, first);
  assert.equal(at(second), null, 'main moved: the table is not yet current');
  assert.equal(await pass(), 0);
  assert.notEqual(at(second), null, 'one lapsed pass makes the table current at the new main');
});

/**
 * Run `pullboard sentinel run` as the coordinator on a file board seeded by `seed`, with one approved due watch, the real health scan
 * (its process, tooling and memory readers quiet, `gateDrives` as given) and a stub watch runner; returns what ran and what was said [#47].
 */
async function coordinatorRun(t, { seed = () => {}, gateDrives } = {}) {
  const root = temporaryDirectory('pullboard-sentinel-run-');
  const saved = process.env.PULLBOARD_MACHINE_HOME;
  process.env.PULLBOARD_MACHINE_HOME = join(root, 'machine-home');
  mkdirSync(process.env.PULLBOARD_MACHINE_HOME, { recursive: true });
  fixtureMachineSettings(process.env.PULLBOARD_MACHINE_HOME, {});
  t.after(() => {
    if (saved === undefined) delete process.env.PULLBOARD_MACHINE_HOME; else process.env.PULLBOARD_MACHINE_HOME = saved;
    rmSync(root, { recursive: true, force: true });
  });
  const graph = fixtureCommittedGraph('pb-sentinel-run-');
  graph.put('a.txt', 'one');
  graph.commit();
  const file = join(root, 'board.sqlite');
  const board = fixtureBoard(t, { storage: 'file', purpose: 'persistence', file });
  const created = new Date(board.clock.now().getTime() - 3_600_000).toISOString();
  const agent = board.db.prepare('INSERT OR IGNORE INTO agent (agent_id, agent_lane, agent_path, agent_created_at) VALUES (?, ?, ?, ?)');
  agent.run('coordinator', 'coordinator', join(root, 'coordinator'), created);
  agent.run('core-1', 'core', join(root, 'core-1'), created);
  seed(board);
  const proposed = proposeSentinel(board, { agentId: 'coordinator', row: { name: 'backup', check: 'true', every: '10m', owner: 'coordinator' } });
  decideSentinel(board, { agentId: PERSON, channel: 'terminal', name: 'backup', digest: proposed.digest, decision: 'approve' });
  const said = [];
  const moves = [];
  const ran = [];
  const recorded = [];
  const ctx = { file, info: { root: graph.root, isMain: false }, config: {}, clock: board.clock, io: { say: line => said.push(line) } };
  const scan = (scanned, options) => scanHealthSentinel(scanned, { ...options, cpu: () => [], tooling: () => [], memory: () => null, ...(gateDrives ? { gateDrives } : {}) });
  const runDue = async ({ agentId }) => { ran.push(agentId); return [{ name: 'backup', owner: 'coordinator', lastRun: { green: true } }]; };
  const code = await sentinelCommand({ ctx, words: ['run'], values: {}, withBoard: (_ctx, work) => work(board), whoAmI: () => ({ id: 'coordinator' }),
    ordered: async (_ctx, _board, operation, args) => { moves.push(operation); if (operation === 'recordHealthFindings') recorded.push(args[0]); }, parseProcessCensus: () => new Map(), trunkRef, scan, runDue });
  return { code, said, moves, ran, recorded };
}

/** Seed item 1, built by core-1, rejected twenty minutes ago and escalated 7 ms after the reject. */
function rejectThenEscalate(board) {
  const now = board.clock.now().getTime();
  const iso = ms => new Date(now - ms).toISOString();
  board.db.prepare(`INSERT INTO item (item_id, item_lane, item_title, item_status, item_built_by, item_commit, item_created_by, item_created_at, item_updated_at)
    VALUES (1, 'core', 'rework', 'open', 'core-1', ?, 'coordinator', ?, ?)`).run('c'.repeat(40), iso(3_600_000), iso(1_200_000));
  const move = board.db.prepare("INSERT INTO event (event_at, event_by, event_kind, item_id, event_detail) VALUES (?, ?, ?, 1, '{}')");
  move.run(iso(3_600_000), 'coordinator', 'add');
  move.run(iso(1_800_000), 'core-1', 'submit');
  move.run(iso(1_200_000), 'review-1', 'reject');
  move.run(iso(1_200_000 - 7), 'coordinator', 'escalate');
}

test('sentinels.io-command.reject-then-escalate-runs-sentinels: clause 1: a reject followed by an escalate does not stop sentinels; the scan skips the item and every due sentinel runs [B13,H16,#47]', async t => {
  const { code, said, moves, ran, recorded } = await coordinatorRun(t, { seed: rejectThenEscalate });
  assert.equal(code, 0);
  assert.ok(recorded[0].findings.some(row => row.cause === 'REWORK_UNCLAIMED' && row.item === 1 && row.detail.move === 'reject'), 'health still dates the rerouted reject from the reject');
  assert.equal(recorded[0].returnRejected, true, 'the coordinator scan asked to return rejects');
  assert.deepEqual(ran, ['coordinator'], 'the due watch ran');
  assert.ok(moves.includes('recordHealthFindings'), 'the scan was recorded, not refused');
  assert.ok(said.some(line => line.startsWith('Sentinels: 1 run')), said.join('\n'));
});

test('sentinels.io-command.over-cap-scan-still-runs-sentinels: clause 1: a scan with more than 10000 findings records the first 10000, says how many it left out, and still runs every due sentinel [A6,H16,#45]', async t => {
  const since = new Date(Date.now() - 7_200_000).toISOString();
  const gateDrives = () => Array.from({ length: 10_005 }, (_, index) => ({ key: `DRIVE_STALLED:${index}`, cause: 'DRIVE_STALLED', item: null,
    subject: `drive ${index}`, title: 'gate drive stalled', since, why: 'no step', next: 'restart the drive', owner: { role: 'coordinator', who: 'coordinator' } }));
  const { code, said, moves, ran, recorded } = await coordinatorRun(t, { gateDrives });
  assert.equal(code, 0);
  assert.deepEqual(ran, ['coordinator'], 'the due watch ran');
  assert.ok(moves.includes('recordHealthFindings'), 'the capped scan was recorded');
  assert.equal(recorded[0].findings.length, 10_000, 'the first 10000 findings were recorded');
  assert.ok(said.some(line => line.includes('5 findings past the cap of 10000')), said.join('\n'));
});
