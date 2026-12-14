/** @pullboard-test-input source-cell apps/cli packages/items packages/stats packages/queue */
/**
 * pullboard status reaches the items, stats and queue cells only through their light doors (or the lighter pure items door), so no heavy barrel loads for the few names it prints [C7,#8646].
 * Why static: the modules a command loads are the ones its import statements name, so no process is launched.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const REPO = resolve(import.meta.dirname, '../../../../../..');
const STATUS = readFileSync(resolve(REPO, 'apps/cli/src/io/commands/status.js'), 'utf8');
/** The exact door status takes each name from: the pure items door holds the dependency readers since #13101 kept them off the store light path; every other name comes through its package light door. */
const DOORS = {
  'packages/items/browser.js': ['localDependencyIds', 'dependencyLabel'],
  'packages/items/light.js': ['itemFileCollisions', 'foreignBlockers'],
  'packages/stats/light.js': ['readCapacity', 'capacityLines'],
  'packages/queue/light.js': ['routingCapacity'],
};
const ITEMS_NAMES = [...DOORS['packages/items/browser.js'], ...DOORS['packages/items/light.js']];

/** The module path each top-level static import of status.js names, keyed by imported name; multi-line lists count. */
function importedFrom() {
  const found = new Map();
  for (const match of STATUS.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)'/gmu)) {
    for (const name of match[1].split(',').map(part => part.trim().split(/\s+as\s+/u)[0]).filter(Boolean)) found.set(name, match[2]);
  }
  return found;
}

test('cli.io-commands-status-doors-items-stats.status-imports-every-items-stats-and-queue: clause 1: status imports every items, stats and queue name through its exact light or pure door [C7]', () => {
  const from = importedFrom();
  for (const [door, names] of Object.entries(DOORS)) {
    for (const name of names) assert.ok(from.get(name)?.endsWith(`/${door}`), `${name} comes from ${from.get(name)}, not ${door}`);
  }
});

test('cli.io-commands-status-doors-items-stats.each-light-door-exports-the-names-status: clause 1: each light or pure door exports the names status takes from it [C7]', () => {
  for (const [path, names] of Object.entries(DOORS)) {
    const door = readFileSync(resolve(REPO, path), 'utf8');
    for (const name of names) assert.match(door, new RegExp(`\\b${name}\\b`, 'u'), `${path} does not export ${name}`);
  }
});

test('cli.io-commands-status-doors-items-stats.status-keeps-no-stats-or-queue-barrel: clause 1: status keeps no stats or queue barrel import and no items barrel import of these names [C7]', () => {
  assert.doesNotMatch(STATUS, /packages\/(?:stats|queue)\/index\.js/u);
  for (const match of STATUS.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'[^']*packages\/items\/index\.js'/gmu)) {
    for (const name of ITEMS_NAMES) assert.doesNotMatch(match[1], new RegExp(`\\b${name}\\b`, 'u'));
  }
});
