/** @pullboard-test-input docs-tree */
/** @pullboard-test-input README.md CONTRIBUTING.md docs/img/*.svg docs/shots/tour.svg docs/shots/desktop-light.png skills/pullboard-decompose/SKILL.md skills/pullboard-plan/SKILL.md skills/pullboard-run/SKILL.md skills/pullboard-signoff/SKILL.md skills/pullboard-spec-review/SKILL.md skills/pullboard-triage/SKILL.md skills/pullboard-verify/SKILL.md */
/**
 * The README's figures (I10): the README links each one, each is committed exactly as
 * packages/docs/src/io/draw.mjs draws it, each carries its own light and dark colors on a card that holds its
 * text, and the lifecycle is drawn from the declaration itself (M1), refusing what it cannot place.
 */
import assert from 'node:assert/strict';
import {
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {
  join,
  resolve,
} from 'node:path';
import {
  after,
  test,
} from 'node:test';
import {
  FIGURES,
  drawLifecycle,
} from '../../../../packages/docs/index.js';
import { themeVariants } from '../../../../packages/docs/index.js';
import {
  help$HELP as HELP,
  commandPhrases,
} from '../../index.js';
import { MACHINE } from '../../../../packages/state/index.js';
import { createE2eHelpers } from '../../tests/fixtures/e2e.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const e2e = createE2eHelpers();
after(e2e.cleanup);
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const CONTRIBUTING = readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf8');
const drawn = Object.keys(FIGURES).map((name) => `docs/img/${name}.svg`).sort();
const SHOT_FIGURES = [
  { path: 'docs/shots/tour.svg', alt: 'The Pullboard tour shows a change submitted, rejected for a missed edge, fixed and accepted.' },
  { path: 'docs/shots/desktop-light.png', alt: 'The board lists items one line each, with who holds them and their stage, and an opened item with its review and history.' },
  { path: 'docs/shots/shouts-light.png', alt: "The Shouts tab shows threads by item: the person's answer and the coordinator, beside the agents at work." },
];

test('CONTRIBUTING explains issue clarification and the seven-day reply aim [I1]', () => {
  assert.match(CONTRIBUTING, /^## After you submit$/mu, 'the contribution section is present');
  assert.match(CONTRIBUTING, /- `clarify`: closes after 14 days without a reply\. Reply to reopen\./u, 'the clarify rule says when issues close and how to reopen them');
  assert.match(CONTRIBUTING, /2\. \*\*Board:\*\* accepted records become items; the issue closes with a link\./u, 'a confirmed issue moves to the board and closes');
  assert.match(CONTRIBUTING, /1\. \*\*Reply:\*\* within 7 days \(an aim\)\./u, 'the first reply step has the seven-day aim');
});

/**
 * The dark file a README picture pairs with its light file: a PNG's `-light` becomes `-dark`, and an SVG gains `-dark`.
 *
 * @param {string} light the light file's path under the repo
 * @returns {string} the dark file's path
 */
function darkTwin(light) {
  return light.endsWith('-light.png') ? light.replace(/-light\.png$/u, '-dark.png') : light.replace(/\.svg$/u, '-dark.svg');
}

/**
 * The markup a README figure uses: a picture whose dark source GitHub shows to dark readers, then the light image.
 *
 * @param {string} light the light file's path under the repo
 * @param {string} alt the figure's alt text, as the README writes it
 * @returns {string} the picture markup, exactly as the README holds it
 */
function figureMarkup(light, alt) {
  return `<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="${darkTwin(light)}">\n  <img src="${light}" alt="${alt}">\n</picture>`;
}

/**
 * Every local image the README shows: its light file, the dark file its picture gives (null when none),
 * and its alt text. Pictures come first, then images written as plain Markdown, which have no dark file.
 *
 * @param {string} markdown the README text
 * @returns {{ light: string, dark: string | null, alt: string }[]}
 */
function localImages(markdown) {
  const pictures = [...markdown.matchAll(/<picture>([\s\S]*?)<\/picture>/gu)].map(([, body]) => {
    const img = /<img\b[^>]*>/u.exec(body)?.[0] ?? '';
    return {
      light: /\ssrc="([^"]+)"/u.exec(img)?.[1] ?? '',
      dark: /<source\b[^>]*media="\(prefers-color-scheme: dark\)"[^>]*srcset="([^"]+)"/u.exec(body)?.[1] ?? null,
      alt: /\salt="([^"]*)"/u.exec(img)?.[1] ?? '',
    };
  });
  const bare = [...markdown.replace(/<picture>[\s\S]*?<\/picture>/gu, '').matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/gu)].map(([, alt, light]) => ({ light, dark: null, alt }));
  return [...pictures, ...bare].filter(({ light }) => light.startsWith('docs/'));
}

