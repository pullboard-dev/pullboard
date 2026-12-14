/** The store light door loads only the items files its cold path uses: pure readers it never calls live behind items/browser.js [C7,#13101]. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { privateFixtureFiles } from '../../gate/tests/fixtures/child.js';
import { observeColdClosure } from '../../config/tests/fixtures/scratch-imports.js';

const storeLight = new URL('../../store/light.js', import.meta.url).href;
const itemsRoot = new URL('../', import.meta.url).href;

test('items.closure.store-light-door-files: clause 1: a cold load of the store light door reaches at most 18 files under packages/items/ [C7,#13101]', t => {
  const files = privateFixtureFiles('pullboard-items-closure-');
  t.after(() => rmSync(files.root, { recursive: true, force: true }));
  const { loaded, reachable } = observeColdClosure(storeLight, files);
  assert.ok(loaded.includes(storeLight), 'the exact store light door was loaded');
  const items = reachable.filter(url => url.startsWith(itemsRoot)).map(url => url.slice(itemsRoot.length)).sort();
  t.diagnostic(JSON.stringify({ entry: storeLight, count: items.length, items }));
  console.log(`store light door reaches ${items.length} items files: ${items.join(' ')}`);
  assert.ok(items.length <= 18, `at most 18 items files, got ${items.length}: ${items.join(' ')}`);
  for (const off of ['browser.js', 'src/logic/list.js', 'src/logic/caught.js', 'src/logic/check/timing.js', 'src/logic/decision/origin.js', 'src/logic/notes.js', 'src/logic/lifecycle.js']) {
    assert.ok(!items.includes(off), `${off} is off the store light path`);
  }
});

test('items.closure.moved-names-same-binding: clause 2: every name the store light path now takes from a different door is the same binding as before [C7,#13101]', async () => {
  const browser = await import('../browser.js');
  const light = await import('../light.js');
  // Names that left items/light.js: the new door hands out the very binding light.js forwarded from its defining leaf.
  const leaves = {
    '../src/logic/check/timing.js': ['validateCheckTiming', 'saveCheckTiming', 'frozenCheckTiming', 'parseCheckTiming', 'checkTimingEngine'],
    '../src/logic/decision/origin.js': ['NAMEABLE_ORIGINS', 'carriesOrigin', 'answerProvenance'],
    '../src/logic/notes.js': ['ITEM_NOTE_KINDS', 'FACT_KINDS', 'requireFactKind', 'itemNotesText'],
    '../src/logic/dependencies.js': ['dependencyValues', 'dependencyLabel', 'dependencyReferences', 'hasForeignDependencies', 'localDependencyIds'],
    '../src/logic/list.js': ['itemSummary', 'withListFields', 'filterByField', 'parseFieldFilter'],
    '../src/logic/caught.js': ['caughtFrom'],
  };
  for (const [leaf, names] of Object.entries(leaves)) {
    const module = await import(leaf);
    for (const name of names) {
      assert.notEqual(module[name], undefined, `${leaf} defines ${name}`);
      assert.equal(browser[name], module[name], `items/browser.js ${name} is the binding items/light.js forwarded from ${leaf}`);
      assert.equal(Object.hasOwn(light, name), false, `${name} left items/light.js`);
    }
  }
  // verify's review policy and tier moved from items/browser.js to items/light.js.
  for (const name of ['familyIndex', 'aliasEngineOn', 'familyAliasesOf', 'familiesDiffer', 'familyName', 'itemPatches', 'itemPatchPaths', 'outsideSource']) {
    assert.notEqual(light[name], undefined, `items/light.js has ${name}`);
    assert.equal(light[name], browser[name], `items/light.js ${name} is the items/browser.js binding`);
  }
  // The store activity feed takes localDependencyIds from the seats cell that items only forwarded.
  const seats = await import('../../seats/browser.js');
  assert.equal(seats.localDependencyIds, browser.localDependencyIds, 'seats/browser.js localDependencyIds is the binding items forwarded');
  // list.js and caught.js take their kernel names from the pure kernel door, so items/browser.js stays pure.
  const kernelBrowser = await import('../../kernel/browser.js');
  const kernelLight = await import('../../kernel/light.js');
  for (const name of ['Refused', 'proofEventDetail']) {
    assert.notEqual(kernelBrowser[name], undefined, `kernel/browser.js has ${name}`);
    assert.equal(kernelBrowser[name], kernelLight[name], `kernel/browser.js ${name} is the kernel/light.js binding`);
  }
});
