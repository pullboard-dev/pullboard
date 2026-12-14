import { recordGateRun as nativeRecordGateRun } from '../../../../packages/flakes/index.js';
/** Count real Git child processes and prove command-scoped facts refresh after a commit [C7]. */
import assert from 'node:assert/strict';
import {
  createHash,
  randomUUID,
} from 'node:crypto';
import * as store from '../../../../packages/store/index.js';
import { openBoard } from '../../../lib/index.js';
import { receiptBody } from '../../../../packages/gate/heavy.js';
import {
  runFixtureExecFile as execFileSync,
  runFixtureChild,
  runFixtureChildAsync,
} from '../../tests/fixtures/child.js';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import {
  join,
  resolve,
} from 'node:path';
import { test } from 'node:test';
import { headCommit } from '../../../../packages/git/index.js';
import { withGitFacts } from '../../../../packages/git/index.js';
import { fixture } from '../../tests/fixtures/init/calls.js';
import { fixtureProjectPolicy } from '../../tests/fixtures/testkit.js';
import { advanceHead } from '../../tests/fixtures/init/calls.js';
import { GIT_MODULE } from '../../tests/fixtures/init/calls.js';
import { pathToFileURL } from 'node:url';
import { HELP } from '../../src/io/help.js';


/** Read the number of Git processes recorded for this exact CLI invocation. */
function resetAndCount(box, cwd, ...args) {
  const result = box.run(cwd, ...args);
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  const count = box.readCalls().trim().split('\n').filter(Boolean).length;
  return { result, count };
}

