/** #11202 replayed on a private copy of this checkout's tree, so the tier selection proof needs no history [C7]. */
import { readFileSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureCommittedGraph } from '../../../fixtures/testkit.js';
import { runFixtureChild } from '../../../fixtures/child.js';
import { runFixtureGit } from '../../../fixtures/child.js';

/** Where the gate slot journey lives today; #11202 deleted a skipped case from it at its old path, apps/cli/journeys/gate/slot.test.js. */
export const SLOT_TEST = 'apps/cli/tests/io/commands/gate/slot.test.js';

/** The registry that holds the slot journey's rows; #11202 deleted the skipped case's row from it. */
const REGISTRY = 'apps/cli/tests/fixtures/registry-10543.json';

/** The case #11202 deleted, word for word, before the case it stood ahead of. */
const CASE = `test('cli.journeys-gate-slot.submit-keeps-its-machine-gate-slot: submit keeps its machine gate slot until the submitted check finishes [V4,Q4]', { skip: 'CONTROLLER_ONLY: deleted with #6832' }, async () => {
  const box = sandbox();
  const gate = holdingGate(box);
  const projectBox = project(gate.command, box);
  assert.equal((await projectBox.runIn(projectBox.repo, 'settings', 'gateSlots', '1')).code, 0);
  fixtureAdd(projectBox.run, projectBox.repo, 'web', 'Page', '--specs', 'G1');
  assert.match((await projectBox.runIn(projectBox.web, 'claim', '1')).out, /claimed #1/);
  assert.equal((await commitFile(projectBox, projectBox.web, 'web/page.html', 'page', 'feat(web): page [G1]')).status, 0);
  writeFileSync(gate.mode, 'armed');
  const children = [];
  try {
    const submitted = launch(projectBox, projectBox.web, process.execPath, [BIN, 'submit', '1']);
    children.push(submitted);
    await waitFor(() => gateEvents(gate).includes('start'), 'submit gate to start and hold its resource', 40_000);
    const competitor = launch(projectBox, projectBox.repo, process.execPath, [BIN, 'gate']);
    children.push(competitor);
    await waitFor(() => competitor.stdoutText.includes('place 1'), 'another gate to wait behind submit', 40_000);
    assert.deepEqual(gateEvents(gate), ['start']);
    writeFileSync(gate.release, 'released');
    const [submitResult, competitorResult] = await Promise.all([submitted.closed, competitor.closed]);
    assert.equal(submitResult.code, 0, submitted.stderrText);
    assert.match(submitted.stdoutText, /submitted #1/);
    assert.equal(competitorResult.code, 0, competitor.stderrText);
    assert.deepEqual(gateEvents(gate), ['start', 'end', 'start', 'end']);
  } finally {
    writeFileSync(gate.release, 'released');
    await Promise.all(children.map((child) => child.closed));
  }
});

`;

/** The registry row #11202 deleted, with the journey's path as the registry names it today. */
const ROW = `  "cli.journeys-gate-slot.submit-keeps-its-machine-gate-slot": {"proves":{"specs":["Q4","V4"],"claim":"Submit keeps its machine gate slot until the submitted check finishes."},"why":"Without it, a regression where submit keeps its machine gate slot until the submitted check finishes would pass unnoticed.","kind":"journey","inputs":["${SLOT_TEST}"]},\n`;

/** Insert `text` before the first line of `source` that starts with `anchor`; throw when the anchor is gone. */
function before(source, anchor, text, file) {
  const at = source.indexOf(`\n${anchor}`);
  if (at < 0) throw new Error(`${file} no longer holds ${anchor}; point the #11202 replay at the case that now follows the deleted one`);
  return `${source.slice(0, at + 1)}${text}${source.slice(at + 1)}`;
}

/**
 * A private repository holding this checkout's committed tree twice: a base with the skipped slot case and its registry
 * row put back, and a commit deleting both, as #11202 did. Returns the root and both commits.
 * Why: the clause once planned #11202's own commit and parent from this repository's history, which a clone with no
 * history lacks; the same test-only deletion on today's tree asks the same question of today's planner.
 */
export function replayed11202(t, source) {
  const graph = fixtureCommittedGraph('tier-replay-11202-');
  t.after(() => rmSync(graph.root, { recursive: true, force: true }));
  const archive = join(graph.root, '.git', 'source.tar');
  runFixtureGit(['archive', `--output=${archive}`, 'HEAD'], { cwd: source });
  const extracted = runFixtureChild('tar', ['-xf', archive, '-C', graph.root]);
  if (extracted.status !== 0) throw new Error(extracted.failure);
  rmSync(archive);
  const slot = readFileSync(join(graph.root, SLOT_TEST), 'utf8');
  const registry = readFileSync(join(graph.root, REGISTRY), 'utf8');
  writeFileSync(join(graph.root, SLOT_TEST), before(slot, "test('cli.journeys-gate-slot.pre-push-keeps-its-machine-gate:", CASE, SLOT_TEST));
  writeFileSync(join(graph.root, REGISTRY), before(registry, '  "cli.journeys-gate-slot.pre-push-keeps-its-machine-gate":', ROW, REGISTRY));
  // Every archived file is tracked upstream, so ignored-but-tracked files are added too.
  runFixtureGit(['add', '-A', '-f'], { cwd: graph.root });
  const base = graph.commit();
  writeFileSync(join(graph.root, SLOT_TEST), slot);
  writeFileSync(join(graph.root, REGISTRY), registry);
  return { root: graph.root, base, commit: graph.commit() };
}
