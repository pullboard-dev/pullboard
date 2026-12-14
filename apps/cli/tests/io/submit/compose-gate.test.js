/** With submit.composeOnRunner on, the pulled gate proves the item composed with main and its receipt names that tree, so a red main's newer commits bring shows at the gate, not in review (GitHub #56). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardJobQueueCall } from '../../../../../packages/api/index.js';
import { jobsOf } from '../../../../../packages/jobs/index.js';
import { itemThread } from '../../../../../packages/store/index.js';
import { runFixtureGit } from '../../../../../packages/gate/tests/fixtures/child.js';
import { pullProject } from '../../fixtures/pull.js';
import { pullQueue } from '../../fixtures/pull.js';
import { serveOnce } from '../../fixtures/pull.js';

/** The stand-in proof: red only where main's newer file meets the item's web/red.txt, as a tier matrix fails on an endpoint main added. */
const PROOF = `import { existsSync } from 'node:fs';
if (existsSync('web/main-moved.txt') && existsSync('web/red.txt')) { console.log('not ok 1 - every endpoint is in the tier matrix'); process.exit(1); }
console.log('ok 1 - every endpoint is in the tier matrix');
`;

test('cli.io-submit-compose-gate.runner-proves-composed-tree: clause 1: with submit.composeOnRunner on, the pulled gate runs the proof on the head composed with main, so a red only the composition has is red at the gate, and the receipt names main, head and the composed tree [C7,GH56]', { timeout: 300_000 }, // budget: a project, two submits and two whole gates in runner processes.
async t => {
  const box = await pullProject(t, 2, { tooling: { 'bin/proof.js': PROOF } });
  const git = (cwd, ...args) => runFixtureGit(args, { cwd, env: box.env }).trim();
  const [red, green] = box.ids;
  const heads = {};
  for (const [id, file] of [[red, 'web/red.txt'], [green, `web/${green}.txt`]]) {
    const claimed = await box.runLocal(box.web, 'claim', String(id), '--json');
    assert.equal(claimed.code, 0, claimed.err);
    const folder = JSON.parse(claimed.out).itemFolder ?? box.web;
    assert.equal((await box.helpers.commitFile(box, folder, file, `item ${id}\n`, `feat(web): composed gate ${id} [G1]`)).status, 0);
    heads[id] = { folder, head: git(folder, 'rev-parse', 'HEAD') };
  }
  // Main moves after both claims, as item A landing a new endpoint after item B branched.
  assert.equal((await box.helpers.commitFile(box, box.repo, 'web/main-moved.txt', 'endpoint\n', 'feat(web): main moved on [G1]')).status, 0);
  const main = git(box.repo, 'rev-parse', 'refs/heads/main');
  for (const id of [red, green]) {
    const submitted = await box.runLocal(heads[id].folder, 'submit', String(id));
    assert.equal(submitted.code, 0, `${submitted.err}\n${submitted.out}`);
    assert.doesNotMatch(submitted.out, /Composed main|Merged main/u, 'the command composed nothing itself');
  }
  const { board, url } = await pullQueue(t, box, { queue: (current, body) => boardJobQueueCall(current, body, { mode: 'pull', trunk: () => box.repo }) });
  const receiptOf = id => jobsOf(board.db, { kind: 'gate', item: id })[0]?.steps.find(step => step.name === 'receipt')?.payload?.receipt ?? null;
  for (let round = 0; round < 4 && !(receiptOf(red) && receiptOf(green)); round++) {
    const served = await serveOnce(box, url, `r-compose-${round}`);
    assert.equal(served.code, 0, served.output);
  }
  for (const id of [red, green]) {
    const gate = receiptOf(id)?.gate;
    assert.ok(gate, `#${id}: the gate job posted a receipt`);
    const tree = git(box.repo, 'merge-tree', '--write-tree', '--no-messages', main, heads[id].head).split('\n')[0];
    assert.deepEqual(gate.composed, { main, head: heads[id].head, tree }, `#${id}: the receipt names the composition it proved: ${JSON.stringify(gate).slice(0, 3000)}`);
  }
  const redGate = receiptOf(red).gate;
  assert.notEqual(redGate.green, true, 'the red only the composition has is red at the gate');
  assert.equal(redGate.phases.find(phase => phase.role === 'proof')?.status, 1, JSON.stringify(redGate.phases));
  assert.equal(receiptOf(green).gate.green, true, JSON.stringify(receiptOf(green).gate).slice(0, 3000));
  const note = itemThread(board, green).map(entry => String(entry.text ?? '')).find(text => /^Gate job \S+ green at /u.test(text));
  assert.match(note ?? '', new RegExp(`composed with main ${main.slice(0, 12)} as tree [0-9a-f]{12}; submitted for review`, 'u'), `the green note says it ran the composition: ${note}`);
});

test('cli.io-submit-compose-gate.conflict-refused: clause 3: when main and the head conflict, the pulled gate refuses MAIN_NOT_COMPOSED naming both commits and the step to merge main into the item branch [C7,GH56]', { timeout: 300_000 }, // budget: a project, one submit and one gate in a runner process.
async t => {
  const box = await pullProject(t, 1, { tooling: { 'bin/proof.js': PROOF } });
  const git = (cwd, ...args) => runFixtureGit(args, { cwd, env: box.env }).trim();
  const [id] = box.ids;
  const claimed = await box.runLocal(box.web, 'claim', String(id), '--json');
  assert.equal(claimed.code, 0, claimed.err);
  const folder = JSON.parse(claimed.out).itemFolder ?? box.web;
  assert.equal((await box.helpers.commitFile(box, folder, 'web/shared.txt', 'item side\n', `feat(web): conflicting gate ${id} [G1]`)).status, 0);
  const head = git(folder, 'rev-parse', 'HEAD');
  // Main changes the same file after the claim, so the two cannot compose.
  assert.equal((await box.helpers.commitFile(box, box.repo, 'web/shared.txt', 'main side\n', 'feat(web): main took the file [G1]')).status, 0);
  const main = git(box.repo, 'rev-parse', 'refs/heads/main');
  const submitted = await box.runLocal(folder, 'submit', String(id));
  assert.equal(submitted.code, 0, `${submitted.err}\n${submitted.out}`);
  const { board, url } = await pullQueue(t, box, { queue: (current, body) => boardJobQueueCall(current, body, { mode: 'pull', trunk: () => box.repo }) });
  const receiptOf = () => jobsOf(board.db, { kind: 'gate', item: id })[0]?.steps.find(step => step.name === 'receipt')?.payload?.receipt ?? null;
  for (let round = 0; round < 4 && !receiptOf(); round++) {
    const served = await serveOnce(box, url, `r-conflict-${round}`);
    assert.equal(served.code, 0, served.output);
  }
  const gate = receiptOf()?.gate;
  assert.ok(gate, 'the gate job posted a receipt');
  assert.notEqual(gate.green, true, 'a conflicting composition is never green');
  const refusal = gate.analysis?.refusals?.find(row => row.code === 'MAIN_NOT_COMPOSED');
  assert.ok(refusal, `the receipt refuses MAIN_NOT_COMPOSED: ${JSON.stringify(gate.analysis?.refusals)}`);
  assert.ok(refusal.message.includes(main.slice(0, 12)) && refusal.message.includes(head.slice(0, 12)), `the refusal names main and the head: ${refusal.message}`);
  assert.match(refusal.message, /merge main into the item branch/u);
  assert.equal(gate.composed, undefined, 'nothing was composed');
});
