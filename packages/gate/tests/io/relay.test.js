/** The network boundary check refuses a direct fetch outside the audited boundaries; the relay that was its first client went in 0.9.6 [C7]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { relayBoundaryProblems } from '../../src/io/relay.js';
import { styleSources } from '../../../codemap/index.js';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

test('gate.relay.boundary-passes: the network boundary check passes on this tree [C7]', () => {
  assert.deepEqual(relayBoundaryProblems(styleSources(ROOT)), []);
});

/** The source gate rejects a new direct network call while ignoring comments and fixture strings. */
test('gate.relay.lint-refuses-stray-fetch: relay lint refuses a stray direct fetch [C7]', () => {
  const rows = relayBoundaryProblems([{ file: 'src/stray-relay.js', source: 'export async function read(url) { return fetch(url); }' }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].file, 'src/stray-relay.js');
  assert.equal(relayBoundaryProblems([{ file: 'src/stray.js', source: "globalThis['fetch']('/relay')" }]).length, 1);
  assert.equal(relayBoundaryProblems([{ file: 'src/stray.js', source: 'const send = globalThis.fetch; send(url);' }]).length, 1);
  assert.equal(relayBoundaryProblems([{ file: 'src/stray.js', source: 'const { fetch } = globalThis; fetch(url);' }]).length, 2);
  assert.deepEqual(relayBoundaryProblems([{ file: 'src/fixture.js', source: 'const example = "fetch(url)"; // fetch(url)' }]), []);
});
