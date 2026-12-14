/** Submit run in the seat folder while the item is built in its item folder is refused, naming the item folder (#63) [B5,C7]. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { test } from 'node:test';
import { refuseSeatFolderSubmit } from '../../../src/io/submit/seat-folder.js';
import { fileFixtureItem } from '../../../../../packages/gate/tests/fixtures/testkit.js';
import { createE2eHelpers } from '../../fixtures/e2e.js';

const helpers = createE2eHelpers();
after(helpers.cleanup);

/** A seat with item #<id> claimed and, when asked, an item folder beside it holding one commit the seat lacks. */
async function seatWithFolder(box, { folder = true } = {}) {
  const item = await fileFixtureItem(box, box.repo, { lane: 'web', title: 'Seat folder fixture', run: box.runIn });
  const id = item.item_id;
  assert.ok(id > 0);
  const claimed = await box.runIn(box.web, 'claim', String(id));
  assert.equal(claimed.code, 0, claimed.err);
  const path = `${box.web}-item-${id}`;
  if (folder) {
    // claim may already open the item folder or its branch; make the folder only when it opened neither.
    if (!existsSync(path)) box.git(box.web, 'worktree', 'add', '-q', path, ...(box.tryGit(box.web, 'rev-parse', '--verify', '--quiet', `refs/heads/web/item-${id}`).status === 0 ? [`web/item-${id}`] : ['-b', `web/item-${id}`]));
    mkdirSync(join(path, 'web'), { recursive: true });
    writeFileSync(join(path, 'web', 'page.js'), 'export const page = true;\n');
    box.git(path, 'add', '-A');
    box.git(path, 'commit', '-q', '-m', `feat(web): page [G1]`);
  }
  return { id, path };
}

test('cli.io-submit-seat-folder.refused-in-seat: [B5,C7] submit run in the seat folder while the item folder holds other work is refused NOT_YOURS, its next line naming the item folder', { timeout: 240_000 }, async () => {
  const box = helpers.project('true');
  const { id, path } = await seatWithFolder(box);
  const seatHead = box.git(box.web, 'rev-parse', 'HEAD');
  assert.notEqual(box.git(path, 'rev-parse', 'HEAD'), seatHead, 'the item folder holds work the seat lacks');
  const result = await box.runIn(box.web, 'submit', String(id), '--json');
  assert.notEqual(result.code, 0, 'the seat HEAD is never offered to the gate');
  const error = JSON.parse(result.out).error;
  assert.equal(error.code, 'NOT_YOURS');
  assert.match(error.message, /seat folder/u);
  assert.ok(error.message.includes(path), error.message);
  assert.ok(JSON.stringify(error).includes(`pullboard submit ${id}`), JSON.stringify(error));
  assert.ok(JSON.stringify(error).includes(path), 'the next step names the item folder');
  assert.equal(box.git(box.web, 'rev-parse', 'HEAD'), seatHead, 'the seat checkout is untouched');
  const shown = JSON.parse((await box.runIn(box.repo, 'show', String(id), '--json')).out);
  assert.equal(shown.item?.item_status ?? shown.item_status ?? shown.status, 'claimed', 'the item stays claimed, nothing was submitted');
});

test('cli.io-submit-seat-folder.helper-cases: [B5,C7] the seat-folder refusal applies only in the seat checkout, with an item folder holding commits the seat lacks', { timeout: 240_000 }, async () => {
  const box = helpers.project('true');
  const { id, path } = await seatWithFolder(box);
  assert.throws(() => refuseSeatFolderSubmit(box.web, box.web, id), (error) => error.code === 'NOT_YOURS' && error.next.includes(path) && error.next.endsWith(`pullboard submit ${id}`));
  assert.doesNotThrow(() => refuseSeatFolderSubmit(path, box.web, id), 'the item folder itself submits');
  assert.doesNotThrow(() => refuseSeatFolderSubmit(box.web, box.web, id + 1), 'an item with no item folder submits from the seat');
  assert.doesNotThrow(() => refuseSeatFolderSubmit(box.repo, box.web, id), 'another checkout is left to the held-elsewhere rule');
  box.git(box.web, 'merge', '-q', '--ff-only', `web/item-${id}`);
  assert.doesNotThrow(() => refuseSeatFolderSubmit(box.web, box.web, id), 'the same head gates the same commit from either folder');
  writeFileSync(join(box.web, 'web', 'seat.js'), 'export const seat = true;\n');
  box.git(box.web, 'add', '-A');
  box.git(box.web, 'commit', '-q', '-m', 'feat(web): built in the seat [G1]');
  assert.doesNotThrow(() => refuseSeatFolderSubmit(box.web, box.web, id), 'a seat that built on top of the item folder head holds all of its work and submits');
});

test('cli.io-submit-seat-folder.trunk-moved-folder-submits: [B5,C7] an item folder cut at a trunk the seat has not merged holds no work, so the seat still submits from its own checkout', { timeout: 240_000 }, async () => {
  const box = helpers.project('true');
  mkdirSync(join(box.repo, 'web'), { recursive: true });
  writeFileSync(join(box.repo, 'web', 'stamp.txt'), 'stamp\n');
  box.git(box.repo, 'add', '-A');
  box.git(box.repo, 'commit', '-q', '-m', 'chore: main moves past the seat [G1]');
  const { id, path } = await seatWithFolder(box, { folder: false });
  if (!existsSync(path)) box.git(box.web, 'worktree', 'add', '-q', path, '-b', `web/item-${id}`, 'main');
  const itemHead = box.git(path, 'rev-parse', 'HEAD');
  assert.equal(box.tryGit(box.web, 'merge-base', '--is-ancestor', itemHead, 'HEAD').status, 1, 'the seat lacks the trunk commit the item folder was cut at');
  assert.equal(box.tryGit(box.web, 'merge-base', '--is-ancestor', itemHead, 'main').status, 0, 'the item folder holds only trunk commits');
  assert.doesNotThrow(() => refuseSeatFolderSubmit(box.web, box.web, id), 'a folder at the claim base holds no work for the seat to lack');
  writeFileSync(join(path, 'web', 'page.js'), 'export const page = true;\n');
  box.git(path, 'add', '-A');
  box.git(path, 'commit', '-q', '-m', 'feat(web): page [G1]');
  assert.throws(() => refuseSeatFolderSubmit(box.web, box.web, id), (error) => error.code === 'NOT_YOURS', 'once the folder holds the item\'s own commit, the seat is refused');
});
