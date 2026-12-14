/**
 * The local runner's process side: on a machine with no registered runners the board host is its own runner. One
 * process per machine holds the local runner folder's lock, keeps a heartbeat in its state file, and runs runner serve
 * against the board API on loopback for each board that asked for it, the same pull path any runner takes [P7].
 *
 * The folder holds `boards.json` (the board roots it serves), `state.json` (pid, runner id, API address, heartbeat),
 * `lock` (a directory, taken with mkdir) and one cache per board.
 */
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { basename } from 'node:path';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { spawnReachable } from '../../../jobs/index.js';
import { heldKinds } from './pull.js';
import { serveRunner } from './pull.js';
import { serveSlots } from './pull.js';
import { environmentAdapter } from '../../../env/index.js';
import { fileSystemAdapter } from '../../../fs/index.js';
const fs = fileSystemAdapter();

/** The capability only a runner on the board host has: it reaches the board host's own repository by its path. */
export const BOARD_HOST = 'board-host';
// Budget: the local runner rewrites its state every 5 s; a start marker 30 s old belongs to a process that is gone or stuck.
// A late heartbeat alone never marks a live runner gone: a board host can stall its event loop for 37 s (#66).
const HEARTBEAT_MS = 5_000;
const STALE_MS = 30_000;
// Budget: a board the runner cannot serve yet (no board file, a refusal) is tried again after 1 s, doubling to a minute.
const RETRY = { firstMs: 1_000, maxMs: 60_000 };
// The file an offering command touches in the runner folder; wake.js, which watches it, loads only when runners.localWake is on [#10409].
export const WAKE_FILE = 'wake';
// The file startLocalRunner writes as it starts the process: its pid and start time, read by localRunnerStarting.
const STARTING_FILE = 'starting.json';

/**
 * The name of one of the runner folder's per-runner files for a PULLBOARD_HOME: the plain name when no home is given,
 * else the name with a short key of the home. Why: a runner only pulls the boards of the home it started under, so a
 * runner of another home must never read as this home's live runner, and two homes never share one lock [P7,C7].
 */
function homeFile(name, home) {
  if (typeof home !== 'string' || home === '') return name;
  const key = createHash('sha256').update(home).digest('hex').slice(0, 12);
  const dot = name.lastIndexOf('.');
  return dot < 0 ? `${name}-${key}` : `${name.slice(0, dot)}-${key}${name.slice(dot)}`;
}

/** Read a JSON file, or the fallback when it is missing or damaged. */
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFile(file, 'utf8')); } catch { return fallback; }
}

/** Write a JSON file whole: a reader sees the old text or the new, never half. */
function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  fs.rename(temporary, file);
}

/** True while a process with this pid exists. */
export function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

/**
 * The running local runner's state, or null when none runs: its pid is alive, however late its heartbeat. Why: a
 * runner whose event loop stalled past the heartbeat budget was read as gone, so a submit started a second runner
 * beside it and no gate was pulled for an hour (#66). A runner that died leaves a dead pid, which still reads as none.
 * @param {string} folder
 * @param {number} [now]
 * @param {string | null} [home] - The PULLBOARD_HOME asking: only a runner started under it counts.
 * @returns {{ pid: number, runner: string, url: string | null, heartbeatAt: number } | null}
 */
export function localRunnerState(folder, now = Date.now(), home = null) {
  const state = readJson(join(folder, homeFile('state.json', home)), null);
  if (!state || !processAlive(state.pid)) return null;
  return state;
}

/**
 * Tell the local runner a job was offered: touch its wake file, only while a local runner is alive. A failure to write
 * is ignored, since the runner's idle nap still finds the job.
 *
 * @param {string} folder - The local runner folder.
 * @param {string | null} [home] - The PULLBOARD_HOME the runner serves: its state file is keyed to it, so a touch under a home must look for that file or it never finds the runner [P7,C7,#12694].
 * @returns {boolean} Whether the file was touched.
 */
export function wakeLocalRunner(folder, home = null) {
  if (!localRunnerState(folder, Date.now(), home)) return false;
  try { fs.writeFile(join(folder, WAKE_FILE), `${process.pid} ${Date.now()}\n`); return true; } catch { return false; }
}

