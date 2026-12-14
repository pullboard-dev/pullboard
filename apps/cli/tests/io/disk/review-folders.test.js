/** @pullboard-test-input apps/cli/src/io/disk/review-folders.js apps/cli/src/io/disk/use.js packages/git/src/io/review-folder.js */
/** Review folders are removed once their item landed or was withdrawn or their submission was superseded, never while in use, and stats disk counts them [C7,#48]. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropFolder } from '../../../src/io/disk/review-folders.js';
import { makeReviewFolder } from '../../../src/io/disk/review-folders.js';
import { holdFolder } from '../../../src/io/disk/review-folders.js';
import { reviewFolderNeed } from '../../../src/io/disk/review-folders.js';
import { reviewFoldersParent } from '../../../src/io/disk/review-folders.js';
import { sweepBoardReviewFolders } from '../../../src/io/disk/review-folders.js';
import { diskLines } from '../../../src/io/disk/use.js';
import { diskUse } from '../../../src/io/disk/use.js';
import { privateFixtureFiles } from '../../fixtures/child.js';

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };
const NOW = '2026-12-02T12:00:00.000Z';

/** Run git in a fixture and return trimmed stdout. */
function inRepo(cwd, args) {
  const result = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** A repo with `count` commits and a review folder at each, held by no process. */
function repoWithFolders(t, count) {
  const clone = privateFixtureFiles('review-folders-').root;
  t.after(() => rmSync(clone, { recursive: true, force: true }));
  inRepo(clone, ['init', '-q']);
  const commonDir = join(clone, '.git');
  const commits = [];
  for (let n = 0; n < count; n += 1) {
    writeFileSync(join(clone, 'a.txt'), `${n}\n`);
    inRepo(clone, ['add', '.']);
    inRepo(clone, ['commit', '-q', '-m', `c${n}`]);
    commits.push(inRepo(clone, ['rev-parse', 'HEAD']));
  }
  const parent = reviewFoldersParent(commonDir);
  for (const commit of commits) { makeReviewFolder(clone, commit, parent); dropFolder(parent, commit); }
  return { clone, commonDir, parent, commits, folder: commit => join(parent, commit) };
}

/** A board item row. */
const item = (id, commit, fields = {}) => ({ item_id: id, item_commit: commit, item_status: 'submitted', item_merged_commit: null, item_review_by: null, item_review_until: null, ...fields });

test('cli.io-disk-review-folders.landed-or-withdrawn-removed: clause 1: the folder of a landed item and of a withdrawn item is removed, and an open item\'s stays [C7,#48]', (t) => {
  const box = repoWithFolders(t, 3);
  const [landed, withdrawn, open] = box.commits;
  const items = [item(1, landed, { item_status: 'verified', item_merged_commit: 'f'.repeat(40) }), item(2, withdrawn, { item_status: 'withdrawn' }), item(3, open)];
  const result = sweepBoardReviewFolders({ clone: box.clone, commonDir: box.commonDir, items, now: NOW });
  assert.deepEqual(result.removed.map(row => row.commit).sort(), [landed, withdrawn].sort());
  assert.deepEqual(result.kept.map(row => [row.commit, row.reason]), [[open, '#3 is open at this commit']]);
  assert.equal(existsSync(box.folder(landed)), false);
  assert.equal(existsSync(box.folder(withdrawn)), false);
  assert.equal(existsSync(box.folder(open)), true);
  assert.doesNotMatch(inRepo(box.clone, ['worktree', 'list']), new RegExp(`${landed}|${withdrawn}`, 'u'), 'git no longer lists the removed folders');
});

test('cli.io-disk-review-folders.superseded-removed: clause 1: the folder of a superseded submission is removed and the newer submission\'s stays [C7,#48]', (t) => {
  const box = repoWithFolders(t, 2);
  const [older, newer] = box.commits;
  const result = sweepBoardReviewFolders({ clone: box.clone, commonDir: box.commonDir, items: [item(7, newer)], now: NOW });
  assert.deepEqual(result.removed.map(row => row.commit), [older]);
  assert.equal(existsSync(box.folder(older)), false);
  assert.equal(existsSync(box.folder(newer)), true);
});

test('cli.io-disk-review-folders.reservation-keeps: clause 2: a live review reservation keeps a folder even when its item landed; an expired one does not [C7,#48]', (t) => {
  const box = repoWithFolders(t, 2);
  const [reserved, expired] = box.commits;
  const landed = { item_status: 'verified', item_merged_commit: 'f'.repeat(40), item_review_by: 'agent-1' };
  const items = [item(4, reserved, { ...landed, item_review_until: '2026-12-02T13:00:00.000Z' }), item(5, expired, { ...landed, item_review_until: '2026-12-02T11:00:00.000Z' })];
  const result = sweepBoardReviewFolders({ clone: box.clone, commonDir: box.commonDir, items, now: NOW });
  assert.deepEqual(result.kept.map(row => [row.commit, row.reason]), [[reserved, '#4 is reserved for review until 2026-12-02T13:00:00.000Z']]);
  assert.deepEqual(result.removed.map(row => row.commit), [expired]);
  assert.equal(existsSync(box.folder(reserved)), true);
});

test('cli.io-disk-review-folders.running-check-keeps: clause 2: a folder a running check holds is never removed, even when its item landed [C7,#48]', (t) => {
  const box = repoWithFolders(t, 1);
  const [commit] = box.commits;
  holdFolder(box.parent, commit);
  t.after(() => dropFolder(box.parent, commit));
  const items = [item(6, commit, { item_status: 'withdrawn' })];
  const result = sweepBoardReviewFolders({ clone: box.clone, commonDir: box.commonDir, items, now: NOW });
  assert.deepEqual(result.kept.map(row => row.reason), ['a running check uses it']);
  assert.equal(existsSync(box.folder(commit)), true);
  dropFolder(box.parent, commit);
  assert.deepEqual(sweepBoardReviewFolders({ clone: box.clone, commonDir: box.commonDir, items, now: NOW }).removed.map(row => row.commit), [commit]);
});

test('cli.io-disk-review-folders.need-rules: clause 1: reviewFolderNeed keeps an open item\'s current commit, recorded short or full, and frees landed, withdrawn and unmatched commits [C7,#48]', () => {
  const commit = 'a'.repeat(40);
  assert.equal(reviewFolderNeed(commit, [item(1, commit.slice(0, 12))], NOW), '#1 is open at this commit');
  assert.equal(reviewFolderNeed(commit, [item(1, commit, { item_status: 'claimed' })], NOW), '#1 is open at this commit', 'a rejected item reworking keeps its folder until it resubmits');
  assert.equal(reviewFolderNeed(commit, [item(1, commit, { item_merged_commit: 'b'.repeat(40) })], NOW), null);
  assert.equal(reviewFolderNeed(commit, [item(1, commit, { item_status: 'withdrawn' })], NOW), null);
  assert.equal(reviewFolderNeed(commit, [item(1, 'c'.repeat(40))], NOW), null);
});

test('cli.io-disk-review-folders.stats-disk-counts: clause 3: stats disk counts the review folders beside .git/pullboard as their own store, in the total [C7,#48]', (t) => {
  const box = repoWithFolders(t, 1);
  const dir = join(box.commonDir, 'pullboard');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'board.sqlite'), Buffer.alloc(4096, 1));
  writeFileSync(join(box.folder(box.commits[0]), 'big.bin'), Buffer.alloc(2 * 1024 * 1024, 1));
  const use = diskUse(dir, { now: Date.parse(NOW) });
  const row = use.stores.find(store => store.name === 'review folders');
  assert.ok(row && row.bytes >= 2 * 1024 * 1024, 'the review folders are measured');
  assert.equal(use.total, use.stores.reduce((sum, store) => sum + store.bytes, 0));
  assert.match(diskLines(use)[0], /review folders \d/u);
  rmSync(box.parent, { recursive: true, force: true });
  assert.equal(diskUse(dir, { now: Date.parse(NOW) }).stores.some(store => store.name === 'review folders'), false, 'no row when there are none');
});
