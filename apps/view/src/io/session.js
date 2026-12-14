/** Private runtime records that let an unattended CLI hand off its live view link. */
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { Refused } from '../../../../packages/kernel/index.js';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {
  basename,
  dirname,
  join,
} from 'node:path';
import {
  LOOPBACK,
  lastPort,
} from './serve.js';
import { registryFile } from '../../../../packages/seats/index.js';
import { fetchLocal } from '../../../../packages/sync/index.js';

/** The per-port record keeps the secret out of CLI output and mode 0600 on disk. */
function sessionFile(port) {
  return join(dirname(registryFile()), `view-${port}.json`);
}

/** Read a valid persisted session record, or return null when none is usable. */
function readSession(port) {
  try {
    const record = JSON.parse(readFileSync(sessionFile(port), 'utf8'));
    if (record.port !== port || !Number.isInteger(record.pid) || record.pid < 1
      || typeof record.secret !== 'string' || typeof record.boundAt !== 'string'
      || (record.scopeCommonDir !== undefined && (typeof record.scopeCommonDir !== 'string' || !record.scopeCommonDir))
      || (record.version !== undefined && typeof record.version !== 'string')) return null;
    return record;
  } catch {
    return null;
  }
}

/** Atomically store a private session record and update the default port when auto-selected. */
export function rememberView(view, { rememberPort = false } = {}) {
  const file = sessionFile(view.port);
  const temporary = `${file}.${process.pid}.tmp`;
  const pointer = join(dirname(registryFile()), 'view.json');
  const pointerTemporary = `${pointer}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify(view)}\n`, { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
    if (rememberPort) {
      writeFileSync(pointerTemporary, `${JSON.stringify({ port: view.port })}\n`, { mode: 0o600 });
      chmodSync(pointerTemporary, 0o600);
      renameSync(pointerTemporary, pointer);
    }
  } catch (error) {
    try { rmSync(temporary, { force: true }); } catch { /* Preserve the original failure. */ }
    try { rmSync(pointerTemporary, { force: true }); } catch { /* Preserve the original failure. */ }
    try { rmSync(file, { force: true }); } catch { /* Preserve the original failure. */ }
    throw error;
  }
}

/** Remove the record only when it still belongs to this process and port. */
export function forgetView(port) {
  try {
    if (readSession(port)?.pid === process.pid) rmSync(sessionFile(port), { force: true });
  } catch {
    // A stale record is harmless because reuse also checks the live process and HTTP response.
  }
}

/** Whether the recorded view still answers on its port with its own private key: only that view holds the key. */
async function answersWithKey(view) {
  try {
    const response = await fetchLocal(`http://${LOOPBACK}:${view.port}/api/v1/boards?k=${encodeURIComponent(view.secret)}`, {
      signal: AbortSignal.timeout(1_000),
      redirect: 'manual',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const listing = await response.json();
    return Array.isArray(listing.boards) && Array.isArray(listing.warnings);
  } catch {
    return false;
  }
}

/** Whether a process with this pid exists; EPERM means it exists under another account. */
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

/**
 * Find an authenticated listener only when its saved project scope matches this caller and the
 * Pullboard version that wrote its record is this one. A view from another version (or from 0.9.5
 * and earlier, whose records carry no version) serves that version's pages, so it is never reused.
 *
 * @param {number} [port]
 * @param {string | null} [expectedScopeCommonDir]
 * @param {string} [version] this Pullboard's version; a record must carry exactly this one
 */
export async function runningView(port = 0, expectedScopeCommonDir = null, version = undefined) {
  const candidatePort = port || lastPort();
  const view = candidatePort ? readSession(candidatePort) : null;
  if (!view || (view.scopeCommonDir ?? null) !== (expectedScopeCommonDir ?? null)) return null;
  if (typeof version !== 'string' || view.version !== version) return null;
  try {
    process.kill(view.pid, 0);
  } catch {
    return null;
  }
  if (!await answersWithKey(view)) return null;
  return { url: `http://${LOOPBACK}:${view.port}/?k=${view.secret}`, port: view.port, pid: view.pid, boundAt: view.boundAt };
}

/** Wait up to `ms` for a process to exit; true once it has. */
async function exited(pid, ms) {
  for (let waited = 0; waited < ms && alive(pid); waited += 100) await delay(100);
  return !alive(pid);
}

/**
 * Stop a view that another Pullboard version left on this port, so a fresh one can take it. The
 * process is stopped only when the system's listener table names the recorded pid as the port's
 * listener and the port answers with the record's private key: both together say the pid really is
 * that view and not a reused pid or another program.
 *
 * - `none`: no other-version view holds the port (no record, same version, or its process is gone).
 * - `stopped`: the old view was asked to stop (and ended outright if it did not within 5s) and has exited.
 * - `unconfirmed`: an old view answers there, but its pid could not be confirmed as the listener.
 * - `stuck`: the old view is still running after both, or could not be signalled.
 *
 * @param {number} port
 * @param {string} version this Pullboard's version
 * @returns {Promise<{ state: 'none' | 'stopped' | 'unconfirmed' | 'stuck', pid?: number, version?: string | null }>}
 */
export async function stopOtherVersionView(port, version) {
  const view = port ? readSession(port) : null;
  if (!view || view.version === version || !alive(view.pid)) return { state: 'none' };
  const found = { pid: view.pid, version: view.version ?? null };
  if (!await answersWithKey(view)) return { state: 'none' };
  if (readPortHolder(port).holder?.pid !== view.pid) return { state: 'unconfirmed', ...found };
  try { process.kill(view.pid, 'SIGTERM'); } catch { return { state: 'stuck', ...found }; }
  if (!await exited(view.pid, 5_000)) { // budget: a view closes its server and exits within a moment of SIGTERM.
    // An open page's event stream can hold an old view's close open, after it has already stopped listening. A pid that
    // has stayed alive since it was confirmed is still that process, since a pid is reused only after its process exits.
    try { process.kill(view.pid, 'SIGKILL'); } catch { return { state: 'stuck', ...found }; }
    if (!await exited(view.pid, 2_000)) return { state: 'stuck', ...found }; // budget: the system ends a killed process at once.
  }
  try { if (readSession(port)?.pid === view.pid) rmSync(sessionFile(port), { force: true }); } catch { /* A leftover record of a dead pid is never reused. */ }
  return { state: 'stopped', ...found };
}

/** The one line naming an other-version view that could not be stopped here, how to stop it, and the command to run after. */
export function otherVersionViewLine(port, outcome, next) {
  const stop = process.platform === 'win32' ? `taskkill /PID ${outcome.pid} /T` : `kill ${outcome.pid}`;
  const from = outcome.version ? `Pullboard ${outcome.version}` : 'an older Pullboard';
  return `A view from ${from} is still running on port ${port} (pid ${outcome.pid}) and could not be stopped safely here: stop it with ${stop}, then run ${next}`;
}

/** Resolve a thread label to its program without exposing script paths or command arguments. */
function listenerProgram(pid, listedName) {
  if (!/^(?:node-)?MainThread$/u.test(listedName)) return listedName;
  try {
    let command;
    if (process.platform === 'linux') {
      command = readFileSync(`/proc/${pid}/cmdline`).toString('utf8').split('\0', 1)[0];
    } else {
      // macOS comm is the executable path, so spaces in that path are not mistaken for arguments.
      const result = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 2_000 });
      if (result.status !== 0) return 'a program';
      command = result.stdout;
    }
    return basename(String(command).trim()).replace(/[\u0000-\u001f\u007f]/gu, '').trim() || 'a program';
  } catch { return 'a program'; }
}

