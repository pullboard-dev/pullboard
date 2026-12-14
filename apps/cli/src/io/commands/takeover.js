/** The pullboard takeover command, in its own module so an item adding another command never edits these lines. */
import * as store from '../../../../../packages/store/index.js';
import {
  context,
  optionalModel,
  ordered,
  whoAmI,
  withBoard,
} from '../entry.js';
import { COORDINATOR } from '../../../../../packages/config/index.js';
import { displayAgentName } from '../../../../../packages/seats/index.js';
import { laneNames } from '../../../../../packages/seats/index.js';

/**
 * The seat registered at this checkout: the coordinator in the main checkout, a lane seat in its own worktree.
 *
 * @param {any} board
 * @param {{ root: string }} info
 */
function seatHere(board, info) {
  return store.listAgents(board).find((agent) => agent.agent_path === info.root);
}

/**
 * Record the model of the session taking a checkout over, so answers, shouts, routing and the View name the model that
 * holds the seat and not the previous holder's. Why: a takeover rebinds the session but kept the old declaration, in the
 * main checkout and in a lane seat alike (#64). A coordinator on another checkout keeps its own declaration, and a session
 * that declares no model changes nothing.
 *
 * @param {any} board
 * @param {{ root: string }} info
 */
function sessionModel(board, info) {
  const model = optionalModel(undefined);
  const seat = seatHere(board, info);
  if (model === undefined || !seat || seat.agent_model === model) return undefined;
  return model;
}

/** Declare that model on the board once the takeover holds the checkout; the declaration is an ordered move like join's. */
async function declareSessionModel(ctx, board, info) {
  const model = sessionModel(board, info);
  if (model === undefined) return;
  const seat = seatHere(board, info);
  await ordered(ctx, board, 'register', [{ lane: seat.agent_lane, path: info.root, route: seat.agent_route ?? 'strong', model }]);
}

/**
 * Record that a new agent session took this checkout over, with a shout to the person or the coordinator.
 *
 * @param {any} io
 * @param {{ root: string, isMain: boolean }} info
 */
export async function recordCheckoutTakeover(io, info) {
  const ctx = context(io);
  await withBoard(ctx, async (board) => {
    const me = whoAmI(ctx, board);
    const model = sessionModel(board, info);
    const name = model === undefined ? me.displayName : displayAgentName({ agent_id: me.id, agent_model: model }, ctx.config.agents.names);
    const message = { from: me.id, to: info.isMain ? 'person' : COORDINATOR,
      text: `${name} took over this checkout in a new agent session.`, lanes: laneNames(ctx.config) };
    store.shout(board, message);
  });
}

/** Run `pullboard takeover` and return its exit code: it rebinds the checkout to this agent session. */
export async function run(io) {
  const ctx = context(io);
  await withBoard(ctx, (board) => declareSessionModel(ctx, board, ctx.info));
  const me = withBoard(ctx, (board) => whoAmI(ctx, board));
  io.result?.({ agent: me.id, path: ctx.info.root });
  io.say(`${me.displayName} took over this checkout for the current agent session`);
  return 0;
}