test("Pullboard's doctrine carries its four checks [D1,D3]", async () => {
  const box = e2e.project();
  const checkout = join(box.dir, 'doctrine-checkout');
  box.git(box.dir, 'clone', '--shared', ROOT, checkout);
  // A runner's checkout is a detached HEAD, which the collision baseline refuses; the clone stands on a branch as a person's does.
  box.git(checkout, 'checkout', '-q', '-B', 'main');
  writeFileSync(join(checkout, 'DOCTRINE.md'), readFileSync(join(ROOT, 'DOCTRINE.md'), 'utf8'));
  box.git(checkout, 'add', 'DOCTRINE.md');
  const staged = box.tryGit(checkout, 'diff', '--cached', '--quiet');
  assert.ok(staged.status === 0 || staged.status === 1, staged.stderr);
  if (staged.status === 1) box.git(checkout, 'commit', '-q', '-m', 'docs: exercise doctrine checks [D1,D3]');

  // --json carries every finding; default text withholds lines past its byte budget, which hid the errors behind the warnings.
  const spec = await box.runIn(checkout, 'spec', 'check', '--json');
  let findings = spec.out;
  try { const document = JSON.parse(spec.out); findings = (document.error?.message ?? (document.messages ?? []).join('\n')).split('\n').filter((line) => !/ warning: /u.test(line)).join('\n'); } catch { /* the raw output is the message */ }
  // This case judges DOCTRINE.md. A SPEC.md id cited by history but held only as a board row draft (U94) reads as an error here, because the clone has no board.
  const doctrineErrors = findings.split('\n').filter((line) => /^DOCTRINE\.md\b.* error/u.test(line) && !/, 0 errors,/u.test(line));
  assert.deepEqual(doctrineErrors, [], `${findings}\n${spec.err}`);
  assert.ok(spec.code === 0 || /^DOCTRINE\.md: \d+ rows, 0 errors/mu.test(findings), `spec check ran to its DOCTRINE.md summary: ${findings}\n${spec.err}`);
  const report = await box.runIn(checkout, 'doctrine', 'check');
  assert.equal(report.code, 0, report.err);
  const lines = report.out.trim().split(/\r?\n/u);
  assert.equal(lines.pop(), 'next: pullboard next', 'the finite report ends with one immediate action');
  assert.equal(lines.length, 4, 'doctrine check prints exactly four Rigor rules');
  assert.deepEqual(lines.map((line) => line.slice(0, line.indexOf(' '))), ['C9', 'C8', 'T5', 'T6']);
  for (const line of lines) {
    const result = / · (\d+), was (\d+) · holding$/u.exec(line);
    assert.ok(result, `${line} is holding at a committed count`);
    assert.ok(Number(result[1]) <= Number(result[2]), `${line} stays at or below its committed count`);
  }
});

/** Average glyph width, in ems, generous enough for the widest system font each figure may get. */
const EM = { sans: 0.56, mono: 0.62 };
const SIZE = { head: 14, t1: 14, t2: 12, label: 12, aside: 12, code: 11.5 };