/** The pause marker's file name: a person's pause, and the holds a command such as publish takes while it runs (#58). */
const PAUSE_FILE = 'paused.json';

/**
 * The local runner's pause, or null when it is not paused: a person's pause (until resumed) and the holds of commands
 * still alive. A hold whose process is gone counts for nothing, so a publish that died never leaves the runner idle (#58).
 *
 * @param {string} folder - The local runner folder.
 * @param {string | null} [home] - The PULLBOARD_HOME the runner serves; the marker is keyed to it like the state file.
 * @returns {{ person: boolean, holds: Array<{ pid: number, reason: string }> } | null}
 */
export function localRunnerPause(folder, home = null) {
  const marker = readJson(join(folder, homeFile(PAUSE_FILE, home)), null);
  if (!marker || typeof marker !== 'object') return null;
  const person = marker.person === true;
  const holds = (Array.isArray(marker.holds) ? marker.holds : []).filter(hold => processAlive(hold?.pid));
  return person || holds.length ? { person, holds } : null;
}

/** Rewrite the pause marker with `change` applied; an empty marker is removed, so an unpaused folder has no file. */
function changePause(folder, home, change) {
  const file = join(folder, homeFile(PAUSE_FILE, home));
  const marker = readJson(file, null);
  const current = { person: marker?.person === true, holds: (Array.isArray(marker?.holds) ? marker.holds : []).filter(hold => processAlive(hold?.pid)) };
  const next = change(current);
  fs.mkdir(folder, { recursive: true, mode: 0o700 });
  if (!next.person && !next.holds.length) fs.rm(file, { force: true });
  else writeJson(file, next);
  return localRunnerPause(folder, home);
}

/**
 * Pause the local runner: it claims no new job while paused and its running jobs finish. The pause is a file in the
 * runner folder, so a runner started again after `--off` or a crash is paused too. With no `pid` it is the person's
 * pause, kept until resumeLocalRunner; with a `pid` it is that process's hold, lifted by the returned release or by
 * the process ending (#58).
 *
 * @param {string} folder
 * @param {{ home?: string | null, pid?: number | null, reason?: string }} [options]
 * @returns {{ pause: ReturnType<typeof localRunnerPause>, release: () => void }}
 */
export function pauseLocalRunner(folder, { home = null, pid = null, reason = 'person' } = {}) {
  const pause = changePause(folder, home, current => pid === null ? { ...current, person: true }
    : { ...current, holds: [...current.holds.filter(hold => hold.pid !== pid), { pid, reason, at: Date.now() }] });
  let released = false;
  const release = () => {
    if (released || pid === null) return;
    released = true;
    changePause(folder, home, current => ({ ...current, holds: current.holds.filter(hold => hold.pid !== pid) }));
  };
  return { pause, release };
}

/**
 * Lift the person's pause; holds of commands still running stay until they end (#58).
 *
 * @param {string} folder
 * @param {{ home?: string | null }} [options]
 * @returns {ReturnType<typeof localRunnerPause>} What still pauses the runner, or null.
 */
export function resumeLocalRunner(folder, { home = null } = {}) {
  return changePause(folder, home, current => ({ ...current, person: false }));
}

/**
 * An admission that says no while the runner is paused, else asks `admit`. Why at admission: a paused runner keeps
 * serving and heartbeating, so its running jobs finish and report, and it claims again as soon as the pause lifts (#58).
 */
export function pausedAdmit(folder, home, admit = () => true, { onChange = () => {} } = {}) {
  let was = false;
  return state => {
    const paused = localRunnerPause(folder, home) !== null;
    if (paused !== was) { was = paused; onChange(paused); }
    return paused ? false : admit(state);
  };
}

/**
 * What runner list shows for the local runner: live with its pid, stopped when its state file remains, null when none ever ran.
 * @param {string} folder
 * @returns {{ state: 'live', pid: number } | { state: 'stopped' } | null}
 */
export function localRunnerStatus(folder, home = null) {
  const live = localRunnerState(folder, Date.now(), home);
  if (live) return { state: 'live', pid: live.pid };
  return fs.exists(join(folder, homeFile('state.json', home))) ? { state: 'stopped' } : null;
}

