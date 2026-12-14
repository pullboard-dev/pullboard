/**
 * The installed pre-push hook lets the coordinator push a release tag on the published main from the board's main checkout,
 * without checking the tag out, and still refuses a branch that is not checked out [C3,#60].
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { after } from 'node:test';
import { test } from 'node:test';
import { createE2eHelpers } from '../../../fixtures/e2e.js';
import { fixtureSettledMachine } from '../../../fixtures/testkit.js';

const e2e = createE2eHelpers();
after(e2e.cleanup);

test('cli.hooks-release-tag.push-from-main-checkout: clause 1: after main is published and moves on, git push origin <annotated tag on the published commit> from the main checkout passes the real pre-push hook and reaches the remote; a tag on an unpublished commit and a branch that is not checked out are refused and leave the remote unchanged [C3,#60]', () => {
  const box = e2e.project('true');
  fixtureSettledMachine(box.env.PULLBOARD_MACHINE_HOME, { test: { inProcessHooks: false } });
  const remote = join(box.dir, 'origin.git');
  box.git(box.dir, 'init', '--bare', '-q', remote);
  box.git(box.repo, 'remote', 'add', 'origin', remote);
  const pushedMain = box.tryGit(box.repo, 'push', 'origin', 'main');
  assert.equal(pushedMain.status, 0, pushedMain.failure || pushedMain.stderr);
  const published = box.git(box.repo, 'rev-parse', 'HEAD').trim();
  // Landings move main past the published commit; the tag goes on the published one, which is not checked out.
  writeFileSync(join(box.repo, 'NOTES'), 'landed after publish\n');
  box.git(box.repo, 'add', 'NOTES');
  box.git(box.repo, 'commit', '-q', '-m', 'chore: land after publish');
  const unpublished = box.git(box.repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(box.repo, 'NOTES'), 'landed again\n');
  box.git(box.repo, 'commit', '-q', '-am', 'chore: land again');
  box.git(box.repo, 'tag', '-a', 'v0.1.0', '-m', 'release 0.1.0', published);

  const tagged = box.tryGit(box.repo, 'push', 'origin', 'v0.1.0');
  assert.equal(tagged.status, 0, tagged.failure || tagged.stderr);
  assert.match(`${tagged.stdout}${tagged.stderr}`, /release tags on the published trunk/u);
  assert.equal(box.git(remote, 'rev-parse', 'v0.1.0^{commit}').trim(), published);
  assert.equal(box.git(box.repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main', 'the main checkout never left main');

  box.git(box.repo, 'tag', '-a', 'v0.2.0', '-m', 'release 0.2.0', unpublished);
  const early = box.tryGit(box.repo, 'push', 'origin', 'v0.2.0');
  assert.notEqual(early.status, 0, 'a tag on a commit publish has not proved is refused');
  assert.match(early.stderr, /refs\/tags\/v0\.2\.0 tags .*not on the published main/u, early.stderr);
  assert.notEqual(box.tryGit(remote, 'rev-parse', '--verify', 'refs/tags/v0.2.0').status, 0);

  const branch = box.tryGit(box.repo, 'push', 'origin', `${unpublished}:refs/heads/side`);
  assert.notEqual(branch.status, 0, 'a branch that is not checked out keeps its rule');
  assert.match(branch.stderr, /is not checked out/u, branch.stderr);
  assert.notEqual(box.tryGit(remote, 'rev-parse', '--verify', 'refs/heads/side').status, 0);
});