/** Count reader-facing words, ignoring Markdown punctuation. */
function wordCount(text) {
  return text.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

test('README has the approved centered header, logo and one-line facts [I10,I12]', () => {
  assert.match(README, /^<p align="center">\n  <picture>\n    <source media="\(prefers-color-scheme: dark\)" srcset="docs\/img\/logo-dark\.svg">\n    <img src="docs\/img\/logo\.svg" alt="" width="72">\n  <\/picture>\n<\/p>\n\n<h1 align="center">Pullboard<\/h1>/u);
  assert.match(README, /<p align="center"><a href="https:\/\/pullboard\.dev"><b>pullboard\.dev<\/b><\/a> · runs on your machine · no dependencies<\/p>/u, 'the centered header pins the product facts and the tagline in one line');
  for (const badge of ['npm', 'MIT license']) assert.match(README, new RegExp(`alt="${badge}(?:: [^"]+)?"`), `${badge} badge remains in the header`);
  assert.ok(readFileSync(join(ROOT, 'docs/img/logo.svg'), 'utf8').startsWith('<svg '), 'the approved light logo is present');
  assert.ok(readFileSync(join(ROOT, 'docs/img/logo-dark.svg'), 'utf8').startsWith('<svg '), 'the approved dark logo is present');
});

test('README explains Doctrine beside the Spec and never names the legacy file [I12]', () => {
  const layout = FIGURES.layout();
  assert.ok(README.includes('**A Spec is what you build. Doctrine is how you build it.**'), 'the README says what Doctrine is, once, beside the Spec');
  assert.doesNotMatch(README, /PRACTICE\.md/u, 'the README uses the current doctrine filename');
  assert.match(layout, /<text class="mono label"[^>]*>DOCTRINE\.md<\/text>/u, 'the location figure names the current doctrine file');
  assert.doesNotMatch(layout, /PRACTICE\.md/u, 'the location figure leaves the legacy filename to migration guidance');
});

test('current docs pages and shipped skills use DOCTRINE.md, reserving PRACTICE.md for history or fallback [I12]', () => {
  /**
   * List the current Markdown contracts recursively so newly added docs and shipped skills join the audit.
   * @param {string} directory
   * @returns {string[]}
   */
  function markdownFiles(directory) {
    return readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return markdownFiles(path);
      return entry.isFile() && (entry.name.endsWith('.md') || entry.name === 'SKILL.md') ? [path] : [];
    });
  }

  const files = [...markdownFiles('docs'), ...markdownFiles('skills'), 'DOCTRINE.md'].sort();
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    for (const [index, line] of text.split('\n').entries()) {
      if (!line.includes('PRACTICE.md')) continue;
      assert.match(line, /legacy|fallback|histor|at the time/i, `${file}:${index + 1} labels PRACTICE.md as legacy, fallback or history`);
    }
  }

  const doctrine = readFileSync(join(ROOT, 'DOCTRINE.md'), 'utf8');
  assert.match(doctrine, /`DOCTRINE\.md`/u, 'the doctrine names the current file');
  assert.match(doctrine, /legacy `PRACTICE\.md` remains a compatibility fallback/u, 'the doctrine labels the old name only as a fallback');
});

/**
 * Every text in a figure with the box it may take up, from its anchor, font size and length.
 *
 * @param {string} svg
 */
function texts(svg) {
  return [...svg.matchAll(/<text class="([^"]+)" x="([\d.]+)" y="([\d.]+)"(?: text-anchor="(\w+)")?>([^<]*)<\/text>/g)].map(([, cls, x, y, anchor, words]) => {
    const classes = cls.split(' ');
    const size = Math.max(...classes.map((name) => SIZE[name] ?? 0));
    const plain = words.replaceAll(/&(amp|lt|gt|quot);/g, '.');
    const width = plain.length * size * (classes.includes('mono') ? EM.mono : EM.sans);
    const left = Number(x) - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0);
    return { words: plain, left, right: left + width, top: Number(y) - size, bottom: Number(y) + 4 };
  });
}

/**
 * The tags left open, or closed out of order, in an XML text: empty when it is well formed.
 *
 * @param {string} xml
 * @returns {string[]}
 */
