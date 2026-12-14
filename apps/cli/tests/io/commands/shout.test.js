/** pullboard shout --decision --holds names the items a decision holds for the person, and pullboard answer lifts them (GitHub #44) [B21,B27,C7]. */
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { test } from 'node:test';
import { createE2eHelpers } from '../../fixtures/e2e.js';
import { withBoard } from '../../fixtures/scenarios/team.js';
import { fileFixtureItem } from '../../../../../packages/gate/tests/fixtures/testkit.js';

const e2e = createE2eHelpers();
after(e2e.cleanup);

/** Each listed item's hold reason, read from the fixture board. */
function holdReasons(root, ids) {
  return withBoard(root, board => ids.map(id => board.db.prepare('SELECT item_hold_reason FROM item WHERE item_id = ?').get(id).item_hold_reason));
}

test('cli.shout.decision-holds-items-until-answer: clause 1: pullboard shout --decision --holds holds the named items for the person, and pullboard answer lifts them [B21,B27,C7]', async () => {
  const box = e2e.project();
  const { item_id: first } = await fileFixtureItem(box, box.repo, { lane: 'web', title: 'First held page', criterion: 'the first page exists', check: 'test -f web/first.js', wait: true, run: box.runLocal });
  const { item_id: second } = await fileFixtureItem(box, box.repo, { lane: 'web', title: 'Second held page', criterion: 'the second page exists', check: 'test -f web/second.js', wait: true, run: box.runLocal });
  const refused = await box.runLocal(box.repo, 'shout', 'person', 'Should the first page wait?', '--holds', String(first));
  assert.notEqual(refused.code, 0, '--holds needs --decision');
  assert.match(refused.err + refused.out, /USAGE/u);
  assert.deepEqual(holdReasons(box.repo, [first, second]), [null, null], 'a refused shout holds nothing');
  const asked = await box.runLocal(box.repo, 'shout', 'person', 'Should both pages wait for the new layout?', '--decision', '--holds', `${first},${second}`, '--json');
  assert.equal(asked.code, 0, `${asked.err}\n${asked.out}`);
  const result = JSON.parse(asked.out.slice(asked.out.indexOf('{')));
  assert.deepEqual(result.holds, [first, second]);
  for (const reason of holdReasons(box.repo, [first, second])) assert.match(reason, new RegExp(`decision #${result.id}$`, 'u'));
  const listed = await box.runLocal(box.repo, 'hold', '--list', '--owner', 'person');
  assert.equal(listed.code, 0, `${listed.err}\n${listed.out}`);
  for (const id of [first, second]) assert.match(listed.out, new RegExp(`^#${id} `, 'mu'), `#${id} is held for the person`);
  const answered = await box.runLocal(box.repo, 'answer', String(result.id), 'Yes, wait for it', '--as', 'person');
  assert.equal(answered.code, 0, `${answered.err}\n${answered.out}`);
  assert.deepEqual(holdReasons(box.repo, [first, second]), [null, null], 'the answer lifts both holds');
});