/**
 * Name the process listening on a loopback port, when this machine can tell. Only the system's
 * listener table (lsof) can say who owns a port: a recorded view pid that is still alive may be a
 * reused pid, so the record only labels a listener lsof already confirmed. Without lsof, or when
 * it names no listener, this returns null and the caller gives the fix without a pid.
 * Only the pid and the executable's own name are kept, since arguments can carry secrets.
 *
 * @param {number} port
 * @returns {{ pid: number, name: string } | null}
 */
export function portHolder(port) {
  return readPortHolder(port).holder;
}

/** Inspect only a listener's public identity; nonblocking filesystem probes keep dead mounts out of port diagnosis. */
function readPortHolder(port) {
  /** Keep the failed target and OS code, never process arguments or arbitrary tool output. */
  const unavailable = reason => ({ holder: null, issue: `could not read the listener on port ${port} (lsof ${reason})` });
  const lsof = ['/usr/sbin/lsof', '/usr/bin/lsof'].find((file) => existsSync(file));
  if (!lsof) return unavailable('not installed');
  const listed = spawnSync(lsof, ['-b', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8', timeout: 2_000 });
  if (listed.error || listed.status !== 0) return unavailable(listed.error?.code ?? `exit ${listed.status}`);
  const pids = [...String(listed.stdout ?? '').matchAll(/^p(\d+)$/gmu)].map((match) => Number(match[1]));
  if (pids.length !== 1 || !Number.isInteger(pids[0]) || pids[0] < 1) return unavailable('no single listener reported');
  const pid = pids[0];
  if (readSession(port)?.pid === pid) return { holder: { pid, name: 'pullboard view' }, issue: '' };
  const listedName = /^c(.+)$/mu.exec(listed.stdout)?.[1]?.trim() || 'a program';
  return { holder: { pid, name: listenerProgram(pid, listedName) }, issue: '' };
}

/** Keep the original busy-port recovery while naming a failed listener lookup instead of inventing a process to stop. */
export function busyViewPortRefusal(port, hosted) {
  if (!hosted) return new Refused('PORT_BUSY', `port ${port} is in use: name another with --port N, or use --port 0 to take a free one`);
  const { holder, issue } = readPortHolder(port);
  const stop = holder && (process.platform === 'win32' ? `taskkill /PID ${holder.pid} /T` : `kill ${holder.pid}`);
  const identity = holder ? ` by ${holder.name} (pid ${holder.pid})` : issue ? ` (${issue})` : '';
  return new Refused('PORT_BUSY', `port ${port} is in use${identity}: stop ${holder ? `it with ${stop}` : 'the other view there'}, then run pullboard view again`);
}
