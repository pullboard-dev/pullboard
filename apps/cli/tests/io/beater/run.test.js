/** A seat that holds only a live review reservation is beaten by the board beater, and dropped when its agent exits or the reservation ends [B3,C7,V15,#43]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { privateFixtureFiles } from '../../../../../packages/gate/tests/fixtures/child.js';
import { runBoardBeater } from '../../../src/io/beater.js';
import { startClaimBeater } from '../../../src/io/beater.js';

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

test('cli.io-beater-run.beats-a-live-review-reservation: clause 1: a seat holding a live review reservation is beaten every tick while its agent runs, through a long check, and dropped once its agent exits or its reservation ends [B3,C7,V15,#43]', async (t) => {
  const root = privateFixtureFiles('beater-review-').root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const seats = ['review-1', 'review-2'];
  const board = fakeBoard(root, seats);
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const reserve = new DatabaseSync(board);
  // Each seat holds no claim, only a reservation on a submitted item, as next --verify leaves it.
  reserve.prepare("UPDATE item SET item_status='submitted', item_owner='builder-1', item_review_by=?, item_review_until=? WHERE item_id=?").run('review-1', until, 100);
  reserve.prepare("UPDATE item SET item_status='submitted', item_owner='builder-1', item_review_by=?, item_review_until=? WHERE item_id=?").run('review-2', until, 101);
  reserve.close();
  const env = { get: () => undefined, all: () => ({}) };
  for (const [index, seat] of seats.entries()) {
    await startClaimBeater(join(root, seat), { seat, board }, { env, session: () => ({ pid: 900 + index, start: null }), launch: () => process.pid, alive: () => true });
  }
  const live = new Set([process.pid, 900, 901]);
  const ticks = [];
  const result = await runBoardBeater({ board, everyMs: 5 }, { pid: process.pid, start: 'self', alive: ({ pid }) => live.has(pid),
    lastEvent: async () => null, lastFileChange: () => null, wip: { claimed: async () => [] },
    wait: async () => {
      ticks.push(1);
      if (ticks.length === 1) assert.deepEqual(beatSeats(board), seats, 'both reviewers are beaten while they hold only a reservation');
      // review-2's agent exits after two ticks; review-1's reservation ends after four (its verdict, or the deadline passing).
      if (ticks.length === 2) live.delete(901);
      if (ticks.length === 4) { const db = new DatabaseSync(board); db.prepare("UPDATE item SET item_review_until=? WHERE item_id=100").run(new Date(Date.now() - 1000).toISOString()); db.close(); }
      if (ticks.length === 3) assert.deepEqual(readdirSync(join(root, 'pullboard', 'beaters')), ['review-1.json'], 'the reviewer whose agent exited was dropped');
    } });
  assert.equal(result.beats, 2 + 2 + 1 + 1, 'both reviewers beat on the first two ticks, the live one on the next two');
  assert.equal(result.ticks, 5, 'the fifth tick found no reservation left');
  assert.deepEqual(readdirSync(join(root, 'pullboard', 'beaters')), [], 'every registration was dropped');
});
