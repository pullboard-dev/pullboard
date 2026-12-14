/** A test worker that closes without its self-reported runtime fails only its own file, and a worker with one is bound to that report, never the parent's [C7]. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { channel } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
import { chmodSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { utimesSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { fileExitObserver } from '../../../../src/io/test/file/dispatch.js';
import { privateFixtureFiles } from '../../../fixtures/child.js';

const THIS_FILE = fileURLToPath(import.meta.url);

/** A private capture folder named by the environment, and a private channel so the real child_process channel never sees the fake workers. */
function capture(t) {
  const directory = privateFixtureFiles('pullboard-dispatch-runtimes-').root;
  const previous = process.env.PULLBOARD_RUNTIME_CAPTURE_DIR;
  process.env.PULLBOARD_RUNTIME_CAPTURE_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.PULLBOARD_RUNTIME_CAPTURE_DIR; else process.env.PULLBOARD_RUNTIME_CAPTURE_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, source: channel('pullboard-dispatch-test-' + randomUUID()) };
}

/** Write one worker's read-only self-report, as the recorder does, optionally dated before the worker started. */
function report(directory, pid, ageMs = 0) {
  const path = join(directory, `runtime-${pid}-${randomUUID()}.json`);
  writeFileSync(path, JSON.stringify({ pid, environment: { platform: process.platform, arch: process.arch, node: process.versions.node }, file: null }), { mode: 0o400 });
  const when = new Date(Date.now() - ageMs);
  chmodSync(path, 0o400);
  utimesSync(path, when, when);
  return path;
}

/** Start a fake Node worker for one file's bootstrap and close it. */
function worker(source, bootstrap, pid) {
  const child = Object.assign(new EventEmitter(), { pid, spawnfile: process.execPath, spawnargs: [process.execPath, bootstrap, 'x.test.js'] });
  source.publish({ process: child });
  return () => child.emit('close', 0);
}

test('gate.io-test-file-dispatch.missing-runtime-fails-one-file: clause 1: a worker that closes without its runtime report fails only its own file with a named reason, and the other file still binds [C7]', async t => {
  const { directory, source } = capture(t);
  const lost = fileExitObserver('lost-bootstrap', THIS_FILE, source);
  const fine = fileExitObserver('fine-bootstrap', THIS_FILE, source);
  const closeLost = worker(source, 'lost-bootstrap', 900001);
  const closeFine = worker(source, 'fine-bootstrap', 900002);
  report(directory, 900002);
  closeLost();
  closeFine();
  const missing = await lost();
  assert.equal(missing.workers, 1);
  assert.match(missing.missing, /the actual test worker has no self-reported runtime: .*dispatch\.test\.js$/u);
  const bound = await fine();
  assert.deepEqual({ workers: bound.workers, missing: bound.missing }, { workers: 1, missing: null });
  const bindings = readdirSync(directory).filter(name => name.startsWith('binding-'));
  assert.equal(bindings.length, 1, 'only the worker that reported is bound');
  assert.match(bindings[0], /^binding-900002-/u);
  assert.equal(bindings.some(name => name.startsWith(`binding-${process.pid}-`)), false, 'the parent never stands in for the missing worker');
});

test('gate.io-test-file-dispatch.normal-worker-still-bound: clause 2: a worker that closes normally is bound to its own self-reported runtime, never the parent\'s [C7]', async t => {
  const { directory, source } = capture(t);
  const exited = fileExitObserver('normal-bootstrap', THIS_FILE, source);
  const close = worker(source, 'normal-bootstrap', 900003);
  const own = report(directory, 900003);
  report(directory, process.pid);
  close();
  assert.deepEqual(await exited(), { workers: 1, missing: null });
  const bindings = readdirSync(directory).filter(name => name.startsWith('binding-'));
  assert.deepEqual(bindings, ['binding-' + own.split('/').at(-1).slice('runtime-'.length)]);
  const binding = JSON.parse(readFileSync(join(directory, bindings[0]), 'utf8'));
  assert.equal(binding.pid, 900003);
  assert.equal(existsSync(join(directory, `binding-${process.pid}.json`)), false);
});

test('gate.io-test-file-dispatch.reused-pid-binds-own-report: clause 2: a worker whose pid an earlier process used binds its own fresh report, not the stale one [C7]', async t => {
  const { directory, source } = capture(t);
  const stale = report(directory, 900004, 60_000);
  const exited = fileExitObserver('reuse-bootstrap', THIS_FILE, source);
  const close = worker(source, 'reuse-bootstrap', 900004);
  const fresh = report(directory, 900004);
  close();
  assert.deepEqual(await exited(), { workers: 1, missing: null });
  const bindings = readdirSync(directory).filter(name => name.startsWith('binding-'));
  assert.deepEqual(bindings, ['binding-' + fresh.split('/').at(-1).slice('runtime-'.length)]);
  assert.notEqual(fresh, stale);
});
