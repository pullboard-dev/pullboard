/** @pullboard-test-input pullboard.json */
/** @pullboard-world-pin: clause 1 reads this repo's pullboard.json to prove Pullboard itself leaves landing badges off. */
/** A real landing refreshes tracked board badge endpoints when the repo opts in with landing.badges, and Pullboard's own repo does not [B3,V1]. */
import assert from 'node:assert/strict';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  after,
  test,
} from 'node:test';
import { createE2eHelpers } from '../../tests/fixtures/e2e.js';
import { settleLand } from '../../tests/fixtures/land/settle.js';
import { settledGateJob } from '../../tests/fixtures/submit/settle.js';

const FIXTURE_MODEL = 'Badge fixture';
const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const e2e = createE2eHelpers();
after(e2e.cleanup);

test("Pullboard's own repo leaves landing badges off, so its landings write no docs/badges files [B3,V1]", () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'pullboard.json'), 'utf8'));
  assert.notEqual(config.landing?.badges, true, 'pullboard.json must not set landing.badges: the repo keeps no badge files');
});

test('landing rewrites stale tracked board badge counts inside the containing merge [B3,V1]', async () => {
  const check = 'node --test --test-reporter=tap web/badge.test.cjs';
  const box = e2e.project(check, e2e.sandbox({ declareFamilies: true }), { withWorktree: false });
  // These are fresh fixture CLIs; retain native admission while avoiding nested Node worker suppression.
  delete box.env.NODE_TEST_CONTEXT;
  // Each seat joins with its own parent session and declared vendor, so the accept counts as independent.
  const web = join(box.dir, 'web-1');
  box.git(box.repo, 'worktree', 'add', '-q', web, '-b', 'web/one');
  const builder = box.run(web, 'join', 'web', '--model', FIXTURE_MODEL, '--parent', 'readme-badge-builder');
  assert.equal(builder.code, 0, builder.err || builder.out);
  const reviewer = box.run(box.repo, 'join', 'coordinator', '--model', FIXTURE_MODEL, '--parent', 'readme-badge-reviewer');
  assert.equal(reviewer.code, 0, reviewer.err || reviewer.out);
  const configPath = join(box.repo, 'pullboard.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  writeFileSync(configPath, JSON.stringify({ ...config, landing: { publish: 'separate', manualOverride: true, badges: true } }, null, 2));
  mkdirSync(join(box.repo, 'docs/badges'), { recursive: true });
  const stale = [
    ['items', { schemaVersion: 1, label: 'pullboard', message: '99 items', color: '2f7d5b' }],
    ['checked', { schemaVersion: 1, label: 'agent-verified', message: '0%', color: '6e7781' }],
  ];
  for (const [name, document] of stale) writeFileSync(join(box.repo, `docs/badges/${name}.json`), JSON.stringify(document, null, 2) + '\n');
  box.git(box.repo, 'add', 'pullboard.json', ...stale.map(([name]) => `docs/badges/${name}.json`));
  box.git(box.repo, 'commit', '-q', '-m', 'test: seed stale tracked badge endpoints');
  box.git(web, 'merge', '-q', '--ff-only', 'main');
  const added = box.run(box.repo, 'add', 'web', 'Refresh tracked badges', '--criterion', 'The native probe passes.',
    '--check', check, '--json');
  assert.equal(added.code, 0, added.err || added.out);
  const id = JSON.parse(added.out).item.item_id;
  assert.equal(box.run(web, 'claim', String(id)).code, 0);
  const committed = e2e.commitFile(box, web, 'web/badge.test.cjs',
    "const { test } = require('node:test'); test('the badge probe passes [G1]', () => {});\n", 'test(web): badge probe [G1]');
  assert.equal(committed.status, 0, committed.stderr);
  const commit = box.git(web, 'rev-parse', 'HEAD');
  const submitted = box.run(web, 'submit', String(id));
  assert.equal(submitted.code, 0, submitted.err || submitted.out);
  // Under pull the gate runs the real probe on a runner; the item reaches review once its receipt is green, so wait for that settle [C7].
  await settledGateJob(box, id);
  assert.equal(JSON.parse(box.run(box.repo, 'show', String(id), '--json').out).item_status, 'submitted', 'the green pulled gate put the item in review');
  box.git(box.repo, 'switch', '-q', '--detach', commit);
  try {
    const accepted = box.run(box.repo, 'verify', String(id), 'accept', '--as', 'coordinator', '--note', 'The real native probe passed.');
    assert.equal(accepted.code, 0, accepted.err || accepted.out);
  } finally { box.git(box.repo, 'switch', '-q', 'main'); }
  const before = box.git(box.repo, 'rev-parse', 'HEAD');
  for (const [name, document] of stale) assert.deepEqual(JSON.parse(box.git(box.repo, 'show', `HEAD:docs/badges/${name}.json`)), document);
  const result = box.run(box.repo, 'land', '--json');
  assert.equal(result.code, 0, result.err || result.out);
  // The pulled land offers a runner job; settleLand reads its receipt in the inline shape [C7].
  const landed = await settleLand(box, JSON.parse(result.out));
  assert.deepEqual(landed.landed, [id]);
  const item = JSON.parse(box.run(box.repo, 'show', String(id), '--json').out);
  assert.equal(item.item_merged_commit, landed.batch.tip);
  assert.deepEqual(box.git(box.repo, 'rev-list', '--parents', '-n', '1', landed.batch.tip).split(' '),
    [landed.batch.tip, before, commit], 'the refresh preserves both real merge parents');
  for (const [name, label, message, color] of [
    ['items', 'pullboard', '1 items', '2f7d5b'], ['checked', 'agent-verified', '100%', '6e7781'],
  ]) {
    assert.deepEqual(JSON.parse(box.git(box.repo, 'show', `${landed.batch.tip}:docs/badges/${name}.json`)),
      { schemaVersion: 1, label, message, color },
      'the landed commit replaces the stale count with the actual independent board count');
  }
  assert.equal(box.git(box.repo, 'rev-parse', 'HEAD'), landed.batch.tip);
  assert.equal(box.git(box.repo, 'status', '--porcelain'), '', 'the refreshed endpoints are committed');
});
