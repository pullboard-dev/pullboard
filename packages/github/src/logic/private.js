import { seatFamily } from '../../../items/light.js';
/** Select a repo's device-local board for an add without changing the shared repo board [E11,E13]. */
import * as store from '../../../store/index.js';
import { withPrivateBoard } from '../../../seats/index.js';
import { originRepository } from '../../../seats/index.js';

/**
 * Run one add with the caller's native opener while keeping the repo checkout's own seat binding. The caller names this
 * machine's person as `owner`, a login-shaped name, so the private board is addressable as ~owner/repo by move [E11,E14].
 */
export function runPrivateBoard(ctx, work, { withBoard, whoAmI, checkoutLeases, checkoutBoardOnly, openBoard, owner }) {
  return withBoard(ctx, async (repoBoard) => {
    const repoActor = whoAmI(ctx, repoBoard);
    const repository = originRepository(ctx.info.root, { optional: true });
    const [repoOwner, repoName] = repository?.split('/') ?? [];
    return withPrivateBoard(store.boardId(repoBoard), async (board, file) => {
      const privateIo = { ...ctx.io, relayCommand: undefined,
        requestedCommand: ctx.io.relayCommand?.cliOperation ?? ctx.io.requestedCommand };
      const checkoutLease = checkoutLeases.get(ctx.io);
      if (checkoutLease) checkoutLeases.set(privateIo, checkoutLease);
      const boardOnly = checkoutBoardOnly.get(ctx.io);
      if (boardOnly) checkoutBoardOnly.set(privateIo, boardOnly);
      const privateCtx = { ...ctx, io: privateIo, file, allowSchemaUpgrade: true, privateBoard: true };
      if (ctx.info.isMain) store.board_ensureCoordinator(board, ctx.info.root);
      else if (!store.agentAt(board, ctx.info.root)) store.register(board, {
        lane: repoActor.lane,
        path: ctx.info.root,
        route: repoActor.route,
        family: repoActor.family,
        model: repoActor.model,
        createdBy: 'machine',
      });
      const actor = store.agentAt(board, ctx.info.root);
      try {
        return await work(privateCtx, board, { id: actor.agent_id, lane: actor.agent_lane, route: actor.agent_route,
          family: seatFamily(board, actor.agent_id), model: actor.agent_model });
      } finally {
        if (privateIo.recordedMove) ctx.io.recordedMove = true;
      }
    }, { create: true, clock: ctx.clock, reference: repository && owner ? { handle: repoName, organization: repoOwner, owner } : null, store: { ...store, openBoard } });
  });
}