function unbalanced(xml) {
  const open = [];
  const wrong = [];
  for (const [, closing, name, selfClosing] of xml.matchAll(/<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g)) {
    if (selfClosing) continue;
    if (!closing) open.push(name);
    else if (open.pop() !== name) wrong.push(`</${name}>`);
  }
  return [...wrong, ...open.map((name) => `<${name}>`)];
}

test('the README links only drawn figures, and each is committed exactly as drawn [I10]', () => {
  const links = localImages(README).filter(({ light }) => light.startsWith('docs/img/') && light.endsWith('.svg') && light !== 'docs/img/logo.svg').map(({ alt, light }) => ({ alt, path: light }));
  for (const { path } of links) assert.ok(drawn.includes(path), `${path} is a figure draw.mjs draws`);
  for (const { alt, path } of links) assert.ok(alt.trim().length >= 40, `${path} has alt text that says what it shows`);
  for (const { alt, path } of SHOT_FIGURES) assert.ok(README.includes(figureMarkup(path, alt)), `${path} and its alt text remain in the README`);
  // docs/img need not hold every figure draw.mjs draws; each one the README links must be committed, and each committed one must match its drawing.
  for (const { path } of links) assert.ok(existsSync(join(ROOT, path)) && existsSync(join(ROOT, darkTwin(path))), `${path} and its dark twin are committed`);
  const files = readdirSync(join(ROOT, 'docs', 'img'));
  for (const [name, draw] of Object.entries(FIGURES)) {
    if (!files.includes(`${name}.svg`) && !files.includes(`${name}-dark.svg`)) continue;
    const { light, dark } = themeVariants(draw());
    assert.ok(readFileSync(join(ROOT, 'docs', 'img', `${name}.svg`), 'utf8') === light, `docs/img/${name}.svg differs from what draw.mjs draws: run node packages/docs/src/io/draw.mjs`);
    assert.ok(readFileSync(join(ROOT, 'docs', 'img', `${name}-dark.svg`), 'utf8') === dark, `docs/img/${name}-dark.svg differs from what draw.mjs draws: run node packages/docs/src/io/draw.mjs`);
  }
});

test('every local README image has a dark file that a picture gives the reader, and both files exist [I10,I11,I13]', () => {
  const images = localImages(README);
  assert.ok(images.length >= 5, `the README shows ${images.length} local images; expected at least the 5 pictures`);
  for (const { light, dark } of images) {
    assert.ok(dark, `${light} is inside a picture with a dark source, so it follows the reader's theme; an image with one theme fails here`);
    assert.equal(dark, darkTwin(light), `${light} pairs with ${darkTwin(light)}`);
    assert.ok(existsSync(join(ROOT, light)), `${light} is committed`);
    assert.ok(existsSync(join(ROOT, dark)), `${dark} is committed`);
  }
});

test('each figure carries its own light and dark colors, on a card that holds all its text [I10]', () => {
  for (const [name, draw] of Object.entries(FIGURES)) {
    const svg = draw();
    const [, width, height] = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) (\d+)"[^>]* role="img"/.exec(svg) ?? [];
    assert.ok(width, `${name} is an svg with a viewBox and role="img"`);
    assert.match(svg, /<title id="title">[^<]{3,}<\/title><desc id="desc">[^<]{40,}<\/desc>/, `${name} says what it shows`);
    assert.match(svg, /<style>[^<]*\ntext \{[^}]*fill: #1f2328;[^<]*@media \(prefers-color-scheme: dark\) \{\n {2}text \{ fill: #f0f6fc; \}/, `${name} has light colors and a dark block`);
    assert.ok(svg.includes(`</defs>\n<rect class="card" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12"/>`), `${name} draws its card first, over the whole figure`);
    assert.deepEqual(unbalanced(svg), [], `${name} is well formed`);
    const words = texts(svg);
    assert.ok(words.length >= 8, `${name} has its words as text`);
    for (const text of words) {
      assert.ok(text.left >= 8 && text.right <= width - 8 && text.top >= 8 && text.bottom <= height - 8, `${name}: "${text.words}" stays on the card`);
    }
  }
});

