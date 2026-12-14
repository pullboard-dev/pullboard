/** The `run --scale` supervisor skips a busy cycle instead of ending and names the item folders Pullboard gives the worker (#50) [B26,C7]. */
// fixture-subject: addItem (the exited-seat case files one claimed item on a fixture board to prove a seat holding work keeps counting; no kit seam files it)
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as store from '../../../../../packages/store/index.js';
import { Refused } from '../../../../../packages/kernel/index.js';
import { privateFixtureFiles } from '../../../../../packages/gate/tests/fixtures/child.js';
import { fixtureBoard } from '../../fixtures/board.js';
import { fixtureRegister } from '../../../../lib/tests/fixtures/scale.js';
import { liveLocalSeats } from '../../../src/io/scale.js';
import { observeWorkers } from '../../../src/io/scale.js';
import { scaleWorkers } from '../../../src/io/scale.js';
import { workerLedger } from '../../../src/io/scale.js';

const HOUR = 3_600_000;
const DAY = Date.UTC(2026, 0, 5);
const UNPRICED = ['some', 'new', 'model'].join('-');

/** A private temp directory removed after the case. */
function temporary(t, prefix) {
  const directory = privateFixtureFiles(prefix).root;
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * Run the real supervisor with every port injected and return what it printed, launched and refused.
 * It reads a fresh fixture board; `deps` overrides the defaults; the declared model is unpriced, so one seat-hour is one unit of spend.
 */
async function supervise(t, values, deps = {}) {
  const board = fixtureBoard(t);
  const said = [], errors = [], spawned = [];
  const io = { say: line => said.push(line), err: line => errors.push(line), result: () => {} };
  const previous = process.env.PULLBOARD_MODEL;
  process.env.PULLBOARD_MODEL = UNPRICED;
  let made = 0;
  try {
    const code = await scaleWorkers(io, { lane: 'web', route: 'strong', agent: 'true', every: '60', ...values }, {
      context: () => ({ info: { isMain: true }, config: {} }),
      withBoard: (_ctx, run) => run(board),
      workerBudget: () => ({ spend: 40, window: 'day' }),
      observe: (_board, args) => ({ workers: args.managed.map(id => ({ id, busy: false, managed: true })), reviews: 0, builds: 100, worth: 100 }),
      ledger: { record: () => ({ spend: 0, spent: null }) },
      now: () => DAY + 2 * HOUR,
      sleep: async () => {},
      worktreeFor: async (quiet) => {
        made += 1;
        const path = `/work/web-${made}`;
        quiet.result({ agent: `web-${made}`, path, prompt: `You are web-${made}, in the web lane. Work only in ${path}, and start every command with cd ${path} &&\nModel: ${UNPRICED}.` });
      },
      spawn: (_command, options) => { spawned.push(options); return { pid: 0, once() {}, kill() {} }; },
      ...deps,
    });
    return { code, said, errors, spawned, lines: said.filter(line => line.startsWith('workers:')) };
  } finally {
    if (previous === undefined) delete process.env.PULLBOARD_MODEL; else process.env.PULLBOARD_MODEL = previous;
  }
}

test('cli.io-scale-supervisor.the-worker-prompt-names-its-item-folders: clause 1: PULLBOARD_PROMPT scopes the worker to its worktree and the item folders Pullboard gives it, so building in an item folder follows the prompt [B26,C7]', async t => {
  const { spawned } = await supervise(t, { cycles: '1' });
  assert.ok(spawned.length > 0, 'the cycle launched a worker');
  const prompt = spawned[0].env.PULLBOARD_PROMPT;
  assert.match(prompt, /Work only in \/work\/web-1 and the item folders Pullboard gives you \(\/work\/web-1-item-N\)/u);
  assert.match(prompt, /build and commit each item you take in the item folder pullboard next names/u);
  assert.match(prompt, /start every other command with cd \/work\/web-1 &&/u);
  assert.doesNotMatch(prompt, /Work only in \/work\/web-1,/u, 'no sentence confines the worker to the worktree alone');
  assert.match(prompt, /You are web-1, in the web lane\./u, 'the rest of the worktree prompt is kept');
  assert.match(prompt, /Take work with pullboard next --take until it has nothing for you, then stop\.$/u);
});

test('cli.io-scale-supervisor.board-busy-skips-the-cycle-and-the-next: clause 1: BOARD_BUSY during a cycle skips that cycle, the next cycle runs and the supervisor does not end; any other refusal still ends it [B26,C7]', async t => {
  let calls = 0;
  const board = fixtureBoard(t);
  const busyOnce = (_ctx, run) => {
    calls += 1;
    if (calls === 1) throw new Refused('BOARD_BUSY', 'board file /fixture/board.sqlite remained held by another process after 10001ms; wait for it to finish and retry');
    return run(board);
  };
  const { code, lines, errors } = await supervise(t, { cycles: '3' }, { withBoard: busyOnce });
  assert.equal(code, 0, 'the supervisor ran all its cycles');
  assert.equal(lines.length, 2, `the busy cycle printed no plan and the two after it did: ${lines.join('\n')}`);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /skipped this cycle, the board was busy; the next cycle runs in 60s/u);
  await assert.rejects(supervise(t, { cycles: '2' }, { withBoard: () => { throw new Refused('BOARD_CORRUPT', 'other'); } }), { code: 'BOARD_CORRUPT' }, 'any other refusal still ends the supervisor');
});

