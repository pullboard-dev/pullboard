/** The presence heartbeat reads the board's item list only when it prints claim overlaps [C7,#5329]; a hot journal on its sidecar stops no command [P7,#41]. */
import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { copyFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { cellBoard } from '../../../../packages/board/tests/fixtures/cell-board.js';
import { cellClaim } from '../../../../packages/store/tests/fixtures/cell.js';
import { cellItem } from '../../../../packages/store/tests/fixtures/cell.js';
import { cellRepo } from '../../../../packages/store/tests/fixtures/cell.js';
import { cellSeat } from '../../../../packages/store/tests/fixtures/cell.js';
import { privateFixtureFiles } from '../fixtures/child.js';
import { runFixtureGit } from '../fixtures/child.js';
import { recordClaimWorktrees } from '../../../../packages/activity/index.js';
import { listAgents } from '../../../../packages/store/index.js';
import { listItems } from '../../../../packages/store/index.js';
import { withSeatPresence } from '../../../../packages/store/index.js';
import { withLocalSeatPresence } from '../../../../packages/store/index.js';
import { beatSeatFile } from '../../../../packages/store/light.js';
import { heartbeatCommand } from '../../src/io/presence.js';
import { stopSeatKeepalive } from '../../src/io/presence.js';
import { claimHeartbeatOverlaps } from '../../src/io/presence.js';

/** Two claims whose worktrees both edit shared.js, and the first seat's heartbeat context. */
function twoClaims(t) {
  const repo = cellRepo(t, { real: true });
  repo.put('shared.js', 'old\n');
  const base = repo.commitAll();
  const scratch = privateFixtureFiles('pullboard-presence-');
  const folders = ['first', 'second'].map(name => join(scratch.root, name));
  for (const folder of folders) {
    runFixtureGit(['-C', repo.root, 'worktree', 'add', '-q', '--detach', folder, base]);
    writeFileSync(join(folder, 'shared.js'), `${folder}\n`);
  }
  const board = cellBoard(t, repo.boardFile, undefined, { real: true });
  const seats = folders.map(path => cellSeat(board, { lane: 'web', path }));
  const items = seats.map((seat, index) => {
    const item = cellItem(board, { lane: 'web', title: `Edit shared ${index}` });
    cellClaim(board, item.item_id, seat, { root: repo.root });
    return item.item_id;
  });
  recordClaimWorktrees(board, listItems(board), listAgents(board));
  // A second connection, so the item list the setup read is not remembered for the heartbeat.
  const reader = cellBoard(t, repo.boardFile, undefined, { real: true });
  const ctx = { info: { root: folders[0] }, file: repo.boardFile, clock: reader.clock };
  return { board: reader, ctx, seats, items };
}

/** Run one heartbeat and return what it printed and every statement it prepared on a board connection. */
function beat(board, ctx, options) {
  const lines = [], prepared = [];
  const prepare = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function recording(sql) { prepared.push(String(sql)); return prepare.call(this, sql); };
  try { heartbeatCommand({ err: line => lines.push(line) }, { ctx, board, ...options }); }
  finally { DatabaseSync.prototype.prepare = prepare; stopSeatKeepalive(); }
  return { lines, prepared };
}

test('cli.io-presence.overlaps-off-no-item-query: clause 1: a registered seat\'s heartbeat with overlaps off sends no item-list query to the board [C7,#5329]', t => {
  const { board, ctx } = twoClaims(t);
  const { prepared, lines } = beat(board, ctx, { overlaps: false });
  assert.ok(prepared.some(sql => /FROM agent WHERE agent_path/u.test(sql)), 'the heartbeat looked up its seat');
  assert.deepEqual(prepared.filter(sql => /FROM item\b/u.test(sql)), [], 'no statement lists items');
  assert.deepEqual(lines, []);
});

test('cli.io-presence.overlaps-on-prints-line: clause 2: with overlaps on and two claims recording the same file, the heartbeat prints the overlap line [C7,#5329]', t => {
  const { board, ctx, seats, items } = twoClaims(t);
  const { lines } = beat(board, ctx, { overlaps: true });
  assert.deepEqual(lines, [`#${items[0]} overlaps #${items[1]} (${seats[1].id}) on shared.js`]);
});

test('cli.io-presence.default-loop-claim-no-item-query: clause 1: a claim heartbeat for a default-loop next sends no item-list query, and one for any other io still lists [C7,#5329]', t => {
  assert.equal(claimHeartbeatOverlaps({ defaultLoop: true }), false);
  assert.equal(claimHeartbeatOverlaps({}), true);
  const { board, ctx } = twoClaims(t);
  const quiet = beat(board, ctx, { overlaps: claimHeartbeatOverlaps({ defaultLoop: true }) });
  assert.deepEqual(quiet.prepared.filter(sql => /FROM item\b/u.test(sql)), [], 'no statement lists items');
  assert.deepEqual(quiet.lines, []);
  const loud = twoClaims(t);
  const listed = beat(loud.board, loud.ctx, { overlaps: claimHeartbeatOverlaps({}) });
  assert.ok(listed.prepared.some(sql => /FROM item\b/u.test(sql)), 'a non-default next still lists items');
});

/**
 * Leave a hot rollback journal on the sidecar at `file`, as a writer killed mid-transaction does: a writer on a copy of
 * the sidecar spills a large uncommitted insert to disk, and the copy's pages and journal are put back at `file` while
 * that transaction is still open, so neither its commit nor its rollback ever reaches them. No child process is
 * launched; the files are exactly what a SIGKILLed writer leaves [P7,#41].
 */
function leaveHotJournal(file) {
  const work = `${file}.writer`;
  copyFileSync(file, work);
  const writer = new DatabaseSync(work);
  try {
    writer.exec('PRAGMA cache_size=1; BEGIN');
    const insert = writer.prepare('INSERT INTO heartbeat(seat,at) VALUES (?,?)');
    for (let i = 0; i < 20000; i++) insert.run(`killed-writer-${i}`, 'x'.repeat(200));
    assert.ok(existsSync(`${work}-journal`), 'the writer spilled its open transaction to a rollback journal');
    copyFileSync(work, file);
    copyFileSync(`${work}-journal`, `${file}-journal`);
  } finally {
    writer.close();
    rmSync(work, { force: true });
    rmSync(`${work}-journal`, { force: true });
  }
  assert.ok(existsSync(`${file}-journal`), 'the dead writer\'s rollback journal is on the sidecar');
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    assert.throws(() => reader.prepare('SELECT count(*) FROM heartbeat').get(), error => (error.errcode & 0xff) === 8,
      'a read-only open cannot roll the journal back');
  } finally { reader.close(); }
}

