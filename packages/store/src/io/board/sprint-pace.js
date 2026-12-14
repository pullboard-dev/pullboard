/** The pace an item was admitted under, as the store reads it: the one reader of the frozen pace on the store's side of the moves cell [V2,M1]. */

import { createHash } from 'node:crypto';

/** The paces a board may set; steady is the default and today's landing. */
const PACES = Object.freeze(['sprint', 'steady', 'strict']);

/**
 * The item's frozen pace, or steady when its bar holds none (frozen before paces, or under steady) or the frozen text is damaged.
 * Why one reader: the merged writer, the verify snapshot and the reopen writer each decide by the pace, and private copies drifted (one read strict only, so a sprint item was decided as steady).
 * Why here and not the moves cell's itemPace: the moves cell imports the store, so the store cannot import it back; this reads the frozen bar the same way.
 * It reads the item row already loaded, never the board, so no pace adds a board statement.
 *
 * @param {{ item_frozen?: string | null } | null | undefined} row - The item row.
 * @returns {'sprint' | 'steady' | 'strict'}
 */
export function itemPace(row) {
  let frozen = null;
  try { frozen = row?.item_frozen ? JSON.parse(row.item_frozen) : null; } catch { frozen = null; }
  return PACES.includes(frozen?.pace) ? frozen.pace : 'steady';
}

/**
 * Whether the item has never been admitted: no claim and no outside intake, live or archived.
 * Why: the pace is admitted once, at the first claim; a bar frozen earlier (an edit or a refreeze before any claim) has not admitted one yet [V2,#38].
 *
 * @param {any} board
 * @param {number} id
 * @returns {boolean}
 */
export function neverAdmitted(board, id) {
  const kinds = "event_kind IN ('claim','outside-intake')";
  return !board.db.prepare(`SELECT 1 FROM event WHERE item_id=? AND ${kinds} UNION ALL SELECT 1 FROM event_archive WHERE item_id=? AND ${kinds} LIMIT 1`).get(id, id);
}

/**
 * The stored bar with `pace` as its frozen pace, or null when it already records exactly that pace.
 * Steady is recorded as nothing, as every freeze records it, so a steady bar keeps its text and digest.
 * Why: a first claim of an item frozen before it was claimed admits the board's pace at that claim, without freezing its bar again [V2,#38].
 *
 * @param {{ text: string, digest: string }} stored - The item's frozen bar.
 * @param {string | null | undefined} pace - The pace a fresh freeze records now: sprint, strict, or none for steady.
 * @returns {{ text: string, digest: string } | null}
 */
export function withAdmittedPace(stored, pace) {
  const admitted = pace === 'sprint' || pace === 'strict' ? pace : undefined;
  let bar = null;
  try { bar = JSON.parse(stored.text); } catch { bar = null; }
  // A bar that is not a frozen JSON bar (frozen by an early release) carries no pace and is left as it is.
  if (!bar || typeof bar !== 'object' || bar.pace === admitted) return null;
  const rest = { ...bar };
  delete rest.pace;
  const text = JSON.stringify(admitted ? { ...rest, pace: admitted } : rest);
  return { ...stored, text, digest: createHash('sha256').update(text).digest('hex') };
}
