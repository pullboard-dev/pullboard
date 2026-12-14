/** @pullboard-test-input source-cell packages/commits */
/** A release tag on the published trunk passes pre-push from the main checkout; every branch rule stays as it was [C3,#60]. */
import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runFixtureChild } from '../../../../gate/tests/fixtures/child.js';
import { runFixtureGit } from '../../../../gate/tests/fixtures/child.js';
import { privateFixtureFiles } from '../../../../gate/tests/fixtures/child.js';
import { runFixtureSetupGit } from '../../../../gate/tests/fixtures/child.js';
import { prePushProblems } from '../../../index.js';
import { releaseTagsOnly } from '../../../index.js';

const ZERO = '0'.repeat(40);
const COMMITS = new URL('../../../index.js', import.meta.url).href;

/**
 * A repository whose main was pushed to a bare origin at `published`, then moved on by one local commit `unpublished`
 * and one more, `head`, which is checked out: the coordinator's main checkout after landings since the last publish.
 */
function published(t) {
  const files = privateFixtureFiles('pullboard-release-tag-'), dir = files.root;
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test Agent', GIT_AUTHOR_EMAIL: 'agent@example.com', GIT_COMMITTER_NAME: 'Test Agent', GIT_COMMITTER_EMAIL: 'agent@example.com' };
  const root = join(dir, 'repo'), origin = join(dir, 'origin.git');
  const git = (...args) => runFixtureGit(args, { cwd: root, env });
  runFixtureSetupGit(['init', '-q', '--bare', origin], { cwd: dir, env });
  runFixtureSetupGit(['init', '-q', '-b', 'main', root], { cwd: dir, env });
  const commit = (name) => { writeFileSync(join(root, name), `${name}\n`); git('add', '-A'); git('commit', '-qm', `chore: add ${name}`); return git('rev-parse', 'HEAD'); };
  commit('one');
  const shipped = commit('two');
  git('remote', 'add', 'origin', origin);
  git('push', '-q', 'origin', 'main');
  // A real pre-push hook: it runs prePushProblems on the stdin git gives it and refuses the push when it finds any.
  const hook = join(root, '.git', 'hooks', 'pre-push');
  writeFileSync(hook, `#!${process.execPath}
const { readFileSync } = require('node:fs');
import(${JSON.stringify(COMMITS)}).then(({ prePushProblems }) => {
  const problems = prePushProblems(process.cwd(), readFileSync(0, 'utf8'));
  if (problems.length) { process.stderr.write(problems.join('\\n') + '\\n'); process.exit(1); }
});
`);
  chmodSync(hook, 0o755);
  const unpublished = commit('three');
  const head = commit('four');
  /** The pre-push line git writes for one local ref sent to one remote ref. */
  const line = (localRef, remoteRef = localRef) => `${localRef} ${git('rev-parse', localRef)} ${remoteRef} ${ZERO}\n`;
  /** Push one tag to origin through the real hook; the result carries the exit status and git's stderr. */
  const push = (tag) => runFixtureChild('git', ['push', 'origin', tag], { cwd: root, env, encoding: 'utf8' });
  /** What a bare repository holds for one tag: empty when the tag never arrived. */
  const remoteTag = (bare, tag) => runFixtureGit(['ls-remote', bare, `refs/tags/${tag}`], { cwd: root, env });
  return { root, git, shipped, unpublished, head, line, push, remoteTag, origin, dir, env };
}

test('commits.io-release-tag.published-annotated-tag-passes: clause 1: an annotated tag on a commit the published main contains passes pre-push from the main checkout without checking it out, even with uncommitted changes, and is a release-tags-only push [C3,#60]', (t) => {
  const repo = published(t);
  repo.git('tag', '-a', 'v0.1.0', '-m', 'release 0.1.0', repo.shipped);
  writeFileSync(join(repo.root, 'one'), 'an edit in progress\n');
  const refs = repo.line('refs/tags/v0.1.0');
  assert.deepEqual(prePushProblems(repo.root, refs), []);
  assert.equal(releaseTagsOnly(repo.root, refs), true, 'the hook skips the gate: publish already proved that commit');
});

test('commits.io-release-tag.unpublished-tag-refused: clause 2: an annotated tag on a commit the published main does not contain is refused, naming the published head and pullboard publish [C3,#60]', (t) => {
  const repo = published(t);
  repo.git('tag', '-a', 'v0.2.0', '-m', 'release 0.2.0', repo.unpublished);
  const refs = repo.line('refs/tags/v0.2.0');
  const problems = prePushProblems(repo.root, refs);
  assert.equal(problems.length, 1);
  assert.match(problems[0], new RegExp(`refs/tags/v0\\.2\\.0 tags ${repo.unpublished.slice(0, 12)}, which is not on the published main \\(origin at ${repo.shipped.slice(0, 12)}\\); run pullboard publish`, 'u'));
  assert.equal(releaseTagsOnly(repo.root, refs), false);
  const pushed = repo.push('v0.2.0');
  assert.notEqual(pushed.status, 0, 'git push of the unpublished tag fails');
  assert.match(pushed.stderr, /refs\/tags\/v0\.2\.0 tags [0-9a-f]{12}, which is not on the published main/u);
  assert.equal(repo.remoteTag(repo.origin, 'v0.2.0'), '', 'the remote holds no such tag');
});

