/** A reject followed by another move is skipped by the return scan, never refused; a lone reject is still returned (#47) [C7]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rejectedWorkReturns } from '../../index.js';

const REJECTED_AT = '2026-12-01T10:00:00.000Z';
const NOW = Date.parse('2026-12-01T10:20:00.000Z');
const ITEM = { item_id: 5, item_status: 'open', item_hold_reason: null, item_built_by: 9, item_commit: 'c'.repeat(40) };

/** A board stub answering only the four reads the scan makes; `last` is the item's newest move. */
function boardWith(last) {
  const answer = (sql, value) => {
    if (sql.includes("event_kind='reject_returned'")) return [];
    if (sql.includes('FROM item WHERE')) return ITEM;
    if (sql.includes('FROM event WHERE item_id=?')) return value === 5 ? last : undefined;
    if (sql.includes('FROM verdict')) return { verdict_note: 'redo it' };
    throw new Error(`unexpected read: ${sql}`);
  };
  return {
    db: { prepare: (sql) => ({ get: (value) => answer(sql, value), all: () => answer(sql) }) },
    clock: { now: () => new Date(NOW) },
  };
}

const finding = { cause: 'REWORK_UNCLAIMED', item: 5, since: REJECTED_AT,
  detail: { move: 'reject', rejection: 40, builder: 9, commit: ITEM.item_commit, presence: 'gone', heartbeatAt: null, observedAt: '2026-12-01T10:15:00.000Z' } };
const ports = { withSeatPresence: () => [], withDerivedFamily: (_board, seat) => seat };

test('state.logic-returns.reject-then-move-not-returned: clause 1: an item whose last move is not its reject is skipped, not returned and not refused [C7]', () => {
  const escalated = { event_id: 41, event_kind: 'escalate', event_at: '2026-12-01T10:05:00.000Z' };
  assert.deepEqual(rejectedWorkReturns(boardWith(escalated), [finding], ports), []);
});

test('state.logic-returns.reject-alone-still-returned: clause 1: a reject that is still the last move is returned as before [C7]', () => {
  const rejected = { event_id: 40, event_kind: 'reject', event_at: REJECTED_AT };
  const [row, ...rest] = rejectedWorkReturns(boardWith(rejected), [finding], ports);
  assert.equal(rest.length, 0);
  assert.deepEqual({ item: row.item, rejection: row.rejection, builder: row.builder, reason: row.reason, note: row.note },
    { item: 5, rejection: 40, builder: 9, reason: 'timeout', note: 'redo it' });
});
