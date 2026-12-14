import { viewApiPorts } from '../../../../view/index.js';
/** The pullboard watch command, in its own module so an item adding another command never edits these lines. */
import { nativeBoardOpeners } from '../context.js';
import { runningView } from '../../../../view/index.js';
import { refusalDocument } from '../../logic/step/words.js';
import {
  watchCommand,
} from '../../../../../packages/shouts/index.js';
import {
  VERSION,
  watchQuietReadsEnabled,
} from '../../../../../packages/config/index.js';
import {
  context,
  main,
  primaryCheckoutRoot,
} from '../entry.js';

/** Run `pullboard watch` and return its exit code. */
export async function run(io, { first, second, rest, values }) {
  return await watchCommand({ viewPorts: viewApiPorts, boardOpeners: nativeBoardOpeners(io), io, values, words: [first, second, ...rest], ctx: context(io), primaryCheckoutRoot, runCommand: io.runCommand,
    // Only a view of this version is a stream source; a view another version left running is passed over for the board itself.
    runningView: (port, scope) => runningView(port, scope, VERSION), refusalDocument, quietReads: watchQuietReadsEnabled() });
}
