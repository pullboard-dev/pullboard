/** The README header shows the board's own badges, not a CI status badge (C7). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(import.meta.dirname, '../../..');

test('gate.ci.readme-header-shows-board-s: the README header shows the board\'s own badges, not the CI status badge [C7]', () => {
  // Drop the gate badge from the header: a live red CI badge says less than the board's verified record.
  const readme = readFileSync(resolve(ROOT, 'README.md'), 'utf8');
  const section = readme.search(/^## /mu);
  assert.notEqual(section, -1, 'the README has a section after its header');
  const header = readme.slice(0, section);
  assert.doesNotMatch(header, /actions\/workflows\/gate\.yml/u, 'the header carries no CI status badge');
  for (const badge of ['npm']) assert.match(header, new RegExp(`alt="${badge}(?:: [^"]+)?"`, 'u'), `the header shows the ${badge} badge`);
});
