/** The store light door's cold path takes the registry names from the kernel light door, never the full kernel door's options and failure diagnostics [C7,#13103]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { privateFixtureFiles } from '../../gate/tests/fixtures/child.js';
import { kernelColdClosure } from './fixtures/cold-closure.js';
import * as kernelIndex from '../index.js';
import * as kernelLight from '../light.js';

const storeLight = new URL('../../store/light.js', import.meta.url).href;
const kernelRoot = new URL('../', import.meta.url).href;
const MOVED = ['conflictNote', 'shownPath', 'shownPaths', 'boardLinkRecord', 'boardLinkStates'];

test('kernel.closure.store-light-door-files: clause 1: a cold load of packages/store/light.js reaches at most 19 files under packages/kernel/ (22 at main 3618c880712) [C7]', t => {
  const { loaded, reachable } = kernelColdClosure(storeLight, privateFixtureFiles('pullboard-kernel-closure-'));
  assert.ok(loaded.includes(storeLight), 'the exact store light door was loaded');
  const kernel = reachable.filter(url => url.startsWith(kernelRoot)).map(url => url.slice(kernelRoot.length)).sort();
  for (const file of kernel) assert.ok(loaded.includes(kernelRoot + file), `reachable kernel module was observed: ${file}`);
  t.diagnostic(JSON.stringify({ entry: storeLight, total: reachable.length, kernel: kernel.length, files: kernel }));
  console.log(`store light cold closure: ${reachable.length} modules, ${kernel.length} under packages/kernel/: ${kernel.join(' ')}`);
  assert.ok(kernel.length <= 19, `store light reaches ${kernel.length} kernel files: ${kernel.join(', ')}`);
  assert.ok(!kernel.includes('index.js'), 'the full kernel door is off the store light path');
});

test('kernel.closure.moved-names-same-binding: each registry name the store light path now takes from the kernel light door is the same binding as from the full kernel door [C7]', () => {
  for (const name of MOVED) {
    assert.equal(typeof kernelIndex[name], 'function', `${name} is exported by the full kernel door`);
    assert.equal(kernelLight[name], kernelIndex[name], `${name} from kernel/light.js is the kernel/index.js binding`);
  }
});
