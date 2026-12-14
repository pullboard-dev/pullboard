import { BOARD_PROOF_GUIDANCE } from "../../../config/index.js";
/**
 * The checks git runs (C1–C3, L3, L4): the commit message cites the spec, a lane's worktree stays in
 * its folders, no secret or env file is committed, and a push sends exactly what the gate checked.
 * Each check returns its problems; an empty list lets git go on.
 */
import {
  execFileSync,
  spawnSync,
} from 'node:child_process';
import { gitExecFileSync } from "../../../git/index.js";
import { trunkRef } from "../../../git/light.js";
import { gitBoardDataPush } from "../logic/board.js";
import { rootTestRefusal } from './listing.js';
import { hostname } from 'node:os';
import {
  join,
  relative,
  resolve,
} from 'node:path';
import {
  git,
  gitChildEnv,
  gitPath,
  checkoutHead,
  gitConfig,
  invalidateGitFacts,
  mainCheckout,
  refuseGrafts,
  tryGit,
} from "../../../git/index.js";
import {
  CONFIG_FILE,
  configFromSource,
  DOCTRINE_FILE,
  LEGACY_DOCTRINE_FILE,
  loadConfig,
  trunkRemote,
} from "../../../config/index.js";
import { Refused } from "../../../kernel/index.js";
import { parseCommitMessage } from "../logic/message.js";
import { quotedPersonProblems } from "../logic/message.js";
import { quotedAddedLineProblems } from "../logic/message.js";
import { outOfLane } from "../../../seats/index.js";
import { movedImportOnlyChange } from "../logic/import-only-change.js";
import { movedImportTargets } from "../logic/import-only-change.js";
import { secretsIn } from "../logic/secrets.js";
import { baselineRowChange } from "../logic/change/row/tier.js";
import { tierRowChange } from "../logic/change/row/tier.js";
import {
  citedIds,
  deletedIds,
  gateFiles,
  idProblems,
  parseSpec,
} from "../../../spec/index.js";
import { approvedRowProblems } from "../../../spec/index.js";
import { specGateMoveOnly } from "../../../spec/index.js";
import { fileSystemAdapter } from '../../../fs/index.js';
const fs = fileSystemAdapter();

export const HOOKS = ['pre-commit', 'pre-merge-commit', 'commit-msg', 'pre-push', 'post-commit'];
export const HOOKS_DIR = '.githooks';
export const HOOK_MARK = 'Installed by pullboard';
export const FIX_NOTE = 'Fix what each line names. Never work around a refusal with filler text.';

const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣|️/u;
const EXEMPT_RE = /^(Merge |Revert "|fixup! |squash! |amend! )/;
const ZERO_SHA = /^0+$/;
const MAX_SECRET_DIFF_BYTES = 8 * 1024 * 1024;

/**
 * Problems with a commit message's header: format, length, case, trailing period.
 *
 * @param {string} header
 * @param {any} rules
 * @returns {{ problems: string[], type: string }}
 */
function headerProblems(header, rules) {
  const typeRe = new RegExp(`^(${rules.types.join('|')})(\\([a-z0-9._/-]+\\))?(!)?: (.+)$`);
  const match = typeRe.exec(header);
  if (!match) {
    const merge = /^merge\b/i.test(header) ? '. For a merge, keep the message git writes, which is exempt: git merge --no-edit' : '';
    return {
      problems: [
        `write the header as type(scope): subject [ids] (saw "${header.slice(0, 60)}"); types: ${rules.types.join(', ')}${merge}`,
      ],
      type: '',
    };
  }
  const subject = match[4].replace(/\s*\[[^\]]*\]\s*$/, '');
  const problems = [];
  if (header.length > rules.maxHeader) {
    problems.push(`shorten the header to ${rules.maxHeader} characters or fewer (it has ${header.length})`);
  }
  if (/^[A-Z]/.test(subject)) {
    problems.push(`start the subject with a lowercase letter (saw "${subject.slice(0, 30)}")`);
  }
  if (subject.endsWith('.')) problems.push('remove the period at the end of the subject');
  return { problems, type: match[1] };
}

/**
 * Header problems alone (format, length, case, period) for one commit header; git-written merges, reverts and fixups are exempt.
 * Why: trusted re-checks need the header rule without a spec or a claim (A8).
 *
 * @param {string} header
 * @param {any} rules - The `commits` settings.
 * @returns {string[]}
 */
export function commitHeaderProblems(header, rules) {
  return EXEMPT_RE.test(header) ? [] : headerProblems(header, rules).problems;
}

/** Name usable approved citations, or the real draft-and-approval path when none are available. */
function citationGuide(spec, type) {
  const ids = [...new Set(spec.rows.filter(row => row.status === 'approved')
    .map(row => row.id).filter(id => !idProblems(spec, [id]).length))].slice(0, 2);
  return ids.length
    ? `end the header with the spec rows this ${type} serves, like [${ids.join(',')}]; docs, test and chore commits may cite none`
    : `no approved spec row is available to cite; fenced format examples are not spec rows; run pullboard spec draft "<text>" for this requirement and cite the returned id now in this ${type || 'commit'} header; the person approves it in parallel`;
}

/**
 * Every rule a commit message breaks (C1, C2). Merges, reverts and fixups git wrote are exempt.
 *
 * @param {string} raw - The message as git hands it, comments included.
 * @param {{ rules: any, spec: any, doctrine?: any, claimedItems?: number[], rowlessLandings?: number[] }} context
 *   rowlessLandings: verified items citing no rows that a landing checkout may merge now.
 * @returns {string[]}
 */
