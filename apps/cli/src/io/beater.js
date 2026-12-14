/** A claim keeps its seat alive for as long as the agent session that took it lives [B3,C7]. */
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileSystemAdapter } from '../../../../packages/fs/index.js';
import { storeName } from './store-names.js';
import { environmentAdapter } from '../../../../packages/env/index.js';

const fs = fileSystemAdapter();

/** The beater's cadence: four beats inside the two-minute seat-gone limit, so one missed beat never costs a claim. */
export const BEATER_EVERY_MS = 30_000;

/** How long a seat may make no board event and no file change in its folder before its beater stops: the stale capture's seat-gone idle setting, 30 minutes. */
export const BEATER_QUIET_MS = 30 * 60_000;

/** Presence is not progress: the events a seat's own beats and renewals write never count as its work. */
const PRESENCE_EVENTS = ['claim', 'renew', 'heartbeat', 'claim_stalled'];

/** A claimed item folder is snapshotted at most this often: once a minute per item, for the beater and board calls alike [C7,#12568]. */
export const WIP_EVERY_MS = 60_000;

/** The most entries one folder walk reads, so a huge folder never stalls a beat. */
const WALK_LIMIT = 4000;

/**
 * Processes that only carry a command for the agent: a shell, or a wrapper that runs one command and exits.
 * Why: the CLI's own parent is the shell the agent opened for this one command, and it exits with the command.
 */
const CARRIERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'tcsh', 'csh', 'ash', 'busybox',
  'env', 'timeout', 'gtimeout', 'nice', 'nohup', 'time', 'xargs', 'sandbox-exec', 'npx', 'npm', 'pnpm', 'yarn']);

/** One process table row's command name, without its path or a login shell's leading dash. */
function commandName(comm) { return basename(String(comm).trim()).replace(/^-/u, ''); }

/**
 * Every process as pid -> { ppid, sess, start, comm }, from one `ps` call; null where ps is unavailable.
 * The start time is ps's fixed-width lstart, kept to tell a live agent from a later process given the same pid.
 * sess is the session id; macOS ps prints 0 for every process, which reads as unknown.
 */
export function processTable(run = execFileSync) {
  let text;
  try { text = run('ps', ['-A', '-o', 'pid=,ppid=,sess=,lstart=,comm='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 << 20 }); }
  catch { return null; }
  const table = new Map();
  for (const line of text.split('\n')) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S{3} \S{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(.*)$/u.exec(line);
    if (row) table.set(Number(row[1]), { ppid: Number(row[2]), sess: Number(row[3]), start: row[4], comm: row[5] });
  }
  return table;
}

/**
 * Whether a link on the walk from `pid` up to `top` was made by adoption rather than by fork. A forked child inherits
 * its parent's session, so while nothing was re-parented every process's session leader is itself or one of its
 * ancestors. A session leader that is no longer on the chain means a parent died and an init or subreaper adopted the
 * orphan. Judged only where ps reports a session id (Linux); a 0 or missing id is unknown and never counts.
 */
function adoptedBelow(table, pid, top) {
  const chain = new Set();
  for (let at = pid; at > 0 && !chain.has(at); at = table.get(at)?.ppid ?? 0) chain.add(at);
  for (let at = pid; at > 0 && at !== top; at = table.get(at)?.ppid ?? 0) {
    const sess = table.get(at)?.sess;
    if (Number.isSafeInteger(sess) && sess > 0 && !chain.has(sess)) return true;
  }
  return false;
}

/**
 * Inits and subreapers: they outlive every agent, so a beater bound to one would beat forever (GitHub #36, #49). Matched
 * on the command name; Linux truncates it to 15 characters, which still reads containerd-shim.
 */
const INITS = /^(?:init|systemd|launchd|tini|dumb-init|docker-init|catatonit|runit|runsvdir|s6-svscan|containerd-shim.*)$/u;

/** The caller of the command the resident board process runs now, or null outside the resident; see serveCallers. */
let servedCaller = null;

