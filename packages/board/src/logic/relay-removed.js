/**
 * The engine ports the relay and its passkey signing used to fill, now local-only [H16,E22].
 * Why: the relay, its person requests and passkey-signed person moves were removed in 0.9.6. Boards keep these ports so
 * an old event log still opens, exports, restores and replays: no person request arrives any more, signing reads as
 * off, and a move that names a relay request or turns signing on or off is refused with the step that replaces it.
 */
import { Refused } from '../../../kernel/index.js';
import { AUTHORITY } from '../../../store/index.js';
import { AUTHORITY_TRIGGERS } from '../../../store/index.js';
import { SIGNED_EVENT_LOG_VERSION } from '../../../store/index.js';
import { exportedMeta as storeExportedMeta } from '../../../store/index.js';
import { readBoardMeta } from '../../../store/index.js';
import { writeBoardMeta } from '../../../store/index.js';
import { PEOPLE_ENGINE } from '../../../state/light.js';

/** The one line every relay-only path refuses with. */
export function relayRemoved(what) {
  return new Refused('RELAY_REMOVED', `${what} needed the relay, which was removed in Pullboard 0.9.6`,
    'person moves come from your own terminal or pullboard view; boards are local-first');
}

/** Signing is never on: person moves come only through the person channel (terminal or view). */
export function personSigning() { return { signed: false }; }

/** Signing has no proposals to show any more. */
export function personProposals() { return []; }

/** Nothing proposes a move for a passkey device any more. */
export function proposePersonMove() { throw relayRemoved('confirming a person move on a passkey'); }

/** Signed person moves cannot be turned on or off without the relay's passkey stamp. */
export function setPersonSigning() { throw relayRemoved('signing person moves with a passkey'); }

/** No move needs a passkey stamp. */
export function signedMoveProblem() { return null; }

/** No passkey stamp is valid without the relay that vouched for it. */
export function validPresence() { return false; }

/** The export filter stays the store's own. */
export function exportedMeta(rows) { return storeExportedMeta(rows); }

/**
 * Restore an export or checkpoint without losing what this board file alone knows: a relay key it once pinned stays
 * pinned behind its triggers, and the event-log format is raised again when the log holds signing records.
 *
 * @param {any} db - the board's database, inside the restore transaction
 * @param {any} document - the export or checkpoint being restored, whose own pin row is dropped
 * @returns {() => void} the step to run once the rows are in, before the restore commits
 */
export function guardRestore(db, document) {
  const pinned = readBoardMeta(db, AUTHORITY);
  if (Array.isArray(document?.tables?.board_meta)) document.tables.board_meta = document.tables.board_meta.filter((row) => row.meta_key !== AUTHORITY);
  for (const { name } of AUTHORITY_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
  return () => {
    if (pinned !== undefined) {
      writeBoardMeta(db, AUTHORITY, pinned);
      for (const { sql } of AUTHORITY_TRIGGERS) db.exec(sql);
    }
    if (db.prepare("SELECT 1 FROM event WHERE event_kind = 'person_signing' LIMIT 1").get()) writeBoardMeta(db, 'event_log_version', String(SIGNED_EVENT_LOG_VERSION));
  };
}

/** A move that carries out a relay person request is refused; every other move passes. */
export function requestMoveProblem(board, move) {
  return move?.personRequest ? relayRemoved('carrying out a request from a paired phone or browser') : null;
}

/** Nothing records request receipts any more. */
export function recordRequestMove() {}

/** The signed-in person a sender names, for logs ordered before the relay was removed [E3]. */
export function relayPerson(sender) {
  return typeof sender?.login === 'string' && sender.engine >= PEOPLE_ENGINE ? sender.login : null;
}

/** No move carries out a phone request any more. */
export function requestPerson() { return null; }

/** Command phases were a relay diagnostic; an export records none. */
export function beginCommandPhase() { return () => {}; }
