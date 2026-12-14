/** spec check tolerates a committed list of ids kept once in DOCTRINE.md beside SPEC.md, with no rename in history, and still refuses any other duplicate [A5,C7]. */
/** @pullboard-test-input source-cell apps/cli spec config */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { specBoxInProcess } from '../../../fixtures/spec/box.js';

/** A doctrine sharing G1 with the fixture SPEC.md, as Pullboard's own shares C1-C6, S1 and S2. */
const DOCTRINE = '# Doctrine\n\n## G\n- G1 [draft] A rule kept from before the rename.\n';

/** Commit the known-duplicate list naming `ids` for DOCTRINE.md. */
function commitKnown(box, ids) {
  mkdirSync(join(box.root, '.pullboard'), { recursive: true });
  writeFileSync(join(box.root, '.pullboard/known-duplicate-ids.json'), JSON.stringify({ why: 'fixture', files: { 'DOCTRINE.md': ids } }));
  box.git('add', '-A');
  box.git('-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'chore: known duplicate ids');
}

test('cli.io-commands-spec-known-duplicates.listed-id-is-known-with-no-history: clause 1: with no rename in history, a duplicate id is an error until the committed list names it, then a known warning [A5,C7]', async t => {
  const box = await specBoxInProcess(t, { practiceName: 'DOCTRINE.md', practice: DOCTRINE });
  const before = await box.spec('check');
  assert.equal(before.status, 1, before.stdout);
  assert.match(before.stdout, /DOCTRINE\.md:4 G1 error: duplicate id; also appears at SPEC\.md:6/u);
  commitKnown(box, ['G1']);
  const after = await box.spec('check');
  assert.equal(after.status, 0, `${after.stdout}\n${after.stderr}`);
  assert.match(after.stdout, /DOCTRINE\.md:4 G1 warning: known duplicate id; also appears at SPEC\.md:6/u);
});

test('cli.io-commands-spec-known-duplicates.new-duplicate-still-errors: clause 2: an id the list does not name, or a second copy of a listed id, is still a duplicate error [A5,C7]', async t => {
  const box = await specBoxInProcess(t, { practiceName: 'DOCTRINE.md', practice: `${DOCTRINE}- K1 [draft] A new rule reusing a SPEC id.\n` });
  commitKnown(box, ['G1']);
  const unlisted = await box.spec('check');
  assert.equal(unlisted.status, 1, unlisted.stdout);
  assert.match(unlisted.stdout, /DOCTRINE\.md:5 K1 error: duplicate id; also appears at SPEC\.md:11/u);
  assert.match(unlisted.stdout, /DOCTRINE\.md:4 G1 warning: known duplicate id/u);
  writeFileSync(join(box.root, 'DOCTRINE.md'), `${DOCTRINE}- G1 [draft] A second copy.\n`);
  const second = await box.spec('check');
  assert.equal(second.status, 1, second.stdout);
  assert.match(second.stdout, /DOCTRINE\.md:\d G1 error: duplicate id/u);
});

test('cli.io-commands-spec-known-duplicates.uncommitted-list-is-ignored: clause 3: the list counts only once committed on the trunk, so a change cannot excuse its own new duplicate [A5,C7]', async t => {
  const box = await specBoxInProcess(t, { practiceName: 'DOCTRINE.md', practice: DOCTRINE });
  mkdirSync(join(box.root, '.pullboard'), { recursive: true });
  writeFileSync(join(box.root, '.pullboard/known-duplicate-ids.json'), JSON.stringify({ why: 'fixture', files: { 'DOCTRINE.md': ['G1'] } }));
  const result = await box.spec('check');
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /DOCTRINE\.md:4 G1 error: duplicate id/u);
});
