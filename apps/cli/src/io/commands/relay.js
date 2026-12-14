/** The pullboard relay command, removed in 0.9.6: it refuses with one line instead of an unknown-command error [P2]. */
import { Refused } from '../../../../../packages/kernel/index.js';

/** Refuse every `pullboard relay` form: Pullboard is local-first and has no relay. */
export async function run() {
  throw new Refused('RELAY_REMOVED', 'the relay was removed in Pullboard 0.9.6; boards are local-first and this one keeps working on this machine',
    'share a board across machines with pullboard sync, which uses the repo\'s own git remote');
}
