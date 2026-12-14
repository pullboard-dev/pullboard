import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {
  basename,
  dirname,
  join,
} from 'node:path';
import {
  cleanGitEnvironment,
  tryGit,
} from "./main.js";
import { addWorktree } from "./worktree.js";

/** A review folder is named for a full commit id (SHA-1 or SHA-256). */
const COMMIT_NAME = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/**
 * The folder that holds the in-use marks for a review-folder parent: a sibling, so the parent lists only folders [C7,#48].
 *
 * @param {string} parent
 * @returns {string}
 */
function marksFolder(parent) {
  return join(dirname(parent), `${basename(parent)}.in-use`);
}

/**
 * Mark a review folder as used by this process, so a sweep never removes it while the process lives [C7,#48].
 *
 * Why a process mark: a verify runs its checks in the folder for as long as it lives, and the mark
 * goes stale on its own when the process exits, so a crashed check never pins a folder forever.
 *
 * @param {string} parent
 * @param {string} commit
 * @param {number} [pid]
 */
export function holdReviewFolder(parent, commit, pid = process.pid) {
  const marks = marksFolder(parent);
  mkdirSync(marks, { recursive: true });
  writeFileSync(join(marks, `${commit}.${pid}`), `${new Date().toISOString()}\n`);
}

/**
 * Drop this process's mark on a review folder, once its check is over [C7,#48].
 *
 * @param {string} parent
 * @param {string} commit
 * @param {number} [pid]
 */
export function releaseReviewFolder(parent, commit, pid = process.pid) {
  rmSync(join(marksFolder(parent), `${commit}.${pid}`), { force: true });
}

/** Whether a process still runs (EPERM means it runs as someone else). */
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

/**
 * Whether a live process holds a review folder; stale marks of exited processes are removed on the way [C7,#48].
 *
 * @param {string} parent
 * @param {string} commit
 * @param {{ isAlive?: (pid: number) => boolean }} [options]
 * @returns {boolean}
 */
export function reviewFolderHeld(parent, commit, { isAlive = alive } = {}) {
  const marks = marksFolder(parent);
  let names = [];
  try { names = readdirSync(marks); } catch { return false; }
  let held = false;
  for (const name of names) {
    if (!name.startsWith(`${commit}.`)) continue;
    const pid = Number(name.slice(commit.length + 1));
    if (Number.isInteger(pid) && pid > 0 && isAlive(pid)) held = true;
    else rmSync(join(marks, name), { force: true });
  }
  return held;
}

/**
 * The detached review worktree for one commit, created once and reused after [C7,#3091].
 *
 * The commit must already be in the reviewer clone: this helper never runs `git fetch`
 * (fetching belongs to the runner checkout alone). Why: a reviewer reads the exact commit under
 * review, so the folder is keyed by the full commit id and a second call returns the same folder.
 * The calling process holds the folder (holdReviewFolder) before it is made, so a sweep running
 * at the same moment keeps it [C7,#48].
 *
 * @param {string} clone - The reviewer clone, a checkout of the repository.
 * @param {string} commit - The full commit id, already present in the clone.
 * @param {string} parent - The folder that holds review folders; each is named for its commit.
 * @returns {{ folder: string, created: boolean }}
 */
export function reviewFolder(clone, commit, parent) {
  const env = cleanGitEnvironment();
  const folder = join(parent, commit);
  holdReviewFolder(parent, commit);
  if (existsSync(folder)) {
    const head = tryGit(folder, ['rev-parse', 'HEAD'], { env });
    if (head.status === 0 && head.stdout.trim() === commit) return { folder, created: false };
  }
  addWorktree(clone, ['--detach', folder, commit], { env });
  return { folder, created: true };
}

/**
 * The review folders under a parent, one per commit, oldest name order [C7,#48].
 *
 * @param {string} parent
 * @returns {{ commit: string, folder: string }[]}
 */
export function reviewFolders(parent) {
  let names = [];
  try { names = readdirSync(parent); } catch { return []; }
  return names.filter(name => COMMIT_NAME.test(name)).sort().map(commit => ({ commit, folder: join(parent, commit) }));
}

/** The real path of a folder, or the path itself when it cannot be resolved. */
function real(path) {
  try { return realpathSync(path); } catch { return path; }
}

/** The worktree paths git has registered for this clone, as real paths. */
function registeredWorktrees(clone, env) {
  const listed = tryGit(clone, ['worktree', 'list', '--porcelain'], { env });
  if (listed.status !== 0) return null;
  return new Set(listed.stdout.split('\n').filter(line => line.startsWith('worktree ')).map(line => real(line.slice('worktree '.length))));
}

/**
 * Remove the review folders no one needs: `git worktree remove`, then `git worktree prune` [C7,#48].
 *
 * A folder stays when `needed(commit)` says so (an open item's current submission, or a review reservation),
 * when a live process holds it (a running check), or when git refuses to remove it (a locked worktree).
 * A folder git no longer knows is a leftover directory and is deleted outright. Each decision is returned
 * with its reason, so a caller can print what was freed and what was kept.
 *
 * @param {string} clone - Any checkout of the repository.
 * @param {string} parent - The folder that holds review folders.
 * @param {{ needed: (commit: string) => string|null, dryRun?: boolean, isAlive?: (pid: number) => boolean }} options -
 *   `needed` answers why a commit's folder is still needed, or null when nothing needs it.
 * @returns {{ removed: { commit: string, folder: string, reason: string }[], kept: { commit: string, folder: string, reason: string }[] }}
 */
export function sweepReviewFolders(clone, parent, { needed, dryRun = false, isAlive = alive }) {
  const env = cleanGitEnvironment();
  const removed = [];
  const kept = [];
  const folders = reviewFolders(parent);
  if (!folders.length) return { removed, kept };
  const registered = registeredWorktrees(clone, env);
  for (const { commit, folder } of folders) {
    const why = needed(commit);
    if (why) { kept.push({ commit, folder, reason: why }); continue; }
    if (reviewFolderHeld(parent, commit, { isAlive })) { kept.push({ commit, folder, reason: 'a running check uses it' }); continue; }
    if (dryRun) { removed.push({ commit, folder, reason: 'no open item, reservation or running check needs it' }); continue; }
    if (registered?.has(real(folder))) {
      const gone = tryGit(clone, ['worktree', 'remove', '--force', folder], { env });
      if (gone.status !== 0) { kept.push({ commit, folder, reason: `git worktree remove refused: ${gone.stderr.split('\n')[0]}` }); continue; }
    } else if (registered) {
      rmSync(folder, { recursive: true, force: true });
    } else {
      kept.push({ commit, folder, reason: 'git worktree list failed' });
      continue;
    }
    removed.push({ commit, folder, reason: 'no open item, reservation or running check needs it' });
  }
  if (removed.length && !dryRun) tryGit(clone, ['worktree', 'prune'], { env });
  return { removed, kept };
}