export function commitMsgProblems(raw, { rules, spec, doctrine = null, claimedItems = [], rowlessLandings = [] }) {
  const lines = raw.split('\n').filter((line) => !line.startsWith('#'));
  while (lines.length && !lines.at(-1)?.trim()) lines.pop();
  const [header = '', second, ...body] = lines;
  if (EXEMPT_RE.test(header)) return [];
  const { problems, type } = headerProblems(header, rules);
  const ids = citedIds(header);
  problems.push(
    ...idProblems(spec, ids, doctrine).map(
      (problem) => `cite only rows that exist and are live, separated by commas (${problem}); ${citationGuide(spec, type)}`,
    ),
  );
  const itemCitations = [...header.matchAll(/(?:^|\s)#([1-9]\d*)(?=\s|$)/gu)].map(match => Number(match[1]));
  const firstItem = !spec.rows.some(row => row.status === 'approved')
    && itemCitations.some(id => claimedItems.includes(id));
  // A generated landing message keeps a rowless item's own type (RFC 0005), so it has no ids to cite. Only a
  // landing checkout, merging a verified item the board says cites no rows, passes on its trailer.
  const landing = parseCommitMessage(lines.join('\n'));
  if (landing.trailers.some(entry => entry.key === 'Pullboard-Companion')) {
    problems.push('Pullboard-Companion is retired; generated commits use Pullboard-Item');
  }
  const rowlessLanding = landing.scope === 'merge' && landing.rows === null && rowlessLandings.includes(landing.item);
  if (type && rules.requireIds.includes(type) && !ids.length && !firstItem && !rowlessLanding) {
    problems.push(
      citationGuide(spec, type),
    );
  }
  if (second !== undefined && second.trim()) problems.push('leave a blank line after the header');
  const all = [header, ...body].join('\n');
  const words = new Set(all.toLowerCase().match(/[a-z]+/g) ?? []);
  for (const word of rules.banned) {
    if (words.has(word.toLowerCase())) problems.push(`drop the filler word "${word}"`);
  }
  if (rules.noEmoji && EMOJI_RE.test(all)) problems.push('remove the emoji');
  if (rules.noCoAuthor && /^\s*co-authored-by\s*:/im.test(all)) problems.push('remove the Co-Authored-By trailer');
  problems.push(...quotedPersonProblems(all, rules.quotedNames));
  return problems;
}

/**
 * This machine's computer name as macOS shows it, or null when the platform has no such name or the
 * lookup fails. The lookup has a short timeout, so a stuck scutil cannot stall a submit (C1).
 *
 * @returns {string | null}
 */
export function computerName() {
  if (process.platform !== 'darwin') return null;
  try {
    return execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * This machine's names as a commit message would show them: the host name, its first label and the
 * computer name, matched case-insensitively. Names under three characters are ignored, so a short word
 * cannot refuse an honest message (C1). The sources are a parameter so a test can stand in for them.
 *
 * @param {{ host?: string, computer?: string | null }} [sources] - Defaults to this machine.
 * @returns {string[]} Lower-case names.
 */
export function machineNames(sources = { host: hostname(), computer: computerName() }) {
  const host = String(sources.host ?? '').trim().toLowerCase();
  const computer = String(sources.computer ?? '').trim().toLowerCase();
  return [...new Set([host, host.split('.')[0], computer])].filter((name) => name.length >= 3);
}

/**
 * Check the commits a submit adds for this machine's names in their messages (C1). With `refuse`, the
 * first named commit stops the submit and the next step says how to reword it; without, each named
 * commit is reported through `say` and the submit goes on. The names are never echoed, so the refusal
 * cannot leak them into a shout or a board thread.
 *
 * @param {string} root - The worktree the commits are in.
 * @param {string} range - The commits a submit adds, as `<trunk>..<head>`.
 * @param {{ refuse: boolean, say: (line: string) => void, names?: string[] }} options
 * @returns {void}
 */
export function machineNameProblems(root, range, { refuse, say, names = machineNames() }) {
  if (!names.length) return;
  // The SHAs come from rev-list and each message is read on its own, so no character in a message can
  // change where another message starts or ends.
  const shas = git(root, ['rev-list', range]).split('\n').filter(Boolean);
  for (const sha of shas) {
    const message = git(root, ['log', '-1', '--format=%B', sha]);
    const lower = message.toLowerCase();
    if (!names.some((name) => lower.includes(name))) continue;
    const short = sha.slice(0, 12);
    if (refuse) {
      throw new Refused('HOST_NAME', `commit ${short} names this machine in its message; a submit may not publish that name`,
        `reword that commit's message without the machine's name, then run pullboard submit again`);
    }
    say(`warning: commit ${short} names this machine in its message; reword it before the branch is merged`);
  }
}

// The range message scan lives in signoff.js, which the light commits door already loads, so that door can run it without this file's closure.
export { rangeMessageProblems } from './signoff.js';

/**
 * Colliding bare citations keep their SPEC.md meaning, but tell the author how to name doctrine.
 *
 * @param {string} raw
 * @param {{ spec: any, doctrine: any }} context
 * @returns {string[]}
 */
export function commitCitationWarnings(raw, { spec, doctrine }) {
  const ids = citedIds(raw.split('\n')[0] ?? '').filter((id) => !id.startsWith('doctrine:'));
  return ids.flatMap((id) => {
    const specRows = spec.rows.filter((row) => row.id === id);
    const doctrineRows = (doctrine?.repo?.rows ?? []).filter((row) => row.id === id);
    if (!specRows.length || specRows.length + doctrineRows.length < 2) return [];
    const specLocations = specRows.map((row) => `${spec.name ?? 'SPEC.md'}:${row.line}`);
    const doctrineLocations = doctrineRows.map((row) => `${doctrine.name}:${row.line}`);
    const locations = [...specLocations, ...doctrineLocations].slice(0, 2);
    const resolution = doctrineRows.length
      ? `bare ids cite SPEC.md, use doctrine:${id} for a doctrine row`
      : 'bare ids resolve to SPEC.md, which contains duplicate rows';
    return [`${id} is a known collision at ${locations.join(' and ')}; ${resolution}`];
  });
}

/**
 * Staged paths: every path the commit touches, and the ones it writes. An optional base lets a
 * merge check only differences from the merged commit. Deletions and both sides of a rename count
 * as touched, so a lane cannot delete or move a file it does not own (L3).
 *
 * @param {string} root
 * @param {string | null} [base]
 * @returns {{ touched: string[], written: string[] }}
 */
export function stagedPaths(root, base = null) {
  const fields = git(root, ['diff', '--cached', '--name-status', '-z', '-M', ...(base ? [base] : [])]).split('\0'); // -M matches the move-detection call below, so one memo answer serves both.
  const touched = [], companion = new Set(JSON.parse(process.env.PULLBOARD_HOOK_COMPANION_PATHS ?? '[]')); // #2593, #2614: a companion's own paths are exempt against the merged parent too
  const written = [];
  let index = 0;
  while (index < fields.length - 1) {
    const status = fields[index] ?? '';
    const isMove = /^[RC]/.test(status);
    const paths = fields.slice(index + 1, index + (isMove ? 3 : 2)).filter(path => !companion.has(path));
    touched.push(...paths);
    if (!status.startsWith('D') && paths.length) written.push(paths.at(-1));
    index += isMove ? 3 : 2;
  }
  return { touched, written };
}

/** The reads one pre-commit run shares, so git is asked once per kind of fact instead of once per path (#2232). */
let readCache = null;

/**
 * Run a check with shared git reads: one batched tree or index listing per revision, one resolve-undo
 * listing, one blob stream and one merge-base answer per head, however many paths it inspects.
 *
 * @template T
 * @param {string} root
 * @param {string[]} paths
 * @param {() => T} check
 * @returns {T}
 */
function withSharedReads(root, paths, check) {
  const outer = readCache;
  readCache = { root, paths: [...new Set(paths)], maps: new Map(), blobs: new Map(), undo: null, bases: new Map(), lines: undefined };
  try { return check(); } finally { readCache = outer; }
}

/** The shared reads for this root, or null outside a pre-commit run. */
const sharedReads = (root) => (readCache?.root === root ? readCache : null);

/** List the records of many literal paths at one revision in a few git calls. */
function fillRecords(root, revision, map, paths) {
  for (const path of paths) if (!map.has(path)) map.set(path, []);
  for (let start = 0; start < paths.length || start === 0; start += 400) {
    const specs = paths.slice(start, start + 400).map((path) => `:(literal)${path}`);
    if (!specs.length) continue;
    const raw = revision === ':index'
      ? git(root, ['ls-files', '--stage', '-z', '--', ...specs])
      : git(root, ['ls-tree', '-z', revision, '--', ...specs]);
    for (const record of raw.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      const path = record.slice(tab + 1);
      const records = map.get(path);
      if (records && !records.includes(record)) records.push(record);
    }
  }
}

/**
 * The raw `ls-files --stage -z` (revision ':index') or `ls-tree -z` record text for one literal path,
 * the same bytes a single-path git call returns, served from the shared batch when one is running.
 */
function treeRaw(root, revision, path) {
  const shared = sharedReads(root);
  if (!shared) {
    return revision === ':index'
      ? git(root, ['ls-files', '--stage', '-z', '--', `:(literal)${path}`])
      : git(root, ['ls-tree', '-z', revision, '--', `:(literal)${path}`]);
  }
  let map = shared.maps.get(revision);
  if (!map) { map = new Map(); shared.maps.set(revision, map); fillRecords(root, revision, map, shared.paths); }
  if (!map.has(path)) fillRecords(root, revision, map, [path]);
  const records = map.get(path) ?? [];
  return records.length ? `${records.join('\0')}\0` : '';
}

/** The resolve-undo records of one path, from one listing of the whole index per run. */
function resolveUndoRaw(root, path) {
  const shared = sharedReads(root);
  if (!shared) return git(root, ['ls-files', '--resolve-undo', '--stage', '-z', '--', ':(literal)' + path]);
  if (!shared.undo) {
    shared.undo = new Map();
    for (const record of git(root, ['ls-files', '--resolve-undo', '--stage', '-z']).split('\0').filter(Boolean)) {
      const key = record.slice(record.indexOf('\t') + 1);
      shared.undo.set(key, [...(shared.undo.get(key) ?? []), record]);
    }
  }
  return (shared.undo.get(path) ?? []).join('\0');
}

/** Every path Git's resolve-undo index records, from the one listing conflictedInMerge reads; none outside a pre-commit run. */
function resolveUndoPaths(root) {
  const shared = sharedReads(root);
  if (!shared) return [];
  resolveUndoRaw(root, '');
  return [...shared.undo].filter(([, records]) => records.some(record => /^\d{6} [0-9a-f]{40,64} [123]\t/iu.test(record))).map(([path]) => path);
}

/** Merge bases of HEAD and one merge head, asked once per head. */
function mergeBasesOf(root, mergeHead) {
  const shared = sharedReads(root);
  const ask = () => tryGit(root, ['merge-base', '--all', 'HEAD', mergeHead]);
  if (!shared) return ask();
  if (!shared.bases.has(mergeHead)) shared.bases.set(mergeHead, ask());
  return shared.bases.get(mergeHead);
}

/** Load the blobs of many object ids with one `cat-file --batch`; ids it cannot serve fall back to single reads. */
function prefetchBlobs(root, oids) {
  const shared = sharedReads(root);
  const wanted = [...new Set(oids)].filter((oid) => shared && !shared.blobs.has(oid));
  if (!wanted.length) return;
  let out;
  try {
    out = gitExecFileSync(['cat-file', '--batch'], {
      cwd: root, env: gitChildEnv(root), input: `${wanted.join('\n')}\n`, encoding: null, maxBuffer: 256 * 1024 * 1024,
    });
  } catch { return; }
  let at = 0;
  for (const oid of wanted) {
    const end = out.indexOf(0x0a, at);
    if (end < 0) return;
    const header = out.toString('utf8', at, end).split(' ');
    if (header[1] !== 'blob') { at = end + 1; continue; }
    const size = Number(header[2]);
    shared.blobs.set(oid, size <= 8 * 1024 * 1024 ? out.subarray(end + 1, end + 1 + size) : null);
    at = end + 1 + size + 1;
  }
}

/** Read one exact blob header from the index or a committed tree, refusing paths and modes that are not plain files. */
function importFileEntry(root, revision, path) {
  const raw = treeRaw(root, revision, path);
  if (!raw.endsWith('\0') || raw.slice(0, -1).includes('\0')) return null;
  const row = raw.slice(0, -1);
  const tab = row.indexOf('\t');
  if (tab < 0 || row.slice(tab + 1) !== path) return null;
  const fields = row.slice(0, tab).split(' ');
  const [mode, type, object] = fields;
  if (mode !== '100644' && mode !== '100755') return null;
  if (revision === ':index' ? fields.length !== 3 || object !== '0' : type !== 'blob') return null;
  const oid = revision === ':index' ? type : object;
  return /^[a-f0-9]{40,64}$/u.test(oid ?? '') ? { mode, oid } : null;
}

/** Read one bounded text blob by its already parsed object identity. */
function importFileBlob(root, oid) {
  const shared = sharedReads(root);
  if (shared?.blobs.has(oid)) return shared.blobs.get(oid);
  try {
    const bytes = gitExecFileSync(['cat-file', 'blob', oid], {
      cwd: root, env: gitChildEnv(root), encoding: null, maxBuffer: 8 * 1024 * 1024,
    });
    return Buffer.isBuffer(bytes) && bytes.length <= 8 * 1024 * 1024 ? bytes : null;
  } catch { return null; }
}

/** Compare a foreign staged path with one exact parent, preserving mode and moved-import proof. */
function stagedImportOnlyChange(root, path, moves, parent = 'HEAD') {
  const before = importFileEntry(root, parent, path);
  const after = importFileEntry(root, ':index', path);
  if (!before || !after || before.mode !== after.mode) return false;
  return movedImportOnlyChange(importFileBlob(root, before.oid), importFileBlob(root, after.oid), path, moves);
}

/** Name added source lines when a foreign staged edit is outside the mechanical import allowance. */
function stagedChangedLines(root, path) {
  const shared = sharedReads(root);
  if (shared) {
    if (shared.lines === undefined) {
      try {
        const rows = addedLines(shared.diff ?? git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-U0'], { maxBuffer: MAX_SECRET_DIFF_BYTES }));
        shared.lines = new Map();
        for (const row of rows) shared.lines.set(row.path, [...(shared.lines.get(row.path) ?? []), `${row.path}:${row.line}`]);
      } catch { shared.lines = null; }
    }
    // A path with no added rows (an exact rename, a mode change) keeps its own single-path read.
    if (shared.lines?.has(path)) return shared.lines.get(path);
    if (shared.lines && !treeRaw(root, ':index', path)) return [];
  }
  try {
    const diff = git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-U0', '--', ':(literal)' + path], { maxBuffer: MAX_SECRET_DIFF_BYTES });
    return addedLines(diff).filter(row => row.path === path).map(row => `${path}:${row.line}`);
  } catch { return []; }
}

/**
 * The lines a staged diff adds, each with its file and line number.
 *
 * @param {string} diff - A zero-context unified diff.
 * @returns {{ path: string, line: number, text: string }[]}
 */
export function addedLines(diff) {
  const added = [];
  let path = '';
  let line = 0;
  for (const diffLine of diff.split('\n')) {
    if (diffLine.startsWith('+++ b/')) path = diffLine.slice(6);
    else if (diffLine.startsWith('@@ ')) line = Number(/\+(\d+)/.exec(diffLine)?.[1] ?? 0);
    else if (diffLine.startsWith('+') && !diffLine.startsWith('+++')) {
      added.push({ path, line, text: diffLine.slice(1) });
      line += 1;
    }
  }
  return added;
}

/**
 * Re-check every commit in base..head for committed secrets and header-rule breaks, reading git directly so a
 * skipped hook (`--no-verify`) hides nothing. Reuses the SECRETS table and the header rule above (A8).
 *
 * @param {string} repo - A checkout root the trusted caller owns.
 * @param {string} base - Exclusive start of the range.
 * @param {string} head - Inclusive end of the range.
 * @param {{ rules?: any }} [options] - `rules` defaults to the repo's `commits` settings, or the built-in ones when it has none.
 * @returns {{ commit: string, kind: 'secret' | 'header', problem: string }[]} Findings, empty when the range is clean.
 */
export function recheckRange(repo, base, head, { rules } = {}) {
  const commitRules = rules ?? (fs.exists(join(repo, CONFIG_FILE)) ? loadConfig(repo) : configFromSource('{}')).commits;
  const listed = tryGit(repo, ['rev-list', '--reverse', `${base}..${head}`]);
  if (listed.status !== 0) throw new Refused('RANGE_UNREADABLE', `cannot list ${base}..${head}: ${listed.stderr}; pass commits this checkout holds`);
  const findings = [];
  for (const commit of listed.stdout.split('\n').filter(Boolean)) {
    const header = git(repo, ['log', '-1', '--format=%s', commit]);
    for (const problem of commitHeaderProblems(header, commitRules)) findings.push({ commit, kind: 'header', problem });
    const diff = git(repo, ['diff-tree', '--root', '-p', '-m', '--first-parent', '-U0', '--no-commit-id', '--no-ext-diff', '--no-textconv', '--no-color', commit], { maxBuffer: MAX_SECRET_DIFF_BYTES });
    for (const problem of secretsIn(addedLines(diff))) findings.push({ commit, kind: 'secret', problem });
  }
  return findings;
}

/**
 * True when a file pattern matches a path: patterns with a slash match the whole path, others the
 * file name. `*` matches within one name.
 *
 * @param {string} pattern
 * @param {string} path
 * @returns {boolean}
 */
export function matchesPattern(pattern, path) {
  const target = pattern.includes('/') ? path : (path.split('/').at(-1) ?? '');
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`).test(target);
}

/**
 * Written paths that must never be committed: env files and whatever else the repo blocks.
 *
 * @param {string[]} paths
 * @param {{ blocked: string[], allowed: string[] }} protect
 * @returns {string[]}
 */
export function blockedPaths(paths, protect) {
  return paths.filter(
    (path) =>
      protect.blocked.some((pattern) => matchesPattern(pattern, path)) &&
      !protect.allowed.some((pattern) => matchesPattern(pattern, path)),
  );
}

/**
 * Every rule the staged change breaks (L3, L4): blocked files, secrets, and, in a lane's worktree,
 * changes outside its folders. The main checkout is the coordinator's and may change anything; any
 * other worktree must have joined a lane.
 *
 * @param {{ root: string, isMain: boolean, config: any, agent: any, boardFile?: string, preMergeHook?: boolean, onNotice?: (message: string) => void, approvedRowPorts: any }} context
 * @returns {string[]}
 */
export function preCommitProblems(context) {
  const checked = checkedStagedPaths(context.root, context.preMergeHook ?? false);
  return withSharedReads(context.root, checked.touched, () => checkStagedChange({ ...context, checked }));
}

/**
 * The staged paths the pre-commit judges. For a merge of accepted main, only the paths whose staged content differs
 * from that main side (with several main heads, from every one): what the item and the merge resolution changed. A
 * file that arrives unchanged from main was judged when it landed there. Any other commit is judged in full.
 * Why: on 20 Nov a stale item branch merging main staged 455-2,138 files, every one went through the shim, blocked-file,
 * quoted-line and ownership checks, and the hook hit its 120 s timeout on every try (#11358, #12032) [C7].
 *
 * @param {string} root
 * @param {boolean} preMergeHook Whether the CLI was invoked for pre-merge-commit.
 * @returns {{ touched: string[], written: string[] }}
 */
function checkedStagedPaths(root, preMergeHook) {
  const heads = mainMergeHeads(root, preMergeHook);
  if (!heads) return stagedPaths(root);
  const [first, ...others] = heads.map((head) => stagedPaths(root, head));
  /** Keep the paths of one kind that differ from every main head. */
  const fromEveryHead = (kind) => others.reduce((paths, other) => {
    const differs = new Set(other[kind]);
    return paths.filter((path) => differs.has(path));
  }, first[kind]);
  return { touched: fromEveryHead('touched'), written: fromEveryHead('written') };
}

/**
 * The ITEM_FOLDER_OFF_BRANCH refusal when this checkout is an item folder (a path ending -item-<id>) whose HEAD is not on a `<lane>/item-<id>` branch, else null.
 * Why: the folder's identity needs that exact branch, so a probe commit on any other branch looked like an unjoined worktree [C7,#10799].
 */
function itemFolderOffBranch(root) {
  const item = /-item-([1-9]\d*)$/u.exec(root)?.[1];
  if (!item) return null;
  const branch = tryGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']).stdout.trim();
  if (branch.endsWith(`/item-${item}`)) return null;
  return `ITEM_FOLDER_OFF_BRANCH: this is the item folder of #${item} but HEAD is ${branch ? `on ${branch}` : 'detached'}; switch back to <lane>/item-${item}, or probe in a separate worktree (git worktree add <path> <commit> --detach)`;
}

/** The body of preCommitProblems, run with the shared git reads open (#2232). */
function checkStagedChange({ root, isMain, config, agent, boardFile, preMergeHook = false, onNotice, approvedRowPorts, shimImports, ceilingTables = {}, checked }) {
  if (!isMain) refuseGrafts(root);
  const { touched, written } = checked;
  const problems = blockedPaths(written, config.protect).map(
    (path) => `${path} is a blocked file (env or secrets); keep it out of git`,
  );
  if (config.protect.secrets) {
    let added;
    const resolution = isMain ? null : trunkMergeResolution(root, preMergeHook);
    try {
      if (resolution) added = resolution();
      else {
        const diff = git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-U0'], { maxBuffer: MAX_SECRET_DIFF_BYTES });
        if (readCache) readCache.diff = diff;
        added = addedLines(diff);
      }
    } catch (error) {
      if (error.code !== 'ENOBUFS') throw error;
      added = addedLinesInBatches(root, written);
    }
    problems.push(...secretsIn(added).map((where) => `possible secret: ${where}`));
  }
  // Added lines only, and no git call when commits.quotedNames is empty [C7,#11301].
  if (config.commits?.quotedNames?.length) problems.push(...quotedAddedLineProblems(addedLinesInBatches(root, written), config.commits.quotedNames));
  problems.push(...deletedRowProblems(root, [config.spec, config.practice]), ...deletedGateProblems(root, config));
  const rootTests = rootTestRefusal(written, { isTest: path => (config.claim?.barTestFiles ?? []).some(pattern => matchesPattern(pattern.split('/').at(-1), path)), known: path => ['HEAD', 'refs/heads/main'].some(revision => tryGit(root, ['cat-file', '-e', `${revision}:${path}`]).status === 0), read: path => { const shown = tryGit(root, ['show', `:${path}`]); return shown.status === 0 ? shown.stdout : null; } }); if (rootTests) throw new Refused(rootTests.code, rootTests.message, rootTests.next); // #4005
  problems.push(...approvedRowProblems(root, config, boardFile, approvedRowPorts));
  if (shimImports) {
    const revisions = new Map();
    problems.push(...shimImports({ paths: written,
      read: (revision, path) => {
        // An initial commit has an index but no HEAD; do not invent historical source or read the worktree.
        if (revision !== ':index') {
          if (!revisions.has(revision)) revisions.set(revision, (revision === 'HEAD' ? checkoutHead(root) : undefined) ? true : tryGit(root, ['rev-parse', '--verify', revision]).status === 0);
          if (!revisions.get(revision)) return undefined;
        }
        const entry = importFileEntry(root, revision, path);
        if (!entry) return undefined;
        const bytes = importFileBlob(root, entry.oid);
        if (bytes === null) throw new Refused('SHIM_IMPORT_INPUT', `cannot analyze the staged source blob ${path}; split it into bounded modules`);
        return bytes.toString('utf8');
      } }));
  }
  if (isMain) return problems;
  if (!agent) {
    const offBranch = itemFolderOffBranch(root);
    problems.push(offBranch ?? 'this worktree has not joined a lane: pullboard join <lane> --model "<model name>"');
    return problems;
  }
  const mergeHeads = mainMergeHeads(root, preMergeHook);
  const ownershipConfig = committedLaneConfig(root);
  // laneMode off: the lane folders are only labels, so the cells of the files the claimed item's bar names are its own [C7,#8907].
  const ownCells = ownershipConfig.laneMode === 'off' ? claimedCells(root, boardFile, agent, approvedRowPorts) : new Set();
  /** The lane labels of a path this seat may not change; none when its cell is one of the claimed item's. */
  const outside = (path) => (ownCells.has(cellOfPath(path)) ? [] : outOfLane(ownershipConfig, agent.agent_lane, [path]));
  const mergeTouched = mergeHeads ? [...new Set([...touched, ...mergeHeads.flatMap((mergeHead) => stagedPaths(root, mergeHead).touched)])] : touched;
  if (readCache) readCache.paths = [...new Set([...readCache.paths, ...mergeTouched])];
  // Keeping either parent's exact content of a foreign file is accepted unchanged; when that file had a real conflict
  // in this merge, the resolution still names its owner (#860).
  // The checked set leaves out a path resolved to main's exact content, so its conflict is found in resolve-undo instead.
  const kept = mergeHeads && !preMergeHook
    ? [...new Set([...mergeTouched, ...resolveUndoPaths(root).filter((path) => stagedObject(root, path) !== committedObject(root, 'HEAD', path))])]
      .filter((path) => outside(path).length && unchangedMergePath(root, path, mergeHeads) && conflictedInMerge(root, path))
    : [];
  kept.forEach((path) => onNotice?.(`resolved accepted-main conflict in ${path}; the coordinator owns ${path}`));
  const ownershipTouched = mergeHeads
    ? mergeTouched.filter((path) => !outside(path).length || !unchangedMergePath(root, path, mergeHeads))
    : touched;
  const mainOnlyStaged = mergeHeads ? new Set() : stagedMainOnlyPaths(root, ownershipTouched);
  const foreignPaths = ownershipTouched.filter((path) => !mainOnlyStaged.has(path)
    && outside(path).length);
  const resolved = mergeHeads && !preMergeHook
    ? foreignPaths.filter((path) => resolvedMergeConflictPath(root, path, mergeHeads))
    : [];
  resolved.forEach((path) => onNotice?.(`resolved accepted-main conflict in ${path}; the coordinator owns ${path}`));
  const checkedForeign = foreignPaths.filter((path) => !resolved.includes(path)
    && !(path === ownershipConfig.spec && specGateMoveOnly(root, path)));
  /** Read exact index or HEAD blobs, never unstaged worktree bytes. */
  const planRead = (revision, path) => {
    const entry = importFileEntry(root, revision, path);
    return entry && { ...entry, bytes: importFileBlob(root, entry.oid) };
  };
  prefetchBlobs(root, checkedForeign.flatMap(path => ['HEAD', ':index'].map(revision => importFileEntry(root, revision, path)?.oid).filter(Boolean)));
  const tierChanges = new Map(checkedForeign.map(path => [path, tierRowChange(path, {
    before: path => planRead('HEAD', path), after: path => planRead(':index', path),
    ownsFile: file => !outside(file).length,
  })]));
  const baselineChanges = new Map(checkedForeign.map(path => [path, baselineRowChange(path, {
    before: path => planRead('HEAD', path), after: path => planRead(':index', path), read: planRead,
    ownsFile: file => !outside(file).length, tables: ceilingTables,
  })]));
  const moves = movedImportTargets(git(root, ['diff', '--cached', '--name-status', '-z', '-M']),
    path => { const entry = importFileEntry(root, 'HEAD', path); return entry && importFileBlob(root, entry.oid); },
    path => Boolean(importFileEntry(root, ':index', path)));
  // A shim may have been deleted on this branch before main was merged; derive its move from
  // each accepted merge parent as well as HEAD, then compare the staged file to that same parent.
  const mergeMoves = (mergeHeads ?? []).map(parent => ({ parent, moves: movedImportTargets(
    git(root, ['diff', '--cached', '--name-status', '-z', '-M', parent]),
    path => { const entry = importFileEntry(root, parent, path); return entry && importFileBlob(root, entry.oid); },
    path => Boolean(importFileEntry(root, ':index', path)),
  ) }));
  const mechanical = checkedForeign.filter(path => stagedImportOnlyChange(root, path, moves)
    || mergeMoves.some(({ parent, moves: parentMoves }) => stagedImportOnlyChange(root, path, parentMoves, parent))
    || tierChanges.get(path).allowed || baselineChanges.get(path).allowed);
  for (const path of mechanical) onNotice?.(`cross-lane mechanical ${tierChanges.get(path).allowed ? 'own-lane tier row' : baselineChanges.get(path).allowed ? 'own-lane baseline row' : 'import edit'}: ${JSON.stringify(path)}; this path will be flagged for the reviewer on submit`);
  problems.push(...checkedForeign.filter(path => !mechanical.includes(path))
    .flatMap((path) => outside(path).map(label => ({ path, label })))
    .map(({ path, label }) => {
      const lines = stagedChangedLines(root, path);
      return `outside the ${agent.agent_lane} lane: ${label}; shout its owner instead${lines.length ? `; changed at ${lines.join(', ')}` : ''}${tierChanges.get(path).problem || baselineChanges.get(path).problem ? ` (${tierChanges.get(path).problem ?? baselineChanges.get(path).problem})` : ''}; only exact moved-file or deleted-shim path updates, or canonical rows for owned new files, are permitted mechanically`;
    }));
  return problems;
}

/**
 * A commit that deletes or changes a renamed test file an approved must-row names must point that row at its new
 * home in the same commit, or the rule loses its test silently (#809). The row is read from HEAD's spec
 * and again from the staged one, so a repoint in this commit counts and a missing row does not.
 *
 * @param {string} root
 * @param {{ spec?: string }} config
 * @returns {string[]}
 */
export function deletedGateProblems(root, config) {
  if (!config?.spec) return [];
  let raw;
  try { raw = git(root, ['diff', '--cached', '--name-status', '-z', '-M']); } catch { return []; } // the same call kind as stagedPaths, so one memo answer serves both
  const gone = new Map();
  const fields = raw.split('\0');
  for (let at = 0; at < fields.length - 1;) {
    const code = fields[at], from = fields[at + 1], to = /^[RC]/u.test(code) ? fields[at + 2] : undefined;
    at += to === undefined ? 2 : 3;
    if (code.startsWith('D')) gone.set(from, 'deletes');
    else if (code.startsWith('R')) {
      const before = tryGit(root, ['rev-parse', `HEAD:${from}`]);
      const after = tryGit(root, ['rev-parse', `:${to}`]);
      if (before.status !== 0 || after.status !== 0 || before.stdout.trim() !== after.stdout.trim()) gone.set(from, `renames to ${to} with changed content`);
    }
  }
  if (!gone.size) return [];
  const head = tryGit(root, ['show', `HEAD:${config.spec}`]);
  if (head.status !== 0) return [];
  const staged = tryGit(root, ['show', `:${config.spec}`]);
  const before = parseSpec(head.stdout).rows.filter((row) => row.status === 'approved' && row.tier === 'must');
  const after = staged.status === 0 ? parseSpec(staged.stdout).rows : [];
  const problems = [];
  for (const [file, change] of gone) {
    for (const row of before) {
      if (!gateFiles(row.gate).includes(file)) continue;
      const now = after.find((candidate) => candidate.id === row.id);
      if (now && !gateFiles(now.gate).includes(file)) continue;
      problems.push(`${row.id} names ${file}, which this commit ${change}; point ${row.id} at its new home in this commit`);
    }
  }
  return problems;
}

/** A path's cell, the codemap cell rule kept here so the hook loads no further module [C7,#8907]. */
function cellOfPath(path) {
  return /^(?:apps|packages)\/[^/]+(?=\/)/u.exec(path)?.[0] ?? null;
}

/** The cells of the files a claimed item's bar names: its `Files:` brief list and its recorded file inventory [C7,#8907]. */
function namedCells(item) {
  const listed = /^[ \t]*Files:[ \t]*\n((?:[ \t]*-[ \t]+[^\n]*(?:\n|$))+)/mu.exec(item.item_brief ?? '')?.[1] ?? '';
  const lines = [...listed.split('\n').map(line => line.replace(/^[ \t]*-[ \t]+/u, '').trim().split(/\s+/u)[0]), ...(item.item_files ?? '').split('\n').map(line => line.trim())];
  return new Set(lines.map(line => cellOfPath(line.replaceAll('`', ''))).filter(Boolean));
}

/** The cells the seat's claimed item owns, read from the board without changing it; none when the board cannot say [C7,#8907]. */
function claimedCells(root, boardFile, agent, { openBoardReadOnly } = {}) {
  if (!boardFile || !openBoardReadOnly) return new Set();
  const folder = /-item-([1-9]\d*)$/u.exec(root)?.[1];
  let db;
  try {
    db = openBoardReadOnly(boardFile);
    const claimed = db.prepare("SELECT item_brief, item_files FROM item WHERE item_status='claimed' AND item_owner=?" + (folder ? ' AND item_id=?' : ''))
      .all(...(folder ? [agent.agent_id, Number(folder)] : [agent.agent_id]));
    return new Set(claimed.flatMap(item => [...namedCells(item)]));
  } catch { return new Set(); }
  finally { db?.close(); }
}

/** Read lane ownership from the committed checkout, so unstaged settings cannot grant new folders [L1,L3]. */
function committedLaneConfig(root) {
  const source = tryGit(root, ['show', 'HEAD:' + CONFIG_FILE]);
  if (source.status !== 0) throw new Refused('NO_POLICY', 'lane checks need pullboard.json committed at HEAD; restore the committed policy or ask the coordinator to initialize it');
  return configFromSource(source.stdout);
}

/** Report a missing merge check at Git's effective hook path without changing files [L3,A6]. */
export function preMergeHookProblems(root) {
  const file = gitPath(root, 'hooks/pre-merge-commit');
  return fs.exists(file) ? [] : [{ code: 'HOOK_MISSING', message: `merge hook ${file} is missing`, next: 'run pullboard hooks to install pre-merge-commit, then commit the hook files' }];
}

/** Resolve Git's effective hook directory, letting Git apply core.hooksPath itself.
 *
 * @param {string} root
 * @returns {string}
 */
export function activeHooksDir(root) {
  return resolve(root, gitPath(root, 'hooks'));
}

/** Read a here-document delimiter without treating its quoted spelling as executable code. */
function hookHeredoc(text, start) {
  let end = start + 2;
  const stripTabs = text[end] === '-';
  if (stripTabs) end++;
  while (text[end] === ' ' || text[end] === '\t') end++;
  const wordStart = end;
  let delimiter = '';
  let quote = '';
  while (end < text.length) {
    const char = text[end];
    if (!quote && /[\s;&|()<>]/u.test(char)) break;
    if (char === '\\' && quote !== "'") {
      if (end + 1 >= text.length || text[end + 1] === '\n') return null;
      delimiter += text[++end]; end++; continue;
    }
    if (quote) {
      if (char === quote) quote = '';
      else delimiter += char;
    } else if (char === "'" || char === '"') quote = char;
    else delimiter += char;
    end++;
  }
  return end > wordStart && !quote ? { end, delimiter, stripTabs } : null;
}

/** Skip here-document bodies in shell order; printed examples cannot establish hook wiring. */
function skipHookHeredocs(text, start, documents) {
  let cursor = start;
  for (const { delimiter, stripTabs } of documents) {
    while (cursor < text.length) {
      const newline = text.indexOf('\n', cursor);
      const line = text.slice(cursor, newline < 0 ? text.length : newline);
      cursor = newline < 0 ? text.length : newline + 1;
      if ((stripTabs ? line.replace(/^\t*/u, '') : line) === delimiter) break;
    }
  }
  return cursor;
}

/** Split hook shell commands without treating quoted examples, comments or heredocs as invocations. */
function hookCommands(source) {
  const text = source.replace(/\\\r?\n/gu, '');
  const commands = [];
  const documents = [];
  let command = '';
  let quote = '';
  let escaped = false;
  let comment = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (comment) {
      if (char !== '\n') continue;
      comment = false;
    }
    if (escaped) { command += char; escaped = false; continue; }
    if (char === '\\' && quote !== "'") { command += char; escaped = true; continue; }
    if (quote) { command += char; if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") { quote = char; command += char; continue; }
    if (char === '#' && (!command || /\s$/u.test(command))) { comment = true; continue; }
    if (char === '<' && text[index + 1] === '<' && text[index - 1] !== '<' && text[index + 2] !== '<') {
      const here = hookHeredoc(text, index);
      if (here) {
        documents.push(here); command += text.slice(index, here.end); index = here.end - 1; continue;
      }
    }
    if (/[\n;&|()]/u.test(char)) {
      commands.push(command.trim()); command = '';
      if (char === '\n' && documents.length) {
        index = skipHookHeredocs(text, index + 1, documents) - 1;
        documents.length = 0;
      }
      continue;
    }
    command += char;
  }
  commands.push(command.trim());
  return commands.filter(Boolean);
}

/** Recognize direct, quoted-path and generated-variable calls without executing a hook. */
function delegatesHook(source, hook) {
  const commands = hookCommands(source);
  const program = String.raw`(?:"(?:[^"]*/)?pullboard(?:\.js)?"|'(?:[^']*/)?pullboard(?:\.js)?'|(?:[^\s"';&|()]+/)?pullboard(?:\.js)?)`;
  const binBinding = new RegExp(`^(?:bin=|for\\s+bin\\s+in\\s+)${program}(?=\\s|$)`);
  const boundBin = commands.some(command => binBinding.test(command));
  // env consumes NAME=value arguments before its executable, including quoted and empty values.
  const assignment = String.raw`[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s"';&|()])*`;
  const prefix = String.raw`(?:(?:then|do|else|exec|command|npx|node)\s+|env\s+(?:${assignment}\s+)*)*`;
  const call = new RegExp(`^${prefix}(?:${program}${boundBin ? '|"?\\$bin"?' : ''})\\s+hook\\s+${hook}(?=\\s|$)`);
  return commands.some(command => call.test(command));
}

/** Report active Git hooks that do not delegate to Pullboard, without changing hook files [L3].
 *
 * @param {string} root
 * @returns {{ code: string, message: string, next: string }[]}
 */
export function unwiredHookProblems(root) {
  const dir = activeHooksDir(root);
  return HOOKS.flatMap((hook) => {
    const file = join(dir, hook);
    let source;
    try {
      if ((fs.stat(file).mode & 0o111) === 0) return [];
      source = fs.readFile(file, 'utf8');
    } catch { return []; }
    if (delegatesHook(source, hook)) return [];
    const path = relative(root, file);
    return [{
      code: 'HOOK_UNWIRED',
      message: `active Git hook ${path} does not call pullboard hook ${hook}`,
      next: `add this line: pullboard hook ${hook} "$@"`,
    }];
  });
}

/**
 * Validate incoming commit candidates against primary main, using Git's pre-MERGE_HEAD inputs only
 * for the merge hook; GITHEAD is ordinary environment data, not proof of who invoked this hook.
 *
 * @param {string} root
 * @param {boolean} preMergeHook Whether the CLI was invoked for pre-merge-commit.
 * @returns {string[] | null}
 */
function mainMergeHeads(root, preMergeHook) {
  let mergeFile;
  try { mergeFile = gitPath(root, 'MERGE_HEAD'); } catch { return null; }
  let merges;
  try {
    if (fs.exists(mergeFile)) merges = fs.readFile(mergeFile, 'utf8').split(/\r?\n/u).filter(Boolean);
    else if (preMergeHook) {
      const names = Object.keys(process.env).filter((name) => name.startsWith('GITHEAD_'));
      if (names.some((name) => !/^GITHEAD_(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu.test(name))) return null;
      merges = names.map((name) => name.slice('GITHEAD_'.length));
    } else return null;
  } catch { return null; }
  if (!merges.length || merges.some((merge) => !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu.test(merge))) return null;
  merges = [...new Set(merges)];
  for (const merge of merges) {
    if (tryGit(root, ['cat-file', '-e', `${merge}^{commit}`]).status !== 0) return null;
    if (tryGit(root, ['merge-base', '--is-ancestor', merge, 'HEAD']).status !== 1) return null;
  }
  let main;
  try { main = mainCheckout(root)?.commit; } catch { return null; }
  if (!main) return null;
  return merges.every((merge) => tryGit(root, ['merge-base', '--is-ancestor', merge, main]).status === 0)
    ? merges
    : null;
}

/**
 * For a merge whose only other parent is the trunk, a reader of the resolution: the staged lines found in
 * neither parent's version of a path both parents changed. Trunk content was scanned when it landed on main and
 * branch content when it was committed, so the secret scan reads only these lines, whatever either side added
 * to the same file. Null for any other commit, which is scanned in full. Why: a long-lived branch merging main
 * would otherwise exceed the scan limit on trunk content alone (#3762).
 *
 * @param {string} root
 * @param {boolean} preMergeHook
 * @returns {(() => { path: string, line: number, text: string }[]) | null}
 */
function trunkMergeResolution(root, preMergeHook) {
  const heads = mainMergeHeads(root, preMergeHook);
  if (!heads || heads.length !== 1) return null;
  const names = (base) => git(root, ['diff', '--cached', '--name-only', '-z', '--no-renames', base, '--'], { maxBuffer: MAX_SECRET_DIFF_BYTES })
    .split('\0').filter(Boolean);
  return () => {
    const fromTrunk = new Set(names(heads[0]));
    const blob = (spec) => {
      try { return git(root, ['cat-file', 'blob', spec], { maxBuffer: 32 * MAX_SECRET_DIFF_BYTES }); }
      catch (error) { if (error.code === 'ENOBUFS') throw error; return ''; } // no such blob: the path is new on that side
    };
    let bytes = 0;
    return names('HEAD').filter((path) => fromTrunk.has(path)).flatMap((path) => {
      const known = new Set([...blob('HEAD:' + path).split('\n'), ...blob(heads[0] + ':' + path).split('\n')]);
      return blob(':' + path).split('\n')
        .map((text, index) => ({ path, line: index + 1, text }))
        .filter((entry) => !known.has(entry.text))
        .map((entry) => {
          bytes += entry.text.length + 1;
          // The resolution is bounded like any other scanned diff.
          if (bytes > MAX_SECRET_DIFF_BYTES) throw Object.assign(new Error('resolution exceeds the scan limit'), { code: 'ENOBUFS' });
          return entry;
        });
    });
  };
}

/** Compare the staged mode and object, rejecting unresolved stages rather than treating them as deletions. */
function stagedObject(root, path) {
  const records = treeRaw(root, ':index', path).split('\0').filter((record) => {
    const separator = record.indexOf('\t');
    return separator !== -1 && record.slice(separator + 1) === path;
  });
  if (!records.length) return '';
  if (records.length !== 1) return null;
  const fields = /^(\d{6}) ([0-9a-f]{40,64}) 0\t/.exec(records[0]);
  return fields ? fields[1] + ' ' + fields[2] : null;
}

/** Read one committed path's mode and object without following symlinks or interpreting filename globs. */
function committedObject(root, commit, path) {
  const records = treeRaw(root, commit, path).split('\0').filter(Boolean);
  if (!records.length) return '';
  if (records.length !== 1) return null;
  const fields = /^(\d{6}) \w+ ([0-9a-f]{40,64})\t/.exec(records[0]);
  return fields ? fields[1] + ' ' + fields[2] : null;
}

/** Identify staged foreign files that match accepted main or its merge-base ancestry. */
function stagedMainOnlyPaths(root, paths) {
  let main;
  try { main = mainCheckout(root)?.commit; } catch { return new Set(); }
  if (!main) return new Set();
  const result = tryGit(root, ['merge-base', '--all', main, 'HEAD']);
  if (result.status !== 0) return new Set();
  const bases = result.stdout.trim().split(/\r?\n/u).filter(Boolean);
  return new Set(paths.filter(path => {
    const staged = stagedObject(root, path);
    if (staged === null) return false;
    if (staged === committedObject(root, main, path)) return true;
    return bases.length > 0 && bases.every(base => staged === committedObject(root, base, path));
  }));
}

/** Main integration may preserve either parent's exact foreign object. */
function unchangedMergePath(root, path, mergeHeads) {
  const staged = stagedObject(root, path);
  return staged !== null && (mergeHeads.some((mergeHead) => staged === committedObject(root, mergeHead, path)) || staged === committedObject(root, 'HEAD', path));
}

/** Whether Git's resolve-undo index records a real conflict for this path in the merge being committed. */
function conflictedInMerge(root, path) {
  return resolveUndoRaw(root, path).split('\0').filter(Boolean)
    .some((record) => record.slice(record.indexOf('\t') + 1) === path && /^\d{6} [0-9a-f]{40,64} [123]\t/iu.test(record));
}

/**
 * Allow a new foreign object, or the file's removal, only when Git records both exact parents in the
 * resolved conflict index. Removing the file is a resolution like any other (#860): `git rm` after a
 * real conflict leaves no staged entry, so a missing side compares as absent rather than refusing.
 */
function resolvedMergeConflictPath(root, path, mergeHeads) {
  const staged = stagedObject(root, path);
  if (staged === null) return false;
  const removed = staged === '';
  const records = resolveUndoRaw(root, path).split('\0').filter(Boolean);
  const stages = new Map();
  for (const record of records) {
    const separator = record.indexOf('\t');
    if (separator === -1 || record.slice(separator + 1) !== path) continue;
    const fields = /^(\d{6}) ([0-9a-f]{40,64}) ([0123])$/iu.exec(record.slice(0, separator));
    if (fields?.[3] === '0') {
      if (removed || fields[1] + ' ' + fields[2] !== staged) return false;
      continue;
    }
    if (!fields || stages.has(fields[3])) return false;
    stages.set(fields[3], fields[1] + ' ' + fields[2]);
  }
  const bases = mergeHeads.flatMap((mergeHead) => {
    const result = mergeBasesOf(root, mergeHead);
    return result.status === 0 ? result.stdout.trim().split(/\r?\n/u).filter(Boolean) : [];
  });
  if (!bases.length) return false;
  const baseStage = stages.get('1');
  const hasBaseProvenance = baseStage
    ? bases.some((base) => baseStage === committedObject(root, base, path))
    : bases.every((base) => committedObject(root, base, path) === '');
  const parentModes = [stages.get('2'), stages.get('3')].filter(Boolean).map((entry) => entry.split(' ', 1)[0]);
  // A side the conflict lacks, as in modify/delete, is the parent's absent path, compared as ''.
  return (stages.has('2') || stages.has('3')) && hasBaseProvenance
    && (stages.get('2') ?? '') === committedObject(root, 'HEAD', path)
    && mergeHeads.some((mergeHead) => (stages.get('3') ?? '') === committedObject(root, mergeHead, path))
    && (removed || parentModes.includes(staged.split(' ', 1)[0]));
}

/**
 * A path quoted for the shell, whatever characters it holds.
 *
 * @param {string} text
 * @returns {string}
 */
const shellQuote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * Run the repo's fixers on the staged files they cover, and stage what they fixed (C5): a formatter
 * is a deterministic tool, so no agent should spend a turn running it, and none should fail a gate
 * on what a tool could have fixed. Only fully staged files are touched; fixing a partly staged one
 * would stage the hunks its author left out. A fixer that fails stages nothing, and the gate reports
 * what it could not fix.
 *
 * @param {string} root
 * @param {{ run: string, files?: string[] }[]} fixers
 * @returns {string[]} Notes for the person committing.
 */
export function applyFixers(root, fixers) {
  if (!fixers.length) return [];
  const { written } = stagedPaths(root);
  const unstaged = new Set(git(root, ['diff', '--name-only', '-z']).split('\0').filter(Boolean));
  const covers = (fixer, path) => (fixer.files ?? ['*']).some((pattern) => matchesPattern(pattern, path));
  const notes = [];
  for (const fixer of fixers) {
    const files = written.filter((path) => covers(fixer, path) && !unstaged.has(path) && fs.exists(join(root, path)));
    if (!files.length) continue;
    const result = spawnSync(`${fixer.run} ${files.map(shellQuote).join(' ')}`, {
      cwd: root,
      env: gitChildEnv(root),
      shell: true,
      encoding: 'utf8',
      timeout: 120_000,
    });
    invalidateGitFacts();
    if (result.status === 0) git(root, ['add', '--', ...files]);
    else notes.push(`fixer "${fixer.run}" failed (${result.status ?? 'timed out'}); staged nothing from it, so the gate will name what it could not fix`);
  }
  const partly = written.filter((path) => unstaged.has(path) && fixers.some((fixer) => covers(fixer, path)));
  if (partly.length) notes.push(`not fixed, because they are partly staged: ${partly.join(', ')}`);
  return notes;
}

/**
 * Rows the staged change deletes from the spec or the practice (S8). Nobody is exempt, the
 * coordinator included: a commit or an item may cite any row, so a row that is cut stays, marked
 * wont (won't build) or retired.
 *
 * @param {string} root
 * @param {string[]} paths
 * @returns {string[]}
 */
export function deletedRowProblems(root, paths) {
  return paths.flatMap((path) => {
    const names = [DOCTRINE_FILE, LEGACY_DOCTRINE_FILE].includes(path)
      ? [path, path === DOCTRINE_FILE ? LEGACY_DOCTRINE_FILE : DOCTRINE_FILE]
      : [path];
    const before = names.map((name) => ({ ...tryGit(root, ['show', `HEAD:${name}`]), name })).find((file) => file.status === 0);
    if (!before) return [];
    const staged = names.map((name) => ({ ...tryGit(root, ['show', `:${name}`]), name })).find((file) => file.status === 0);
    if (!staged) return [`${before.name} is deleted; ids are permanent: restore it`];
    return deletedIds(before.stdout, staged.stdout).map(
      (id) => `${staged.name}: ${id} is gone; ids are permanent: keep the row and mark it wont (won't build) or retired`,
    );
  });
}

/**
 * Problems with a push (C3): uncommitted changes, or a ref that is not the checked-out commit, so
 * the gate that runs next checks exactly what leaves this machine.
 *
 * @param {string} root
 * @param {string} refsText - What git writes on the hook's stdin: one ref update per line.
 * @returns {string[]}
 */
export function prePushProblems(root, refsText, { published = publishedTrunk } = {}) {
  if (gitBoardDataPush(root, refsText)) return [];
  // A release tag on the published trunk needs no checkout and no gate: what it names already passed publish (#60).
  const trunk = memoOnce(() => published(root));
  const updates = refUpdates(refsText).filter((update) => !ZERO_SHA.test(update.localSha));
  const verdicts = new Map(updates.filter(isTagUpdate).map((update) => [update, releaseTagProblem(root, update, trunk)]));
  const rest = updates.filter((update) => verdicts.get(update) !== null);
  if (updates.length && !rest.length) return [];
  if (tryGit(root, ['diff', '--quiet', 'HEAD']).status !== 0) {
    return ['commit or stash your changes first; the gate must check what you push'];
  }
  const head = git(root, ['rev-parse', 'HEAD']);
  const problems = [];
  for (const update of rest) {
    const commit = git(root, ['rev-parse', `${update.localSha}^{commit}`]);
    // A tag that is no release tag keeps the old rule: it passes only as the checked-out commit, under the gate.
    if (commit !== head) problems.push(verdicts.get(update) ?? `${update.localRef} is not checked out; switch to it and push from there`);
  }
  return problems;
}

/**
 * Whether a push sends only release tags on the published trunk (deletions aside), so pre-push may skip the gate:
 * the commit each tag names already passed publish's whole proof [C3,#60]. A push with any branch update says no.
 *
 * @param {string} root
 * @param {string} refsText - What git writes on the pre-push hook's stdin.
 * @param {{ published?: (root: string) => ReturnType<typeof publishedTrunk> }} [options]
 * @returns {boolean}
 */
export function releaseTagsOnly(root, refsText, { published = publishedTrunk } = {}) {
  const updates = refUpdates(refsText).filter((update) => !ZERO_SHA.test(update.localSha));
  if (!updates.length || !updates.every(isTagUpdate)) return false;
  const trunk = memoOnce(() => published(root));
  return updates.every((update) => releaseTagProblem(root, update, trunk) === null);
}

/** Git's pre-push lines as updates: local ref and object, remote ref and object. */
function refUpdates(refsText) {
  return refsText.split('\n').filter((entry) => entry.trim()).map((line) => {
    const [localRef = '', localSha = '', remoteRef = '', remoteSha = ''] = line.trim().split(/\s+/u);
    return { localRef, localSha, remoteRef, remoteSha };
  });
}

/** A tag sent to a tag: a tag pushed onto a branch name is a branch update and keeps every branch rule. */
function isTagUpdate(update) {
  return update.localRef.startsWith('refs/tags/') && update.remoteRef.startsWith('refs/tags/');
}

/** Call `read` at most once, on first use. */
function memoOnce(read) {
  let done = false, value;
  return () => { if (!done) { value = read(); done = true; } return value; };
}

/**
 * The trunk as the remote has it now: the remote publish pushes to (trunk.remote, else the trunk branch's remote, else
 * origin), the trunk branch, and the commit the remote names for it, or null when the remote cannot be read [B3,#60].
 *
 * @param {string} root
 * @returns {{ remote: string, branch: string | null, head: string | null }}
 */
export function publishedTrunk(root) {
  const branch = (trunkRef(root) ?? mainCheckout(root)?.branch ?? '').replace(/^refs\/heads\//u, '') || null;
  const remote = trunkRemote(root) || (branch && tryGit(root, ['config', '--get', `branch.${branch}.remote`]).stdout.trim()) || 'origin';
  if (!branch) return { remote, branch, head: null };
  const listed = tryGit(root, ['ls-remote', remote, `refs/heads/${branch}`]);
  const head = listed.status === 0 ? listed.stdout.split(/\s+/u)[0] || null : null;
  return { remote, branch, head };
}

/**
 * Null when a tag update is a release tag: an annotated tag whose commit the published trunk already contains, so
 * pushing it sends no unproven code. Otherwise the step that makes it one [C3,#60].
 *
 * @param {string} root
 * @param {{ localRef: string, localSha: string }} update
 * @param {() => { remote: string, branch: string | null, head: string | null }} trunk
 * @returns {string | null}
 */
function releaseTagProblem(root, update, trunk) {
  const name = update.localRef;
  if (tryGit(root, ['cat-file', '-t', update.localSha]).stdout.trim() !== 'tag') {
    return `${name} is a lightweight tag; tag a published commit with git tag -a <name> -m "<message>" <commit>, then push it`;
  }
  const commit = tryGit(root, ['rev-parse', '--verify', '--quiet', `${update.localSha}^{commit}`]).stdout.trim();
  if (!commit) return `${name} does not tag a commit; tag a published commit with git tag -a`;
  const { remote, branch, head } = trunk();
  if (!branch) return `${name} cannot be checked: this repository has no trunk branch; return the main checkout to its trunk`;
  if (!head) return `${name} cannot be checked: ${remote} has no ${branch} that git ls-remote can read; check the remote, then push the tag again`;
  if (tryGit(root, ['merge-base', '--is-ancestor', commit, head]).status !== 0) {
    return `${name} tags ${commit.slice(0, 12)}, which is not on the published ${branch} (${remote} at ${head.slice(0, 12)}); run pullboard publish (and git fetch ${remote}), then push the tag again`;
  }
  return null;
}

/** Whether Git's pre-push updates advance the configured trunk rather than another remote branch. */
export function pushesTrunk(refsText, trunk) {
  if (!trunk) return false;
  const remoteTrunk = trunk.startsWith('refs/heads/') ? trunk : `refs/heads/${trunk}`;
  return refsText.split('\n').some((line) => {
    const [, localSha = '', remoteRef = ''] = line.trim().split(/\s+/u);
    return remoteRef === remoteTrunk && !ZERO_SHA.test(localSha);
  });
}

let cachedInstallerVersion;

/** Read installer metadata only when generating a hook, so importing board helpers needs no package. */
function installerVersion() {
  return cachedInstallerVersion ??= JSON.parse(fs.readFile(new URL("../../../../package.json", import.meta.url), 'utf8')).version;
}

/**
 * The shell script for one hook: it runs pullboard from this checkout's install, else the main
 * checkout's, which a fresh agent worktree shares, else the PATH.
 *
 * The script carries the version that wrote it and asks the binary it found for its own before running
 * any rule (#876): an older global install would otherwise apply its old rules under a newer CLI's
 * guidance, and an old binary cannot be trusted to notice. A mismatch stops the hook, names both
 * versions, and gives the one command that fixes it: install the hook's version (project or global, where
 * the binary came from) when the found one is older, or rewrite the hooks with `pullboard init` in the main checkout (init refuses a worktree) when newer.
 *
 * @param {string} hook
 * @param {string} [version] The installing version; tests pass their own.
 * @returns {string}
 */
export function hookScript(hook, version = installerVersion()) {
  const args = hook === 'commit-msg' ? ' "$message"' : '';
  return [
    '#!/bin/sh',
    `# ${HOOK_MARK}: runs the pullboard ${hook} checks. Edit pullboard.json, not this file.`,
    '# Run tests with pullboard test <test files>: the runner pool first, the per-file timeout, and known main failures named.',
    `# ${BOARD_PROOF_GUIDANCE}`,
    `want='${version}'`,
    ...(hook === 'commit-msg' ? ['message="$1"'] : []),
    'root=$(git rev-parse --show-toplevel)',
    'main=$(cd "$(git rev-parse --path-format=absolute --git-common-dir)/.." && pwd)',
    'run() {',
    '  bin="$1"; scope="$2"',
    // Shell builtins only, so a hook works on a PATH that has no tail or sed: keep the last line of --version.
    // The probe gets EOF; the delegated pre-push hook must receive Git's original ref records.
    // A failed probe already explains its refusal on stderr; preserve stdout refusals too, without guessing a version.
    '  have=$("$bin" --version </dev/null) || {',
    '    [ -z "$have" ] || printf \'%s\\n\' "$have" >&2',
    '    exit 1',
    '  }',
    '  nl=$(printf \'\\n_\'); nl=${nl%_}; have=${have##*"$nl"}',
    '  if [ "$have" != "$want" ]; then',
    '    newer=$(node -e \'const [a,b]=process.argv.slice(1).map(v=>String(v).split(".").map(n=>parseInt(n,10)||0));for(let i=0;i<3;i++)if(a[i]!==b[i]){process.stdout.write(a[i]>b[i]?"yes":"no");process.exit(0)}process.stdout.write("no")\' "$have" "$want" 2>/dev/null)',
    '    if [ "$newer" = yes ]; then fix="cd \\"$main\\" && pullboard init"; else fix="npm i $scope pullboard@$want"; fi',
    `    echo "pullboard ${hook}: stopped before running any rule; these hooks were installed by Pullboard $want, but $bin is Pullboard \${have:-unknown}. Run: $fix" >&2`,
    '    exit 1',
    '  fi',
    `  exec "$bin" hook ${hook}${args}`,
    '}',
    'for bin in "$root/node_modules/.bin/pullboard" "$main/node_modules/.bin/pullboard"; do',
    '  if [ -x "$bin" ]; then run "$bin" -D; fi',
    'done',
    'if command -v pullboard >/dev/null 2>&1; then run pullboard -g; fi',
    'echo "pullboard is not installed; npm i -D pullboard, or npm i -g pullboard" >&2',
    'exit 1',
    '',
  ].join('\n');
}

/**
 * Write the hook scripts and point git at them. A hook file pullboard did not write is left alone
 * and reported, so init never clobbers a repo's own hooks (I2).
 *
 * @param {string} root
 * @param {(path: string) => void} [onWrite] Observe only files this installer actually writes.
 * @returns {string[]} What happened, one line per hook.
 */
export function installHooks(root, onWrite = () => {}) {
  const dir = join(root, HOOKS_DIR);
  fs.mkdir(dir, { recursive: true });
  const notes = [];
  for (const hook of HOOKS) {
    const file = join(dir, hook);
    const existing = fs.exists(file) ? fs.readFile(file, 'utf8') : null;
    if (existing !== null && !existing.includes(HOOK_MARK)) {
      const isWired = existing.includes(`hook ${hook}`) && existing.includes('pullboard');
      notes.push(
        isWired
          ? `kept your ${HOOKS_DIR}/${hook} (it already runs pullboard)`
          : `kept your ${HOOKS_DIR}/${hook}; add a line to it: pullboard hook ${hook}`,
      );
      continue;
    }
    const script = hookScript(hook);
    if (existing === script) {
      if ((fs.stat(file).mode & 0o777) !== 0o755) {
        fs.chmod(file, 0o755);
        onWrite(`${HOOKS_DIR}/${hook}`);
        notes.push(`restored executable mode for ${HOOKS_DIR}/${hook}`);
      } else notes.push(`kept ${HOOKS_DIR}/${hook}`);
      continue;
    }
    fs.writeFile(file, script);
    fs.chmod(file, 0o755);
    onWrite(`${HOOKS_DIR}/${hook}`);
    notes.push(`wrote ${HOOKS_DIR}/${hook}`);
  }
  const current = gitConfig(root, 'core.hooksPath').stdout;
  if (current && current !== HOOKS_DIR) {
    notes.push(`core.hooksPath is ${current}; left as is. Call pullboard hook <name> from those hooks`);
  } else if (current === HOOKS_DIR) {
    notes.push(`kept core.hooksPath at ${HOOKS_DIR}`);
  } else {
    git(root, ['config', 'core.hooksPath', HOOKS_DIR]);
    notes.push(`set core.hooksPath to ${HOOKS_DIR}`);
  }
  return notes;
}

/**
 * The added lines of a staged change too large to read in one diff, read in batches of written paths halved until each
 * read fits the same buffer cap. Why: a one-step layout move stages more text than one safe read, yet every added line must still be
 * scanned for secrets; only a single file over the cap is refused [C7,V32].
 *
 * @param {string} root - Checkout root.
 * @param {string[]} written - Staged paths the commit writes.
 * @returns {ReturnType<typeof addedLines>}
 */
function addedLinesInBatches(root, written) {
  const added = [], pending = [written];
  while (pending.length) {
    const paths = pending.pop();
    if (!paths.length) continue;
    let diff;
    try {
      diff = git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-U0', '--', ...paths], { maxBuffer: MAX_SECRET_DIFF_BYTES });
    } catch (error) {
      if (error.code !== 'ENOBUFS') throw error;
      if (paths.length === 1) throw new Refused('DIFF_TOO_LARGE', `${paths[0]} alone exceeds the safe scan limit; split that file into smaller commits, then retry`);
      // Halve an oversized batch until each read fits.
      pending.push(paths.slice(0, paths.length >> 1), paths.slice(paths.length >> 1));
      continue;
    }
    for (const row of addedLines(diff)) added.push(row); // no spread: a batch can hold more rows than the call stack
  }
  return added;
}
