/** SQLite fixture boards default to memory; disk is an explicit boundary contract [C7]. */
// The board composition root by its module, not the library front door: that door also exports the CLI's main (#3852).
import { openBoard } from '../../../lib/index.js';
import { nativeBoardPorts } from '../../../lib/index.js';
import { openBoardForRead } from '../../../lib/index.js';
import { recordFlakeObservation } from '../../../lib/index.js';
import { draftSpecRow } from '../../../lib/index.js';
import { moveArgs } from '../../../../packages/person/index.js';

/** The fixture board lives in packages/board/tests/fixtures; the app keeps it reachable by its old path, through the lib app's door [C7]. */
export { fixtureBoard, fixtureOpenBoard, openKitBoard, openFixtureComposition, withFixtureBoard } from '../../../lib/tests/fixtures/board.js';
export { openBoard };
export { board as store } from '../../../lib/index.js';
export { temporaryDirectory } from '../../../../packages/store/tests/fixtures/tmp.js';

/** Bind the actual native openers at API fixture roots, never inside API projection code. */
export const apiBoardOpeners = Object.freeze({ recordFlakeObservation, draftSpecRow, moveArgs, openBoard, openBoardForRead, nativeBoardPorts });