/** A seat whose heartbeat is on the sidecar, then a hot journal left there, and a fresh connection to read it through. */
function hotSidecar(t) {
  const { ctx, seats } = twoClaims(t);
  assert.deepEqual(beat(cellBoard(t, ctx.file, ctx.clock, { real: true }), ctx, { overlaps: false }).lines, []);
  const sidecar = `${ctx.file}.presence.sqlite`;
  assert.ok(existsSync(sidecar), 'the first heartbeat wrote the sidecar');
  leaveHotJournal(sidecar);
  return { ctx, seat: seats[0].id, sidecar, board: cellBoard(t, ctx.file, ctx.clock, { real: true }) };
}

/** Collect the PRESENCE_BUSY warnings `run` emits. */
function presenceWarnings(run) {
  const warnings = [];
  const emit = process.emitWarning;
  process.emitWarning = (message, options) => { if (options?.code === 'PRESENCE_BUSY') warnings.push(String(message)); else emit.call(process, message, options); };
  try { return { result: run(), warnings }; } finally { process.emitWarning = emit; }
}

test('cli.io-presence.hot-journal-read-recovers: clause 1: recovers a hot rollback journal on the presence sidecar: a presence read rolls the journal back and sees the seat live [P7,#41]', t => {
  const { board, seat, sidecar } = hotSidecar(t);
  const { result: [row], warnings } = presenceWarnings(() => withSeatPresence(board, [{ agent_id: seat }]));
  assert.equal(row.presence, 'live', 'the committed heartbeat survives the rollback');
  assert.deepEqual(warnings, [], 'a recovered sidecar is no busy fallback');
  assert.equal(existsSync(`${sidecar}-journal`), false, 'one read-write open rolled the journal back');
  const reader = new DatabaseSync(sidecar, { readOnly: true });
  try {
    assert.equal(reader.prepare("SELECT count(*) AS n FROM heartbeat WHERE seat LIKE 'killed-writer-%'").get().n, 0, 'the half-written rows are gone');
  } finally { reader.close(); }
});

