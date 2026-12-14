/** @pullboard-test-input source-cell apps/cli */
/** A takeover of a lane seat records the taking session's model, as a takeover of the main checkout does (#64) [B3,B7,O8]. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { after } from 'node:test';
import { test } from 'node:test';
import { boardSnapshot } from '../../../fixtures/agents/session.js';
import { cleanupSandboxes } from '../../../fixtures/agents/session.js';
import { CONFIG } from '../../../fixtures/agents/session.js';
import { SPEC } from '../../../fixtures/agents/session.js';
import { sandbox } from '../../../fixtures/agents/session.js';
import { fixtureProjectPolicy } from '../../../fixtures/testkit.js';

after(cleanupSandboxes);

/** The previous holder and the taking session, named once so no call carries a literal model string. */
const PREVIOUS_MODEL = 'claude-opus-5-5';
const NEW_MODEL = 'claude-sonnet-5';
const NO_MODEL = String();

/** A main checkout and a web seat joined by a first session that declared PREVIOUS_MODEL. */
async function seatHeldBy(session) {
  const box = sandbox();
  const repo = join(box.dir, 'repo');
  mkdirSync(repo);
  box.git(repo, 'init', '-q', '-b', 'main');
  assert.equal((await box.inProcess(repo, ['init'], { agent: false })).status, 0);
  fixtureProjectPolicy(repo, { config: CONFIG, spec: SPEC });
  mkdirSync(join(repo, 'web'));
  writeFileSync(join(repo, 'web', 'page.txt'), 'ready\n');
  box.git(repo, 'add', '-A');
  box.git(repo, 'commit', '-q', '-m', 'chore: initialize takeover fixture');
  const web = join(box.dir, 'web-agent');
  box.git(repo, 'worktree', 'add', '-q', web, '-b', 'web/session');
  const joined = await box.inProcess(web, ['join', 'web', '--family', 'Fixture-Builder', '--level', 'strong', '--model', PREVIOUS_MODEL, '--json'], { session });
  assert.equal(joined.status, 0, `${joined.stdout}${joined.stderr}`);
  const before = await box.inProcess(web, ['whoami', '--json'], { session });
  assert.equal(JSON.parse(before.stdout).model, PREVIOUS_MODEL);
  return { ...box, repo, web, boardFile: resolve(repo, box.git(repo, 'rev-parse', '--git-common-dir'), 'pullboard', 'board.sqlite') };
}

test('cli.io-commands-agents-takeover-seat-model.lane-seat-records-new-model: [B3,B7,O8] a takeover of a lane seat records the taking session model in whoami and the notice', async () => {
  const box = await seatHeldBy('claude-session-secret-first-64');
  const second = 'claude-session-secret-second-64';
  const takeover = await box.inProcess(box.web, ['takeover', '--json'], { session: second, extra: { PULLBOARD_MODEL: NEW_MODEL } });
  assert.equal(takeover.status, 0, `${takeover.stdout}${takeover.stderr}`);
  // whoami runs with no declaration of its own, so the model it names is the one the board recorded.
  const who = await box.inProcess(box.web, ['whoami', '--json'], { session: second, extra: { PULLBOARD_MODEL: NO_MODEL } });
  assert.equal(who.status, 0, `${who.stdout}${who.stderr}`);
  assert.equal(JSON.parse(who.stdout).model, NEW_MODEL, 'whoami names the model now holding the seat');
  const snapshot = boardSnapshot(box.boardFile);
  const seat = JSON.parse(who.stdout).id ?? JSON.parse(who.stdout).agent;
  assert.equal(snapshot.board_meta.find((row) => row.meta_key === `agent_model:${seat}`)?.meta_value, NEW_MODEL, 'the board records the new model for the seat');
  const notice = snapshot.shout.at(-1);
  assert.match(notice.shout_text, new RegExp(`\\(${NEW_MODEL}\\) took over`), 'the notice names the new model');
  assert.doesNotMatch(notice.shout_text, new RegExp(PREVIOUS_MODEL), 'the notice never names the previous holder model');
});

test('cli.io-commands-agents-takeover-seat-model.no-declaration-keeps-model: [B3,B7] a takeover of a lane seat by a session that declares no model keeps the recorded model', async () => {
  const box = await seatHeldBy('claude-session-secret-third-64');
  const second = 'claude-session-secret-fourth-64';
  const takeover = await box.inProcess(box.web, ['takeover', '--json'], { session: second, extra: { PULLBOARD_MODEL: NO_MODEL } });
  assert.equal(takeover.status, 0, `${takeover.stdout}${takeover.stderr}`);
  const who = await box.inProcess(box.web, ['whoami', '--json'], { session: second, extra: { PULLBOARD_MODEL: NO_MODEL } });
  assert.equal(JSON.parse(who.stdout).model, PREVIOUS_MODEL);
});
