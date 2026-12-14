/** A claim freezes the board's pace into the item once, so an item keeps the pace it was admitted under [V2]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CELL_CONFIG } from '../../../store/tests/fixtures/cell.js';
import { cellBoard } from '../../../board/tests/fixtures/cell-board.js';
import { cellClaim } from '../../../store/tests/fixtures/cell.js';
import { cellItem } from '../../../store/tests/fixtures/cell.js';
import { cellRepo } from '../../../store/tests/fixtures/cell.js';
import { cellSeat } from '../../../store/tests/fixtures/cell.js';
import { getItem } from '../../../store/index.js';
import { refreeze } from '../../../store/index.js';
import { release } from '../../../store/index.js';
import { COORDINATOR } from '../../../config/index.js';
import { loadConfig } from '../../../config/index.js';
import { criterionFreezer } from '../../index.js';
import { itemPace } from '../../index.js';

const BAR = 'The page renders [test]';

/** A real repo whose committed settings carry `pace`, a board, and one claimed web item. */
function claimed(t, pace) {
  const repo = cellRepo(t, { real: true, config: { ...CELL_CONFIG, ...(pace ? { pace } : {}) } });
  const board = cellBoard(t, repo.boardFile, undefined, { real: true });
  const seat = cellSeat(board, { lane: 'web', path: `${repo.root}/a` });
  const item = cellItem(board, { lane: 'web', title: 'Build the page', criterion: BAR, specIds: ['G1'] });
  cellClaim(board, item.item_id, seat, { root: repo.root });
  return { repo, board, item: getItem(board, item.item_id) };
}

/** Freeze the stored item again the way a later move does: a recompute, or a refreeze when `refreeze` is set. */
function refrozen({ repo, board, item }, refreeze = false) {
  return criterionFreezer({ root: repo.root, isMain: true, config: loadConfig(repo.root) }, { board, captureVerifyPolicy: refreeze })(item);
}

test('moves.pace.freeze-sprint-recorded: clause 1: a first claim under pace sprint records pace sprint in the item\'s frozen policy [V2]', t => {
  const fx = claimed(t, 'sprint');
  assert.equal(JSON.parse(fx.item.item_frozen).pace, 'sprint');
  assert.equal(itemPace(fx.item), 'sprint');
});

test('moves.pace.freeze-survives-switch: clause 2: switching the pace setting after the claim leaves the item\'s frozen pace unchanged [V2]', t => {
  const fx = claimed(t, 'sprint');
  fx.repo.put('pullboard.json', JSON.stringify({ ...CELL_CONFIG, pace: 'steady' }, null, 2) + '\n');
  fx.repo.commitAll();
  assert.equal(loadConfig(fx.repo.root).pace, 'steady', 'the board setting has moved');
  const again = refrozen(fx);
  assert.equal(JSON.parse(again.text).pace, 'sprint');
  assert.equal(again.digest, fx.item.item_frozen_digest, 'the recomputed bar keeps its digest');
  assert.equal(JSON.parse(refrozen(fx, true).text).pace, 'sprint', 'a refreeze keeps the admitted pace too');
  assert.equal(itemPace({ item_frozen: again.text }), 'sprint');
});

test('moves.pace.legacy-reads-steady: clause 3: an item frozen before this change reads its pace as steady [V2]', t => {
  const fx = claimed(t, null);
  const frozen = JSON.parse(fx.item.item_frozen);
  assert.equal(Object.hasOwn(frozen, 'pace'), false, 'a steady freeze writes the same bar text as before paces');
  assert.equal(itemPace(fx.item), 'steady');
  const before = JSON.stringify({ ...frozen, pace: undefined });
  assert.equal(itemPace({ item_frozen: before }), 'steady');
  assert.equal(itemPace({ item_frozen: null }), 'steady');
  assert.equal(itemPace({ item_frozen: JSON.stringify({ policy: { verify: { familyRelaxAt: 2 } } }) }), 'steady', 'a legacy pinned policy carries no pace');
  fx.repo.put('pullboard.json', JSON.stringify({ ...CELL_CONFIG, pace: 'sprint' }, null, 2) + '\n');
  fx.repo.commitAll();
  assert.equal(JSON.parse(refrozen(fx).text).pace, undefined, 'turning sprint on later never reaches an item already frozen');
});

test('moves.pace.first-claim-after-refreeze: clause 1: a first claim after a pre-claim refreeze that recorded no pace records the board\'s current pace [V2,#38]', t => {
  const repo = cellRepo(t, { real: true, config: CELL_CONFIG });
  const board = cellBoard(t, repo.boardFile, undefined, { real: true });
  const seat = cellSeat(board, { lane: 'web', path: `${repo.root}/a` });
  const item = cellItem(board, { lane: 'web', title: 'Build the page', criterion: BAR, specIds: ['G1'] });
  // Before any claim and before the board sets a pace: the coordinator refreezes, and the bar records no pace.
  refreeze(board, item.item_id, { agentId: COORDINATOR, freeze: criterionFreezer({ root: repo.root, isMain: true, config: loadConfig(repo.root) }, { board, captureVerifyPolicy: true }) });
  const early = getItem(board, item.item_id);
  assert.ok(early.item_frozen_digest, 'the item has a bar frozen before its first claim');
  assert.equal(Object.hasOwn(JSON.parse(early.item_frozen), 'pace'), false);
  setPace(repo, 'sprint');
  cellClaim(board, item.item_id, seat, { root: repo.root });
  const held = getItem(board, item.item_id);
  assert.equal(JSON.parse(held.item_frozen).pace, 'sprint', 'the first claim admits the board\'s pace');
  assert.equal(itemPace(held), 'sprint');
  const { pace, ...rest } = JSON.parse(held.item_frozen);
  assert.equal(pace, 'sprint');
  assert.deepEqual(rest, JSON.parse(early.item_frozen), 'only the pace is added; the rest of the bar stays as frozen');
  // After the first claim the pace is frozen: a refreeze keeps it though the setting moves back.
  setPace(repo, 'steady');
  assert.equal(JSON.parse(refrozen({ repo, board, item: held }, true).text).pace, 'sprint', 'a refreeze after the first claim keeps the frozen pace');
});

test('moves.pace.first-claim-steady-kept: clause 2: an item first claimed under steady keeps steady after the setting changes [V2,#38]', t => {
  const fx = claimed(t, null);
  release(fx.board, fx.item.item_id, fx.item.item_owner, 'handing it back', undefined, 'BLOCKED');
  setPace(fx.repo, 'sprint');
  const seat = cellSeat(fx.board, { lane: 'web', path: `${fx.repo.root}/b` });
  cellClaim(fx.board, fx.item.item_id, seat, { root: fx.repo.root });
  const again = getItem(fx.board, fx.item.item_id);
  assert.equal(again.item_owner, seat.id, 'the second seat holds the item');
  assert.equal(itemPace(again), 'steady', 'a later claim never admits a pace again');
  assert.equal(again.item_frozen_digest, fx.item.item_frozen_digest);
});

/** Commit `pace` into the repo's settings. */
function setPace(repo, pace) {
  repo.put('pullboard.json', JSON.stringify({ ...CELL_CONFIG, pace }, null, 2) + '\n');
  repo.commitAll();
}
