/** Rigor quality runs a fix's tests with node --test only when Node's runner can run them, so Playwright files make no false finding (#64) [D1,D3]. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { test } from 'node:test';
import { privateFixtureFiles } from '../../../../gate/tests/fixtures/child.js';
import { runFixtureGit } from '../../../../gate/tests/fixtures/child.js';
import { qualityBreaches } from '../../../index.js';
import { nodeRunnableTests } from '../../../src/io/quality/runnable.js';

/** Run git in the fixture repository with a fixed identity and hooks off. */
function inRepo(root, ...args) {
  return runFixtureGit(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root });
}

/** Write files under root, folders included. */
function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const PLAYWRIGHT = "import { test, expect } from '@playwright/test';\ntest('page shows the value', async ({ page }) => { await page.goto('/'); await expect(page).toHaveTitle('2'); });\n";
const NODE_FAILS_BEFORE = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { value } from '../src/value.js';\ntest('value is two', () => assert.equal(value, 2));\n";
const NODE_PASSES_BEFORE = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { value } from '../src/value.js';\ntest('value is a number', () => assert.equal(typeof value, 'number'));\n";

/** A repository with a base commit and one fix commit that changes src/value.js and adds the given test files; returns the range. */
function fixRepo(t, tests) {
  const root = privateFixtureFiles('pullboard-rigor-runner-').root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  inRepo(root, 'init', '-q', '-b', 'main');
  write(root, { 'package.json': '{ "type": "module" }\n', 'src/value.js': 'export const value = 1;\n' });
  inRepo(root, 'add', '-A');
  inRepo(root, 'commit', '-q', '-m', 'chore: base');
  const base = inRepo(root, 'rev-parse', 'HEAD');
  write(root, { 'src/value.js': 'export const value = 2;\n', ...tests });
  inRepo(root, 'add', '-A');
  inRepo(root, 'commit', '-q', '-m', 'fix: the value is two');
  return { root, range: { base, head: inRepo(root, 'rev-parse', 'HEAD') } };
}

test('rigor.quality-runner.playwright-only-no-finding: clause 1: [D1,D3] a fix whose only changed tests are Playwright files gets no root-cause-control finding from node --test', { timeout: 120_000 }, (t) => {
  const { root, range } = fixRepo(t, { 'web/test/page.test.js': PLAYWRIGHT });
  assert.deepEqual(qualityBreaches(root, range, { rules: ['root-cause-control'] }), []);
});

test('rigor.quality-runner.node-tests-still-run: clause 2: [D1,D3] beside a Playwright file, the fix\'s node tests still run: a control that fails before passes clean, one that passes before is named', { timeout: 120_000 }, (t) => {
  const proven = fixRepo(t, { 'web/test/page.test.js': PLAYWRIGHT, 'tests/value.test.js': NODE_FAILS_BEFORE });
  assert.deepEqual(qualityBreaches(proven.root, proven.range, { rules: ['root-cause-control'] }), []);
  const weak = fixRepo(t, { 'web/test/page.test.js': PLAYWRIGHT, 'tests/value.test.js': NODE_PASSES_BEFORE });
  const breaches = qualityBreaches(weak.root, weak.range, { rules: ['root-cause-control'] });
  assert.equal(breaches.length, 1);
  assert.equal(breaches[0].path, 'tests/value.test.js');
  assert.match(breaches[0].text, /pass on its parent too/u);
});

test('rigor.quality-runner.runnable-files: clause 3: [D1,D3] node --test runs JavaScript test files that load no other runner, and leaves out Playwright, Vitest and non-JavaScript files', () => {
  const texts = {
    'tests/a.test.js': NODE_FAILS_BEFORE,
    'web/test/page.test.js': PLAYWRIGHT,
    'web/test/require.test.cjs': "const { test } = require('@playwright/test');\n",
    'src/unit.spec.mjs': "import { it } from 'vitest';\n",
    'tests/test_value.py': 'def test_value(): pass\n',
    'tests/plain.test.js': "import assert from 'node:assert';\nassert.ok(true);\n",
  };
  assert.deepEqual(nodeRunnableTests(Object.keys(texts), (path) => texts[path]), ['tests/a.test.js', 'tests/plain.test.js']);
});
