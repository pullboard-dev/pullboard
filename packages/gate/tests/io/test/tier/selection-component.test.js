/** @pullboard-test-input source-cell gate landing */
/** @pullboard-test-timing */
/** With gate.componentTier a submit reruns a T2 test only when a front door it reaches changes [C7,#9788]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectTestTiers } from '../../../../heavy.js';
import { submitGatePlan } from '../../../../heavy.js';
import { selectAffectedTests } from '../../../../heavy.js';
import { NARROW_CONFIG } from './frozen.js';
import { CELL_TESTS } from './frozen.js';
import { READS_TEST } from './frozen.js';
import { NAMED_TEST } from './frozen.js';
import { readerCell } from './frozen.js';
import { planWith } from './frozen.js';
import { writeTestTiers } from '../../../../heavy.js';
import { fixture as repository } from '../../../../../landing/tests/fixtures/plan.js';
import { git } from '../../../../../landing/tests/fixtures/plan.js';
import { replayed11202 } from './replay-11202.js';
import { DEFAULT_CANARY } from '../../../../src/io/test/tier/selection.js';
import { firstUndeclaredRead } from '../../../../src/io/test/inputs.js';
import { lex } from '../../../../src/io/scan.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SLOT_TEST } from './replay-11202.js';

const DOORS_TEST = 'test/doors.test.js';
const sources = {
  'packages/math/index.js': 'export { add } from "./src/add.js";\n',
  'packages/math/src/add.js': 'export const add = (a, b) => a + b;\n',
  'packages/text/index.js': 'export const title = "text";\n',
  'test/doors.test.js': 'import "../packages/text/index.js";\nimport "../packages/math/index.js";\n',
};

/** A committed base holding the sources, and a change on top of it selected with the given option. */
function select(t, files, option, tree = sources) {
  const { root, put } = repository(t);
  put('package.json', '{"type":"module"}\n');
  for (const [file, source] of Object.entries(tree)) put(file, source);
  git(root, 'add', '-A');
  writeTestTiers(root);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const base = git(root, 'rev-parse', 'HEAD').trim();
  for (const [file, source] of Object.entries(files)) put(file, source);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change');
  return selectTestTiers(root, { base, commit: git(root, 'rev-parse', 'HEAD').trim(), ...option });
}

test('gate.io-test-tier-selection-component.a-change-to-a-front-door: clause 1: a change to a front door selects the T2 test that reaches it [C7,#9788]', t => {
  const plan = select(t, { 'packages/math/index.js': 'export { add } from "./src/add.js";\nexport const two = 2;\n' }, { componentTier: true });
  assert.ok(plan.units.includes(DOORS_TEST), `the T2 test runs: ${plan.units}`);
});

test('gate.io-test-tier-selection-component.a-change-to-an-internal-file: clause 2: a change to an internal file of that cell does not select the T2 test [C7,#9788]', t => {
  const plan = select(t, { 'packages/math/src/add.js': 'export const add = (a, b) => b + a;\n' }, { componentTier: true });
  assert.ok(!plan.units.includes(DOORS_TEST), `the T2 test stays out: ${plan.units}`);
  assert.ok(!plan.journeys.includes(DOORS_TEST), 'and it is no journey');
});

test('gate.io-test-tier-selection-component.a-tiers-file-with-no-t2: clause 3: a tiers file with no T2 row selects what it does today [C7,#9788]', t => {
  const { [DOORS_TEST]: _, ...rest } = sources;
  const tree = { ...rest, 'test/deep.test.js': 'import "../packages/text/index.js";\nimport "../packages/math/src/add.js";\n' };
  const change = { 'packages/math/src/add.js': 'export const add = (a, b) => b + a;\n' };
  const off = select(t, change, {}, tree);
  const on = select(t, change, { componentTier: true }, tree);
  assert.deepEqual({ ...on, commit: null, base: null }, { ...off, commit: null, base: null });
});

test('gate.io-test-tier-selection.test-only-change-keeps-undeclared-readers-real-path: clause 2: submitGatePlan with confinedImportSelection tests plans only the edited test, canaries, record checks, import-graph selections and undeclared readers for the test-only diff of #11202 replayed on this tree and every cell test for a one-line product source edit, and the setting off equals the absent key [C7]', t => {
  // #11202's test-only diff (a skipped slot case and its registry row deleted), replayed on a private copy of this
  // checkout's tree: its own commit and parent are history a clone without history lacks.
  const { root, base, commit } = replayed11202(t, git(import.meta.dirname, 'rev-parse', '--show-toplevel').trim());
  const plan = key => submitGatePlan(root, { ...NARROW_CONFIG, ...(key === undefined ? {} : { confinedImportSelection: key }) }, { base, commit });
  const narrowed = plan('tests');
  // On #11202's own tree this was under 30 files. Today's tree plans more only because the apps/cli cell holds more tests
  // the narrowing must keep for any test-only change: import-graph selections (opaque loaders retained as unknown roots),
  // record checks and undeclared readers (narrow.js). So each planned file must be one the narrowing keeps on purpose, and
  // the cell tests nothing reaches stay owed to landing.
  const graph = selectAffectedTests(root, { base, commit, changed: [SLOT_TEST] });
  const reached = new Set(graph.full ? [] : graph.files);
  const text = file => readFileSync(join(root, file), 'utf8');
  const why = file => file === SLOT_TEST ? 'edited' : DEFAULT_CANARY.includes(file) ? 'canary'
    : /\/tests\/(?:registry|inputs|stable)\.test\.js$/u.test(file) ? 'record check'
      : reached.has(file) ? `selected: ${graph.reasons?.[file] ?? ''}` : firstUndeclaredRead(file, text(file), lex(text(file))) !== null ? 'undeclared reader' : null;
  const reasons = Object.fromEntries(narrowed.proofFiles.map(file => [file, why(file)]));
  t.diagnostic(`#11202 replay plans ${narrowed.proofFiles.length}: ${JSON.stringify(reasons)}`);
  assert.deepEqual(narrowed.proofFiles.filter(file => reasons[file] === null), [], 'every planned file is the edited test, a canary, a record check, an import-graph selection or an undeclared reader');
  assert.ok(narrowed.owedFiles?.length > narrowed.proofFiles.length, `most cell tests are owed to landing: ${narrowed.owedFiles?.length} owed, ${narrowed.proofFiles.length} planned`);
  for (const file of [SLOT_TEST, 'apps/cli/tests/stable.test.js']) assert.ok(narrowed.proofFiles.includes(file), `${file} is planned: ${narrowed.proofFiles}`);
  assert.deepEqual(plan('off').proofFiles, plan().proofFiles, 'with the setting off the proof files equal the absent key');
  const box = readerCell(t);
  const source = planWith(box, { 'packages/alpha/src/core/a.js': 'export const a = 2;\n' }, 'tests').plan;
  for (const file of [...CELL_TESTS, READS_TEST, NAMED_TEST]) assert.ok(source.proofFiles.includes(file), `a product source line keeps ${file}: ${source.proofFiles}`);
});
