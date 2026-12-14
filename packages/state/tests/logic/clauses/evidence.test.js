/** A gate run's tick note counts as recorded run evidence, and nothing weaker does [C7]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clauseInspectionProblem } from '../../../index.js';
import { clauseTicks } from '../../../index.js';

const HEAD = 'a'.repeat(40);
const item = criterion => ({ item_id: 1, item_owner: 'me', item_criterion: criterion, item_check: '' });
const note = text => ({ type: 'fact', kind: 'note', by: 'me', text });

test('state.logic-clauses-evidence.gate-run-note-counts: clause 1: a gate run tick note is recorded run evidence with no CLAUSE_UNTICKED [C7]', () => {
  const thread = [note(`clause 1 [test]: gate run of packages/x/tests/a.test.js green at ${HEAD}: all pass`)];
  assert.equal(clauseInspectionProblem(item('1. It works [test]'), thread, { head: HEAD }), null);
});

test('state.logic-clauses-evidence.hand-note-keeps-gate-tick: clause 2: a later hand-written note does not replace a gate run tick [C7]', () => {
  const gate = `gate run of packages/x/tests/a.test.js green at ${HEAD}`;
  const thread = [note(`clause 2 [test]: ${gate}`), note('clause 2 [test]: it looked fine to me')];
  assert.equal(clauseTicks(thread, 'me', { head: HEAD }).get(2).evidence, gate);
});

test('state.logic-clauses-evidence.other-note-still-unticked: clause 3: a tick that is no recorded run, green file or cited case is still refused [C7]', () => {
  const thread = [note('clause 3 [test]: it looked fine to me')];
  const problem = clauseInspectionProblem(item('3. It works [test]'), thread, { head: HEAD });
  assert.equal(problem?.code, 'CLAUSE_UNTICKED');
});
