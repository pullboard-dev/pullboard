/** Decision queue, claim retention and person boundary, on a real SQLite board [B7,B21,B26,B27]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as store from '../../../../../../store/index.js';
import { exportBoard } from '../../../../../../store/index.js';
import { importBoard } from '../../../../../../store/index.js';
import { applyEngineMove } from '../../../../../../state/index.js';
import { prepareEngineMove } from '../../../../../../state/index.js';
import { DECISION_QUEUE_ENGINE } from '../../../../../../state/light.js';
import { DECISION_HOLD_ENGINE } from '../../../../../../state/light.js';
import { cellBoard } from '../../../../fixtures/cell-board.js';
import { cellItem } from '../../../../../../store/tests/fixtures/cell.js';
import { cellSeat } from '../../../../../../store/tests/fixtures/cell.js';
import { openCellBoard } from '../../../../fixtures/cell-board.js';
import { closeCellBoard } from '../../../../fixtures/cell-board.js';
import { submitFixture } from '../../../../../../store/tests/fixtures/submit.js';

const LANES = ['coordinator', 'web'];

test('board.answer.decision-asked-item-answered-from-the: a decision asked on an item is answered from the queue and recorded on the item [B7,B21,B26,B27]', (t) => {
  const board = cellBoard(t, ':memory:');
  cellSeat(board, { lane: 'coordinator', path: '/decision-root' });
  const builder = cellSeat(board, { lane: 'web', path: '/decision-root/web-1' }).id;
  const item = cellItem(board, { lane: 'web', title: 'Keep building while a choice is pending', criterion: 'The page renders.', specIds: ['G1'] }).item_id;
  store.claim(board, item, { agentId: builder, lane: 'web', leaseMs: 7_200_000, freeze: () => ({ text: '{"rows":[]}', digest: 'd'.repeat(64) }) });
  const before = store.getItem(board, item);
  const options = ['Keep the local interface', 'Use the shared interface'];
  const question = 'Which interface should this item expose?';
  const ask = store.shout(board, { from: builder, to: 'coordinator', item, text: question, decision: true, options, lanes: LANES });
  const pending = store.getItem(board, item);
  assert.equal(pending.item_status, 'claimed');
  assert.equal(pending.item_owner, before.item_owner);
  assert.equal(pending.item_lease_until, before.item_lease_until, 'asking neither releases nor renews the claim');
  const ordinary = store.shout(board, { from: builder, to: 'all', text: 'Implementation continues while the answer is pending.', lanes: LANES });
  const queue = store.openDecisions(board, 'coordinator');
  const queued = queue.find(row => row.shout_id === ask);
  assert.ok(queued, 'the coordinator has a separate open decision queue');
  assert.deepEqual(queued.options, options);
  assert.equal(queued.item, item);
  assert.equal(queue.some(row => row.shout_id === ordinary), false);
  assert.ok(store.allShouts(board).some(row => row.shout_id === ordinary), 'ordinary shouts remain in the stream');
  const answer = store.answerDecision(board, ask, { agentId: 'coordinator', text: options[1], lanes: LANES });
  assert.equal(store.openDecisions(board, 'coordinator').some(row => row.shout_id === ask), false);
  const answered = store.getItem(board, item);
  assert.ok(store.itemThread(board, item).some(row => row.kind === 'answer' && row.detail.text === options[1]),
    'the durable item thread holds the answer');
  assert.ok(store.inbox(board, builder).some(row => row.shout_id === answer && row.shout_text === options[1]));
  assert.equal(answered.item_status, 'claimed');
  assert.equal(answered.item_owner, before.item_owner);
  assert.equal(answered.item_lease_until, before.item_lease_until);
  assert.throws(() => store.answerDecision(board, ask, { agentId: 'coordinator', text: options[0], lanes: LANES }), { code: 'ALREADY_ANSWERED' });
  const personal = store.shout(board, { from: builder, to: 'coordinator', item, text: 'May the public policy change?', decision: true, options: ['Approve', 'Decline'], lanes: LANES });
  const passed = store.passDecision(board, personal, { agentId: 'coordinator', note: 'Only the person can approve policy.', lanes: LANES });
  assert.ok(store.openDecisions(board, store.PERSON).some(row => row.shout_id === passed), 'the passed decision waits on the person');
  assert.throws(() => store.answerDecision(board, passed, { agentId: 'coordinator', text: 'Approve', lanes: LANES }), { code: 'B26_PERSON_ANSWER' });
  assert.ok(store.openDecisions(board, store.PERSON).some(row => row.shout_id === passed),
    'the coordinator cannot clear a person-only choice');
  store.answerDecision(board, passed, { agentId: 'coordinator', asPerson: true, text: 'Decline', lanes: LANES });
  assert.equal(store.openDecisions(board, store.PERSON).some(row => row.shout_id === passed), false);
  assert.ok(store.inbox(board, builder).some(row => /Person answered/.test(row.shout_text)));
});

test('board.answer.item-decision-options-replay-exactly-and: item decision options replay exactly and never acquire legacy engine authority [B21,H3,H16]', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pullboard-decision-queue-'));
  const source = openCellBoard(join(directory, 'source.sqlite'));
  const replica = openCellBoard(join(directory, 'replica.sqlite'));
  const restored = openCellBoard(join(directory, 'restored.sqlite'));
  t.after(() => {
    for (const board of [source, replica, restored]) closeCellBoard(board);
    rmSync(directory, { recursive: true, force: true });
  });
  store.register(source, { lane: 'coordinator', path: '/decision-root' });
  store.register(source, { lane: 'web', path: '/decision-root/web-1' });
  store.register(source, { lane: 'web', path: '/decision-root/web-2' });
  const id = store.addItem(source, { by: 'coordinator', lane: 'web', title: 'Replica choice' });
  store.claim(source, id, { agentId: 'web-1', lane: 'web', leaseMs: 7_200_000,
    freeze: () => ({ text: '{"rows":[]}', digest: 'd'.repeat(64) }) });
  importBoard(replica, exportBoard(source));
  const message = { from: 'web-1', to: 'coordinator', item: id, text: 'Which shape?', decision: true,
    options: ['Small', 'Shared'], lanes: ['coordinator', 'web'] };
  const move = prepareEngineMove(source, 'shout', [message], { id: 'item-decision', actor: 'web-1' });
  const at = new Date().toISOString();
  assert.throws(() => applyEngineMove(replica, { ...move, engine: DECISION_QUEUE_ENGINE - 1 }, { sequence: 1, at }), /RELAY_MOVE/);
  assert.deepEqual(store.openDecisions(replica), [], 'a legacy engine cannot silently discard the options');
  const answer = applyEngineMove(replica, move, { sequence: 1, at });
  assert.ok(answer);
  assert.deepEqual(store.openDecisions(replica, 'coordinator').map(row => ({ item: row.item, options: row.options })),
    [{ item: id, options: ['Small', 'Shared'] }]);
  importBoard(restored, exportBoard(replica));
  assert.deepEqual(store.openDecisions(restored), store.openDecisions(replica), 'snapshot restores the exact pending choices');
  const before = store.events(replica).length;
  for (const options of [[], ['Only'], ['Same', 'Same'], ['A', ' '], 'not an array']) {
    assert.throws(() => store.shout(replica, { ...message, options }), /BAD_DECISION_OPTIONS/);
  }
  assert.throws(() => store.shout(replica, { ...message, from: 'web-2' }), /NOT_YOUR_ITEM_DECISION/);
  assert.equal(store.events(replica).length, before, 'refused choices append no successful decision');
  const legacy = prepareEngineMove(replica, 'shout', [{ from: 'web-1', to: 'coordinator', text: 'Old question',
    decision: true, lanes: ['coordinator', 'web'] }], { id: 'legacy-decision', actor: 'web-1' });
  applyEngineMove(replica, { ...legacy, engine: 1 }, { sequence: 2, at });
  assert.equal(store.openDecisions(replica).find(row => row.shout_text === 'Old question').options, undefined);
  const opaque = prepareEngineMove(replica, 'shout', [{ from: 'web-2', to: 'coordinator', text: 'Legacy opaque detail',
    decision: true, lanes: ['coordinator', 'web'], detail: { item: id, decisionOptions: ['Injected A', 'Injected B'] } }],
  { id: 'legacy-opaque-detail', actor: 'web-2' });
  applyEngineMove(replica, { ...opaque, engine: 1 }, { sequence: 3, at });
  const legacyOpaque = store.openDecisions(replica).find(row => row.shout_text === 'Legacy opaque detail');
  assert.equal(legacyOpaque.options, undefined, 'old opaque detail must not acquire new option meaning or item authority');
  assert.equal(replica.db.prepare('SELECT meta_value FROM board_meta WHERE meta_key=?').get(`item_decision:${legacyOpaque.shout_id}`),
    undefined, 'legacy engine data creates no new decision index');
  assert.deepEqual(JSON.parse(store.events(replica).at(-1).event_detail).decisionOptions, ['Injected A', 'Injected B'],
    'the legacy opaque event data itself is retained without rewriting history');
});

/** A board with an open item a builder can take and a submitted item a reviewer can take, both in the core lane. */
function heldBoard(t) {
  const board = cellBoard(t, ':memory:');
  cellSeat(board, { lane: 'coordinator', path: '/hold-root' });
  const [builder, reviewer, taker] = [1, 2, 3].map(seat => cellSeat(board, { lane: 'core', path: `/hold-root/core-${seat}` }).id);
  const add = title => cellItem(board, { lane: 'core', title, criterion: 'prove it', specIds: ['B27'], check: 'true',
    brief: `Files: src/${title.replace(/\W+/gu, '-')}.js\nTest: proves ${title}` }).item_id;
  const submitted = add('submitted work');
  store.claim(board, submitted, { agentId: builder, lane: 'core', leaseMs: 3_600_000, freeze: () => ({ text: '{}', digest: 'fixture-digest' }) });
  submitFixture(board, submitted, { agentId: builder, commit: 'a'.repeat(40), tree: 'b'.repeat(40) });
  return { board, open: add('open work'), submitted, add, builder: { agentId: taker, lane: 'core' }, reviewer: { agentId: reviewer, lane: 'core', verify: true } };
}

