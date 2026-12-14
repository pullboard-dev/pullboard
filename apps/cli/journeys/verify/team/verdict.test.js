/** @pullboard-test-loads packages/store/src/io/board.js packages/state/src/io/engine.js src/exchange.js */
import { DatabaseSync } from 'node:sqlite';
import { waitForCondition } from '../../../tests/fixtures/runner/holders.js';
import { viewApiPorts } from '../../../../view/index.js';
/** Scenario partition: original case bytes and deadlines remain unchanged. */
import { apiBoardOpeners } from '../../../tests/fixtures/board.js';

import {
  assert,
  helpers,
  main,
  staleVerdictCheckFixture,
  store,
  test,
} from '../../../tests/fixtures/scenarios/team.js';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { currentGitAdapter } from '../../../../../packages/git/index.js';
import { realGitAdapter } from '../../../../../packages/git/index.js';
import { withGitAdapter } from '../../../../../packages/git/index.js';
import { verdictProjector } from '../../../../../packages/verify/index.js';
import { temporaryRepository } from '../../../tests/fixtures/board/submit.js';
import { settledComparison } from '../../../tests/fixtures/submit/comparison-settle.js';

test('cli.journeys-verify-team-verdict.an-accepted-verdict-reads-stale-through: an accepted verdict reads stale through the CLI once main moves under its files [E8]', { timeout: 120_000 }, async t => { // budget: hang ceiling for one real repo and its CLI calls; not a speed target.
  const box = helpers.project();
  /** Run a fixture CLI command through the journey seam and return its output, failing on a refusal. */
  const run = async (fixture, root, ...args) => {
    const result = await fixture.runIn(root, ...args);
    assert.equal(result.code, 0, `${args.join(' ')}: ${result.err}${result.out}`);
    return result.out;
  };
  assert.equal((await helpers.commitFile(box, box.repo, 'web/feature.js', 'feature = 0\nmain = 0\n', 'feat(web): baseline [G1]')).status, 0);
  box.git(box.web, 'merge', '-q', '--ff-only', 'main');
  const { check } = staleVerdictCheckFixture(box.dir);
  await run(box, box.repo, 'add', 'web', 'Feature', '--specs', 'G1', '--route', 'strong', '--check', check, '--wait');
  await run(box, box.web, 'claim', '1');
  assert.equal((await helpers.commitFile(box, box.web, 'web/feature.js', 'feature = 1\nmain = 0\n', 'feat(web): feature [G1]')).status, 0);
  const submitted = box.git(box.web, 'rev-parse', 'HEAD');
  await run(box, box.web, 'submit', '1');
  const reviewer = join(box.dir, 'web-2');
  box.git(box.repo, 'worktree', 'add', '-q', '--detach', reviewer, submitted);
  await run(box, reviewer, 'join', 'web', '--route', 'strong');
  const comparison = await settledComparison({ ...box, run: box.runIn }, 1, { signal: t.signal });
  assert.equal(comparison.status, 'complete');
  assert.deepEqual([comparison.files, comparison.head.id, comparison.base.id, comparison.newRed, comparison.fixed], [[], null, null, null, null], 'the real comparison retains no selected executions instead of claiming complete case parity');
  await run(box, reviewer, 'next', '--verify', '1');
  await run(box, reviewer, 'verify', '1', 'accept', '--note', 'The feature changes its first line and the frozen check observes it.');
  // Main moves under the reviewed file; the one caller that moved it needs no seat of its own to commit on main.
  assert.equal((await helpers.commitFile(box, box.repo, 'web/feature.js', 'feature = 0\nmain = 1\n', 'feat(web): change main caller [G1]')).status, 0);
  const stale = JSON.parse(await run(box, box.repo, 'show', '1', '--json'));
  assert.equal(stale.item_verdict_state?.code, 'STALE_VERDICT');
  assert.equal(stale.item_verdict_state.file, 'web/feature.js');
  assert.equal(stale.item_verdict, 'ACCEPT', 'the historical acceptance remains a fact');
});

test('cli.journeys-verify-team-verdict.many-verified-items-at-one-commit: many verified items at one commit cost one ancestry check per state build, with the same freshness [E8,V8]', { timeout: 120_000 }, t => { // budget: hang ceiling for one real repo and 40 projected items; not a speed target.
  const dir = temporaryRepository(t, 'verdict-ancestry-memo-');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  git('commit', '--allow-empty', '-q', '-m', 'base');
  const trunk = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-q', '-m', 'item work');
  const checked = git('rev-parse', 'HEAD');
  const tip = git('rev-parse', 'HEAD');
  const projector = verdictProjector(dir, {}, { main: tip }, {
    events: () => [], acceptedVerdict: () => ({ review: { trunk, head: checked, paths: ['a.txt'] } }),
    verdictReviewProblem: () => null, trunkRef: () => 'refs/heads/main' });
  const ancestryChecks = [];
  const counting = { ...realGitAdapter, spawnSync(args, options) {
    if (args.includes('--is-ancestor')) ancestryChecks.push(args.slice(-2).join(' '));
    return realGitAdapter.spawnSync(args, options);
  } };
  const states = withGitAdapter(counting, () => {
    const counted = currentGitAdapter() === counting;
    const out = Array.from({ length: 40 }, (_, index) => projector.state({
      item_id: index + 1, item_status: 'verified', item_commit: checked, item_claim_head: trunk }));
    // The projector answers tip ancestry from one rev-list, so at most one merge-base process serves all 40 items [C7].
    if (counted) assert.ok(ancestryChecks.length <= 1 && ancestryChecks.every(check => check === `${checked} ${tip}`),
      'at most one ancestry check serves all 40 items at one commit: ' + JSON.stringify(ancestryChecks));
    return out;
  });
  assert.ok(states.every(state => state === null), 'every item reads fresh, as it did with a check per item');
});

