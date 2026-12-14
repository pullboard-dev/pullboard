/** @pullboard-test-input source-cell packages/git */
/** A detached review worktree at a commit the clone already holds [C7,#3091]. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { privateFixtureFiles } from '../../../gate/tests/fixtures/child.js';
import {
  holdReviewFolder,
  releaseReviewFolder,
  reviewFolder,
  reviewFolderHeld,
  sweepReviewFolders,
} from "../../src/io/review-folder.js";

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };

/** Run git in a fixture and return trimmed stdout. */
function inRepo(cwd, args) {
  const result = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** A clone with two commits and a remote that does not exist. */
function fixture(t) {
  const dir = privateFixtureFiles('review-folder-').root;
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clone = dir;
  inRepo(clone, ['init', '-q']);
  inRepo(clone, ['remote', 'add', 'origin', join(dir, 'missing-remote')]);
  writeFileSync(join(clone, 'a.txt'), 'one\n');
  inRepo(clone, ['add', '.']);
  inRepo(clone, ['commit', '-q', '-m', 'one']);
  const first = inRepo(clone, ['rev-parse', 'HEAD']);
  writeFileSync(join(clone, 'a.txt'), 'two\n');
  inRepo(clone, ['commit', '-qam', 'two']);
  return { dir, clone, first, parent: join(dir, '.reviews') };
}

test('git.review-folder.no-fetch: clause 1: a commit already in the clone gets a detached worktree without git fetch [C7,#3091]', (t) => {
  const { clone, first, parent } = fixture(t);
  const { folder, created } = reviewFolder(clone, first, parent);
  assert.equal(created, true);
  assert.equal(inRepo(folder, ['rev-parse', 'HEAD']), first);
  assert.equal(readFileSync(join(folder, 'a.txt'), 'utf8'), 'one\n');
  assert.equal(spawnSync('git', ['symbolic-ref', '-q', 'HEAD'], { cwd: folder, env: ENV }).status, 1, 'HEAD is detached');
  // The remote does not exist, so any fetch would have failed the call above.
});

test('git.review-folder.reuse: clause 2: a second call for the same commit reuses that folder instead of creating another [C7,#3091]', (t) => {
  const { clone, first, parent } = fixture(t);
  const one = reviewFolder(clone, first, parent);
  const two = reviewFolder(clone, first, parent);
  assert.equal(two.created, false);
  assert.equal(two.folder, one.folder);
  assert.deepEqual(readdirSync(parent), [first]);
});

/** The worktree paths git lists for the clone. */
function listed(clone) {
  return inRepo(clone, ['worktree', 'list', '--porcelain']).split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
}

/** Two review folders, one per commit. */
function twoFolders(t) {
  const box = fixture(t);
  const second = inRepo(box.clone, ['rev-parse', 'HEAD']);
  const one = reviewFolder(box.clone, box.first, box.parent).folder;
  const two = reviewFolder(box.clone, second, box.parent).folder;
  // This test process made them; drop its hold so only the sweep's own rules decide.
  releaseReviewFolder(box.parent, box.first);
  releaseReviewFolder(box.parent, second);
  return { ...box, second, one, two };
}

test('git.review-folder.sweep-removes-unneeded: clause 1: a folder nothing needs is removed by git worktree remove and pruned, and a needed one stays [C7,#48]', (t) => {
  const { clone, first, second, parent, one, two } = twoFolders(t);
  const result = sweepReviewFolders(clone, parent, { needed: commit => (commit === second ? '#2 is open at this commit' : null) });
  assert.deepEqual(result.removed.map(row => row.commit), [first]);
  assert.deepEqual(result.kept, [{ commit: second, folder: two, reason: '#2 is open at this commit' }]);
  assert.equal(existsSync(one), false, 'the unneeded folder is gone');
  assert.equal(existsSync(two), true, 'the needed folder stays');
  assert.equal(listed(clone).some(path => path.endsWith(first)), false, 'git no longer lists the removed worktree');
  assert.equal(listed(clone).some(path => path.endsWith(second)), true);
});

test('git.review-folder.sweep-keeps-held: clause 2: a folder a live process holds is never removed; a dead process\'s hold is dropped and the folder removed [C7,#48]', (t) => {
  const { clone, first, second, parent, one, two } = twoFolders(t);
  holdReviewFolder(parent, first, 101);
  holdReviewFolder(parent, second, 202);
  const isAlive = pid => pid === 101;
  assert.equal(reviewFolderHeld(parent, first, { isAlive }), true);
  const result = sweepReviewFolders(clone, parent, { needed: () => null, isAlive });
  assert.deepEqual(result.kept.map(row => [row.commit, row.reason]), [[first, 'a running check uses it']]);
  assert.deepEqual(result.removed.map(row => row.commit), [second]);
  assert.equal(existsSync(one), true, 'the held folder stays');
  assert.equal(existsSync(two), false);
  assert.deepEqual(readdirSync(join(parent, '..', '.reviews.in-use')), [`${first}.101`], 'the dead hold was dropped');
});

test('git.review-folder.held-by-maker: clause 2: the process that makes or reuses a folder holds it while it lives, so a concurrent sweep keeps it [C7,#48]', (t) => {
  const { clone, first, parent } = fixture(t);
  const { folder } = reviewFolder(clone, first, parent);
  const result = sweepReviewFolders(clone, parent, { needed: () => null });
  assert.deepEqual(result.kept.map(row => row.reason), ['a running check uses it']);
  assert.equal(existsSync(folder), true);
  releaseReviewFolder(parent, first);
  assert.deepEqual(sweepReviewFolders(clone, parent, { needed: () => null }).removed.map(row => row.commit), [first]);
  assert.equal(existsSync(folder), false);
});

test('git.review-folder.sweep-keeps-locked: clause 2: a locked worktree is kept with git\'s reason rather than forced out [C7,#48]', (t) => {
  const { clone, first, parent, one } = twoFolders(t);
  inRepo(clone, ['worktree', 'lock', one]);
  const result = sweepReviewFolders(clone, parent, { needed: commit => (commit === first ? null : 'open') });
  assert.match(result.kept.find(row => row.commit === first).reason, /git worktree remove refused/u);
  assert.equal(existsSync(one), true);
});

test('git.review-folder.sweep-dry-run-and-leftovers: clause 1: a dry run removes nothing, and a leftover folder git no longer knows is deleted [C7,#48]', (t) => {
  const { clone, first, parent, one } = twoFolders(t);
  const dry = sweepReviewFolders(clone, parent, { needed: () => null, dryRun: true });
  assert.equal(dry.removed.length, 2);
  assert.equal(existsSync(one), true, 'a dry run removes nothing');
  const stray = join(parent, 'c'.repeat(40));
  mkdirSync(stray, { recursive: true });
  writeFileSync(join(stray, 'x.txt'), 'x');
  const result = sweepReviewFolders(clone, parent, { needed: commit => (commit === first ? 'open' : null) });
  assert.ok(result.removed.some(row => row.commit === 'c'.repeat(40)));
  assert.equal(existsSync(stray), false);
  assert.equal(existsSync(one), true);
});