test('commits.io-release-tag.lightweight-tag-refused: clause 2: a lightweight tag on a published commit is refused with the git tag -a step, so a release tag always carries its message [C3,#60]', (t) => {
  const repo = published(t);
  repo.git('tag', 'v0.1.0', repo.shipped);
  const refs = repo.line('refs/tags/v0.1.0');
  assert.match(prePushProblems(repo.root, refs).join('\n'), /refs\/tags\/v0\.1\.0 is a lightweight tag; tag a published commit with git tag -a/u);
  assert.equal(releaseTagsOnly(repo.root, refs), false);
  const pushed = repo.push('v0.1.0');
  assert.notEqual(pushed.status, 0, 'git push of the lightweight tag fails');
  assert.match(pushed.stderr, /refs\/tags\/v0\.1\.0 is a lightweight tag; tag a published commit with git tag -a/u);
  assert.equal(repo.remoteTag(repo.origin, 'v0.1.0'), '', 'the remote holds no such tag');
});

test('commits.io-release-tag.unreadable-remote-refused: clause 2: when the published main cannot be read from the remote, a tag is refused and the push is not a release-tags-only push [C3,#60]', (t) => {
  const repo = published(t);
  repo.git('tag', '-a', 'v0.1.0', '-m', 'release 0.1.0', repo.shipped);
  // A reachable origin with no main: git push connects, and the hook finds no main that git ls-remote can read.
  const bare = join(repo.dir, 'empty.git');
  runFixtureSetupGit(['init', '-q', '--bare', bare], { cwd: repo.dir, env: repo.env });
  repo.git('remote', 'set-url', 'origin', bare);
  const refs = repo.line('refs/tags/v0.1.0');
  assert.match(prePushProblems(repo.root, refs).join('\n'), /refs\/tags\/v0\.1\.0 cannot be checked: origin has no main that git ls-remote can read/u);
  assert.equal(releaseTagsOnly(repo.root, refs), false);
  const pushed = repo.push('v0.1.0');
  assert.notEqual(pushed.status, 0, 'git push of the tag fails');
  assert.match(pushed.stderr, /refs\/tags\/v0\.1\.0 cannot be checked: origin has no main that git ls-remote can read/u);
  assert.equal(repo.remoteTag(bare, 'v0.1.0'), '', 'the unreadable remote holds no tag');
  assert.equal(repo.remoteTag(repo.origin, 'v0.1.0'), '', 'the original origin holds no tag either');
});

test('commits.io-release-tag.branch-rules-unchanged: clause 3: a release tag sent to a branch name, a branch beside a release tag, and a dirty branch push are refused as before, and none is release-tags-only [C3,#60]', (t) => {
  const repo = published(t);
  repo.git('tag', '-a', 'v0.1.0', '-m', 'release 0.1.0', repo.shipped);
  const ontoBranch = repo.line('refs/tags/v0.1.0', 'refs/heads/main');
  assert.deepEqual(prePushProblems(repo.root, ontoBranch), ['refs/tags/v0.1.0 is not checked out; switch to it and push from there']);
  assert.equal(releaseTagsOnly(repo.root, ontoBranch), false);
  repo.git('branch', 'side', repo.unpublished);
  const mixed = repo.line('refs/tags/v0.1.0') + repo.line('refs/heads/side');
  assert.deepEqual(prePushProblems(repo.root, mixed), ['refs/heads/side is not checked out; switch to it and push from there']);
  assert.equal(releaseTagsOnly(repo.root, mixed), false);
  assert.deepEqual(prePushProblems(repo.root, repo.line('refs/heads/main')), [], 'the checked-out main still passes to the gate');
  writeFileSync(join(repo.root, 'one'), 'an edit in progress\n');
  assert.deepEqual(prePushProblems(repo.root, repo.line('refs/heads/main') + repo.line('refs/tags/v0.1.0')),
    ['commit or stash your changes first; the gate must check what you push']);
  assert.deepEqual(prePushProblems(repo.root, `refs/heads/gone ${ZERO} refs/heads/gone ${repo.head}\n`),
    ['commit or stash your changes first; the gate must check what you push'], 'a deletion-only push keeps its clean-tree rule');
});