const HOLD_LANES = ['coordinator', 'core'];

test('board.answer.decision-holds-named-items-from-next: a decision that names items holds each of them for the person, so next hands none of them out for build or review [B21,B27,C7]', (t) => {
  const { board, open, submitted, builder, reviewer } = heldBoard(t);
  assert.equal(store.nextFor(board, builder).item?.item_id, open, 'before the decision next offers the open item for build');
  assert.equal(store.nextFor(board, reviewer).item?.item_id, submitted, 'before the decision next offers the submitted item for review');
  const question = { from: 'coordinator', to: store.PERSON, text: 'Should both items wait for the new layout?', decision: true, holds: [open, submitted], lanes: HOLD_LANES };
  const before = store.events(board).length;
  assert.throws(() => store.shout(board, { ...question, from: builder.agentId, to: 'core' }), { code: 'COORDINATOR_ONLY' }, 'only the coordinator holds items');
  assert.throws(() => store.shout(board, { ...question, decision: false }), { code: 'DECISION_HOLDS' }, 'only a decision holds items');
  const engine = board.executionEngineVersion;
  board.executionEngineVersion = DECISION_HOLD_ENGINE - 1;
  assert.throws(() => store.shout(board, question), { code: 'ENGINE_VERSION' }, 'an older engine never holds items for a decision');
  board.executionEngineVersion = engine;
  assert.equal(store.events(board).length, before, 'a refused decision holds nothing');
  const ask = store.shout(board, question);
  for (const id of [open, submitted]) {
    const item = store.getItem(board, id);
    assert.match(item.item_hold_reason, new RegExp(`decision #${ask}$`, 'u'), `#${id} is held for the decision`);
    assert.equal(store.itemHoldOwner(board, id)?.owner, store.PERSON, `#${id} is held for the person`);
  }
  assert.equal(store.getItem(board, submitted).item_status, 'submitted', 'the hold keeps the submission');
  const build = store.nextFor(board, builder);
  assert.equal(build.item, null, `next hands out no held item for build: ${build.reasons.join(' | ')}`);
  const review = store.nextFor(board, reviewer);
  assert.equal(review.item, null, `next hands out no held item for review: ${review.reasons.join(' | ')}`);
  assert.throws(() => store.shout(board, { ...question, text: 'A second question on the same items?' }), { code: 'DECISION_HOLDS' },
    'an item already held keeps that hold');
});

