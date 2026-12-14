/** The store light door reaches the spec cell only through its pure browser door, and every name moved there is the light door's own binding [C7,D3,#13100]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { privateFixtureFiles } from '../../gate/tests/fixtures/child.js';
import { observeColdClosure } from '../../config/tests/fixtures/scratch-imports.js';
import * as browser from '../browser.js';
import * as light from '../light.js';

const storeLight = new URL('../../store/light.js', import.meta.url).href;
const specRoot = new URL('../', import.meta.url).href;
/** The names the store light path takes from spec, by the importer that takes each one. */
const MOVED = ['parseSpec', 'rowDecisions', 'normalizeRulingEffects', 'briefSections'];

test('spec.closure.store-light-door-files: clause 1: a cold load of the store light door reaches at most 6 files under packages/spec/ [C7,D3]', t => {
  const { loaded, reachable } = observeColdClosure(storeLight, privateFixtureFiles('pullboard-spec-closure-'));
  assert.ok(loaded.includes(storeLight), 'the exact store light door was loaded');
  const spec = reachable.filter(url => url.startsWith(specRoot)).map(url => `packages/spec/${url.slice(specRoot.length)}`);
  t.diagnostic(JSON.stringify({ entry: storeLight, count: spec.length, spec }));
  console.log(`store light door reaches ${spec.length} spec files: ${spec.join(' ')}`);
  assert.ok(spec.length <= 6, `at most 6 spec files, got ${spec.length}: ${spec.join(' ')}`);
  assert.ok(!spec.includes('packages/spec/light.js'), 'the spec light door is off the store light path');
});

test('spec.closure.moved-names-same-binding: clause 2: every name the store light path takes from the spec browser door is the light door binding [C7,D3]', () => {
  for (const name of MOVED) {
    assert.equal(typeof browser[name], 'function', `${name} is exported by the browser door`);
    assert.equal(browser[name], light[name], `${name} is the same binding through both doors`);
  }
});
