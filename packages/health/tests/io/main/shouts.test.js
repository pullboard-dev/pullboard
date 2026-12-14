/** An unanswered seat shout to the coordinator that asks a decision, past health.stuck, is one Stuck finding in the health report; a shout that asks none never is [C7,#13124]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixtureBoard } from '../../../../board/tests/fixtures/board.js';
import { healthReport } from '../../../index.js';
import { healthLines } from '../../../index.js';

const HOUR = 3_600_000;

/** A board with the shouts given as [from, to, text, hoursAgo, answers, item, decision], and the health report read at the board's clock; a shout asks a decision unless `decision` is 0. */
function report(t, shouts) {
  const board = fixtureBoard(t);
  const now = board.clock.now();
  const insert = board.db.prepare('INSERT INTO shout (shout_from, shout_to, shout_text, shout_at, shout_answers, shout_evidence_item, shout_decision) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const [from, to, text, hours, answers = null, item = null, decision = 1] of shouts) insert.run(from, to, text, new Date(now.getTime() - hours * HOUR).toISOString(), answers, item, decision);
  return healthReport({ db: board.db, root: process.cwd(), config: {}, now, dispatchHealth: () => ({ findings: [] }) });
}

test('health.io-main-shouts.unanswered-stuck: clause 1: one SHOUT_UNANSWERED finding for an unanswered decision names the shout id, the sender, the item and the age [C7]', t => {
  const { stuck } = report(t, [['core-1', 'coordinator', 'blocked on the schema', 3, null, 77]]);
  const found = stuck.filter(row => row.cause === 'SHOUT_UNANSWERED');
  assert.equal(found.length, 1);
  assert.equal(found[0].detail.shout, 1);
  assert.equal(found[0].detail.from, 'core-1');
  assert.equal(found[0].detail.item, 77);
  assert.equal(found[0].ageMinutes, 180);
});

test('health.io-main-shouts.answered-or-young-none: clause 2: an answered shout, a young one and one from the coordinator give no finding [C7]', t => {
  const { stuck } = report(t, [
    ['core-1', 'coordinator', 'answered blocker', 5],
    ['coordinator', 'core-1', 'the answer', 4, 1],
    ['core-2', 'coordinator', 'a young blocker', 0.2],
    ['coordinator', 'core-3', 'coordinator to a seat', 6],
  ]);
  assert.deepEqual(stuck.filter(row => row.cause === 'SHOUT_UNANSWERED'), []);
});

test('health.io-main-shouts.health-lines: clause 3: healthLines prints the SHOUT_UNANSWERED finding the report holds [C7]', t => {
  const lines = healthLines(report(t, [['core-1', 'coordinator', 'blocked on the schema', 3, null, 77]]));
  assert.ok(lines.some(line => line.includes('shout #1 from core-1 about #77') && line.includes('unanswered shout to the coordinator')), lines.join('\n'));
});

/** A Stuck health notice for one finding, as the sentinel shouts it. */
const stuckNotice = { key: 'STUCK_BUILD:7', cause: 'STUCK_BUILD', item: 7, subject: '#7', title: 'sits', since: '2026-11-18T00:00:00.000Z', why: 'no commit', next: 'ask the builder', owner: 'core-1' };
const stuckText = 'Stuck: #7 sits [STUCK_BUILD], since 2026-11-18T00:00:00.000Z. no commit. Owner: core-1. Next: ask the builder.';

/** The SHOUT_UNANSWERED findings for sentinel shouts given as texts (or [text, decision] pairs), three hours old, after a health scan that recorded `active`. */
function sentinelShouts(t, texts, active) {
  const board = fixtureBoard(t);
  const now = board.clock.now();
  board.db.prepare("INSERT INTO event (event_at, event_by, event_kind, item_id, event_detail) VALUES (?, 'coordinator', 'health-scan', NULL, ?)")
    .run(new Date(now.getTime() - HOUR).toISOString(), JSON.stringify({ active }));
  const insert = board.db.prepare("INSERT INTO shout (shout_from, shout_to, shout_text, shout_at, shout_decision) VALUES ('sentinel', 'coordinator', ?, ?, ?)");
  for (const entry of texts) {
    const [text, decision] = Array.isArray(entry) ? entry : [entry, 0];
    insert.run(text, new Date(now.getTime() - 3 * HOUR).toISOString(), decision);
  }
  return healthReport({ db: board.db, root: process.cwd(), config: {}, now, dispatchHealth: () => ({ findings: [] }) }).stuck
    .filter(row => row.cause === 'SHOUT_UNANSWERED').map(row => row.detail.shout);
}

test('health.io-main-shouts.resolved-notice-needs-no-answer: clause 1: a Resolved health notice is not reported as SHOUT_UNANSWERED; a sentinel shout that asks a decision still is [A6,H16,#45,#13124]', t => {
  const resolved = stuckText.replace(/^Stuck/u, 'Resolved');
  assert.deepEqual(sentinelShouts(t, [resolved, '#7 held after two releases: no progress', ['#7 held after two releases: release or keep it?', 1]], []), [3]);
});

test('health.io-main-shouts.stuck-notice-closes-with-its-finding: clause 2: a Stuck health notice asks no decision, so it is not SHOUT_UNANSWERED while its finding is active or once it resolves [A6,H16,#45,#13124]', t => {
  assert.deepEqual(sentinelShouts(t, [stuckText], [stuckNotice]), [], 'not while the finding is active');
  assert.deepEqual(sentinelShouts(t, [stuckText], []), [], 'not once the finding resolved');
});

test('health.io-main-shouts.no-decision-never-unanswered: clause 1: a shout that asks no decision (a notice, a digest, a sentinel Stuck or Resolved) raises no SHOUT_UNANSWERED finding however old it is [C7,#13124]', t => {
  const old = 24 * 365;
  const { stuck } = report(t, [
    ['sentinel', 'coordinator', stuckText, old, null, 7, 0],
    ['sentinel', 'coordinator', stuckText.replace(/^Stuck/u, 'Resolved'), old, null, 7, 0],
    ['sentinel', 'coordinator', 'Digest: 4 routine findings since the last digest', old, null, null, 0],
    ['core-1', 'coordinator', 'notice: core-1 took over core-2', old, null, null, 0],
    ['core-2', 'coordinator', 'fyi: #77 is waiting on its gate', old, null, 77, 0],
  ]);
  assert.deepEqual(stuck.filter(row => row.cause === 'SHOUT_UNANSWERED'), [], 'a year-old shout that asks no decision is never unanswered');
});

test('health.io-main-shouts.decision-still-unanswered: clause 2: a shout that asks a decision still raises SHOUT_UNANSWERED after the limit [C7,#13124]', t => {
  const { stuck } = report(t, [
    ['core-1', 'coordinator', 'should #77 keep its old schema?', 3, null, 77, 1],
    ['core-2', 'coordinator', 'a young question', 0.2, null, null, 1],
    ['core-3', 'coordinator', 'a notice past the limit', 3, null, null, 0],
  ]);
  const found = stuck.filter(row => row.cause === 'SHOUT_UNANSWERED');
  assert.deepEqual(found.map(row => row.detail.shout), [1], 'only the decision past the limit is reported');
  assert.equal(found[0].detail.from, 'core-1');
  assert.match(found[0].next, /pullboard answer/u, 'its next step is the answer command that can settle it');
});
