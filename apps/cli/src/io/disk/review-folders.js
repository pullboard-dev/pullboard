/** @pullboard-module-loads packages/git/src/io/review-folder.js */
/** Remove review folders once their item landed or was withdrawn or their submission was superseded, and measure them [C7,#48]. */
import { createRequire } from 'node:module';
import { join } from 'node:path';

const requireModule = createRequire(import.meta.url);
const folders = () => requireModule('../../../../../packages/git/src/io/review-folder.js');

/** The folder under the git common dir that holds every review folder. */
export function reviewFoldersParent(commonDir) {
  return join(commonDir, 'pullboard-review-folders');
}

/** An item has landed (merged commit) or was withdrawn. */
function closed(item) {
  return Boolean(item.item_merged_commit) || item.item_status === 'withdrawn' || Boolean(item.item_withdrawn_reason);
}

/** Whether an item's recorded commit names this full commit (a recorded short id counts too). */
function names(item, commit) {
  const recorded = String(item.item_commit ?? '');
  return recorded.length >= 7 && commit.startsWith(recorded);
}

/**
 * Why a review folder at this commit is still needed, or null when nothing needs it [C7,#48].
 *
 * A reservation on an item at that commit keeps it, as does an item that is neither landed nor withdrawn
 * whose current submission is that commit. A landed or withdrawn item's folder, and a folder whose commit
 * no item submits any more (a superseded submission), is needed by no one.
 *
 * @param {string} commit
 * @param {Array<Record<string, any>>} items - Board item rows.
 * @param {string} now - ISO time.
 * @returns {string|null}
 */
export function reviewFolderNeed(commit, items, now) {
  const at = items.filter(item => names(item, commit));
  const reserved = at.find(item => item.item_review_by && (item.item_review_until ?? '') > now);
  if (reserved) return `#${reserved.item_id} is reserved for review until ${reserved.item_review_until}`;
  const open = at.find(item => !closed(item));
  if (open) return `#${open.item_id} is open at this commit`;
  return null;
}

/**
 * The board item rows a sweep reads: every item with a recorded commit.
 *
 * @param {any} board
 * @returns {Array<Record<string, any>>}
 */
export function reviewFolderItems(board) {
  return board.db.prepare("SELECT * FROM item WHERE item_commit IS NOT NULL AND item_commit <> ''").all();
}

/**
 * Sweep the review folders of a repository against board item rows [C7,#48].
 *
 * @param {{ clone: string, commonDir: string, items: Array<Record<string, any>>, now: string, dryRun?: boolean }} facts
 * @returns {ReturnType<typeof import('../../../../../packages/git/src/io/review-folder.js').sweepReviewFolders>}
 */
export function sweepBoardReviewFolders({ clone, commonDir, items, now, dryRun = false }) {
  return folders().sweepReviewFolders(clone, reviewFoldersParent(commonDir), { needed: commit => reviewFolderNeed(commit, items, now), dryRun });
}

/**
 * Sweep, never failing the command it rides on: a sweep that cannot run leaves the folders for the next one.
 *
 * @param {Parameters<typeof sweepBoardReviewFolders>[0]} facts
 * @returns {ReturnType<typeof sweepBoardReviewFolders>|null}
 */
export function trySweepReviewFolders(facts) {
  try { return sweepBoardReviewFolders(facts); } catch { return null; }
}

/**
 * Sweep against the board items `read` returns, never failing the command it rides on: the board read runs inside the
 * same try as the sweep, so a busy or older board leaves the folders for the next sweep and raises nothing [C7,#48].
 *
 * @param {{ info: { root: string, commonDir: string }, clock: { now: () => Date } }} ctx
 * @param {(ctx: any, work: (board: any) => Array<Record<string, any>>) => Array<Record<string, any>>} read - The command's board read.
 * @returns {ReturnType<typeof sweepBoardReviewFolders>|null}
 */
export function sweepAfterCheck(ctx, read) {
  try { return sweepBoardReviewFolders({ clone: ctx.info.root, commonDir: ctx.info.commonDir, items: read(ctx, reviewFolderItems), now: ctx.clock.now().toISOString() }); } catch { return null; }
}

/** Drop this process's hold on a review folder once its check is over. */
export function releaseReviewFolder(commonDir, commit) {
  try { folders().releaseReviewFolder(reviewFoldersParent(commonDir), commit); } catch { /* the mark goes stale when this process exits */ }
}

/** Lines describing a review-folder sweep. */
export function reviewSweepLines(result, dryRun) {
  return [
    ...result.removed.map(row => `${dryRun ? 'would remove' : 'removed'} review folder ${row.commit.slice(0, 12)}: ${row.reason}`),
    ...result.kept.map(row => `kept review folder ${row.commit.slice(0, 12)}: ${row.reason}`),
  ];
}

/** Make (or reuse) the review folder for a commit under a parent folder. */
export function makeReviewFolder(clone, commit, parent) {
  return folders().reviewFolder(clone, commit, parent);
}

/** Mark a review folder held by this process under a parent folder. */
export function holdFolder(parent, commit) {
  return folders().holdReviewFolder(parent, commit);
}

/** Drop this process's mark on a review folder under a parent folder. */
export function dropFolder(parent, commit) {
  return folders().releaseReviewFolder(parent, commit);
}