test('cli.io-scale-supervisor.the-first-ledger-sample-charges-from-the: clause 1: the first ledger sample in a window charges seats from the sample time, not the window start [B26,C7]', t => {
  const file = join(temporary(t, 'pullboard-scale-ledger-'), 'workers-usage.json');
  const ledger = workerLedger(file);
  const stale = Array.from({ length: 17 }, (_, index) => `seat-${index}`);
  assert.equal(ledger.record('day', DAY + 4 * HOUR, stale).spend, 0, '17 seats seen at 04:00 are not charged the four hours since midnight');
  assert.equal(ledger.record('day', DAY + 4.5 * HOUR, []).spend, 17 * 0.5, 'they are charged for the half hour after the first sample, when they were seen at its start');
  assert.equal(ledger.record('day', DAY + 5.5 * HOUR, []).spend, 8.5, 'and nothing once no seat is live');
});

test('cli.io-scale-supervisor.a-seat-with-no-live-agent-is: clause 2: a seat with a live heartbeat whose agent has exited is not counted or charged; one still holding work is [B26,C7]', t => {
  const at = DAY + 4 * HOUR;
  const board = fixtureBoard(t, { clock: { now: () => new Date(at) } });
  fixtureRegister(board, { lane: 'coordinator', path: '/fixture/main' });
  const root = temporary(t, 'pullboard-scale-seats-');
  const seat = name => { mkdirSync(join(root, name)); return fixtureRegister(board, { lane: 'web', path: join(root, name) }); };
  const live = seat('live'), exited = seat('exited');
  for (const id of [live, exited]) store.heartbeatSeat(board, id);
  assert.deepEqual(liveLocalSeats(board).sort(), [live, exited].sort(), 'both seats beat within the live window');
  board.db.prepare('INSERT INTO board_meta(meta_key, meta_value) VALUES(?, ?)').run('exit-session:fixture', JSON.stringify({ agent: exited, session: 'fixture' }));
  assert.deepEqual(liveLocalSeats(board), [live], 'the seat whose agent exited is no live seat');
  const observed = observeWorkers(board, { lane: 'web', managed: [], now: at });
  assert.deepEqual(observed.workers.map(worker => worker.id), [live], 'the supervisor counts only the seat with a live agent');
  const ledger = workerLedger(join(root, 'workers-usage.json'));
  ledger.record('day', at, observed.workers.map(worker => worker.id));
  assert.equal(ledger.record('day', at + HOUR, observed.workers.map(worker => worker.id)).spend, 1, 'an hour charges the one live seat, not the exited one');
  const item = store.addItem(board, { by: 'coordinator', lane: 'web', title: 'held', brief: 'Files: web/held.js' });
  store.claim(board, item, { agentId: exited, lane: 'web', leaseMs: HOUR, freeze: row => ({ text: row.item_title, digest: `synthetic:${row.item_id}` }) });
  assert.deepEqual(liveLocalSeats(board).sort(), [live, exited].sort(), 'a seat still holding a claim keeps counting, so held work is never hidden');
});

test('cli.io-scale-supervisor.a-budget-change-takes-effect-on-the-next: clause 1: a workers.budget change while the supervisor runs takes effect on the next cycle [B26,C7]', async t => {
  const budgets = [{ spend: 40, window: 'day' }, { spend: 40, window: 'day' }, { spend: 100, window: 'day' }, null];
  let read = 0;
  const { lines, said, spawned } = await supervise(t, { cycles: '3' }, { workerBudget: () => budgets[Math.min(read++, budgets.length - 1)] });
  // 22 hours remain at 02:00: 40 pays for 1 seat, 100 for 4, an unset budget for none.
  assert.match(lines[0], /40\.0 of 40 spend left this day, enough for 1\b/u, lines[0]);
  assert.match(lines[2], /target 4\b/u, `the raised budget lifts the target on the next cycle: ${lines[2]}`);
  assert.match(lines[2], /launching 3/u, lines[2]);
  assert.ok(said.includes('workers.budget is now 100/day; this cycle uses it'), said.join('\n'));
  assert.equal(spawned.length, 4);
  const unset = await supervise(t, { cycles: '2' }, { observe: () => ({ workers: [], reviews: 0, builds: 0, worth: 100 }),
    workerBudget: (() => { let n = 0; return () => (n++ ? null : { spend: 40, window: 'day' }); })() });
  assert.ok(unset.said.some(line => /workers\.budget is now 0\/day \(unset/u.test(line)), unset.said.join('\n'));
  assert.match(unset.lines[1], /0\.0 of 0 spend left this day, enough for 0\b/u, `an unset budget pays for no seat on the next cycle: ${unset.lines[1]}`);
});
