/** The CLI's explicit ports into project registration, so the seats cell never loads the board [C7]. */
import * as boardStore from '../../../../../packages/store/index.js';
import { nativeBoardOpeners } from '../context.js';

/** The board readers registerProjectAndLink registers a project with. */
export function projectLinkPorts(io) {
  return { store: { ...boardStore, ...nativeBoardOpeners(io) } };
}