/**
 * Bind every agentSession in this process to the caller of the command it serves: `caller` returns the CLI client's
 * { pid, ppid } the running command's request carried, or null. The resident board process calls this once.
 * Why: the resident's own parent is whatever started it (systemd --user on Linux), never the agent; walking from it
 * bound beaters to systemd forever (GitHub #49).
 */
export function serveCallers(caller) { servedCaller = typeof caller === 'function' ? caller : null; }

/** A caller a client sent: its own pid and parent pid, both whole numbers. */
function validCaller(caller) {
  return Number.isSafeInteger(caller?.pid) && caller.pid > 1 && Number.isSafeInteger(caller.ppid) && caller.ppid >= 0;
}

/** `pid` and every ancestor of it in the table. */
function ancestry(table, pid) {
  const chain = new Set();
  for (let at = pid; at > 0 && !chain.has(at); at = table?.get(at)?.ppid ?? 0) chain.add(at);
  return chain;
}

/** Whether a beater may bind to `pid`: never pid 1, an init or subreaper by name, or one of `foreign` (the resident's own ancestry). */
function bindable(table, pid, foreign) {
  if (!(pid > 1) || foreign.has(pid)) return false;
  const row = table?.get(pid);
  return !row || !INITS.test(commandName(row.comm));
}

/**
 * The agent session process behind this CLI call: the nearest ancestor that is not a shell or a command wrapper, with
 * its start time, or null when none can be found. PULLBOARD_AGENT_PID names it outright for an agent tool launched
 * some other way. Why: the CLI's parent shell exits after each command, so the beater watches the session, which
 * lives as long as the agent does, whatever tool it is [B3]. A candidate reached by adoption is no agent session
 * either. It is the subreaper (systemd --user, tini, containerd-shim or any other) that took an orphaned shell after
 * its agent died, and it outlives that agent, so binding to it would keep the claim beating forever (GitHub #36).
 * Adoption is read from session ids, never from a name or from the candidate's parent. A host whose parent is launchd
 * (Terminal, the Claude app, VS Code) still binds; pid 1 and a process named as an init or subreaper never do.
 * In the resident board process (`served`, see serveCallers) the walk starts at the calling client the request names,
 * never at the resident, and nothing on the resident's own ancestry binds; a request that names no caller has no
 * agent session, so its claim starts no beater (GitHub #49).
 */
export function agentSession({ env = environmentAdapter(), pid = process.pid, ppid = process.ppid, table, served = servedCaller } = {}) {
  let caller = null;
  if (served) {
    caller = served();
    if (!validCaller(caller)) return null;
  }
  if (table === undefined) table = processTable();
  const foreign = caller ? ancestry(table, pid) : new Set();
  if (caller) ({ pid, ppid } = caller);
  const named = Number(env.get('PULLBOARD_AGENT_PID'));
  if (Number.isSafeInteger(named) && named > 1) {
    const row = table?.get(named);
    if (table && !row) return null;
    return bindable(table, named, foreign) ? { pid: named, start: row?.start ?? null, named: true } : null;
  }
  if (!table) return null;
  if (caller && !table.has(caller.pid)) return null;
  const seen = new Set();
  for (let at = ppid; at > 1 && !seen.has(at); at = table.get(at)?.ppid ?? 0) {
    seen.add(at);
    const row = table.get(at);
    if (!row) return null;
    if (!bindable(table, at, foreign)) return null;
    if (CARRIERS.has(commandName(row.comm))) continue;
    const from = table.get(pid)?.ppid === ppid ? pid : ppid;
    return adoptedBelow(table, from, at) ? null : { pid: at, start: row.start };
  }
  return null;
}

/**
 * Whether the watched agent session still runs: its pid answers and, where ps can say, it is no zombie and is the same
 * process that started at `start`. A pid reused by a later process, or one dead but not yet reaped, reads as gone.
 */
