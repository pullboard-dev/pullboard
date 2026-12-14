import { checkAtCommit } from '../../../../runner/index.js';
/** The pullboard publish command, in its own module so an item adding another command never edits these lines. */
import { publishTrunk } from '../../../../../packages/github/index.js';
import { COORDINATOR } from '../../../../../packages/config/index.js';
import { mainPolicy } from '../../../../../packages/sandbox/index.js';
import { Refused } from '../../../../../packages/kernel/index.js';
import {
  observer as flakeObserver,
} from '../../../../../packages/flakes/index.js';
import { localRunnerState } from '../../../../../packages/drive/index.js';
import { pauseLocalRunner } from '../../../../../packages/drive/index.js';
import { localRunnerFolder } from '../runner/local.js';
import { localRunnerHome } from '../runner/local.js';
import {
  actOn,
  ordered,
  resourceAgent,
  withBoard,
} from '../entry.js';

/** Run `pullboard publish` and return its exit code. */
export async function run(io, { first, second, rest }) {
  return actOn(io, async (ctx, board, me) => {
    if (me.id !== COORDINATOR || !ctx.info.isMain) throw new Refused('COORDINATOR_ONLY', 'only the coordinator publishes the trunk; ask your coordinator to run pullboard publish');
    if (first || second || rest.length) throw new Refused('USAGE', 'pullboard publish');
    const config = mainPolicy(ctx.info.root).config;
    const observe = flakeObserver(ctx, { kind: 'land', board, config }, { ordered, withBoard, resourceAgent, checkAtCommit });
    const hold = holdLocalRunner(io);
    // A red proof's diagnosis may need the local runner, so the hold ends as soon as the proof has its verdict.
    const onFailure = Object.assign(async (...args) => { hold.release(); return observe(...args); }, observe);
    try {
      const result = await publishTrunk({ root: ctx.info.root, board, config, say: io.say, onWait: io.gateWaitReporter(io), onFailure,
        write: (operation, args) => ordered(ctx, board, operation, args) });
      io.result?.(result);
      return result.published || result.waiting ? 0 : 1;
    } finally { hold.release(); }
  });
}

/**
 * Keep this machine's local runner from claiming new jobs while publish runs its main proof, so a gate it would take
 * cannot load the host and time the proof out; its running job finishes. The hold names this process, so it ends with
 * publish even if publish dies (#58).
 *
 * @param {any} io
 * @returns {{ release: () => void }}
 */
export function holdLocalRunner(io, { folder = localRunnerFolder(), home = localRunnerHome(), pid = process.pid } = {}) {
  const { release } = pauseLocalRunner(folder, { home, pid, reason: 'pullboard publish' });
  if (localRunnerState(folder, Date.now(), home)) io.say('publish: the local runner takes no new job until the main proof ends; its running job finishes');
  return { release };
}