/** The board roots the local runner serves, those still on disk. */
export function localBoards(folder) {
  const roots = readJson(join(folder, 'boards.json'), []);
  return Array.isArray(roots) ? roots.filter(root => typeof root === 'string' && fs.exists(root)) : [];
}

/** Add a board root to the ones the local runner serves; a running local runner picks it up at its next heartbeat. */
export function addLocalBoard(folder, root) {
  const board = resolve(root), roots = localBoards(folder);
  if (roots.includes(board)) return;
  fs.mkdir(folder, { recursive: true, mode: 0o700 });
  writeJson(join(folder, 'boards.json'), [...roots, board]);
}

/**
 * Start the local runner process (`argv`, run by this Node) in the board's checkout, its output appended to the
 * folder's log; its pid, or null when it did not start. The process takes the lock itself, so a second start exits.
 *
 * @param {string} folder
 * @param {string[]} argv - The script and its arguments.
 * @param {{ cwd: string, env: NodeJS.ProcessEnv }} options
 * @returns {Promise<number | null>}
 */
export async function startLocalRunner(folder, argv, { cwd, env, home = null, spawn = spawnReachable }) {
  fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const { pid } = await spawn(process.execPath, argv, { cwd, env, log: join(folder, 'runner.log') });
  // The new process writes its state only once it has loaded and taken the lock; until then this marker says it is on its way [P7,C7].
  if (Number.isSafeInteger(pid)) writeJson(join(folder, homeFile(STARTING_FILE, home)), { pid, startedAt: Date.now() });
  return pid ?? null;
}

/**
 * The pid of a local runner started moments ago that has not written its state yet, or null: the process is alive and
 * was started under STALE_MS ago. Why: a command straight after the one that started the runner (an in-process submit
 * right after add) saw no state, started a second runner that only exited on the lock, and said it had started one [P7,C7,#10709].
 *
 * @param {string} folder
 * @param {number} [now]
 * @param {string | null} [home] - The PULLBOARD_HOME asking: only a start under it counts.
 * @returns {number | null}
 */
export function localRunnerStarting(folder, now = Date.now(), home = null) {
  const starting = readJson(join(folder, homeFile(STARTING_FILE, home)), null);
  if (!starting || !processAlive(starting.pid) || !(now - Number(starting.startedAt) < STALE_MS)) return null;
  return starting.pid;
}

/** The job kind a short slot takes: a test job, which runs the files a run names. */
const SHORT_KIND = 'test';

/**
 * How many ordinary jobs the local runner runs per board: PULLBOARD_RUNNER_JOBS when set, else one.
 * Why one by default: on a laptop that is also the coordinator, concurrent jobs belong on runners (#5805); a host
 * with cores to spare sets the variable and serves each board that many at once [P7,#39].
 *
 * @param {number | string | undefined | null} [setting]
 * @returns {number}
 */
export function localJobs(setting) {
  return setting === undefined || setting === null || setting === '' ? 1 : serveSlots(setting);
}

/**
 * The admission for one board's serve with short slots: past its ordinary jobs, the serve claims only test jobs, which
 * take the short slots, so a named-file run never waits behind a long gate [P7,#39]. Everything else goes through `admit`.
 *
 * @param {number} jobs - The board's ordinary slots.
 * @param {(state: { running: number, held: string[], own: string[] }) => boolean | { except?: string[], kinds?: string[] }} [admit]
 * @returns {(state: { running: number, held: string[], own: string[] }) => boolean | { except?: string[], kinds?: string[] }}
 */
export function shortSlotAdmit(jobs, admit = () => true) {
  return state => {
    const admitted = admit(state);
    if (!admitted) return admitted;
    const ordinary = (state.own ?? []).filter(kind => kind !== SHORT_KIND).length;
    if (ordinary < jobs) return admitted;
    return { ...(admitted === true ? {} : admitted), kinds: [SHORT_KIND] };
  };
}

/**
 * Another live local runner's state in this state file, or null: a state written by a runner other than the one with
 * `token` whose pid is alive. Why: two runners on one folder each pull the board, and in GitHub #66 a second runner
 * started beside a stalled one and no gate was pulled for an hour; the one that finds the other's state exits [P7,C7].
 */
