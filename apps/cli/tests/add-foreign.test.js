/** add and edit refuse a prerequisite on a repository with no live link, naming the removal [XB1,#11040]. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after } from 'node:test';
import { test } from 'node:test';
import { closeBoard } from '../../../packages/store/index.js';
import { listItems } from '../../../packages/store/index.js';
import { boardFilePath } from '../../../packages/store/index.js';
import { openBoardForRead } from '../../../packages/store/index.js';
import { createE2eHelpers } from './fixtures/e2e.js';

const helpers = createE2eHelpers();
after(helpers.cleanup);

const small = ['--specs', 'G1', '--json'];

/** The ids of every item on the box's board, read straight from its file. */
function filed(box) {
  const board = openBoardForRead(boardFilePath(join(box.repo, '.git')));
  try { return listItems(board).map(item => item.item_id); } finally { closeBoard(board); }
}

test('cli.add-foreign.add-refuses-an-unlinked-repo: clause 1: pullboard add --after host#12 with no live link to host refuses FOREIGN_UNLINKED, and files nothing [XB1,#11040]', async () => {
  const box = helpers.project('true', helpers.sandbox());
  const refused = await box.inProcess(box.repo, 'add', 'web', 'Waits on host', ...small, '--after', 'host#12');
  assert.notEqual(refused.code, 0);
  assert.match(`${refused.err}${refused.out}`, /FOREIGN_UNLINKED/u);
  assert.match(`${refused.err}${refused.out}`, /removed with the relay/u);
  assert.deepEqual(filed(box), []);
});

test('cli.add-foreign.edit-refuses-an-unlinked-repo: clause 3: pullboard edit --after with no live link to host refuses FOREIGN_UNLINKED and leaves the item as filed [XB1,#11040]', async () => {
  const box = helpers.project('true', helpers.sandbox());
  const added = await box.inProcess(box.repo, 'add', 'web', 'Plain item', ...small);
  assert.equal(added.code, 0, added.err + added.out);
  const id = JSON.parse(added.out).item.item_id;
  const refused = await box.inProcess(box.repo, 'edit', String(id), '--after', 'host#12');
  assert.notEqual(refused.code, 0);
  assert.match(`${refused.err}${refused.out}`, /FOREIGN_UNLINKED/u);
  const shown = await box.inProcess(box.repo, 'show', String(id), '--json');
  assert.doesNotMatch(shown.out, /host#12/u);
});
