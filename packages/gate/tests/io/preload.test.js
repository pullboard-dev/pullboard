/** @pullboard-test-loads packages/gate/src/io/preload.js */
/** A process whose pid was used earlier in the same capture directory still exits cleanly: its custom-launcher marker is already there and says the same thing [C7,#13138]. */
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { relative } from 'node:path';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { privateFixtureFiles } from '../fixtures/child.js';
import { gateRuntimeCaptureSource } from '../../heavy.js';
import { gateRuntimeCaptureSources } from '../../heavy.js';
import { runtimeCaptureSource } from '../../../sandbox/index.js';
import { runtimeCaptureSources } from '../../../sandbox/index.js';
import { testRuntimeImport } from '../../../sandbox/index.js';

// The only modules the preload text requires; channel and thread are stand-ins so nothing global is touched.
const PRELOAD_MODULES = {
  'node:fs': { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync },
  'node:path': { basename, dirname, join, relative, resolve },
  'node:diagnostics_channel': { channel: () => ({ subscribe() {} }) },
  'node:crypto': { randomUUID },
  'node:worker_threads': { isMainThread: true },
};
// A pid no live process here holds; the preload only uses it to name its files.
const REUSED_PID = 2_000_000_001;

/** Run the preload text in this process against a stand-in process that already loaded child_process, and return its exit hook. */
function preloadExitHook(source, directory) {
  const hooks = {};
  const process = {
    pid: REUSED_PID, execArgv: [], platform: 'darwin', arch: 'arm64', version: 'v22.0.0', env: {},
    moduleLoadList: ['NativeModule child_process'],
    once(event, listener) { hooks[event] = listener; return this; },
  };
  const requireStandIn = name => {
    if (!Object.hasOwn(PRELOAD_MODULES, name)) throw new Error(`the preload required an unexpected module ${name}`);
    return PRELOAD_MODULES[name];
  };
  new Function('require', 'process', source(directory))(requireStandIn, process);
  assert.equal(typeof hooks.exit, 'function', 'the preload registers an exit hook');
  return hooks.exit;
}

test('gate.io-preload.reused-pid-exit-clean: clause 1: [C7] the preload exit hook of a process whose custom-launcher marker for its own pid already exists does not throw EEXIST, and the marker still holds exactly its pid', () => {
  for (const [name, source] of [['gate', gateRuntimeCaptureSource], ['sandbox', runtimeCaptureSource]]) {
    const { root: directory } = privateFixtureFiles('pullboard-reused-pid-');
    try {
      const exit = preloadExitHook(source, directory);
      // The earlier process that held this pid left its marker behind.
      const marker = join(directory, `custom-launcher-${REUSED_PID}.json`);
      writeFileSync(marker, JSON.stringify({ pid: REUSED_PID }), { flag: 'wx', mode: 0o400 });
      assert.doesNotThrow(exit, `${name} preload: a reused pid's exit must not fail its test file`);
      assert.equal(readFileSync(marker, 'utf8'), JSON.stringify({ pid: REUSED_PID }),
        `${name} preload: the marker the reader checks still names exactly that pid`);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});

test('gate.io-preload.main-recorder-admitted: [C7] a gate writes the recorder with main\'s tools but runs the item\'s code, so the recorder from before #13138 stays admitted beside the current one, and any other text stays foreign', () => {
  const { root: directory } = privateFixtureFiles('pullboard-main-recorder-');
  try {
    const [current, before] = runtimeCaptureSources(directory);
    assert.equal(current, runtimeCaptureSource(directory));
    assert.deepEqual(gateRuntimeCaptureSources(directory), [current, before], 'the gate admits exactly the sandbox texts');
    assert.ok(!before.includes("error.code!=='EEXIST'") && before.includes("    writeFileSync(directory+'/custom-launcher-'+process.pid+'.json'"),
      'the earlier text is the plain exclusive exit write');
    const preload = join(directory, 'test-runtime-preload.cjs');
    for (const [text, admitted] of [[current, true], [before, true], [before + '// foreign', false]]) {
      rmSync(preload, { force: true });
      writeFileSync(preload, text, { mode: 0o600 });
      assert.equal(testRuntimeImport(directory) !== null, admitted);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
