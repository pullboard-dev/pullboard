/** @pullboard-test-input docs/architecture.md */
/** The architecture page's standing cell rules each name an enforcing check that exists, and the file that holds it [CD4,CD23,CD33,CD61]. */
import assert from 'node:assert/strict';
import {
  existsSync,
  readFileSync,
} from 'node:fs';
import { test } from 'node:test';
import { STATIC_CHECK_CLASSES } from '../../../../packages/gate/src/io/static/registry.js';
import { CELL_METRICS } from '../../../../packages/codemap/src/io/cell/lints.js';

const PAGE = new URL('../../../../docs/architecture.md', import.meta.url);
const HEADING = '\n### Standing rules and the check that enforces each\n';

/** The standing-rules section's bullets as `{ rule, check, metric }`. */
function standingRules(source) {
  const section = source.split(HEADING)[1]?.split('\n#')[0];
  assert.ok(section, 'the page has a standing-rules section');
  return section.split('\n').filter(line => line.startsWith('- ')).map(line => {
    const [, check, metric] = /check: ([a-z-]+)(?:\/([A-Za-z]+))?\s*$/u.exec(line) ?? [];
    return { rule: line, check, metric };
  });
}

/** Whether a rule's named check is a real static class, and its metric a real cell-lint counter. */
function missing(rule) {
  if (!rule.check) return `names no check: ${rule.rule}`;
  if (!STATIC_CHECK_CLASSES.includes(rule.check)) return `names a check that does not exist: ${rule.check}`;
  if (rule.metric && !CELL_METRICS.includes(rule.metric)) return `names a cell-lint metric that does not exist: ${rule.metric}`;
  return null;
}

test('docs.cells.standing-rules-name-checks: clause 1: the standing-rules section lists each kept cell rule, each naming its enforcing check [CD4]', () => {
  const rules = standingRules(readFileSync(PAGE, 'utf8'));
  const text = rules.map(rule => rule.rule).join('\n');
  for (const word of [/cell is a folder/u, /front door/u, /declared rule/u, /cycle/u, /shim ratchet/u, /size caps/u]) assert.match(text, word);
  assert.deepEqual(rules.map(missing).filter(Boolean), []);
});

test('docs.cells.named-files-exist: clause 2: every file a standing rule names exists [CD4]', () => {
  const rules = standingRules(readFileSync(PAGE, 'utf8'));
  const root = new URL('../../../../', import.meta.url);
  for (const { rule } of rules) {
    const files = [...rule.matchAll(/`([^`]+\.(?:js|json))`/gu)].map(match => match[1]);
    assert.ok(files.length > 0, `names a check file: ${rule}`);
    for (const file of files) assert.ok(existsSync(new URL(file, root)), `named check file exists: ${file}`);
  }
});

test('docs.cells.missing-check-fails: clause 3: a rule that names a check which does not exist fails the test [CD4]', () => {
  const real = standingRules(`${HEADING}- r. check: cells-edges\n`);
  assert.equal(missing(real[0]), null);
  const fake = standingRules(`${HEADING}- r. check: no-such-check\n- s. check: cell-lints/nope\n- t.\n`);
  assert.match(missing(fake[0]), /does not exist: no-such-check/u);
  assert.match(missing(fake[1]), /metric that does not exist: nope/u);
  assert.match(missing(fake[2]), /names no check/u);
});
