/** Two independent Git/SQLite replicas derive verdict freshness without rewriting proof [E8]. */
import { openBoard } from '../../../../lib/index.js';
import { staleVerdictCheckFixture } from '../board/submit.js';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  after,
  test,
} from 'node:test';
import * as store from '../../../../../packages/store/index.js';
import {
  exportBoard,
  importBoard,
} from '../../../../../packages/store/index.js';
import {
  applyEngineMove,
  prepareEngineMove,
} from '../../../../../packages/state/index.js';
import {
  createE2eHelpers,
  JOURNEY_MODE,
  parityRecord,
} from '../e2e.js';
import { appendFileSync } from 'node:fs';
import { settleLand } from '../land/settle.js';
import { settleSubmit } from '../submit/settle.js';
import { serveApi } from '../../../../../packages/api/index.js';
import { refusalDocument } from '../../../index.js';
import { main } from '../../../index.js';
import { fetchFresh } from '../http.js';
import { landingQueueCase } from '../landing/queue.js';

const CLI = join(import.meta.dirname, '../../../pullboard.js');

const helpers = createE2eHelpers();
after(helpers.cleanup);

/** Open a fixture's independent board and always close it after its observation or public move. */
function withBoard(root, action) {
  // @pullboard-board-file persistence: observe the fixture board after real CLI moves.
  const board = openBoard(join(root, '.git', 'pullboard', 'board.sqlite'));
  try { return action(board); }
  finally { store.closeBoard(board); }
}

/** Commands that stay a real process: they settle pulled jobs or can outlast the worker thread's 45 s wait, or the call is about argv and start-up. */
const REAL_PROCESS = new Set(['submit', 'verify', 'land', 'test', 'resume', 'tour', 'version']);

/**
 * One sync fixture call: answered by the box's warm worker thread, or a real process when the command is in REAL_PROCESS, the call
 * asks for --help, or PULLBOARD_JOURNEY_MODE=process. Appends a parity record for the call when PULLBOARD_PARITY_RECORD is set [C7,U149].
 */
function quick(box, root, ...args) {
  const real = JOURNEY_MODE === 'process' || typeof box.runSync !== 'function' || REAL_PROCESS.has(args[0]) || args.includes('--help');
  const result = real ? box.run(root, ...args) : box.runSync(root, ...args);
  if (process.env.PULLBOARD_PARITY_RECORD) appendFileSync(process.env.PULLBOARD_PARITY_RECORD, `${JSON.stringify(parityRecord({ dir: box.dir, env: box.env, cwd: root, args, result: { ...result, status: result.code, stdout: result.out, stderr: result.err } }))}\n`);
  return result;
}

/** Commands that run through the box's in-process dispatcher and settle their pulled runner job before they answer [C7,#10464]. */
const SETTLED_STEPS = new Set(['submit', 'verify', 'land']);
/** Local runners a settled submit started; stopped when the file ends, as settleSubmit's test context would. */
const startedRunners = [];
after(() => { for (const stop of startedRunners.splice(0)) stop(); });

/**
 * One submit, verify or land through the production dispatcher in this process, refused unless it exits 0.
 * Why: each as its own node process cost a start-up; a submit waits for its gate job (settleSubmit) and a land for its receipt (settleLand), as #10411 did for repair-landing [C7,#10464].
 * Returns the command's output text, with the settled document for submit and land.
 */