test('board.answer.answer-lifts-only-its-decision-holds: answering that decision lifts the holds it placed and no other hold [B21,B27,C7]', (t) => {
  const { board, open, submitted, add, builder, reviewer } = heldBoard(t);
  const byHand = add('held by hand');
  store.holdItem(board, byHand, { agentId: 'coordinator', reason: 'held by hand' });
  const other = add('held by another decision');
  const replaced = add('hold replaced by hand');
  const ask = (holds, text) => store.shout(board, { from: 'coordinator', to: store.PERSON, text, decision: true, holds, lanes: HOLD_LANES });
  const first = ask([open, submitted, replaced], 'Should these items wait for the new layout?');
  const second = ask([other], 'Should this item wait for the review policy?');
  const firstReason = store.getItem(board, replaced).item_hold_reason;
  store.releaseItemHold(board, replaced, { agentId: 'coordinator' });
  store.holdItem(board, replaced, { agentId: 'coordinator', reason: firstReason });
  store.answerDecision(board, first, { agentId: 'coordinator', asPerson: true, text: 'Yes, wait for it', lanes: HOLD_LANES });
  for (const id of [open, submitted]) assert.equal(store.getItem(board, id).item_hold_reason, null, `the answer lifts the hold on #${id}`);
  assert.equal(store.getItem(board, submitted).item_status, 'submitted', 'lifting the hold keeps the submission');
  assert.equal(store.getItem(board, byHand).item_hold_reason, 'held by hand', 'a hold placed by hand stays');
  assert.match(store.getItem(board, other).item_hold_reason, new RegExp(`decision #${second}$`, 'u'), 'another decision keeps its hold');
  assert.equal(store.getItem(board, replaced).item_hold_reason, firstReason, 'a hold placed by hand since the decision stays, even with the same reason text');
  assert.equal(store.nextFor(board, builder).item?.item_id, open, 'next offers the lifted open item for build again');
  assert.equal(store.nextFor(board, reviewer).item?.item_id, submitted, 'next offers the lifted submitted item for review again');
  store.answerDecision(board, second, { agentId: 'coordinator', asPerson: true, text: 'No, go ahead', lanes: HOLD_LANES });
  assert.equal(store.getItem(board, other).item_hold_reason, null, 'the second answer lifts its own hold');
  assert.equal(store.getItem(board, byHand).item_hold_reason, 'held by hand', 'and still no other');
});
