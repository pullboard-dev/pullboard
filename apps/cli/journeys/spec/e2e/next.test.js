/**
 * End to end on real repos: the CLI runs as its own process, git runs the installed hooks, and
 * worktrees are real worktrees (B1–B3, B6, V3, V7, V9, V19, L3, L4, S8, S9, V15, I1, I2, P2): the verify, race, review and spec cases; the red gate, pre-push and next cases live in submit.test.js.
 */
import { submitFixture } from '../../../tests/fixtures/board/submit.js';
import assert from 'node:assert/strict';
import { startFixtureChild as spawn } from '../../../tests/fixtures/child.js';
import { existsSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { test } from 'node:test';
import * as store from '../../../../../packages/store/index.js';
import { openBoard } from '../../../../lib/index.js';
import { createE2eHelpers } from '../../../tests/fixtures/e2e.js';
import { settleSubmit } from '../../../tests/fixtures/submit/settle.js';
import { settledComparison } from '../../../tests/fixtures/submit/comparison-settle.js';
import { fixtureAdd } from '../../../tests/fixtures/testkit.js';
import { fixtureJoin } from '../../../tests/fixtures/testkit.js';

const e2e = createE2eHelpers();

after(e2e.cleanup);

const {
  BIN, cockpitSource, sandboxes, sandbox, CONFIG, SPEC, project, holdingGate,
  launch, waitFor, gateEvents, commitFile, attackCommit, privateCheckSubmission,
  startView, LIGHT_BRIEF,
} = e2e;

/**
 * Run `pullboard claim` from two worktrees at once, so both race for the same lock.
 */
function race(box, first, second, id) {
  const one = (cwd) =>
    new Promise((done) => {
      const child = spawn(process.execPath, [BIN, 'claim', String(id)], { cwd, env: box.env });
      let err = '';
      child.stderr.on('data', (chunk) => {
        err += chunk;
      });
      child.on('close', (code) => done({ cwd, code, err }));
    });
  return Promise.all([one(first), one(second)]);
}

test('cli.journeys-spec-e2e-next.verify-runs-at-the-submitted-commit: verify runs at the submitted commit, against the criterion frozen at claim [V3, V7, V9, V19]', async t => {
  const box = project();
  await fixtureAdd(box.runIn, box.repo, 'web', 'Page', '--specs', 'G1', '--criterion', 'renders a heading');
  await box.runIn(box.web, 'claim', '1');
  await commitFile(box, box.web, 'web/a.html', '<h1>Hi</h1>', 'feat(web): page [G1]');
  // A pulled submit returns queued; settle its gate before a verdict reads the item [V4,C7,#7897].
  const first = await box.runIn(box.web, 'submit', '1', '--json');
  assert.equal(first.code, 0, first.err + first.out);
  assert.equal((await settleSubmit(t, { repo: box.repo, env: box.env, run: box.runIn }, JSON.parse(first.out))).gate.green, true);
  assert.match((await box.runIn(box.web, 'verify', '1', 'accept')).err, /SELF_VERIFY/);
  const unsaid = await box.runIn(box.repo, 'verify', '1', 'accept', '--note', 'ran it');
  assert.match(unsaid.err, /MAIN_IS_COORDINATOR\] this is the main checkout, so this verdict would be the coordinator's/);
  assert.match(unsaid.err, new RegExp(`Agent worktrees: web-1 \\(fixture-model\\) at ${box.web}`));
  assert.match((await box.runIn(box.web, 'verify', '1', 'accept', '--as', 'coordinator')).err, /USAGE.*only in the main checkout/);
  box.git(box.repo, 'merge', '-q', '--ff-only', 'web/one');
  writeFileSync(join(box.repo, 'SPEC.md'), SPEC.replace('The page renders.', 'The page renders a heading.'));
  assert.equal((await box.runIn(box.repo, 'spec', 'approve', 'G1')).code, 0);
  box.git(box.repo, 'commit', '-qam', 'docs: tighten G1');
  assert.match((await box.runIn(box.repo, 'verify', '1', 'accept', '--as', 'coordinator')).err, /CRITERIA_CHANGED/);
  assert.match((await box.runIn(box.repo, 'refreeze', '1')).out, /refrozen/);
  box.git(box.web, 'merge', '-q', '--ff-only', 'main');
  assert.equal((await box.runIn(box.web, 'claim', '1')).code, 0);
  const refrozenItem = `${box.web}-item-1`;
  assert.equal((await commitFile(box, refrozenItem, 'web/a.html', '<h1>Hi again</h1>', 'feat(web): update page [G1]')).status, 0);
  const resubmitted = await box.runIn(refrozenItem, 'submit', '1', '--json');
  assert.equal(resubmitted.code, 0, resubmitted.err || resubmitted.out);
  assert.equal((await settleSubmit(t, { repo: box.repo, env: box.env, run: box.runIn }, JSON.parse(resubmitted.out))).gate.green, true);
  const comparison = await settledComparison({ ...box, run: box.runIn }, 1, { signal: t.signal });
  assert.equal(comparison.status, 'complete');
  assert.deepEqual([comparison.files, comparison.head.id, comparison.base.id, comparison.newRed, comparison.fixed], [[], null, null, null, null], 'the genuine empty selection retains incomplete case coverage, independently of its green gate');
  const submittedHead = JSON.parse((await box.runIn(box.repo, 'show', '1', '--json')).out).item_commit;
  // verify.reviewFolder (on by default): the checks run in a detached folder at the submitted commit, so the checkout that is not at it stays where it is [C7].
  const mainHead = box.git(box.repo, 'rev-parse', 'HEAD').trim();
  assert.notEqual(mainHead, submittedHead);
  assert.match((await box.runIn(box.repo, 'verify', '1', 'accept', '--as', 'coordinator')).err, /PROOF_REQUIRED/);
  assert.match((await box.runIn(box.repo, 'verify', '1', 'accept', '--as', 'coordinator', '--note', 'removed the heading; the page test failed')).out, /verified #1: CRITERION_MET/);
  assert.equal(box.git(box.repo, 'rev-parse', 'HEAD').trim(), mainHead, 'the seat checkout is untouched by the verdict');
  assert.equal(existsSync(join(box.repo, '.git', 'pullboard-review-folders')), true, 'the checks ran in a review folder');
  const show = (await box.runIn(box.repo, 'show', '1')).out;
  assert.match(show, /G1: The page renders a heading\./);
  assert.match(show, /ACCEPT CRITERION_MET by coordinator/);
  const ledger = (await box.runIn(box.repo, 'ledger')).out;
  assert.match(ledger, /1 verified by a second agent/);
  assert.match(ledger, /\| 1 \| web \| Page \| G1 \| web-1 \(fixture-model\) \| coordinator \(unknown\) \|/);
});

test('cli.journeys-spec-e2e-next.two-agents-racing-for-one-item: two agents racing for one item: exactly one wins, every time [B2]', async () => {
  const box = project();
  const second = join(box.dir, 'web-2');
  box.git(box.repo, 'worktree', 'add', '-q', second, '-b', 'web/two');
  assert.match((await fixtureJoin(box.runIn, second, 'web', '--route', 'strong')).out, /joined as web-2/);
  for (let round = 1; round <= 6; round += 1) {
    await fixtureAdd(box.runIn, box.repo, 'web', `Item ${round}`);
    const results = await race(box, box.web, second, round);
    const winners = results.filter((result) => result.code === 0);
    const losers = results.filter((result) => result.code !== 0);
    assert.equal(winners.length, 1, `round ${round}: ${JSON.stringify(results)}`);
    assert.match(losers[0].err, /HELD/);
    assert.equal((await box.runIn(winners[0].cwd, 'release', String(round), '--reason', 'BLOCKED')).code, 0);
  }
});

test('cli.journeys-spec-e2e-next.next-verify-can-reserve-a-named: next --verify can reserve a named submitted review and default to the lowest free one [V15]', async () => {
  const box = project();
  const reviewers = [];
  for (const name of ['api-1', 'api-2']) {
    const path = join(box.dir, name);
    box.git(box.repo, 'worktree', 'add', '-q', '--detach', path);
    const joined = await fixtureJoin(box.runIn, path, 'api', '--route', 'strong');
    assert.equal(joined.code, 0, joined.err);
    reviewers.push(path);
  }
  const board = openBoard(join(box.repo, '.git', 'pullboard', 'board.sqlite'));
  let first;
  let second;
  try {
    const commit = box.git(box.repo, 'rev-parse', 'HEAD');
    const tree = box.git(box.repo, 'rev-parse', 'HEAD^{tree}');
    /** Create and submit an item through the real SQLite board state. */
    const submit = (title) => {
      const id = store.addItem(board, { by: 'coordinator', lane: 'web', title });
      store.claim(board, id, {
        agentId: 'web-1', lane: 'web', leaseMs: 60 * 60_000,
        freeze: (item) => ({ text: item.item_title, digest: `digest:${item.item_title}` }),
      });
      submitFixture(board, id, { agentId: 'web-1', commit, tree });
      return id;
    };
    first = submit('First review');
    second = submit('Second review');
  } finally {
    store.closeBoard(board);
  }

  const named = await box.runIn(reviewers[0], 'next', '--verify', String(second));
  assert.equal(named.code, 0, named.err);
  assert.match(named.out, new RegExp(`next to verify: #${second} Second review, built by web-1`));
  // verify.reviewFolder (on by default): next --verify names a detached folder at the submitted commit and leaves this checkout alone [C7].
  const folderLine = named.out.match(/review folder at that commit: (\S+) \(read it there; this checkout is untouched\)/);
  assert.ok(folderLine, named.out);
  assert.equal(box.git(folderLine[1], 'rev-parse', 'HEAD').trim(), box.git(box.repo, 'rev-parse', 'HEAD').trim());
  const namedJson = await box.runIn(reviewers[0], 'next', '--verify', String(second), '--json');
  assert.equal(namedJson.code, 0, namedJson.err);
  const result = JSON.parse(namedJson.out);
  assert.equal(result.version, 1);
  assert.equal(result.item.item_id, second);
  assert.equal(result.review, true);
  assert.equal(result.held, false);
  assert.deepEqual(result.shared, []);
  const reserved = openBoard(join(box.repo, '.git', 'pullboard', 'board.sqlite'));
  try {
    assert.equal(store.getItem(reserved, second).item_review_by, 'api-1', 'the named item is reserved for the caller');
  } finally {
    store.closeBoard(reserved);
  }

  const held = await box.runIn(reviewers[1], 'next', '--verify', String(second));
  assert.equal(held.code, 1, held.out);
  assert.match(held.err, /REVIEW_HELD/);
  const builder = await box.runIn(box.web, 'next', '--verify', String(first));
  assert.equal(builder.code, 1, builder.out);
  assert.match(builder.err, /SELF_VERIFY/);

  const lowest = await box.runIn(reviewers[1], 'next', '--verify');
  assert.equal(lowest.code, 0, lowest.err);
  assert.match(lowest.out, new RegExp(`next to verify: #${first} First review, built by web-1`));
});

test('cli.journeys-spec-e2e-next.a-deleted-spec-row-is-refused: a deleted spec row is refused at commit; spec check finds any id gone from history or cited [S8, S9]', async () => {
  const box = project();
  const spec = join(box.repo, 'SPEC.md');
  writeFileSync(spec, SPEC.replace(/- G2 .*\n/, ''));
  box.git(box.repo, 'add', 'SPEC.md');
  const refused = await box.tryGit(box.repo, 'commit', '-q', '-m', 'docs(spec): drop the api row');
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /SPEC.md: G2 is gone; ids are permanent: keep the row and mark it wont/);
  box.git(box.repo, 'commit', '-q', '--no-verify', '-m', 'docs(spec): drop the api row');
  box.git(box.repo, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'feat(web): ghost [G7]');
  writeFileSync(spec, `${SPEC.replace(/- G2 .*\n/, '')}- G3 [draft, must] Not committed yet.\n`);
  // Intake reads committed main (#12991), so the row is on main while the item is filed, then leaves it again: it was never committed on any kept history.
  box.git(box.repo, 'commit', '-q', '--no-verify', '-am', 'docs(spec): a row that will not stay');
  assert.equal((await fixtureAdd(box.runIn, box.repo, 'web', 'Uses G3', '--specs', 'G3')).code, 0);
  box.git(box.repo, 'reset', '-q', 'HEAD~1');
  writeFileSync(spec, SPEC.replace(/- G2 .*\n/, ''));
  const check = await box.runIn(box.repo, 'spec', 'check');
  assert.equal(check.code, 1);
  assert.match(check.out, /SPEC.md: G2 error: was committed in [0-9a-f]{12} and is gone/);
  // Since 0.9.6 a commit that cites an id the spec never had is a warning: history keeps the citation.
  assert.match(check.out, /SPEC.md: G7 warning: commit [0-9a-f]{7,} cites it, but it was never in the spec/);
  assert.match(check.out, /SPEC.md: G3 error: item #1 cites it, but it was never committed/);
  writeFileSync(spec, `${SPEC.replace('- G2 [approved, must]', '- G2 [wont, must]')}- G3 [retired] Planned before the spec settled.\n- G7 [retired] Cited by mistake.\n`);
  const fixed = await box.runIn(box.repo, 'spec', 'check');
  assert.equal(fixed.code, 0, fixed.out);
  box.git(box.repo, 'add', 'SPEC.md');
  assert.equal((await box.tryGit(box.repo, 'commit', '-q', '-m', 'docs(spec): keep every id')).status, 0);
  const cited = await commitFile(box, box.repo, 'docs/api.md', 'x', 'feat(api): call the api [G2]');
  assert.notEqual(cited.status, 0);
  assert.match(cited.stderr, /G2 is marked won't build/);
});


test('cli.comparison-settle.current-source-terminal: #12958 clause 1: samples read an actual terminal comparison; clause 2: delayed genuine completion preserves empty selection with unrecorded reads [C7]', async t => {
  const box = project();
  await fixtureAdd(box.runIn, box.repo, 'web', 'Comparison observation', '--specs', 'G1', '--criterion', 'keeps its comparison evidence');
  assert.equal((await box.runIn(box.web, 'claim', '1')).code, 0);
  assert.equal((await commitFile(box, box.web, 'web/comparison.html', '<h1>Comparison</h1>', 'feat(web): comparison fixture [G1]')).status, 0);
  const submitted = await box.runIn(box.web, 'submit', '1', '--json');
  assert.equal(submitted.code, 0, submitted.err + submitted.out);
  assert.equal((await settleSubmit(t, { repo: box.repo, env: box.env, run: box.runIn }, JSON.parse(submitted.out))).gate.green, true);
  let completed = false, reads = 0, observed, release, terminal;
  const terminalObservation = new Promise(resolve => { observed = resolve; });
  const delivery = new Promise(resolve => { release = resolve; });
  t.after(release);
  const run = () => assert.fail('settlement must not append a journey call');
  run.read = async (root, ...args) => {
    assert.deepEqual(args, ['show', '1', '--json', '--no-next']);
    reads++;
    const answer = await box.runIn.read(root, ...args);
    const doc = JSON.parse(answer.out);
    if (doc.comparison?.status === 'complete') {
      assert.equal(doc.comparison.source, doc.item_commit);
      assert.equal(doc.comparison.digest, doc.item_frozen_digest);
      terminal = doc.comparison;
      observed();
      await delivery; // Hold only delivery of the real private worker's durable record, never fabricate its status.
    }
    return answer;
  };
  const waiting = settledComparison({ repo: box.repo, run }, 1, { signal: t.signal }).then(value => { completed = true; return value; });
  await Promise.race([terminalObservation, waiting.then(() => { if (!terminal) assert.fail('completion arrived before its record was delivered'); })]);
  assert.equal(completed, false, 'a delayed genuine terminal observation cannot settle the sample early');
  release();
  assert.deepEqual(await waiting, terminal);
  assert.deepEqual([terminal.files, terminal.head.id, terminal.base.id, terminal.newRed, terminal.fixed], [[], null, null, null, null], 'genuine empty selection retains unobserved case differences rather than inventing successful executions');
  assert.ok(reads >= 1);
});