function otherRunner(stateFile, token) {
  const state = readJson(stateFile, null);
  return state && state.token !== token && processAlive(state.pid) ? state : null;
}

/** Take the folder's lock, or answer false while a live local runner holds it; a dead holder's lock is taken over. */
function takeLock(folder, home) {
  const lock = join(folder, homeFile('lock', home));
  for (let attempt = 0; attempt < 2; attempt++) {
    try { fs.mkdir(lock); return true; } catch (error) { if (error?.code !== 'EEXIST') throw error; }
    if (localRunnerState(folder, Date.now(), home)) return false;
    fs.rm(lock, { recursive: true, force: true });
  }
  return false;
}

/**
 * Serve one board until the signal stops it: runner serve against its loopback URL. A refusal is logged and tried
 * again later, so the local runner never stops serving a board on one error.
 */
async function serveBoard({ root, id }, { origin, key, runner, folder, capabilities, handlers, admit, ledger, git, signal, say, wakeOnOffer, wakeMark, wakeIdle, jobs, shortSlots, serve }) {
  const cache = join(folder, 'cache', createHash('sha256').update(root).digest('hex').slice(0, 16));
  // With runners.localWake on, an offering command's touch of the wake file ends this board's idle wait at once [#10409].
  const wake = wakeOnOffer ? (await import('./wake.js')).watchWake(folder, { mark: wakeMark, idle: wakeIdle }) : null;
  for (let wait = RETRY.firstMs; !signal.aborted; wait = Math.min(wait * 2, RETRY.maxMs)) {
    try {
      say(`serving ${root} as board ${id}`);
      // One job at a time on the board host unless PULLBOARD_RUNNER_JOBS says more (#5805, #39); short slots take only test jobs.
      await serve({ board: `${origin}/api/v1/boards/${id}`, key, runner, capabilities, cache, handlers, admit: shortSlots > 0 ? shortSlotAdmit(jobs, admit) : admit, ledger, git, jobs: jobs + shortSlots, signal, wake, say: line => say(`${basename(root)}: ${line}`) });
      wait = RETRY.firstMs;
    } catch (error) {
      if (signal.aborted) break;
      say(`${root}: ${error?.code ?? 'ERROR'} ${error?.message ?? error}; trying again in ${wait} ms`);
    }
    await pause(wait, null, { signal }).catch(() => { /* stopped */ });
  }
  wake?.close();
}

/**
 * Run the machine's local runner until the signal aborts: take the lock, open the board API on loopback, heartbeat,
 * and serve every board `open` lists, picking up boards added while it runs. On stop each running job is handed back
 * (serveRunner releases it), then the API closes and the state and lock are removed.
 *
 * @param {object} options
 * @param {string} options.folder - The local runner folder.
 * @param {() => Promise<{ origin: string, key: string, boards: () => Array<{ root: string, id: string }>, close: () => Promise<void> }>} options.open - Starts
 *   the board API on loopback; boards lists the boards it serves with their ids.
 * @param {string[]} options.capabilities - What this runner offers, BOARD_HOST among them.
 * @param {Parameters<typeof serveRunner>[0]['handlers']} [options.handlers]
 * @param {boolean} [options.wakeOnOffer] - runners.localWake: an idle board wait ends when an offering command touches the folder's wake file (wakeLocalRunner); default off.
 * @param {() => void} [options.wakeIdle] - Called each time the wake watcher's nap begins to wait (watchWake's idle); absent, nothing is recorded.
 * @param {(step: 'touch' | 'wake' | 'timeout') => void} [options.wakeMark] - Sees each step of the wake watcher (watchWake's mark); absent, nothing is recorded.
 * @param {Parameters<typeof serveRunner>[0]['admit']} [options.admit] - Asked before each claim, with the kinds the runner holds across its boards; the local runner takes a job only while it says yes, skipping the kinds it excepts.
 * @param {Parameters<typeof serveRunner>[0]['git']} [options.git] - The Git launches the app hands every serve.
 * @param {string | null} [options.home] - The PULLBOARD_HOME the runner serves: its lock, state and starting marker are keyed to it, so a runner of another home is never this home's live runner.
 * @param {number | string} [options.jobs] - Ordinary jobs per board; default PULLBOARD_RUNNER_JOBS, else one (localJobs).
 * @param {number} [options.shortSlots] - gate.shortSlots: extra slots per board that take only test jobs; default 0.
 * @param {typeof serveRunner} [options.serve] - Serves one board; default serveRunner.
 * @param {AbortSignal} options.signal
 * @param {(line: string) => void} [options.say]
 * @param {{ heartbeatMs?: number }} [options.timing]
 * @returns {Promise<{ served: true, pid: number } | { served: false, pid: number | null, code: string, next: string }>} served false, with a refusal code and a next line, when a local runner of the same home (pid) already runs, or starts beside this one and this one gives way.
 */