async function settledStep(box, root, args) {
  const json = args[0] !== 'verify' && !args.includes('--json') ? [...args, '--json'] : args;
  const result = await box.runIn(root, ...json);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.err}${result.out}`);
  if (args[0] === 'verify') return result.out;
  const document = JSON.parse(result.out);
  const settled = args[0] === 'submit' ? await settleSubmit({ after: stop => startedRunners.push(stop) }, box, document) : await settleLand(box, document);
  return JSON.stringify(settled);
}

/** Run a fixture CLI command, retaining the refusal or successful document verbatim; submit, verify and land answer as a promise. */
function run(box, root, ...args) {
  if (SETTLED_STEPS.has(args[0]) && typeof box.runIn === 'function' && !args.includes('--help')) return settledStep(box, root, args);
  const result = quick(box, root, ...args);
  assert.equal(result.code, 0, `${args.join(' ')}: ${result.err}${result.out}`);
  return result.out;
}

/** Occupy this fixture's actual gate until its stale re-review enters the ordinary queue. */
async function holdForReviewQueue(box) {
  const ready = join(box.dir, 'review-gate-held');
  const observed = join(box.dir, 'review-was-queued');
  const source = `
import {setTimeout as pause} from 'node:timers/promises';
import {writeFileSync} from 'node:fs';
import {
  takeResource,
  listResources,
} from ${JSON.stringify(new URL('../../../../../packages/resources/index.js', import.meta.url).href)};
import {loadMachineSettings} from ${JSON.stringify(new URL('../../../../../packages/config/src/io/settings.js', import.meta.url).href)};
const [root,ready,observed]=process.argv.slice(1);
const capacity=loadMachineSettings().gateSlots;
const leases=[];
let stopping=false;
process.once('SIGTERM',()=>{stopping=true;});
try {
  for(let i=0;i<capacity;i++) leases.push(await takeResource({name:'gate',capacity,scope:'machine',root,agent:'stale-review-fixture-holder',browser:false}));
  writeFileSync(ready,'all ordinary slots really held');
  const deadline=Date.now()+30_000;
  while(!stopping) {
    const gate=listResources({root}).find(entry=>entry.name==='gate');
    if(gate?.line.some(entry=>entry.item==='1'&&entry.kind==='review')) {writeFileSync(observed,'the real review waiter was observed');break;}
    if(Date.now()>=deadline) throw Error('the stale review never entered the actual private gate queue');
    await pause(20);
  }
} finally {for(const lease of leases.reverse()) lease.release();}
`;
  const holder = helpers.launch(box, box.repo, process.execPath, ['--input-type=module', '-e', source, box.repo, ready, observed]);
  const deadline = Date.now() + 10_000;
  try {
    while (!existsSync(ready)) {
      assert.equal(holder.exitCode, null, holder.failure ?? holder.stderrText);
      assert.ok(Date.now() < deadline, 'the real private gate holder becomes ready');
      await new Promise(resolveWait => setTimeout(resolveWait, 20));
    }
  } catch (error) {
    if (holder.exitCode === null && holder.signalCode === null) holder.kill('SIGTERM');
    await holder.closed;
    throw error;
  }
  return { holder, observed };
}

/** Initialise a second repo in the first one's sandbox, so both register in the same machine home. */
function siblingRepo(box, name, project) {
  const repo = join(box.dir, name);
  mkdirSync(repo);
  box.git(repo, 'init', '-q', '-b', 'main');
  assert.equal(quick(box, repo, 'init').code, 0);
  return { repo, project };
}

/** Put a repo into a named project under its own name, committed so the board reads it. */
function nameRepo(box, repo, name, project) {
  const file = join(repo, 'pullboard.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...config, name, project }, null, 2));
  box.git(repo, 'add', '-A');
  box.git(repo, 'commit', '-q', '-m', 'chore: name the repo');
}

/** Shared fixture bindings; no test registration is hidden in this module. */
export {
  refusalDocument,
  CLI,
  after,
  applyEngineMove,
  assert,
  childProcess,
  existsSync,
  exportBoard,
  fetchFresh,
  helpers,
  holdForReviewQueue,
  importBoard,
  landingQueueCase,
  main,
  nameRepo,
  prepareEngineMove,
  rmSync,
  run,
  serveApi,
  siblingRepo,
  staleVerdictCheckFixture,
  store,
  syncBuiltinESMExports,
  test,
  withBoard,
  writeFileSync,
};
