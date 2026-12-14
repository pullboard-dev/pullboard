/** Old health-scan events go as each new scan lands or when a grown board is compacted, and the newest scan stays the one every reader sees [C7,#13126,#13127]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as store from '../../../../../store/index.js';
import { cellBoard } from '../../../fixtures/cell-board.js';
import { cellSeat } from '../../../../../store/tests/fixtures/cell.js';
import { cellProject } from '../../../../../store/tests/fixtures/cell.js';

/** A board with a coordinator and one joined seat that records the scans. */
function fixture(t) {
  const board = cellBoard(t, ':memory:');
  cellSeat(board, { lane: 'coordinator', path: '/repo' });
  const seat = cellSeat(board, { lane: 'core', path: '/scanner' });
  return { board, agentId: seat.id };
}

/** One valid finding, different for each scan, so every scan changes the board and writes its own health-scan event. */
function finding(n) {
  return { key: `CLAIM_LAPSED:scan:${n}`, cause: 'CLAIM_LAPSED', item: null, subject: `scan ${n}`, title: 'claim lapsed',
    since: '2026-12-10T12:00:00.000Z', why: `scan ${n} saw it`, next: 'renew the claim' };
}

/** Record one scan holding exactly `findings`, at the board's current revision. */
function scan(board, agentId, findings) {
  const observedRevision = board.db.prepare('SELECT COALESCE(MAX(event_id), 0) AS revision FROM event').get().revision;
  return store.recordHealthFindings(board, { agentId, observedRevision, findings });
}

/** The ids of the board's health-scan events, oldest first. */
function scanIds(board) {
  return board.db.prepare("SELECT event_id FROM event WHERE event_kind = 'health-scan' ORDER BY event_id").all().map(row => row.event_id);
}

test('board.health-prune.keeps-newest-scans: clause 1: after many scans the board keeps only the newest health-scan events, and the newest scan is still what the readers see [C7,#13126]', t => {
  const { board, agentId } = fixture(t);
  const scans = store.HEALTH_SCANS_KEPT * 3;
  const written = [];
  for (let n = 1; n <= scans; n += 1) {
    scan(board, agentId, [finding(n)]);
    written.push(scanIds(board).at(-1));
    assert.ok(scanIds(board).length <= store.HEALTH_SCANS_KEPT, `scan ${n} leaves at most ${store.HEALTH_SCANS_KEPT} health-scan events`);
  }
  assert.equal(new Set(written).size, scans, 'every scan wrote its own health-scan event');
  assert.deepEqual(scanIds(board), written.slice(-store.HEALTH_SCANS_KEPT), 'the kept events are exactly the newest scans');

  const newest = board.db.prepare("SELECT event_detail FROM event WHERE event_kind = 'health-scan' ORDER BY event_id DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(newest.event_detail).active.map(entry => entry.key), [finding(scans).key], 'the newest scan reads back as the last one recorded');
  assert.deepEqual(scan(board, agentId, [finding(scans)]), { added: [], resolved: [] }, 'the next scan diffs against the newest kept scan, so an unchanged board writes nothing');
  assert.deepEqual(scan(board, agentId, []), { added: [], resolved: [finding(scans).key] }, 'clearing the last finding resolves exactly the newest scan\'s finding');
  assert.equal(scanIds(board).length, store.HEALTH_SCANS_KEPT, 'that scan, too, kept only the newest events');
  assert.equal(board.db.prepare("SELECT COUNT(*) AS n FROM event WHERE event_kind = 'health-failure'").get().n, scans, 'the findings\' own episode events are kept');
  assert.throws(() => board.db.exec("DELETE FROM event WHERE event_kind = 'health-failure'"), /APPEND_ONLY/u, 'the append-only guard is back after the prune');
});

test('board.health-prune.compact-clears-grown-board: clause 1: compacting a board that already holds many old health-scan events removes them and reports how many, and a dry run removes none [C7,#13127]', t => {
  const { boardFile } = cellProject(t, { real: true });
  const board = cellBoard(t, boardFile, undefined, { real: true });
  const grown = store.HEALTH_SCANS_KEPT * 4;
  // A board from before scans pruned their predecessors: every scan is still there, each with its whole finding list.
  const insert = board.db.prepare("INSERT INTO event (event_at, event_by, event_kind, item_id, event_detail) VALUES (?, 'coordinator', 'health-scan', NULL, ?)");
  for (let n = 1; n <= grown; n += 1) insert.run(new Date(Date.parse('2026-12-01T00:00:00Z') + n * 60_000).toISOString(), JSON.stringify({ active: [finding(n)], padding: 'x'.repeat(16_000) }));
  const all = scanIds(board);
  assert.equal(all.length, grown);

  const dry = store.compactJobSteps(board.db, { board, dryRun: true });
  assert.equal(dry.healthScans, grown - store.HEALTH_SCANS_KEPT, 'the dry run counts every scan but the newest');
  assert.deepEqual(scanIds(board), all, 'the dry run removes none');

  const report = store.compactJobSteps(board.db, { board });
  assert.equal(report.healthScans, grown - store.HEALTH_SCANS_KEPT, 'the report says how many scans went');
  assert.deepEqual(scanIds(board), all.slice(-store.HEALTH_SCANS_KEPT), 'only the newest scans are left');
  assert.equal(report.vacuumed, true, 'the freed pages are given back');
  assert.ok(report.after < report.before, `the board file shrank: ${report.after} < ${report.before}`);
  const newest = board.db.prepare("SELECT event_detail FROM event WHERE event_kind = 'health-scan' ORDER BY event_id DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(newest.event_detail).active.map(entry => entry.key), [finding(grown).key], 'the newest scan is still what readers see');
  assert.equal(store.compactJobSteps(board.db, { board }).healthScans, 0, 'a second compaction has nothing left to remove');
  assert.throws(() => board.db.exec("DELETE FROM event WHERE event_kind = 'health-scan'"), /APPEND_ONLY/u, 'the append-only guard is back after the compaction');
});