export async function serveLocalRunner({ folder, open, capabilities, handlers = {}, admit, git, signal, say = () => {}, timing = {}, wakeOnOffer = false, wakeMark, wakeIdle, home = null,
  jobs: jobsSetting = environmentAdapter().get('PULLBOARD_RUNNER_JOBS'), shortSlots = 0, serve = serveRunner }) {
  const { heartbeatMs = HEARTBEAT_MS } = timing;
  const jobs = localJobs(jobsSetting), short = Number.isSafeInteger(shortSlots) && shortSlots > 0 ? shortSlots : 0;
  fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const refusal = pid => ({ served: false, pid, code: 'LOCAL_RUNNER_RUNNING', next: 'a local runner of this home already runs; pullboard runner list shows it' });
  if (!takeLock(folder, home)) return refusal(localRunnerState(folder, Date.now(), home)?.pid ?? null);
  const runner = `local-${hostname().replace(/[^A-Za-z0-9._-]/gu, '-').slice(0, 40) || 'host'}-${process.pid}`;
  // The token tells this runner's state from another's, even one in the same process.
  const state = { pid: process.pid, runner, url: null, token: randomUUID() };
  const stateFile = join(folder, homeFile('state.json', home));
  // A second runner that got the lock anyway (its holder's lock was removed) exits at once, leaving the live one's state
  // and lock in place; two that start together each write their state, and the one that finds the other's at its next
  // heartbeat stops, so only one pulls (#66) [P7,C7].
  const already = otherRunner(stateFile, state.token);
  if (already) return refusal(already.pid);
  const yielded = new AbortController(), stop = AbortSignal.any([signal, yielded.signal]);
  let other = null;
  const beat = () => {
    other = otherRunner(stateFile, state.token);
    if (other) yielded.abort(); else writeJson(stateFile, { ...state, heartbeatAt: Date.now() });
  };
  beat();
  const heartbeat = setInterval(beat, heartbeatMs);
  // One ledger of held job kinds for every board this runner serves: a check baseline held for one board keeps the others from claiming a second [C7,#10794].
  const ledger = heldKinds();
  const loops = new Map();
  let api = null;
  try {
    api = await open();
    state.url = `${api.origin}/api/v1/boards`;
    beat();
    say(`local runner ${runner} pulling from ${state.url}, ${jobs} job(s) per board${short ? ` and ${short} short slot(s)` : ''}`);
    while (!stop.aborted) {
      for (const board of api.boards()) {
        if (!loops.has(board.root)) loops.set(board.root, serveBoard(board, { origin: api.origin, key: api.key, runner, folder, capabilities, handlers, admit, ledger, git, signal: stop, say, wakeOnOffer, wakeMark, wakeIdle, jobs, shortSlots: short, serve }));
      }
      await pause(heartbeatMs, null, { signal: stop }).catch(() => { /* stopped */ });
    }
    say(other ? `stopping: local runner ${other.runner} (pid ${other.pid}) also serves this folder; handing back any running job` : 'stopping: handing back any running job');
    await Promise.allSettled(loops.values());
    return other ? refusal(other.pid) : { served: true, pid: process.pid };
  } finally {
    clearInterval(heartbeat);
    await api?.close().catch(() => { /* already closed */ });
    // The state and lock now belong to the other runner when this one gave way to it.
    if (!other) {
      fs.rm(stateFile, { force: true });
      fs.rm(join(folder, homeFile('lock', home)), { recursive: true, force: true });
    }
    say('stopped');
  }
}
