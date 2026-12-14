import { nativeBoardOpeners } from './context.js';
import { recordedMoveRefusal } from '../../../../packages/state/index.js';
import { baselineReceiptsPending } from '../../../../packages/store/light.js';
/**
 * The work around a command: share the board through its Git remote when that is on, and deliver finished baselines.
 * The command line loads it only when one of them could act [C7].
 */
import { displayedRefusal } from './context.js';
import { Refused } from '../../../../packages/kernel/index.js';
import { gitSyncLinked } from '../../../../packages/store/index.js';
import { repoInfo } from '../../../../packages/git/index.js';
import {
  context,
  withBoard,
  withBoardRead,
} from './context.js';

/** Deliver finished baselines; the gate loads only when a sync step reaches this call [C7]. */
async function retryCheckBaselines(root, ...args) {
  // No finished result waiting means nothing to deliver, so the gate stays unloaded.
  if (!baselineReceiptsPending(repoInfo(root).commonDir)) return;
  return (await import('../../../../packages/gate/heavy.js')).retryCheckBaselines(root, ...args);
}

/** Codes a checkout with no board refuses with, which the sync around a command keeps quiet. */
const QUIET = ['NOT_A_REPO', 'NO_REPO', 'NO_CONFIG', 'CORE_BARE'];
const LOCAL_ONLY_WARNED = new WeakSet();

/**
 * Warn once per command that a Git opt-in origin never accepted runs local-only [C7]. Why: the old refusal
 * told agents to run pullboard sync, which retried the refused push and froze every board write.
 */
export function warnGitSyncLocalOnly(io) {
  if (LOCAL_ONLY_WARNED.has(io)) return;
  LOCAL_ONLY_WARNED.add(io);
  io.err?.('pullboard: origin has not accepted this board\'s first Git sync push; this command runs local-only');
}

/** Report a refusal from the work around a command without stopping the command. */
async function reportQuietly(io, error) {
  error = recordedMoveRefusal(io, error);
  if (!(error instanceof Refused)) throw error;
  if (!QUIET.includes(error.code)) {
    await io.prepareRefusal?.();
    io.err(`pullboard: ${displayedRefusal(io, error)}\nnext: ${io.refusalDocument(error).error.next}`);
  }
}

/** Share the board through its Git remote when that is on, then deliver finished baselines; a refusal never stops the command. */
export async function retrySync(io) {
  try {
    if (io.relayCommand?.cliOperation !== 'sync' && gitSyncLinked(io.cwd)) {
      const ctx = context(io);
      const { gitSyncAcknowledged, gitSyncCompatibility, syncGitBoard } = await import('../../../../packages/sync/index.js');
      const [compatible, acknowledged] = withBoardRead(ctx, board => [gitSyncCompatibility(io.cwd, board).compatible, gitSyncAcknowledged(io.cwd, board)]);
      if (compatible && !acknowledged) warnGitSyncLocalOnly(io);
      else if (compatible) await withBoard(ctx, board => syncGitBoard(io.cwd, board, io));
    }
    await retryCheckBaselines(io.cwd, io, { openBoard: nativeBoardOpeners(io).openBoard });
  }
  catch (error) { await reportQuietly(io, error); }
}

/** Before a command: the same work as after it. */
export async function syncBefore(io) {
  await retrySync(io);
}