test('the lifecycle figure is drawn from the declaration, and refuses a state or a pair it has no place for [I10, M1]', () => {
  const svg = drawLifecycle();
  const shown = texts(svg).map((text) => text.words).join(' \n ');
  for (const state of MACHINE.states) {
    assert.ok(svg.includes(`>${state.id}</text>`), `the state ${state.id} is drawn`);
    assert.equal(svg.includes(`data-final="${state.id}"`), Boolean(state.final), `${state.id} is marked final only if it is`);
  }
  for (const move of MACHINE.moves) assert.match(shown, new RegExp(`\\b${move.verb}\\b`), `the move ${move.verb} is named`);
  for (const [state, guards] of Object.entries(MACHINE.exitGuards)) {
    for (const guard of guards) assert.ok(shown.includes(MACHINE.guards.find((each) => each.id === guard).refuse), `a refusal into ${state}: ${guard}`);
  }
  const parked = { ...MACHINE, states: [...MACHINE.states, { id: 'parked', means: 'set aside', requires: [] }] };
  assert.throws(() => drawLifecycle(parked), /no place for state parked/);
  const unsupported = { ...MACHINE, moves: [...MACHINE.moves, { verb: 'restore', from: ['withdrawn'], to: 'open', by: ['coordinator'], guards: [] }] };
  assert.throws(() => drawLifecycle(unsupported), /no route for withdrawn > open/);
  const reopen = { ...MACHINE,
    states: MACHINE.states.map((state) => state.id === 'verified' ? { ...state, final: false } : state),
    // Give this fixture one synthetic verified return even when the real declaration adds others.
    // The original label geometry and collision assertions below still exercise that route.
    moves: [...MACHINE.moves.map((move) => move.to === 'open'
      ? { ...move, from: move.from.filter((state) => state !== 'verified') } : move).filter((move) => move.from.length),
    { verb: 'reopen', from: ['verified'], to: 'open', by: ['coordinator'], guards: [] }],
  };
  let reopenedSvg;
  assert.doesNotThrow(() => { reopenedSvg = drawLifecycle(reopen); }, 'the synthetic verified reopen has a declared drawing route');
  assert.ok(texts(reopenedSvg).some((text) => text.words === 'reopen'), 'the synthetic verified reopen is named');
  assert.ok(reopenedSvg.includes('class="edge back" d="M 815 179 L 830 179 L 830 8 L 15 8 L 15 179 L 25 179" marker-end="url(#tip-back)"'),
    'verified-to-open uses the dashed return route');
  const reopenTexts = texts(reopenedSvg);
  const reopenLabel = reopenTexts.find((text) => text.words === 'reopen');
  assert.ok(reopenLabel, 'the synthetic reopen label has a measurable text box');
  for (const other of reopenTexts.filter((text) => text !== reopenLabel)) {
    const separated = reopenLabel.right <= other.left || other.right <= reopenLabel.left || reopenLabel.bottom <= other.top || other.bottom <= reopenLabel.top;
    assert.ok(separated, `the reopen label does not overlap “${other.words}”`);
  }
  const drawing = reopenedSvg.slice(reopenedSvg.indexOf('</defs>') + '</defs>'.length);
  for (const [, x, y, width, height] of drawing.matchAll(/<rect(?! class="card")\b[^>]*\bx="([\d.]+)"\s+y="([\d.]+)"\s+width="([\d.]+)"\s+height="([\d.]+)"/gu)) {
    const box = { left: Number(x), right: Number(x) + Number(width), top: Number(y), bottom: Number(y) + Number(height) };
    const separated = reopenLabel.right <= box.left || box.right <= reopenLabel.left || reopenLabel.bottom <= box.top || box.bottom <= reopenLabel.top;
    assert.ok(separated, `the reopen label does not overlap the box at ${x},${y}`);
  }
  for (const [, path] of drawing.matchAll(/<path\b[^>]*\bd="([^"]+)"/gu)) {
    const points = [...path.matchAll(/[ML]\s*([\d.]+)\s+([\d.]+)/gu)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
    for (let index = 1; index < points.length; index++) {
      const first = points[index - 1];
      const second = points[index];
      const segment = { left: Math.min(first.x, second.x), right: Math.max(first.x, second.x), top: Math.min(first.y, second.y), bottom: Math.max(first.y, second.y) };
      const separated = reopenLabel.right <= segment.left || segment.right <= reopenLabel.left || reopenLabel.bottom <= segment.top || segment.bottom <= reopenLabel.top;
      assert.ok(separated, `the reopen label does not overlap path segment ${index}: ${path}`);
    }
  }
  const bench = { ...MACHINE, moves: [...MACHINE.moves, { verb: 'bench', from: ['claimed'], to: 'open', by: ['coordinator'], guards: [] }] };
  assert.match(texts(drawLifecycle(bench)).map((text) => text.words).join(' '), /\bbench\b/, 'a new move between drawn states is named without touching draw.mjs');
});

