/** @pullboard-test-input docs/formats/map.md docs/formats/* */
/** @pullboard-world-pin reads docs/formats/map.md and takes the docs/formats.md sections from generatedDocs to compare their lists. */
/** The format page map lists every top-level section of docs/formats.md once, as a user page or an engine section [C7]. */
import assert from 'node:assert/strict';
import {
  existsSync,
  readFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { openBoard } from '../../../../packages/board/index.js';
import { generatedDocs } from '../../src/io/generated/docs.js';

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');

/** Pages the generator renders, by path; no committed copy of them is read. */
const generated = generatedDocs(ROOT, { openBoard });

/** Top-level section titles of docs/formats.md, ignoring fenced code. */
function sections() {
  const out = [];
  let fenced = false;
  for (const line of generated.get('docs/formats.md').split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    else if (!fenced && line.startsWith('## ')) out.push(line.slice(3).trim());
  }
  return out;
}

/** Map rows as { title, kind, page }. */
function mapRows() {
  return readFileSync(resolve(ROOT, 'docs/formats/map.md'), 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Section') && !l.startsWith('|---'))
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
    .map(([title, kind, page]) => ({ title, kind, page }));
}

test('clause 1: the map lists every top-level section of docs/formats.md exactly once [C7]', () => {
  const titles = mapRows().map((r) => r.title);
  assert.deepEqual([...titles].sort(), [...sections()].sort());
  assert.equal(new Set(titles).size, titles.length, 'no section is listed twice');
});

test('clause 1: each row is a user page or an engine section, and a named user page exists or is planned [C7]', () => {
  for (const { title, kind, page } of mapRows()) {
    assert.ok(kind === 'user' || kind === 'engine', `${title}: kind ${kind}`);
    if (kind === 'engine') {
      assert.equal(page, 'docs/formats.md', title);
      continue;
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(page);
    if (link) {
      assert.equal(link[1], `docs/formats/${link[2]}`, `${title}: link text names its path`);
      assert.ok((generated.has(`docs/formats/${link[2]}`) || existsSync(resolve(ROOT, 'docs/formats', link[2]))), `${title}: ${link[2]} does not exist`);
      continue;
    }
    const [path, mark] = page.split(' ');
    assert.ok(generated.has(path) || existsSync(resolve(ROOT, path)) || mark === '(planned)', `${title}: ${path} neither exists nor is planned`);
  }
});

test('clause 1: the map links spec, rulings, resume-notes, static-view, settings and rate-card with no planned mark [C7]', () => {
  const pages = ['spec', 'rulings', 'resume-notes', 'static-view', 'settings', 'rate-card'];
  const rows = mapRows().filter((r) => r.kind === 'user');
  assert.deepEqual(rows.map((r) => r.page).sort(), pages.map((p) => `[docs/formats/${p}.md](${p}.md)`).sort());
  for (const { title, page } of rows) assert.ok(!page.includes('(planned)'), `${title} is still marked planned`);
});