test('cli.io-presence.hot-journal-heartbeat-recovers: clause 1: recovers a hot rollback journal on the presence sidecar: every command\'s own beat and the heartbeat command succeed [P7,#41]', t => {
  const first = hotSidecar(t);
  // The beat every CLI command runs first opens the board read-only and the sidecar through persistedObservation.
  beatSeatFile(first.ctx.file, first.seat, first.ctx.clock);
  assert.equal(existsSync(`${first.sidecar}-journal`), false, 'the command\'s beat rolled the journal back');
  const second = hotSidecar(t);
  const { lines } = beat(second.board, second.ctx, { overlaps: false });
  assert.deepEqual(lines, [], 'the heartbeat command reports no unavailable presence');
  assert.equal(existsSync(`${second.sidecar}-journal`), false, 'the heartbeat rolled the journal back');
  assert.equal(withSeatPresence(second.board, [{ agent_id: second.seat }])[0].presence, 'live');
});

test('cli.io-presence.hot-journal-unrecoverable-keeps-rows: clause 2: a hot journal that cannot be rolled back keeps the last known observations, and the heartbeat still succeeds [P7,#41]', t => {
  if (process.getuid?.() === 0) return t.skip('root writes a read-only file, so the sidecar would recover');
  const { ctx, seats } = twoClaims(t);
  const board = cellBoard(t, ctx.file, ctx.clock, { real: true });
  beat(board, ctx, { overlaps: false });
  assert.equal(withSeatPresence(board, [{ agent_id: seats[0].id }])[0].presence, 'live', 'the rows the board last read');
  const sidecar = `${ctx.file}.presence.sqlite`;
  leaveHotJournal(sidecar);
  chmodSync(sidecar, 0o444);
  // The fixture may already have removed its repo when this runs.
  t.after(() => { try { chmodSync(sidecar, 0o644); } catch { /* gone with the fixture */ } });
  // Every command beats before any presence read, so the heartbeat meets the unrecoverable sidecar with no .busy marker.
  assert.equal(existsSync(`${sidecar}.busy`), false, 'no busy marker exists before the first beat');
  const fresh = cellBoard(t, ctx.file, ctx.clock, { real: true });
  assert.doesNotThrow(() => beatSeatFile(ctx.file, seats[0].id, ctx.clock), 'the command\'s beat does not fail');
  assert.deepEqual(beat(fresh, ctx, { overlaps: false }).lines, [], 'the heartbeat command does not fail');
  assert.ok(existsSync(`${sidecar}-journal`), 'the journal is kept after the beats');
  const { result: [row], warnings } = presenceWarnings(() => withLocalSeatPresence(board, [{ agent_id: seats[0].id }]));
  assert.equal(row.presence, 'live', 'the last known observation stands');
  assert.equal(warnings.length, 1, 'one PRESENCE_BUSY warning (local class) says the rows were not refreshed');
  assert.ok(existsSync(`${sidecar}-journal`), 'the journal is never deleted');
});

test('cli.io-presence.busy-keeps-rows: clause 3: busy sidecar keeps last known observations with one PRESENCE_BUSY warning [P7,#41]', t => {
  const { ctx, seats } = twoClaims(t);
  const board = cellBoard(t, ctx.file, ctx.clock, { real: true });
  beat(board, ctx, { overlaps: false });
  const sidecar = `${ctx.file}.presence.sqlite`;
  assert.equal(withSeatPresence(board, [{ agent_id: seats[0].id }])[0].presence, 'live');
  const lock = new DatabaseSync(sidecar);
  lock.exec('BEGIN EXCLUSIVE');
  try {
    const { result, warnings } = presenceWarnings(() => [0, 1].map(() => withLocalSeatPresence(board, [{ agent_id: seats[0].id }])[0]));
    assert.deepEqual(result.map(row => row.presence), ['live', 'live'], 'both reads keep the last known observation');
    assert.equal(warnings.length, 1, 'one warning per class per process, not one per read');
  } finally { lock.exec('ROLLBACK'); lock.close(); }
});