test('the lifecycle figure keeps the guards into a state that is not final [I10, M1]', () => {
  const fixture = {
    ...MACHINE,
    states: MACHINE.states.map((state) => state.id === 'verified' ? { ...state, final: false } : state),
    moves: [...MACHINE.moves, { verb: 'reopen', from: ['verified'], to: 'open', by: ['coordinator'], guards: [] }],
  };
  const svg = drawLifecycle(fixture);
  const shown = texts(svg).map((text) => text.words).join(' \n ');
  assert.ok(shown.includes('every way into verified'), 'the non-final guarded state has its entry note');
  for (const guard of MACHINE.exitGuards.verified) {
    assert.ok(shown.includes(MACHINE.guards.find((each) => each.id === guard).refuse), `the non-final verified note includes refusal ${guard}`);
  }
  assert.match(shown, /\breopen\b/, 'the verified-to-open move remains visible');
  assert.ok(shown.includes('starts open; ends withdrawn'), 'the caption names only the declared final state');
  assert.equal(svg.includes('data-final="verified"'), false, 'verified is not marked final in the fixture');
});

test('README shell examples have no inline comments and still show the tour and init [I10,I12]', () => {
  const shellBlocks = [...README.matchAll(/```(?:sh|shell|bash)\n([\s\S]*?)```/gu)].map(([, body]) => body);
  assert.ok(shellBlocks.length > 0, 'the README includes shell examples');
  for (const [index, block] of shellBlocks.entries()) {
    assert.doesNotMatch(block, /(?:^|\s)#(?:\s|$)/mu, `shell example ${index + 1} has no inline comment`);
  }
  for (const command of ['pullboard tour', 'pullboard init']) {
    assert.ok(README.includes(command), `the README still shows ${command}`);
  }
});

test("any README worktree command names a model [I1]", () => {
  const shellBlocks = [...README.matchAll(/```(?:sh|shell|bash)\n([\s\S]*?)```/gu)].map(([, body]) => body);
  const commandPattern = /\bpullboard\s+(?:worktree|join)\s+[^\s;&|`]+[^\r\n`]*/gu;
  const commands = [
    ...shellBlocks.flatMap((body) => [...body.matchAll(commandPattern)].map(([command]) => command.trim())),
    ...[...README.matchAll(/`([^`\r\n]+)`/gu)].flatMap(([, inline]) => [...inline.matchAll(commandPattern)].map(([command]) => command.trim())),
  ];
  for (const command of commands) {
    assert.match(command, /(?:^|\s)--model(?:\s|$)/u, `${command} names the model explicitly`);
  }
});

test('the README starts setup with your agent [I1]', () => {
  const start = README.indexOf('### Get started\n');
  const end = README.indexOf('\n### Questions\n', start);
  assert.ok(start >= 0 && end > start, 'Get started precedes Questions');
  const setup = README.slice(start, end);
  assert.ok(setup.indexOf('pullboard tour') >= 0 && setup.indexOf('pullboard tour') < setup.indexOf("Install Pullboard and set it up here; it's for <what you are building>."), 'the tour comes first, then the agent instruction');
  assert.doesNotMatch(setup, /git add -A/u, 'setup never stages every repository file');
  assert.ok(setup.includes('Your agent installs Pullboard, runs `pullboard init` and commits the setup.'), 'the agent does the setup work');
  assert.ok(setup.includes('You approve your requirements and answer its questions.'), 'the person supplies decisions');
  assert.ok(setup.includes('in the view it opens'), 'the agent opens the view for those decisions');
});

test('README is concise and skimmable without removing its instructions or figures [I10,I12]', () => {
  const lines = README.split(/\r?\n/u);
  let insideFence = false;
  const proseLines = lines.map((line) => {
    if (line.startsWith('```')) {
      insideFence = !insideFence;
      return '';
    }
    return insideFence ? '' : line;
  });
  const firstSection = proseLines.findIndex((line) => /^##\s/u.test(line));
  assert.ok(firstSection > 0, 'the README has a section after its lead');

  const headings = proseLines.filter((line) => /^#{1,6}\s/u.test(line)).map((line) => line.replace(/^#{1,6}\s+/u, '').trim().toLocaleLowerCase());
  assert.equal(new Set(headings).size, headings.length, 'headings are unique');

  for (let index = 0; index < proseLines.length; index += 1) {
    const heading = /^(#{1,6})\s/u.exec(proseLines[index]);
    if (!heading) continue;
    let next = index + 1;
    while (next < lines.length && !lines[next].trim()) next += 1;
    assert.ok(next < proseLines.length, `${proseLines[index]} has an opening element`);
    const opening = lines[next];
    const nestedHeading = /^(#{1,6})\s/u.exec(opening);
    if (nestedHeading) {
      assert.ok(nestedHeading[1].length > heading[1].length, `${proseLines[index]} only opens with a nested heading`);
    } else if (opening === '<picture>') {
      const img = lines.slice(next, next + 4).find((line) => line.includes('<img')) ?? '';
      assert.match(img, /\salt="[^"]+[.!?]"/u, `${proseLines[index]} opens with a descriptive figure`);
    } else if (opening.startsWith('![')) {
      assert.match(opening, /^!\[[^\]]+[.!?]\]\(/u, `${proseLines[index]} opens with a descriptive figure`);
    } else if (opening.startsWith('```')) {
      assert.match(opening, /^```(?:sh|shell|bash)$/u, `${proseLines[index]} opens with a runnable shell example`);
      assert.ok(lines[next + 1]?.trim(), `${proseLines[index]} shell example has a command`);
    } else if (opening.startsWith('[')) {
      assert.match(opening, /\]\(docs\/[^)]+\)/u, `${proseLines[index]} opens with document links`);
    } else if (opening.endsWith(':')) {
      const following = lines.slice(next + 1).find((line) => line.trim());
      assert.match(following ?? '', /^```/u, `${proseLines[index]} introduces a code example`);
    } else {
      assert.match(opening.replace(/\*+$/u, ''), /[.!?]$/u, `${proseLines[index]} opens with its point`);
    }
  }

  const paragraphs = [];
  let paragraph = [];
  let inCode = false;
  let inCenteredHeader = false;
  let inPicture = false;
  const flush = () => {
    if (paragraph.length) paragraphs.push(paragraph.join(' '));
    paragraph = [];
  };
  for (const line of lines) {
    if (line.startsWith('```')) {
      flush();
      inCode = !inCode;
    } else if (line === '<p align="center">') {
      flush();
      inCenteredHeader = true;
    } else if (inCenteredHeader) {
      if (line === '</p>') inCenteredHeader = false;
    } else if (!inCode && line === '<picture>') {
      flush();
      inPicture = true;
    } else if (inPicture) {
      if (line === '</picture>') inPicture = false;
    } else if (inCode || !line.trim() || /^#{1,6}\s|^!\[|^\|/u.test(line)) {
      flush();
    } else if (/^\s*[-*]\s/u.test(line)) {
      flush();
      paragraphs.push(line.replace(/^\s*[-*]\s+/u, ''));
    } else {
      paragraph.push(line);
    }
  }
  flush();
  // 80 words: the person approved "Vibe code a real product" as one paragraph (5 Dec).
  for (const text of paragraphs) assert.ok(wordCount(text) <= 80, `paragraph has ${wordCount(text)} words: ${text}`);

  for (let index = 0; index < proseLines.length - 1; index += 1) {
    if (!/^\|/u.test(proseLines[index]) || !/^\|\s*:?-{3,}/u.test(proseLines[index + 1])) continue;
    const cells = proseLines[index].replace(/^\||\|$/gu, '').split('|').map((cell) => cell.trim());
    assert.ok(cells.length > 0 && cells.every(Boolean), 'tables have no empty header cells');
  }
});

test('the README shows the Roadmap with an expanded item in both themes [I10,I13]', () => {
  const light = 'docs/img/roadmap-light.png', dark = 'docs/img/roadmap-dark.png';
  for (const name of [light, dark]) {
    const png = readFileSync(join(ROOT, name));
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), name + ' is a real PNG screenshot');
  }
  const picture = [...README.matchAll(/<picture>[\s\S]*?<\/picture>/gu)].map(match => match[0])
    .find(block => block.includes(light) && block.includes(dark));
  assert.ok(picture, 'one picture references both Roadmap screenshots');
  const darkSource = [...picture.matchAll(/<source\b[^>]*>/gu)].map(match => match[0]).find(tag => tag.includes(dark));
  assert.match(darkSource ?? '', /media="\(prefers-color-scheme:\s*dark\)"/u, 'the dark image follows the reader theme');
  assert.match(picture, /<img\b[^>]*src="docs\/img\/roadmap-light\.png"/u, 'light is the fallback image');
  const alt = /<img\b[^>]*alt="([^"]+)"/u.exec(picture)?.[1] ?? '';
  for (const word of ['expanded', 'criterion', 'agents', 'history', 'release']) {
    assert.ok(alt.toLowerCase().includes(word), 'alt text describes ' + word);
  }
  const roadmap = README.indexOf('### Roadmap\n');
  assert.ok(roadmap >= 0 && roadmap < README.indexOf("Each release's progress") && README.indexOf("Each release's progress") < README.indexOf(picture),
    'the picture follows the Roadmap explanation');
});

