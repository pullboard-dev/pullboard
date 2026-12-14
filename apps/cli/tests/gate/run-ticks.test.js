/** A green gate that ran a [test] clause's test ticks the clause before its submission is checked, so submit is not refused CLAUSE_UNTICKED (#62) [C7,V4]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as store from '../../../../packages/store/index.js';
import { addItem } from '../../../../packages/store/index.js';
import { cellBoard } from '../../../../packages/board/tests/fixtures/cell-board.js';
import { cellSeat } from '../../../../packages/store/tests/fixtures/cell.js';
import { clauseInspectionProblem } from '../../../../packages/state/index.js';
import { tickGateProvedClauses } from '../../../../packages/api/index.js';

const HOUR = 3_600_000;
const HEAD = 'a'.repeat(40);

/** A claimed item with the given criterion and frozen check, held by core-1. */
function fixture(t, criterion, check = 'true') {
  const board = cellBoard(t, ':memory:');
  cellSeat(board, { lane: 'coordinator', path: '/fixture/main' });
  cellSeat(board, { lane: 'core', path: '/fixture/builder' });
  const id = addItem(board, { by: 'coordinator', lane: 'core', title: 'Gate run tick fixture', criterion, route: 'mid', brief: 'Files: src/a.js\nTest: one named case', check });
  store.claim(board, id, { agentId: 'core-1', lane: 'core', leaseMs: 2 * HOUR, freeze: item => ({ text: item.item_criterion, digest: 'gate-run-ticks' }) });
  return { board, id };
}

/** A pulled gate receipt: one phase with its status and case outcomes, and the proof files the gate's analysis selected. */
function receipt({ outcomes, proofFiles = [], status = 0 }) {
  return { gate: { green: status === 0, analysis: { proofFiles }, phases: [{ role: 'check', status, testOutcomes: outcomes }] } };
}

/** The settle's pre-submit ticks for this receipt, then the clause problem as the submit move reads it: the gate's proof files only, no green proof receipt. */
function settle({ board, id }, gate) {
  tickGateProvedClauses(board, { id, receipt: gate, head: HEAD, agentId: 'core-1' });
  const proofFiles = new Set(gate.gate.analysis.proofFiles);
  return clauseInspectionProblem(store.getItem(board, id), store.itemThread(board, id), { head: HEAD, gateFiles: proofFiles });
}

/** The gate tick notes on the item's thread. */
const gateNotes = ({ board, id }) => store.itemThread(board, id).filter(entry => entry.type === 'fact' && /^clause \d+ \[test\]: gate run of /u.test(String(entry.text))).map(entry => entry.text);

test('cli.io-gate-run-ticks.file-run-outside-proof-ticks: clause 1: a green gate whose check phase ran the test file a [test] clause names ticks it before the submit, though the file is not among its proof files [C7,#62,clause 1]', t => {
  const f = fixture(t, '1. test/page.test.js passes [test]');
  const control = clauseInspectionProblem(store.getItem(f.board, f.id), store.itemThread(f.board, f.id), { head: HEAD, gateFiles: new Set() });
  assert.equal(control.code, 'CLAUSE_UNTICKED', 'control: with no tick and no proof file the clause is refused');
  const outcomes = [{ file: 'test/page.test.js', name: 'page.render.title: shows the title', passed: true, skipped: false }];
  assert.equal(settle(f, receipt({ outcomes, proofFiles: ['test/other.test.js'] })), null, 'the gate tick satisfies the submit inspection');
  assert.deepEqual(gateNotes(f), [`clause 1 [test]: gate run of test/page.test.js green at ${HEAD.slice(0, 12)}: 1 case passed (page.render.title: shows the title)`]);
});

test('cli.io-gate-run-ticks.case-named-clause-ticks: clause 1: a green gate ticks a [test] clause that names its case by stable ID, not by file, as a green pullboard test run ticks it [C7,#62,clause 1]', t => {
  const f = fixture(t, '1. page.render.title shows the page title [test]');
  const outcomes = [{ file: 'test/page.test.js', name: 'page.render.title: shows the title', passed: true, skipped: false },
    { file: 'test/page.test.js', name: 'page.render.body: shows the body', passed: true, skipped: false }];
  assert.equal(settle(f, receipt({ outcomes })), null);
  assert.deepEqual(gateNotes(f), [`clause 1 [test]: gate run of test/page.test.js green at ${HEAD.slice(0, 12)}: 1 case passed (page.render.title: shows the title)`]);
});

test('cli.io-gate-run-ticks.unproved-clause-still-refused: clause 2: a gate that did not run the clause test, ran it red, or skipped its case ticks nothing, and submit is still refused CLAUSE_UNTICKED [C7,#62,clause 2]', t => {
  const other = fixture(t, '1. test/page.test.js passes [test]');
  assert.equal(settle(other, receipt({ outcomes: [{ file: 'test/other.test.js', name: 'other.case: runs', passed: true, skipped: false }] })).code, 'CLAUSE_UNTICKED');
  const red = fixture(t, '1. test/page.test.js passes [test]');
  assert.equal(settle(red, receipt({ outcomes: [{ file: 'test/page.test.js', name: 'page.render.title: shows the title', passed: false, skipped: false }] })).code, 'CLAUSE_UNTICKED');
  const skipped = fixture(t, '1. page.render.title shows the page title [test]');
  assert.equal(settle(skipped, receipt({ outcomes: [{ file: 'test/page.test.js', name: 'page.render.title: shows the title', passed: false, skipped: true }] })).code, 'CLAUSE_UNTICKED');
  for (const f of [other, red, skipped]) assert.deepEqual(gateNotes(f), [], 'no gate tick is written');
  const command = fixture(t, '1. test/page.test.js prints 3 [command]');
  assert.equal(settle(command, receipt({ outcomes: [{ file: 'test/page.test.js', name: 'page.render.title: shows the title', passed: true, skipped: false }] })).code, 'CLAUSE_UNTICKED', 'only a [test] clause is ticked by the gate');
});

test('cli.io-gate-run-ticks.hand-note-keeps-gate-tick: clause 1: a later hand-written note does not hide the gate tick, as it never hides a green pullboard test run [C7,#62,clause 1]', t => {
  const f = fixture(t, '1. test/page.test.js passes [test]');
  assert.equal(settle(f, receipt({ outcomes: [{ file: 'test/page.test.js', name: 'page.render.title: shows the title', passed: true, skipped: false }] })), null);
  store.appendFact(f.board, f.id, { agentId: 'core-1', kind: 'note', text: 'clause 1 [test]: looks right to me' });
  assert.equal(clauseInspectionProblem(store.getItem(f.board, f.id), store.itemThread(f.board, f.id), { head: HEAD, gateFiles: new Set() }), null);
});