/** Run one isolated Node scenario with the real Git-counting shim and only repository-redirect selectors cleared. */
function readFactScenario(box, root, body) {
  const script = `import { codeIsFromMain, headCommit, withGitFacts, withGitReadFacts } from ${JSON.stringify(GIT_MODULE)};\n${body}`;
  const invocation = box.recordInvocation(box.dir, [process.execPath, '--input-type=module', '-e', script, root]);
  const env = { ...invocation.env };
  // Keep the fixture's config and author settings; clear only selectors that redirect repository discovery.
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_CEILING_DIRECTORIES',
    'GIT_DISCOVERY_ACROSS_FILESYSTEM', 'GIT_IMPLICIT_WORK_TREE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE']) delete env[name];
  const result = runFixtureChild(process.execPath, ['--input-type=module', '-e', script, root], {
    cwd: box.dir, env, encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  return JSON.parse(result.stdout.trim());
}

test('cli.journeys-init-calls.help-starts-no-git-and-linked: help starts no Git and linked-worktree status spawns at most four Git processes [C7]', async (t) => {
  const box = await fixture(t);
  const version = resetAndCount(box, box.dir, '--version');
  assert.equal(version.count, 0, '--version has no repository work to do');
  const help = resetAndCount(box, box.dir, 'help');
  assert.equal(help.count, 0, `global help has no repository work to do: ${box.readCalls()}`);
  const status = resetAndCount(box, box.worker, 'status', '--json');
  assert.ok(status.count <= 4, `linked-worktree status started ${status.count} Git processes`);
  assert.equal(JSON.parse(status.result.stdout).me.id, 'core-1');

  assert.notEqual(version.result.invocation.calls, help.result.invocation.calls);
  assert.notEqual(help.result.invocation.calls, status.result.invocation.calls);
  assert.deepEqual(help.result.invocation.argv.slice(2), ['help']);
  assert.equal(help.result.invocation.cwd, box.dir);
  assert.equal(box.readCalls(version.result.invocation), '', 'the version log remains intact after later commands');
  assert.equal(box.readCalls(help.result.invocation), '', 'the help log remains intact after linked status');

  const nested = join(box.worker, 'nested');
  mkdirSync(nested);
  for (const [cwd, args, expected] of [
    [box.dir, ['help', '--json'], HELP.overview],
    [box.repo, ['-h', '--json'], HELP.firstRun],
    [box.worker, ['--json', '--help'], HELP.firstRun],
    [nested, ['help', '--all', '--json'], HELP.all],
    [box.dir, ['help', '--why', 'inspect command usage', '--json'], HELP.overview],
  ]) {
    const variant = resetAndCount(box, cwd, ...args);
    assert.equal(variant.count, 0, `${args.join(' ')} at ${cwd}: ${box.readCalls()}`);
    assert.equal(JSON.parse(variant.result.stdout).help, expected, 'native help rendering retains the selected view');
  }
  const topic = box.run(box.worker, 'help', 'worktree', '--json');
  assert.equal(topic.status, 0, topic.failure);
  // Help names the primary checkout by its resolved path, so a temp directory reached through a symlink (macOS /var) is compared resolved.
  const topicHelp = JSON.parse(topic.stdout).help;
  assert.ok(topicHelp.includes(`Active worktree location: ${join(realpathSync(box.dir), 'repo-<lane>-N')}.`),
    `topic help still resolves the actual primary checkout and its worktree configuration: ${topicHelp.split('\n').pop()}`);

  // Real work started under an earlier invocation must remain attributed there after a later CLI returns.
  const script = `import { spawnSync } from 'node:child_process';
    process.stdout.write('ready\\n');
    process.stdin.once('data', () => {
      const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
      process.stdout.write(JSON.stringify({ status: git.status, root: git.stdout.trim() }));
      process.exitCode = git.status ?? 1;
      process.stdin.destroy();
    });`;
  const previous = box.recordInvocation(box.worker, [process.execPath, '--input-type=module', '-e', script]);
  const background = runFixtureChildAsync(process.execPath, previous.argv.slice(1), {
    cwd: previous.cwd, env: previous.env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
  let isolated;
  try {
    await new Promise((ready, reject) => {
      background.child.stdout.once('data', ready);
      background.child.once('error', reject);
      background.child.once('exit', () => reject(new Error('background Git scenario exited before ready')));
    });
    isolated = resetAndCount(box, box.dir, 'help');
  } finally { background.child.stdin.end('run\n'); }
  const completed = await background;
  assert.equal(completed.status, 0, completed.failure);
  const resolved = JSON.parse(completed.stdout.slice('ready\n'.length));
  assert.equal(resolved.status, 0);
  assert.equal(realpathSync(resolved.root), realpathSync(box.worker), 'the delayed Git child resolves its actual repository');
  assert.equal(box.readCalls(previous).trim(), 'git rev-parse --show-toplevel', 'background Git remains in its own invocation log');
  assert.equal(isolated.count, 0);
  assert.equal(box.readCalls(isolated.result.invocation), '', 'background Git never migrates into a later help invocation');
});

/** Keep the ordinary work card on indexed reads and four fresh Git children, with diagnostics explicit. */
test('cli.journeys-init-calls.ordinary-resume-reads-its-indexed-work: ordinary resume reads its indexed work card with at most four Git processes [N19,N26,C7]', async (t) => {
  const box = await fixture(t);
  const resumed = resetAndCount(box, box.worker, 'resume', '--json');
  assert.ok(resumed.count <= 4, `linked-worktree resume started ${resumed.count} Git processes: ${box.readCalls()}`);
  const card = JSON.parse(resumed.result.stdout);
  assert.equal(card.me.id, 'core-1');
  assert.equal(realpathSync(card.root), realpathSync(box.worker));
  assert.equal(card.dirty, 0, 'JSON v1 measures the clean private checkout');
  assert.deepEqual(card.toMerge, []);
  assert.deepEqual(card.stale, []);
  assert.equal(typeof card.newWorktreeLocation, 'string');
  assert.equal(typeof card.next, 'string');
  const leading = resetAndCount(box, box.worker, '--json', 'resume');
  assert.ok(leading.count <= 4, `flag-leading resume started ${leading.count} Git processes`);
  assert.equal(JSON.parse(leading.result.stdout).me.id, card.me.id, 'global flags before the parsed command retain the same resume card');
  mkdirSync(join(box.worker, 'src'), { recursive: true });
  writeFileSync(join(box.worker, 'src/ahead.txt'), 'real branch divergence\n');
  box.git(box.worker, 'add', 'src/ahead.txt');
  box.git(box.worker, 'commit', '-q', '-m', 'test(core): retain real branch divergence [C7]');
  writeFileSync(join(box.worker, 'dirty.txt'), 'real untracked diagnostic\n');
  const diverged = resetAndCount(box, box.worker, 'resume', '--json');
  assert.ok(diverged.count <= 4, `diverged JSON v1 resume started ${diverged.count} Git processes`);
  assert.equal(JSON.parse(diverged.result.stdout).dirty, 1, 'v1 retains a real nonzero dirty value');
  box.git(box.repo, 'branch', 'unrelated-upstream', 'core/worker');
  box.git(box.worker, 'config', 'branch.core/worker.remote', '.');
  box.git(box.worker, 'config', 'branch.core/worker.merge', 'refs/heads/unrelated-upstream');
  const text = resetAndCount(box, box.worker, 'resume');
  assert.ok(text.count <= 4, `diverged text resume started ${text.count} Git processes`);
  assert.match(text.result.stdout, /1 ahead of main, 0 behind/u, 'text compares real differing HEAD and main');
  assert.match(text.result.stdout, /1 file uncommitted/u, 'an untracked file is counted within the same Git budget');
  assert.equal(box.git(box.worker, 'config', 'branch.core/worker.merge'), 'refs/heads/unrelated-upstream', 'comparison leaves the real upstream unchanged');
  box.git(box.worker, 'mv', 'src/ahead.txt', 'src/renamed \nfile.txt');
  const renamed = resetAndCount(box, box.worker, 'resume');
  assert.ok(renamed.count <= 4, `renamed-path resume started ${renamed.count} Git processes`);
  assert.match(renamed.result.stdout, /2 files uncommitted/u, 'a renamed path with whitespace counts once alongside the new file');
});

/** Unrelated reads retain the original one-process repository miss and never request resume-only blobs. */
test('cli.journeys-init-calls.ordinary-git-scopes-skip-resume-blobs: ordinary Git scopes skip resume blobs and empty repository failures do not retry [C7,N19]', async (t) => {
  const box = await fixture(t);
  const standard = readFactScenario(box, box.worker, `const { repoInfo, mainSourceBlobs } = await import(${JSON.stringify(GIT_MODULE)});
    console.log(JSON.stringify(await withGitFacts(() => { const info = repoInfo(process.argv[1]);
      return { head: headCommit(info.root), blobs: mainSourceBlobs(info.root) }; })));`);
  assert.equal(standard.head, box.git(box.worker, 'rev-parse', 'HEAD'));
  assert.equal(standard.blobs, null, 'only explicit resume scopes request committed source identities');
  const outside = readFactScenario(box, box.dir, `const { repoInfo } = await import(${JSON.stringify(GIT_MODULE)});
    console.log(JSON.stringify(await withGitFacts(() => { try { repoInfo(process.argv[1]); return null; }
      catch (error) { return error.code; } })));`);
  assert.equal(outside, 'NOT_A_REPO');
  assert.equal(box.readCalls().trim().split('\n').filter(Boolean).length, 1,
    'an empty failed rev-parse goes directly to the filesystem bare-check rather than retrying Git');
});

/** Optional committed-source facts never replace Git's repository or detached-HEAD semantics. */
test('cli.journeys-init-calls.combined-git-source-facts-retain-repository: combined Git source facts retain repository identity when optional doctrine is missing [C7,N19]', async (t) => {
  const box = await fixture(t);
  const script = `const { repoInfo, mainSourceBlobs, mainCheckout } = await import(${JSON.stringify(GIT_MODULE)});
    console.log(JSON.stringify(await withGitFacts(() => { const info = repoInfo(process.argv[1]);
      return { info, head: headCommit(info.root), main: mainCheckout(info.root), blobs: mainSourceBlobs(info.root) }; }, { resumeSources: true })));`;
  const present = readFactScenario(box, box.worker, script);
  assert.equal(present.head, box.git(box.worker, 'rev-parse', 'HEAD'));
  assert.equal(present.blobs.config, box.git(box.repo, 'rev-parse', 'HEAD:pullboard.json'));
  assert.equal(present.blobs.doctrine, box.git(box.repo, 'rev-parse', 'HEAD:DOCTRINE.md'));
  const missingRepo = join(box.dir, 'missing-doctrine');
  const missingWorker = join(box.dir, 'missing-worker');
  mkdirSync(missingRepo);
  box.git(missingRepo, 'init', '-q', '-b', 'main');
  fixtureProjectPolicy(missingRepo);
  box.git(missingRepo, 'add', 'pullboard.json');
  box.git(missingRepo, 'commit', '-q', '-m', 'test(core): create optional-source fixture [C7]');
  box.git(missingRepo, 'worktree', 'add', '-q', '-b', 'worker', missingWorker);
  const missing = readFactScenario(box, missingWorker, script);
  const missingHead = box.git(missingRepo, 'rev-parse', 'HEAD');
  assert.equal(missing.blobs, null);
  assert.equal(missing.main.commit, missingHead);
  assert.equal(missing.head, missingHead, 'missing primary doctrine does not discard the linked HEAD');
  box.git(missingRepo, 'config', 'core.hooksPath', `hooks\n${'a'.repeat(40)}\n${'b'.repeat(40)}`);
  const unusual = readFactScenario(box, missingWorker, script);
  assert.equal(unusual.blobs, null, 'hook path lines never become trusted source object IDs');
  assert.equal(unusual.main.commit, missingHead, 'opaque hook paths preserve the validated Git fallback');
  assert.equal(unusual.head, missingHead);
  box.git(missingRepo, 'config', '--unset', 'core.hooksPath');
  box.git(missingRepo, 'switch', '-q', '--detach');
  const detached = readFactScenario(box, missingWorker, script);
  assert.equal(detached.main, null, 'a detached primary never acquires an invented main branch');
  assert.equal(detached.head, missingHead);
});

/** Record schema-valid private fixture history, never represented as a real gate execution. */
function seedRuleBudgetRun(box, { green = true, days = 0, tree, command, failures = [] } = {}) {
  const head = box.git(box.repo, 'rev-parse', 'HEAD');
  const gate = JSON.parse(readFileSync(join(box.repo, 'pullboard.json'), 'utf8')).gate;
  const receipt = { version: 1, id: randomUUID(), kind: 'gate', head, main: head,
    tree: tree ?? box.git(box.repo, 'rev-parse', 'HEAD^{tree}'),
    command: createHash('sha256').update(command ?? gate).digest('hex'), green, failures,
    at: new Date(Date.now() - days * 86_400_000).toISOString(), load: { average: [0, 0, 0], cpus: 1, freeMB: 100 } };
  const folder = join(box.repo, '.git', 'pullboard', 'gate-receipts');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${receipt.id}.json`), receiptBody(receipt));
  const board = openBoard(join(box.repo, '.git', 'pullboard', 'board.sqlite'), undefined, { isMain: true });
  try { nativeRecordGateRun(board, { agentId: 'coordinator', receipt, lane: 'core' }); }
  finally { store.closeBoard(board); }
}

test('cli.journeys-init-calls.populated-rule-receipt-history-preserves-the: populated rule receipt history preserves the linked status Git budget and current proof [C7,S1,A1]', async (t) => {
  const box = await fixture(t, { ruleProof: true });
  seedRuleBudgetRun(box, { green: false, days: 8, failures: [{ file: 'test/proven.test.js', name: 'expired red' }] });
  seedRuleBudgetRun(box, { green: false, days: 2, failures: [{ file: 'test/red.test.js', name: 'recent red' }] });
  seedRuleBudgetRun(box, { tree: 'f'.repeat(40) });
  seedRuleBudgetRun(box, { command: 'true' });
  seedRuleBudgetRun(box);
  const current = resetAndCount(box, box.worker, 'status', '--json');
  assert.ok(current.count <= 4, `populated linked-worktree status started ${current.count} Git processes: ${box.readCalls()}`);
  assert.deepEqual(JSON.parse(current.result.stdout).ruleCounts,
    { approved: 2, gated: 2, ungated: 0, proven: 1, unproven: 1, contradicted: 1 });
  box.git(box.repo, 'pack-refs', '--all', '--prune');
  const packed = resetAndCount(box, box.worker, 'status', '--json');
  assert.ok(packed.count <= 4, `packed-ref status started ${packed.count} Git processes`);
  assert.deepEqual(JSON.parse(packed.result.stdout).ruleCounts, JSON.parse(current.result.stdout).ruleCounts);
  advanceHead(box, 'advance trunk after recorded proof');
  seedRuleBudgetRun(box, { tree: 'e'.repeat(40) });
  seedRuleBudgetRun(box, { command: 'true' });
  const advanced = resetAndCount(box, box.worker, 'status', '--json');
  assert.ok(advanced.count <= 4, `advanced-trunk status started ${advanced.count} Git processes`);
  assert.deepEqual(JSON.parse(advanced.result.stdout).ruleCounts,
    { approved: 2, gated: 2, ungated: 0, proven: 0, unproven: 2, contradicted: 1 },
    'old green, wrong tree and wrong command prove nothing on the new tip; recent red is independent');
});

test('cli.journeys-init-calls.api-read-facts-persist-across-request: API read facts persist across request scopes and refresh after ref changes [A2,N26,C7]', async (t) => {
  const box = await fixture(t);
  const result = readFactScenario(box, box.repo, `
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
const root = process.argv[1];
const calls = process.env.PULLBOARD_GIT_CALLS;
const readRequest = () => withGitFacts(() => withGitReadFacts(() => headCommit(root)));
const initial = await readRequest();
writeFileSync(calls, '');
const repeated = await readRequest();
const repeatedCalls = readFileSync(calls, 'utf8').trim().split('\\n').filter(Boolean).length;
const mutation = await withGitReadFacts(async () => {
  const before = headCommit(root);
  const realGit = process.env.PULLBOARD_REAL_GIT;
  const git = (args, input) => execFileSync(realGit, args, { cwd: root, input, encoding: 'utf8' }).trim();
  const parent = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const next = git(['-c', 'user.name=Test Agent', '-c', 'user.email=agent@example.com', 'commit-tree', tree, '-p', parent], 'external ref change');
  git(['update-ref', 'refs/heads/main', next]);
  const command = await withGitFacts(() => headCommit(root));
  const after = headCommit(root);
  return { before, next, command, after };
});
console.log(JSON.stringify({ initial, repeated, repeatedCalls, mutation }));
`);
  assert.ok(result.initial, 'the fixture starts with a committed HEAD');
  assert.equal(result.repeated, result.initial, 'a fresh API request reads the same HEAD');
  assert.equal(result.repeatedCalls, 0, 'a warm read-fact cache starts no Git process on the next request');
  assert.notEqual(result.mutation.next, result.mutation.before, 'the fixture advances its branch outside Pullboard');
  assert.equal(result.mutation.command, result.mutation.next, 'a nested command scope bypasses the API read cache');
  assert.equal(result.mutation.after, result.mutation.next, 'the next API read sees and refreshes the changed ref');
});

test('cli.journeys-init-calls.an-installed-source-provenance-miss-is: an installed-source provenance miss is reused outside Git [A2,N26,C7]', async (t) => {
  const box = await fixture(t);
  const result = readFactScenario(box, box.dir, `
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
const root = process.argv[1];
const calls = process.env.PULLBOARD_GIT_CALLS;
const first = withGitReadFacts(() => codeIsFromMain(root));
writeFileSync(calls, '');
const repeated = withGitReadFacts(() => codeIsFromMain(root));
const repeatedCalls = readFileSync(calls, 'utf8').trim().split('\\n').filter(Boolean).length;
console.log(JSON.stringify({ first, repeated, repeatedCalls }));
`);
  assert.equal(result.first, true, 'source without Git metadata has installed-source provenance');
  assert.equal(result.repeated, true, 'the same negative repository discovery remains consistent');
  assert.equal(result.repeatedCalls, 0, 'a repeated installed-source read does not retry Git discovery');
});

test('cli.journeys-init-calls.api-head-facts-remain-null-outside: API HEAD facts remain null outside Git [A2,N26,C7]', async (t) => {
  const box = await fixture(t);
  const result = readFactScenario(box, box.dir, `
import { headTree } from ${JSON.stringify(GIT_MODULE)};
const root = process.argv[1];
let facts;
try {
  facts = withGitReadFacts(() => ({ head: headCommit(root), tree: headTree(root) }));
  facts.refusal = null;
} catch (error) {
  facts = { head: undefined, tree: undefined, refusal: { name: error.name, code: error.code ?? null } };
}
console.log(JSON.stringify(facts));
`);
  assert.equal(result.refusal, null, 'an API read outside a Git repository returns normally');
  assert.deepEqual({ head: result.head, tree: result.tree }, { head: null, tree: null },
    'missing HEAD facts stay null rather than turning into a NOT_A_REPO refusal');
});

/** Exercise real Git batch framing, pinned bytes and refusal cleanup rather than mocking the stream. */
test('cli.journeys-init-calls.committed-resume-files-use-one-framed: committed resume files use one framed Git child and retain pinned Unicode bytes [N19,D1,C7]', async (t) => {
  const box = await fixture(t);
  const file = 'rules with spaces.md';
  const source = '# Rules\n\nλ 🙂 café\n';
  writeFileSync(join(box.repo, file), source);
  writeFileSync(join(box.repo, 'empty.md'), '');
  mkdirSync(join(box.repo, 'nested'));
  writeFileSync(join(box.repo, 'nested/item.md'), 'nested\n');
  box.git(box.repo, 'add', file, 'empty.md', 'nested/item.md');
  box.git(box.repo, 'commit', '-q', '-m', 'test: commit framed doctrine sources');
  const commit = box.git(box.repo, 'rev-parse', 'HEAD');
  writeFileSync(join(box.repo, file), 'uncommitted replacement');
  const moduleUrl = pathToFileURL(resolve(import.meta.dirname, '../../../../packages/git/index.js')).href;
  const result = readFactScenario(box, box.worker, `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { withCommittedFiles } from ${JSON.stringify(moduleUrl)};
const root = process.argv[1];
const commit = ${JSON.stringify(commit)};
writeFileSync(process.env.PULLBOARD_GIT_CALLS, '');
const values = await withCommittedFiles(root, async read => Promise.all([
  read(commit, ${JSON.stringify(file)}), read(commit, 'missing.md'),
  read(commit, 'empty.md'), read(commit, 'nested/item.md'), read(commit, ${JSON.stringify(file)}),
]));
assert.deepEqual(values, [${JSON.stringify(source)}, null, '', 'nested\\n', ${JSON.stringify(source)}]);
const count = readFileSync(process.env.PULLBOARD_GIT_CALLS, 'utf8').trim().split('\\n').filter(Boolean).length;
assert.equal(count, 1, 'dependent and concurrent reads share exactly one Git child');
await assert.rejects(withCommittedFiles(root, read => read('a'.repeat(41), 'file')), error => error.code === 'NO_POLICY');
await assert.rejects(withCommittedFiles(root, read => read(commit, 'line\\nprotocol')), error => error.code === 'NO_POLICY');
await assert.rejects(withCommittedFiles(root, read => read(commit, 'nested')), error => error.code === 'NO_POLICY');
console.log(JSON.stringify({ count, values }));
`);
  assert.equal(result.count, 1);
  assert.deepEqual(result.values, [source, null, '', 'nested\n', source]);
});