test('every command has its usage in pullboard help, the one reference [I11]', () => {
  // One source of truth (Corey, 9 Nov): skills teach the common path and judgment; the CLI owns syntax.
  const phrases = new Set(commandPhrases({ all: HELP.all, commands: {} }));
  for (const declaration of Object.values(HELP.commands)) {
    for (const usage of declaration.usages) {
      for (const phrase of commandPhrases({ all: `  ${usage}`, commands: {} })) phrases.add(phrase);
    }
  }
  const usages = Object.values(HELP.commands).flatMap((declaration) => declaration.usages);
  const missing = [...phrases].filter((phrase) => !usages.some((usage) => usage.replace(/^pullboard\s+/u, '').startsWith(phrase)));
  assert.deepEqual(missing, [], `give each command a usage line in pullboard help:\n${missing.join('\n')}`);
});

test('DOCTRINE.md carries F1, approved and gated by review, in an F section after G [F1]', () => {
  const doctrine = readFileSync(join(ROOT, 'DOCTRINE.md'), 'utf8');
  const heads = [...doctrine.matchAll(/^## (\S+) · /gmu)].map((match) => match[1]);
  assert.equal(heads[heads.indexOf('G') + 1], 'F', 'the F section follows G');
  assert.match(doctrine, /^- F1 \[approved, must\] No bottlenecks except the person's intent\. .* \| gate: review$/mu);
});
