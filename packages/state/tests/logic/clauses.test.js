/** A check-less accept reads ticks a caller proved carry the same work as the submitted head, and nothing else [C7,#11162]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checklistEvidenceProblem } from '../../src/logic/clauses.js';
import { clauseInspectionSummary } from '../../src/logic/clauses.js';
import { criterionClauses } from '../../src/logic/clauses.js';
import { requireCriterionEvidence } from '../../src/logic/evidence.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const bar = '1. the reader is exported from packages/config/index.js [command]\n2. the setting is described in packages/config/src/io/settings/descriptions.js [command]';
const item = { item_id: 88, item_owner: 'seat-b', item_built_by: 'seat-b', item_check: '', item_criterion: bar };
const ticks = (by, head) => [1, 2].map(number => ({ type: 'fact', kind: 'note', by, text: `clause ${number} [command]: git grep -n reader packages/config/index.js run on ${head.slice(0, 12)}` }));

test('state.logic-clauses.same-work-head-counts: clause 1: a tick citing a sha in sameWorkHeads counts as if it cited head, for a check-less item ticked at A by an earlier holder [C7,#11162]', () => {
  const thread = ticks('seat-a', A);
  assert.equal(checklistEvidenceProblem(item, thread, { head: B, sameWorkHeads: [A] }), null);
});

test('state.logic-clauses.no-same-work-still-refuses: clause 2: with no sameWorkHeads, an empty list or a list omitting A, the item still refuses CLAUSE_UNTICKED, and a tick written before the criterion was edited never counts [C7,#11162]', () => {
  const thread = ticks('seat-a', A);
  for (const heads of [{ head: B }, { head: B, sameWorkHeads: [] }, { head: B, sameWorkHeads: ['c'.repeat(40)] }]) {
    const problem = checklistEvidenceProblem(item, thread, heads);
    assert.equal(problem?.code, 'CLAUSE_UNTICKED');
    assert.match(problem.message, /clause 1 .*has no evidence/u);
    assert.match(problem.message, /clause 2 .*has no evidence/u);
  }
  const edited = [...ticks('seat-b', B), { type: 'move', detail: { criterion: `${bar}\n3. something new in packages/config/index.js [command]` } }];
  assert.equal(checklistEvidenceProblem({ ...item, item_criterion: `${bar}\n3. something new in packages/config/index.js [command]` }, edited, { head: B })?.code, 'CLAUSE_UNTICKED');
});

test('state.logic-clauses.summary-names-an-unticked-clause: clause 1: clauseInspectionSummary names a clause with no tick and no gate-run file as no evidence, keeps the ticked clause as before, and does not throw [C7,#11966]', () => {
  const both = { ...item, item_criterion: '1. the reader is exported [command]\n2. the setting is described [command]' };
  const thread = [{ type: 'fact', kind: 'note', by: 'seat-b', text: `clause 1 [command]: git grep -n reader packages/config/index.js run on ${A.slice(0, 12)}` }];
  assert.equal(clauseInspectionSummary(both, thread, { head: A }), `inspection, clause by clause: 1. the reader is exported [command] -> command: git grep -n reader packages/config/index.js run on ${A.slice(0, 12)} | 2. the setting is described [command] -> no evidence`);
});

test('state.logic-clauses.numbers-in-prose-are-not-clauses: clause 1: a number inside a clause, as in "(403, 404, 409, 422) keeps" or "0.2.0 · 2. Dezember", is not a clause number, so requireCriterionEvidence accepts the tagged bar and never names clause 422 or clause 2 [C7,#61]', () => {
  const codes = '1. every refusal (403, 404, 409, 422) keeps its JSON body [test]';
  assert.deepEqual(criterionClauses(codes, { single: true }).map(clause => [clause.number, clause.kind]), [[1, 'test']]);
  assert.doesNotThrow(() => requireCriterionEvidence(codes));
  const date = '1. the footer reads Version 0.2.0 · 2. Dezember 2026 [screenshot]';
  assert.deepEqual(criterionClauses(date, { single: true }).map(clause => [clause.number, clause.kind]), [[1, 'screenshot']]);
  assert.doesNotThrow(() => requireCriterionEvidence(date));
  // Unnumbered prose with such a number has no clause at all, so it never reads as clause 422.
  assert.deepEqual(criterionClauses('every refusal (403, 404, 409, 422) keeps its JSON body', { single: true }), []);
  assert.doesNotThrow(() => requireCriterionEvidence('every refusal (403, 404, 409, 422) keeps its JSON body'));
});

test('state.logic-clauses.clause-starts-still-split: clause 2: a number at a clause start still opens a clause: after a line break, an evidence tag (alone or with a comma), a period, a semicolon or a colon, and an untagged numbered clause is still refused CLAUSE_EVIDENCE_REQUIRED [C7,#61]', () => {
  for (const bar of ['1. a holds [test]\n2. b holds [command]', '1. a holds [test] 2. b holds [command]', '1. a holds [test], 2. b holds [command]',
    '1. a holds [test]; 2. b holds [command]', '1. a holds [test]. 2. b holds [command]', 'After this item: 1. a holds [test] 2. b holds [command]']) {
    assert.deepEqual(criterionClauses(bar, { single: true }).map(clause => [clause.number, clause.kind]), [[1, 'test'], [2, 'command']], bar);
  }
  assert.throws(() => requireCriterionEvidence('1. a holds [test]\n2. no tag here'), error => error.code === 'CLAUSE_EVIDENCE_REQUIRED' && /clause 2 /u.test(error.message));
});
