/** A board applies a pulled gate's receipt moves at once [C7,H3]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellBoard } from '../../../../board/tests/fixtures/cell-board.js';
import { cellClaim } from '../../../../store/tests/fixtures/cell.js';
import { cellItem } from '../../../../store/tests/fixtures/cell.js';
import { cellRepo } from '../../../../store/tests/fixtures/cell.js';
import { cellSeat } from '../../../../store/tests/fixtures/cell.js';
import { runFixtureGit } from '../../../../gate/tests/fixtures/child.js';
import * as store from '../../../../store/index.js';
import { testResults } from '../../../../store/index.js';
import { boardJobQueueCall } from '../../../index.js';
import { claimJob } from '../../../index.js';
import { offerJob } from '../../../index.js';

/** A claimed item with a gate job offered for its head, as a pulled submit leaves it; post(receipt, options) answers as the jobs route. */
function pulledSubmit(t) {
  const repo = cellRepo(t, { real: true });
  const board = cellBoard(t, repo.boardFile, undefined, { real: true, gitRoot: repo.root });
  board.gitRoot = repo.root;
  const seat = cellSeat(board, { lane: 'web', path: `${repo.root}/seat` });
  const item = cellItem(board, { lane: 'web', title: 'Build the page' });
  cellClaim(board, item.item_id, seat, { root: repo.root });
  const held = store.getItem(board, item.item_id);
  const head = repo.commit;
  const tree = String(runFixtureGit(['rev-parse', `${head}^{tree}`], { cwd: repo.root }).stdout).trim();
  const job = `gate:${item.item_id}:ordered`;
  offerJob(board.db, { id: job, kind: 'gate', needs: [], item: item.item_id, candidate: head, base: head, now: 1,
    request: { run: ['true'], input: { data: {} }, submit: { agentId: seat.id, digest: held.item_frozen_digest, tree, files: [] } } });
  const lease = claimJob(board.db, { runner: 'r-ordered', capabilities: [], now: 2 });
  const post = (receipt, options = {}) => boardJobQueueCall(board, { action: 'receipt', job, runner: 'r-ordered', token: lease.token, receipt }, { mode: 'pull', now: 3, ...options });
  return { board, seat, id: item.item_id, head, job, post };
}

const LEDGER = { contexts: ['e'.repeat(64)], files: [['web/page.test.js', '1'.repeat(64), 0, 'pass']], omitted: 0 };
const green = head => ({ version: 1, status: 0, gate: { source: head, green: true, phases: [{ role: 'proof', status: 0, ledger: LEDGER }] } });

test('api.gate-ordered.local-board-applies-green-pulled: clause 1: a local board applies a green pulled gate at once, as before [C7]', t => {
  const { board, id, head, job, post } = pulledSubmit(t);
  const posted = post(green(head));
  assert.equal(posted.applied.outcome, 'review', JSON.stringify(posted.applied));
  const item = store.getItem(board, id);
  assert.equal(item.item_status, 'submitted');
  assert.equal(item.item_commit, head);
  assert.ok(store.itemThread(board, id).some(fact => fact.text?.startsWith(`Gate job ${job} green`)));
});