test('cli.journeys-verify-team-verdict.legacy-receipts-on-a-cold-state: legacy receipts on a cold state build spawn a bounded number of Git processes, whatever the item count [E8,V8]', { timeout: 120_000 }, t => { // budget: hang ceiling for one real repo and 80 projected items; not a speed target.
  const dir = temporaryRepository(t, 'verdict-legacy-bounded-');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  git('commit', '--allow-empty', '-q', '-m', 'base');
  const trunk = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-q', '-m', 'item work');
  const checked = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-q', '-m', 'main moves');
  const tip = git('rev-parse', 'HEAD');
  /** Project this many legacy-receipt items (no sealed review) and return every Git spawn made, with the states. */
  const build = (count, claimHead) => {
    const projector = verdictProjector(dir, {}, { main: tip }, {
      events: () => [], acceptedVerdict: () => null, verdictReviewProblem: () => null, trunkRef: () => 'refs/heads/main' });
    const spawns = [];
    const counting = { ...realGitAdapter, spawnSync(args, options) { spawns.push(args.join(' ')); return realGitAdapter.spawnSync(args, options); } };
    const states = withGitAdapter(counting, () => Array.from({ length: count }, (_, index) => projector.state({
      item_id: index + 1, item_status: 'verified', item_commit: checked, item_claim_head: claimHead })));
    return { spawns, states, counted: currentGitAdapter() !== counting };
  };
  for (const claimHead of [trunk, tip]) {
    const few = build(5, claimHead);
    const many = build(80, claimHead);
    assert.ok(many.states.every(state => state === null), 'every legacy item reads fresh, as it did with a read per item');
    if (few.spawns.length) assert.equal(many.spawns.length, few.spawns.length, `80 items spawn no more Git processes than 5 (claim head ${claimHead === tip ? 'at the tip' : 'behind it'})`);
    if (few.spawns.length) assert.ok(many.spawns.length <= 4, `a handful of Git reads serve all 80 items, saw ${many.spawns.length}`);
  }
});


test('cli.comparison-settle.unavailable-retained: #12958 clause 2: current-source unavailable and unknown outcomes retain their actual explanation [C7]', async t => {
  const source = 'a'.repeat(40), digest = 'frozen-fixture-bar';
  for (const status of ['unavailable', 'unknown']) {
    const run = () => assert.fail('unrecorded read required');
    run.read = async () => ({ code: 0, out: JSON.stringify({ item_id: 1, item_commit: source, item_frozen_digest: digest,
      comparison: { item: 1, source, digest, status, error: 'private worker has no execution account' } }) });
    await assert.rejects(settledComparison({ repo: '/private-fixture', run }, 1, { signal: t.signal }), error => {
      assert.match(error.message, new RegExp(`comparison ${status}: private worker has no execution account`));
      assert.ok(error.message.includes(`"status":"${status}"`));
      assert.match(error.message, /last comparison observation/u);
      return true;
    });
  }
});

test('cli.comparison-settle.pending-or-foreign-refused: #12958 clause 2: foreign source or digest, pending, missing and malformed terminal results cannot settle and retain the last observation [C7]', async () => {
  const source = 'a'.repeat(40), digest = 'frozen-fixture-bar';
  const terminal = { item: 1, source, digest, status: 'complete', files: [], headCommit: source, baseCommit: 'b'.repeat(40),
    head: { id: null, files: [] }, base: { id: null, files: [] }, newRed: null, fixed: null };
  for (const comparison of [undefined, { ...terminal, status: 'pending' }, { ...terminal, source: 'c'.repeat(40) }, { ...terminal, digest: 'other-bar' }, { item: 1, source, digest, status: 'complete' }]) {
    const controller = new AbortController();
    const run = () => assert.fail('unrecorded read required');
    run.read = async () => {
      queueMicrotask(() => controller.abort());
      return { code: 0, out: JSON.stringify({ item_id: 1, item_commit: source, item_frozen_digest: digest, comparison }) };
    };
    await assert.rejects(settledComparison({ repo: '/private-fixture', run }, 1, { signal: controller.signal }), error => {
      assert.match(error.message, /comparison did not settle before the fixture deadline/u);
      assert.match(error.message, /last comparison observation/u);
      assert.ok(error.message.includes(JSON.stringify(comparison?.source ?? null)));
      assert.ok(error.message.includes(JSON.stringify(comparison?.digest ?? null)));
      return true;
    });
  }
});
