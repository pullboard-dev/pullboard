/** The screen starter a gate receipt calls when it records a sprint item's submission; `pullboard serve` hands it in beside the landing starter [V2,M1,#12174]. */

import { itemPace } from '../../../../store/index.js';
import { trunkTip } from './sprint-land.js';

const SHA = /^[0-9a-f]{40}$/u;

/** The screen starter this process's board API calls; null until a host provides one. */
let screenStarter = null;

/**
 * Provide the function that starts the screen job for a submitted sprint item: start({ root, item, commit, digest, trunk }).
 * `pullboard serve` hands in a start that runs runScreenJob from the drive cell, which stores the receipt and ends the job at done.
 * Why a provider: the screen merges the item onto the trunk and runs the static and trusted checks with the CLI's tools,
 * so `pullboard serve` hands it in beside the landing starter and the board API keeps no import of the CLI [V2,M1].
 * @param {((request: { root: string, item: number, commit: string, digest: string | null, trunk: string }) => unknown) | null} start
 */
export function provideScreenStart(start) {
  screenStarter = typeof start === 'function' ? start : null;
}

/** How many screens one start runs at most while the trunk keeps moving under them; the last green one still starts the lander, whose own check reads the tip. */
const SCREENS_PER_START = 3;

/**
 * Start the screen for an item a green gate receipt just recorded as submitted, when its frozen pace is sprint, once the
 * receipt's writes are done, with its commit and frozen digest, on the current trunk tip (the trunk the gate ran on when the tip
 * cannot be read). Why: sprint lands submitted work after a green screen, and nothing started one, so a sprint item waited for a
 * verdict like a steady one. A green screen counts only on the tip it merged onto, so a screen that answers green after the trunk
 * moved is run again on the new tip, and only a green screen on the tip as it stands starts onGreen [V2,V16,#42].
 * The pace is read from the row the receipt apply already loaded, so a steady or strict item, or a board with no starter, makes no added board call.
 * A failed start is logged, never thrown into the receipt apply.
 * @param {{ gitRoot?: string }} board
 * @param {{ item_id: number, item_status: string, item_commit?: string, item_frozen_digest?: string, item_frozen?: string } | null | undefined} item
 * @param {string} trunk
 * @param {(() => void) | null} [onGreen]
 * @returns {boolean} whether a start was scheduled
 */
export function startReceiptScreen(board, item, trunk, onGreen = null) {
  const start = screenStarter;
  if (!start || item?.item_status !== 'submitted' || itemPace(item) !== 'sprint') return false;
  if (!board.gitRoot || !item.item_commit) return false;
  const request = { root: board.gitRoot, item: item.item_id, commit: item.item_commit, digest: item.item_frozen_digest ?? null };
  const tip = () => { const on = trunkTip(board.gitRoot); return SHA.test(on ?? '') ? on : null; };
  /** Screen on `on`; a green answer on a tip that has since moved screens again on the new one, at most `left` more times. */
  const screen = (on, left) => Promise.resolve().then(() => start({ ...request, trunk: on })).then(screened => {
    // A red or pending screen starts nothing [#12176].
    if (screened?.result?.green !== true) return;
    const now = tip();
    if (now && now !== on && left > 1) return screen(now, left - 1);
    onGreen?.();
  });
  setImmediate(() => {
    let on = trunk;
    try { on = tip() ?? trunk; } catch { on = trunk; }
    screen(on, SCREENS_PER_START).catch(error => {
      process.stderr.write(`${new Date().toISOString()} screen for #${item.item_id} not started after its gate receipt: ${error?.code ?? error?.name ?? 'Error'}: ${error?.message ?? error}\n`);
    });
  });
  return true;
}

/**
 * Screen again, on the new trunk tip, every submitted sprint item a landing that moved the trunk left unlanded.
 * Why: a sprint item's green screen covers only the tip it merged onto; once another item lands, that screen no longer matches
 * the tip, and nothing else screens the waiting item again, so it waited for review like a steady one [V2,V16,#42].
 * With no screen starter it reads nothing.
 * @param {{ db: import('node:sqlite').DatabaseSync, gitRoot?: string }} board
 * @param {string} trunk - The tip the landing moved the trunk to.
 * @param {number[]} landed - The items this landing marked merged.
 * @param {(id: number) => void} onGreen - Starts the lander for an item whose screen on the tip answered green.
 * @returns {number[]} the items a screen was scheduled for
 */
export function rescreenAfterTrunkMoved(board, trunk, landed, onGreen) {
  if (!screenStarter || !board.gitRoot) return [];
  const waiting = board.db.prepare("SELECT * FROM item WHERE item_status = 'submitted' AND item_merged_commit IS NULL AND item_commit IS NOT NULL AND item_frozen LIKE '%\"pace\":\"sprint\"%' ORDER BY item_id").all()
    .filter(item => !landed.includes(item.item_id) && itemPace(item) === 'sprint');
  return waiting.filter(item => startReceiptScreen(board, item, trunk, () => onGreen(item.item_id))).map(item => item.item_id);
}
