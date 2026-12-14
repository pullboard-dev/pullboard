/** @pullboard-test-input source-cell store */
/** The gate's clause tick notes are written by one store export, and the inspection of a green submission writes the same ones [C7,V4,#62]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as store from '../../../index.js';
import { cellBoard } from '../../fixtures/cell.js';

// fixture-subject: addItem (a store unit test of the tick notes over a seeded item; the board is opened through the kit)

const FILE = 'tests/page.test.js';
const HEAD = 'c'.repeat(40);
const freeze = () => ({ text: '{}', digest: 'synthetic-gate-tick-notes' });

/** A claimed item whose only [test] clause names FILE. */
function fixture(t) {
  const board = cellBoard(t, ':memory:');
  store.register(board, { lane: 'coordinator', path: '/repo' });
  const builder = store.register(board, { lane: 'core', path: '/builder', route: 'mid' });
  const id = store.addItem(board, { by: 'coordinator', lane: 'core', title: 'Gate tick fixture', criterion: `1. ${FILE} passes [test]`, specIds: ['C7'], route: 'mid', brief: 'Files: src/a.js\nTest: one named case', check: 'true' });
  store.claim(board, id, { agentId: builder, lane: 'core', leaseMs: 3_600_000, freeze });
  const run = (call, outcomes, gateFiles = new Set([FILE])) => {
    const texts = [];
    call(board, id, { gateFiles, outcomes, head: HEAD, green: true }, text => texts.push(text));
    return texts;
  };
  return { board, id, run };
}

const PASSED = [{ file: FILE, name: 'renders the page', passed: true, skipped: false }];

test('store.io-board-submit.gate-tick-notes-append: clause 1: gateTickNotes appends a gate-run tick note for a [test] clause whose named file the gate ran green [C7,V4,#62]', t => {
  const texts = fixture(t).run(store.gateTickNotes, PASSED);
  assert.equal(texts.length, 1);
  assert.equal(texts[0], `clause 1 [test]: gate run of ${FILE} green at ${HEAD.slice(0, 12)}: 1 case passed (renders the page)`);
});

test('store.io-board-submit.gate-tick-notes-unproved: clause 2: gateTickNotes appends no note for a clause whose named file ran red, was skipped or did not run [C7,V4,#62]', t => {
  const f = fixture(t);
  assert.deepEqual(f.run(store.gateTickNotes, [{ ...PASSED[0], passed: false }]), [], 'red');
  assert.deepEqual(f.run(store.gateTickNotes, [{ ...PASSED[0], skipped: true }]), [], 'skipped');
  assert.deepEqual(f.run(store.gateTickNotes, [], new Set()), [], 'did not run');
});

test('store.io-board-submit.inspection-notes-unchanged: clause 3: clauseInspectionNotes on a green submission appends the same gate tick notes before its inspection summary [C7,V4,#62]', t => {
  const f = fixture(t);
  const tick = f.run(store.gateTickNotes, PASSED);
  const texts = f.run(store.clauseInspectionNotes, PASSED);
  assert.deepEqual(texts.slice(0, tick.length), tick);
  assert.match(texts[tick.length], /^inspection, clause by clause: /u);
});
