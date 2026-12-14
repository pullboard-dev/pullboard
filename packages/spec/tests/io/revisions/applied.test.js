/** @pullboard-test-input source-cell packages/spec */
/** An approved spec revision whose proposed row already stands in SPEC.md counts as applied and leaves Rulings [C7,#57]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../../../index.js';
import { personNeeds } from '../../../index.js';
import { projectSpecRevisions } from '../../../index.js';

const SOURCE = '- G1 [approved, must] The board answers in one second. | gate: packages/a/tests/a.test.js';
const REPLACEMENT = '- G1 [approved, must] The board answers in half a second. | gate: packages/a/tests/a.test.js';
const draft = { id: 'G9', revises: 'G1', target: 'spec', file: 'SPEC.md', source: SOURCE, replacement: REPLACEMENT,
  text: 'The board answers in half a second.', gate: 'packages/a/tests/a.test.js', status: 'approved', reason: 'tighter' };
const rows = line => parseSpec(`# Spec\n\n## G\n${line}\n`).rows;
const revisionNeeds = state => personNeeds(state).filter(need => need.kind === 'spec-revision');

test('spec.io-revisions-applied.text-in-spec-leaves-rulings: clause 1: an approved revision with applied unset and no pending decision record, whose proposed row is word for word in SPEC.md, is not projected and personNeeds lists no spec-revision for it [C7,#57]', () => {
  const approved = { ...draft, decision: 'approve' };
  const state = projectSpecRevisions({ spec: rows(REPLACEMENT) }, [approved], []);
  assert.deepEqual(state.specRevisions, []);
  assert.deepEqual(revisionNeeds(state), []);
  // An applied approval record on its own already closed it; with the text in SPEC.md it stays closed with no record at all.
  const recorded = projectSpecRevisions({ spec: rows(REPLACEMENT) }, [draft], [{ decision: 'approve', revision: { proposal: 'G9' }, applied: false, event: 4 }]);
  assert.deepEqual(recorded.specRevisions, []);
});

test('spec.io-revisions-applied.pending-and-undecided-stay: clause 2: an approved revision whose row in SPEC.md still has the old text stays as "approved; pending spec apply", and an undecided one stays to approve or decline even when its text is in SPEC.md [C7,#57]', () => {
  const pending = projectSpecRevisions({ spec: rows(SOURCE) }, [{ ...draft, decision: 'approve' }], []);
  assert.deepEqual(pending.specRevisions.map(revision => revision.id), ['G9']);
  assert.equal(revisionNeeds(pending)[0].what, 'approved; pending spec apply');
  const undecided = projectSpecRevisions({ spec: rows(REPLACEMENT) }, [draft], []);
  assert.deepEqual(undecided.specRevisions.map(revision => revision.id), ['G9']);
  assert.equal(revisionNeeds(undecided)[0].what, 'approve or decline revision');
  // A different gate is not the approved row, so it is still pending.
  const gate = projectSpecRevisions({ spec: rows(REPLACEMENT.replace('a.test.js', 'b.test.js')) }, [{ ...draft, decision: 'approve' }], []);
  assert.deepEqual(gate.specRevisions.map(revision => revision.id), ['G9']);
});