export function agentAlive({ pid, start }, { run = execFileSync, signal = process.kill } = {}) {
  try { signal(pid, 0); } catch (error) { if (error?.code !== 'EPERM') return false; }
  let row;
  try { row = /^\s*(\S+)\s+(.*?)\s*$/u.exec(run('ps', ['-o', 'stat=', '-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch (error) { return error?.code === 'ENOENT'; }
  return Boolean(row) && !row[1].startsWith('Z') && (!start || row[2] === start);
}

/**
 * The newest modification time, in ms, of any file under `dir`, or null when none can be read. Git's own folder and
 * installed packages are skipped, and the walk stops at WALK_LIMIT entries.
 */
export function folderActivity(dir, { list = (path) => fs.list(path, { withFileTypes: true }), stat = (path) => fs.stat(path) } = {}) {
  let newest = null;
  let seen = 0;
  const pending = [dir];
  while (pending.length && seen < WALK_LIMIT) {
    const here = pending.pop();
    let entries;
    try { entries = list(here); } catch { continue; }
    for (const entry of entries) {
      if (++seen > WALK_LIMIT) break;
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const path = join(here, entry.name);
      if (entry.isDirectory()) { pending.push(path); continue; }
      try { const at = stat(path).mtimeMs; if (newest === null || at > newest) newest = at; } catch { /* gone since the listing */ }
    }
  }
  return newest;
}

/**
 * Run `read` on a read-only connection to the board file, or return `missing` when there is no board. Why node:sqlite
 * straight: the beater lives for hours, and the store cell's graph cost each beater 40-80 MB it never used (GitHub #51).
 */
async function readBoardFile(file, read, missing = null) {
  if (!fs.exists(file)) return missing;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try { db.exec('PRAGMA busy_timeout=250'); return read(db); } finally { db.close(); }
}

/** The seat's latest board event that is real work, in ms, or null; a board that cannot be read this tick says null. */
async function seatEventAt(board, seat) {
  try {
    const at = await readBoardFile(board, (db) => db.prepare(`SELECT event_at FROM event WHERE event_by=? AND event_kind NOT IN (${PRESENCE_EVENTS.map(() => '?').join(',')}) ORDER BY event_id DESC LIMIT 1`).get(seat, ...PRESENCE_EVENTS)?.event_at);
    return at ? Date.parse(at) : null;
  } catch { return null; }
}

/**
 * Whether `seat` still holds a claim or a live review reservation on the board file: the beater's light copy of the gate
 * keepalive's rule, widened to reviews. A seat whose worktree is gone holds nothing; a missing board holds nothing; a
 * board that cannot be read this tick counts as held.
 * Why reviews: a reservation holds only while its reviewer's heartbeat is fresh, so a reviewer waiting on a long check
 * keeps its item only while its beater beats [C7,V15,#43].
 */
async function boardHeld(file, seat, now = Date.now()) {
  try {
    return await readBoardFile(file, (db) => {
      const path = db.prepare('SELECT agent_path FROM agent WHERE agent_id=?').get(seat)?.agent_path;
      if (typeof path === 'string' && !fs.exists(path)) return false;
      if (db.prepare("SELECT 1 FROM item WHERE item_status='claimed' AND item_owner=? LIMIT 1").get(seat)) return true;
      return Boolean(db.prepare("SELECT 1 FROM item WHERE item_status='submitted' AND item_review_by=? AND item_review_until>? LIMIT 1").get(seat, new Date(now).toISOString()));
    }, false);
  } catch { return true; }
}

/** One presence beat for `seat` through the store's pulse door, which loads no board graph; a missed beat is retried next tick. */
async function pulseSeat(file, seat) {
  try { (await import('../../../../packages/store/pulse.js')).writePulse(file, seat); } catch { /* retried on the next tick */ }
}

/** claimedFolders for the beater, read with node:sqlite rather than the store cell. */
async function beaterClaimedFolders(board, seat) {
  try {
    const rows = await readBoardFile(board, (db) => {
      const path = db.prepare('SELECT agent_path FROM agent WHERE agent_id=?').get(seat)?.agent_path;
      return typeof path === 'string' ? { path, items: db.prepare("SELECT item_id FROM item WHERE item_status='claimed' AND item_owner=?").all(seat).map((row) => row.item_id) } : null;
    });
    if (!rows?.items.length) return [];
    const { itemFolderPath } = await import('../../../../packages/items/light.js');
    return rows.items.map((item) => ({ item, folder: itemFolderPath(rows.path, item) }));
  } catch { return []; }
}

/** The seat's claimed items with their item folders, or [] when the board cannot be read this tick. */
async function claimedFolders(board, seat) {
  let opened, store;
  try {
    store = await import('../../../../packages/store/light.js');
    opened = store.openBoardForRead(board);
    const path = opened?.db.prepare('SELECT agent_path FROM agent WHERE agent_id=?').get(seat)?.agent_path;
    if (typeof path !== 'string') return [];
    const { itemFolderPath } = await import('../../../../packages/items/light.js');
    return opened.db.prepare("SELECT item_id FROM item WHERE item_status='claimed' AND item_owner=?").all(seat).map((row) => ({ item: row.item_id, folder: itemFolderPath(path, row.item_id) }));
  } catch { return []; }
  finally { try { if (opened) store.closeBoard(opened); } catch { /* already closed */ } }
}

/**
 * Snapshot each folder the seat holds a claimed item in, at most once a minute per item; a failure never reaches the caller.
 * The last attempt's time lives in the folder's own Git metadata, so separate CLI processes and the beater share one throttle.
 * Why: the board, not the builder, keeps uncommitted work safe when a seat goes away (#12535) [C7,#12568].
 */
export async function snapshotClaimedFolders({ board, seat }, { now = Date.now, claimed = claimedFolders, snapshot = null } = {}) {
  try {
    for (const { item, folder } of await claimed(board, seat)) {
      try {
        if (!fs.exists(folder)) continue;
        const { gitPath } = await import('../../../../packages/git/light.js');
        const stamp = gitPath(folder, 'pullboard-wip-at');
        const last = Number(fs.exists(stamp) ? fs.readFile(stamp, 'utf8') : 0);
        if (Number.isFinite(last) && now() - last < WIP_EVERY_MS && now() >= last) continue;
        fs.writeFile(stamp, String(now()));
        await (snapshot ?? (await import('./item/wip.js')).snapshotWip)(folder, item);
      } catch { /* one folder's failed snapshot never stops the others or the caller */ }
    }
  } catch { /* a snapshot never fails a tick or a command */ }
}

/** Hand one folder's snapshot to a background worker, so the command neither waits for it nor loses it at process exit [C7,#12746]. */
async function startSnapshotWorker(folder, item) {
  const { startDetachedCheck } = await import('../../../../packages/drive/light.js');
  startDetachedCheck(fileURLToPath(new URL('./item/wip-worker.js', import.meta.url)), { args: [folder, String(item)], cwd: folder });
}

/** A board call by a claiming seat snapshots its claimed item folders, with the once-a-minute throttle; a seat with no claim snapshots nothing. */
export async function snapshotOnBoardCall(cwd, { seatOf = null, snapshot = null, ...options } = {}) {
  try {
    const binding = (seatOf ?? (await import('../../../../packages/seats/light.js')).timingSeat)(cwd);
    if (binding?.seat && binding.board) await snapshotClaimedFolders({ board: binding.board, seat: binding.seat }, { ...options, snapshot: snapshot ?? startSnapshotWorker });
  } catch { /* a snapshot never fails a command */ }
}

/** The lock file naming the beater that keeps `seat` alive, beside the board's private seat files. */
function beaterLock(board, seat) { return join(dirname(board), 'beaters', `${storeName(encodeURIComponent(seat))}`); }

/** The recorded beater for `seat`, or null. */
function readLock(lock) { try { return JSON.parse(fs.readFile(lock, 'utf8')); } catch { return null; } }

/**
 * The file naming the one beater process that beats every claim on `board`: { pid, start }. It sits beside the
 * beaters folder, never in it, so the folder holds only seat registrations.
 */
function runnerFile(board) { return join(dirname(board), 'board-beater.json'); }

/** The board's beater as recorded, or null. */
function readRunner(board) { const runner = readLock(runnerFile(board)); return Number.isSafeInteger(runner?.pid) ? runner : null; }

/** The board's beater when it is alive, or null. */
function liveRunner(board, alive) { const runner = readRunner(board); return runner && alive({ pid: runner.pid, start: runner.start ?? null }) ? runner : null; }

/** Write a private JSON file: the adapter's file write takes no mode, so the file opens by descriptor. */
function writePrivate(path, value, flags = 'w') {
  const descriptor = fs.open(path, flags, 0o600);
  try { fs.write(descriptor, JSON.stringify(value) + '\n'); } finally { fs.close(descriptor); }
}

/**
 * Record `pid` as the board's beater unless a live one is recorded; true when the file now names `pid`. Exclusive
 * create, so of two starters only one wins; a dead holder's file is removed and taken once.
 */
function takeRunner(board, pid, alive, start = null) {
  const file = runnerFile(board);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const held = readRunner(board);
    if (held?.pid === pid) { if (start && held.start !== start) writePrivate(file, { version: 1, pid, start }); return true; }
    if (held && alive({ pid: held.pid, start: held.start ?? null })) return false;
    if (held || fs.exists(file)) fs.rm(file, { force: true });
    try { writePrivate(file, { version: 1, pid, start }, 'wx'); return true; } catch (error) { if (error?.code !== 'EEXIST') return false; }
  }
  return false;
}

/** Remove the runner file if it still names `pid`. */
function releaseRunner(board, pid) { try { if (readRunner(board)?.pid === pid) fs.rm(runnerFile(board), { force: true }); } catch { /* already gone */ } }

/** The seat registrations under the board's beaters folder, by file name, with their raw text. */
function registrations(dir) {
  const found = new Map();
  let names;
  try { names = fs.list(dir); } catch { return found; }
  for (const name of names) {
    if (!String(name).endsWith('.json')) continue;
    const lock = join(dir, name);
    let text;
    try { text = fs.readFile(lock, 'utf8'); } catch { continue; }
    let spec = null;
    try { spec = JSON.parse(text); } catch { /* an unreadable registration is dropped below */ }
    found.set(name, { lock, text, spec });
  }
  return found;
}

/** Remove a registration only while it still holds `text`: a claim that re-registered the seat since keeps its own. */
function dropRegistration(lock, text) {
  try { if (fs.readFile(lock, 'utf8') === text) fs.rm(lock, { force: true }); } catch { /* already gone */ }
}

/** Whether another seat's registration on this board watches the same agent process. */
function otherSeatWatches(lock, agent) {
  for (const [, other] of registrations(dirname(lock))) {
    if (other.lock !== lock && other.spec?.agent?.pid === agent.pid && other.spec.agent.start === agent.start) return true;
  }
  return false;
}

/**
 * Register `seat` with the board's one beater, bound to the agent session behind this CLI call, and start that beater
 * when none runs. The beater beats every registered seat every 30 s until the seat holds no claim, its session exits,
 * it is quiet or its worktree is gone. A registration already naming the same session under a live beater is kept.
 * Resolves to what it did; it never throws, because the claim is already recorded.
 * Why one beater per board: a beater per seat was a full Node process of 125-300 MB (GitHub #51). Why a beater at all:
 * on 11 Nov 43 of 45 live seats lost a claim while editing or running native tests outside the CLI: only CLI writes,
 * hooks and submit's keepalive beat, and Codex seats have no hooks [B3,C7].
 */
export async function startClaimBeater(cwd, { seat, board }, { env = environmentAdapter(), session = () => agentSession({ env }), launch = null, alive = agentAlive } = {}) {
  try {
    if (env.get('PULLBOARD_CLAIM_BEATER') === '0') return { started: false, reason: 'off' };
    if (typeof seat !== 'string' || !seat || typeof board !== 'string' || !board) return { started: false, reason: 'no seat' };
    const agent = session();
    if (!agent) return { started: false, reason: 'no agent session' };
    const lock = beaterLock(board, seat);
    const runner = liveRunner(board, alive);
    const held = readLock(lock);
    if (runner && held?.version === 2 && held.agent?.pid === agent.pid && held.agent.start === agent.start) return { started: false, reason: 'running', pid: runner.pid };
    // Another seat registered under this same ancestor means the ancestor outlives the worker: the registration is recorded as shared and the quiet-seat rule governs it.
    const shared = !agent.named && otherSeatWatches(lock, agent);
    const everyMs = Number(env.get('PULLBOARD_BEATER_MS')) || BEATER_EVERY_MS;
    fs.mkdir(dirname(lock), { recursive: true });
    // Registered before the beater is looked for: a beater that is ending drops its runner file and then looks for
    // registrations once more, so either it sees this one or this call sees no beater and starts one.
    writePrivate(lock, { version: 2, seat, cwd, agent, shared, at: Date.now() });
    const running = liveRunner(board, alive);
    if (running) return { started: true, joined: true, pid: running.pid, agent, shared };
    const entry = fileURLToPath(new URL('./beater/run.js', import.meta.url));
    const args = [JSON.stringify({ board, everyMs, cwd, seat, agent, shared })];
    // The drive cell loads here, once a beater really starts, so a claim with no agent session never pays for it [C7].
    const pid = (launch ?? (await import('../../../../packages/drive/index.js')).startDetachedCheck)(entry, { args, cwd, env: { ...env.all(), PULLBOARD_CLAIM_BEATER: '0' } });
    if (!pid) { fs.rm(lock, { force: true }); return { started: false, reason: 'launch failed' }; }
    // Recorded now so the next claim joins at once; the beater keeps the record if it is still its own.
    takeRunner(board, pid, alive);
    return { started: true, pid, agent, shared };
  } catch (error) { return { started: false, reason: error?.message ?? String(error) }; }
}

/**
 * One seat's watch: `step` beats once while the seat holds a claim, the agent session lives and the seat is not quiet,
 * and says whether it beat; `settle` reads the seat's latest work and snapshots its claimed folders, after each beat.
 * Null when the seat cannot be named [B3].
 */
function seatWatch({ cwd, seat, board, agent, quietMs = BEATER_QUIET_MS }, { alive: agentUp = agentAlive, now = Date.now, lastEvent = seatEventAt, lastFileChange = folderActivity, wip = {}, seatOf = null, held = null, beat = null, registered = () => true } = {}) {
  const binding = seatOf ? seatOf(cwd) : { seat, file: board };
  if (!binding?.seat || !binding.file) return null;
  // The binding names the board file itself: the board this beater was started for, or the board an injected seatOf names.
  const file = binding.file;
  // The seat is quiet when it made no board event and changed no file in its folder for quietMs, whatever the watched pid does [B3].
  let lastWork = now();
  const isHeld = held ?? boardHeld;
  const doBeat = beat ?? pulseSeat;
  return {
    seat: binding.seat,
    async step() {
      if (!registered() || !agentUp(agent) || now() - lastWork >= quietMs) return false;
      if (!(await isHeld(file, binding.seat, now()))) return false;
      await doBeat(file, binding.seat);
      return true;
    },
    async settle() {
      const found = [await lastEvent(board, seat), lastFileChange(cwd)].filter((at) => Number.isFinite(at));
      lastWork = Math.max(lastWork, ...found);
      await snapshotClaimedFolders({ board, seat }, { claimed: beaterClaimedFolders, ...wip });
    },
  };
}

/** Resolve after `ms` without keeping the process alive past its work. */
function sleep(ms) { return new Promise((done) => setTimeout(done, ms)); }

/**
 * One seat's beater loop, kept for a caller that watches a single seat: beat while seatWatch says so, then drop its
 * lock if the lock is still its own. The board beater (runBoardBeater) runs the same watch for every registered seat.
 */
export async function runBeater({ cwd, seat, board, lock, agent, everyMs = BEATER_EVERY_MS, quietMs = BEATER_QUIET_MS }, { pid = process.pid, wait = sleep, ...options } = {}) {
  let named = false;
  const registered = () => {
    const owner = readLock(lock)?.pid;
    if (owner === pid) named = true;
    return owner === pid || (owner === undefined && !named);
  };
  try {
    const watch = seatWatch({ cwd, seat, board, agent, quietMs }, { registered, ...options });
    if (!watch) return { seat: null, beats: 0 };
    let beats = 0;
    while (await watch.step()) {
      beats += 1;
      await watch.settle();
      await wait(everyMs);
    }
    return { seat: watch.seat, beats };
  } finally {
    if (readLock(lock)?.pid === pid) fs.rm(lock, { force: true });
  }
}

/** This process's start time as ps prints it, or null, so a later process given the same pid never reads as this beater. */
function ownStart(pid, run = execFileSync) {
  try { return run('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; }
}

/**
 * The board's one beater: every everyMs, beat each seat registered in the board's beaters folder through its own
 * seatWatch, drop the registrations whose watch ends, and exit once none is left or another beater owns the board. It
 * loads node:sqlite and the store's pulse door, not the CLI, gate or store graph, and keeps no per-beat state beyond one
 * watch per registered seat, so its memory stays flat over many beats. Returns the beats it made.
 * Why: one Node process per seat cost 125-300 MB each, growing; one per board beats them all (GitHub #51) [B3,C7].
 */
export async function runBoardBeater({ board, everyMs = BEATER_EVERY_MS, quietMs = BEATER_QUIET_MS }, { pid = process.pid, alive = agentAlive, wait = sleep, start = null, ...options } = {}) {
  const dir = dirname(beaterLock(board, 'seat'));
  const myStart = start ?? ownStart(pid);
  if (!takeRunner(board, pid, alive, myStart)) return { ran: false, beats: 0, ticks: 0 };
  const watches = new Map();
  let beats = 0;
  let ticks = 0;
  try {
    // The loop ends by itself: when this process no longer holds the runner file, or no seat is left to beat.
    while (readRunner(board)?.pid === pid) {
      const found = registrations(dir);
      for (const [name, held] of watches) if (found.get(name)?.text !== held.text) watches.delete(name);
      for (const [name, entry] of found) {
        if (watches.has(name)) continue;
        const spec = entry.spec;
        const watch = spec?.version === 2 && typeof spec.seat === 'string'
          ? seatWatch({ cwd: spec.cwd, seat: spec.seat, board, agent: spec.agent, quietMs },
            { alive, ...options, registered: () => { try { return fs.readFile(entry.lock, 'utf8') === entry.text; } catch { return false; } } })
          : null;
        // A registration from an older per-seat beater (version 1) is that beater's own; anything else unreadable is dropped.
        if (watch) watches.set(name, { text: entry.text, lock: entry.lock, watch });
        else if (spec?.version !== 1) dropRegistration(entry.lock, entry.text);
      }
      ticks += 1;
      for (const [name, held] of watches) {
        if (await held.watch.step()) { beats += 1; continue; }
        watches.delete(name);
        dropRegistration(held.lock, held.text);
      }
      for (const held of watches.values()) await held.watch.settle();
      if (!watches.size) {
        // Drop the runner record first, then look once more: a claim that registered meanwhile either is seen here or saw no beater and started one.
        releaseRunner(board, pid);
        const late = [...registrations(dir).values()].some((entry) => entry.spec?.version === 2);
        if (!late || !takeRunner(board, pid, alive, myStart)) break;
      }
      await wait(everyMs);
    }
    return { ran: true, beats, ticks };
  } finally {
    releaseRunner(board, pid);
  }
}
