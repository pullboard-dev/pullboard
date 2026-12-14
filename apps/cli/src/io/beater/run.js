/**
 * The detached board beater's entry: `node run.js <json>` beats every seat registered on its board until none is left
 * [B3,C7,#51]. startClaimBeater (../beater.js) launches it at a claim when the board has no live beater.
 */
import { runBoardBeater } from '../beater.js';

await runBoardBeater(JSON.parse(process.argv[2]));
