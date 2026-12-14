/** Lifecycle names and refusal lists that several move declarations share; a leaf, so declarations import it without a cycle [M1,C7]. */

/** The guard id that marks where a move checks the item's state; its code is the move's own. */
export const IN_STATE = 'inState';

/** Shared named item-grant refusals reachable through native dispatch. */
export const AGENT_GRANT_REFUSALS = [
  { code: 'AGENT_GRANT_EXPIRED', rule: 'an item mutation has a live claim or review grant', next: 'claim the intended item, or shout the coordinator if its claim is unavailable' },
  { code: 'AGENT_GRANT_ITEM', rule: 'an item mutation belongs to the current claim or review grant', next: 'finish or release the claim, then claim the intended item; use shout for coordination' },
  { code: 'AGENT_GRANT_LANE', rule: 'an item mutation stays inside the unclaimed seat lane', next: 'join a seat in the intended lane or ask its owner to make the item change' },
];

/** A restore may only lift guards whose installed complete shape has its valid stamp. */
export const PATCH_METADATA_REFUSAL = { code: 'ITEM_PATCH_FORMAT', rule: 'native patch metadata is readable', next: 'restore the native patch metadata from its ordered history' };
export const SOURCE_STATE_REFUSAL = { code: 'SOURCE_ADVANCE_STATE', rule: 'the ordered effective-head history is readable and bounded', next: 'restore the ordered source-advance history before using its effective head' };
export const BOARD_SHAPE_REFUSALS = [PATCH_METADATA_REFUSAL, SOURCE_STATE_REFUSAL, { code: 'SCHEMA_DRIFT', rule: 'the installed board guards and complete schema match their stored stamp', next: 'run pullboard inbox from the main checkout; if drift remains, preserve the board and ask the coordinator to inspect its schema' }];

export const VERDICT_PATCH_REFUSALS = [{ code: 'ITEM_PATCH', rule: 'native companion input composes safely against its source', next: 'replace the unsafe or conflicting patch with a source-bound correction' },
  { code: 'ITEM_PATCH_AUTHOR', rule: 'every patch has its registered source author', next: 'restore the native author before reviewing the patch' }];

/** A refusal a move reaches through shared code, declared with the rule and next step every such code carries [M1,C7]. */
const reached = (code) => ({ code, rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' });

/** Refusals the submit path reaches through landing, relay, device, seal and fact code; each is raised there and names its own cause [M1,C7]. */
export const SUBMIT_REACHED_REFUSALS = [
  { code: 'RUNNER_TEST_LEAK', rule: 'tests stop the child processes, servers and handles they start', next: 'make the named tests stop every child process, server and handle they start, commit, and submit again' },
  { code: 'RUNNER_RUN_TIMEOUT', rule: 'the runner completes the test within its existing deadline', next: 'find the test that hangs from the output the refusal shows, make it finish, commit, and submit again' },
  { code: 'AUTH_REQUIRED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BAD_CAUSE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'name the cause as test:<file>::<title>, refusal:<CODE>, row:<id> or doctrine:<id>, or leave --cause out' },
  { code: 'BAD_COMPUTER_NAME', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BAD_FACT_ID', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BAD_FACT_KIND', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BAD_FACT_REF', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BAD_SINCE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BAD_VERDICT_REVIEW', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'restore the submitted commit and reviewed Git objects, then re-review the clean composition with current Pullboard' },
  { code: 'BAR_SELF_SIGN', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'BOARD_REFERENCE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'DRIVE_OWNER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'EMPTY_FACT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'FACT_INDEX_NOT_READY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'FACT_JUDGEMENT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'GATE_RUN_EVIDENCE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'IMPORT_FORMAT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'IMPORT_NOT_EMPTY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'IMPORT_SCHEMA', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'IMPORT_VERSION', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'ITEM_HELD', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'JOB_CAPABILITY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_FIELDS', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_LEASED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_MISSING', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_OWNER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_STEP_NAME', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_PAYLOAD', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_PRIORITY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_REQUEST', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'JOB_RUN', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the job or gate evidence the message names, repair it, then run the command again' },
  { code: 'LAND_BATCH', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_CLI_SMOKE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_COMPANION_MISSING', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_COMPANION_SOURCE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_COMPOSE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_EVIDENCE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_FLAKE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_ITEM_MOVED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_LEASE_CORRUPT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_LEASE_LOST', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_MERGE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_MODULE_PARSE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_MODULE_RESOLUTION', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_MODULE_SOURCE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_MOVED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_OWNER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_PROVE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_PUSH', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_RECEIPT_REQUIRED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_RECEIPT_UNBOUND', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_REPO', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_STEP_HANDLER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_TRUNK', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'LAND_WAIVER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the landing diagnostic the message names, repair that cause, then run the command again' },
  { code: 'MACHINE_PROOF', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'MAIN_RED_KEY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'MAIN_RED_REDS', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'NO_FACT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'OUTSIDE_OWNER_APPROVAL', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'PRIVATE_BOARD_IDENTITY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'PRIVATE_BOARD_NOT_FOUND', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'point the command at a valid board or import the message names, then run it again' },
  { code: 'RECEIPT_KEY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'restore the sealed or snapshot data the message names from its committed source, then run the command again' },
  { code: 'RELAY_CONFIRMATION_PENDING', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RELAY_CURSOR', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RELAY_LOCAL_CHANGED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RELAY_MOVE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RELAY_ORDER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RELAY_ORIGIN', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RELAY_TIMEOUT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'repair the cause the message names, then run the command again' },
  { code: 'RIGOR_PERSON_ONLY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'S10', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'remove the full-suite or CI sentence from the criterion: pullboard edit <id> --criterion "<per-item outcome>"' },
  { code: 'SPEC_ANSWER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'SPEC_ANSWER_CHOICES', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'STALE_VERDICT', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'main changed under the review: ask the builder to run pullboard submit again (submit composes current main), then ask another agent to re-review it against current main before landing' },
  { code: 'TIMING_RUNNER_RESTRICTION', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'adjust the runner restriction or gate.timingRunner setting named in the refusal, then retry submit' },
  { code: 'CHECK_FILE_MISSING', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'FILE_LEASED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'TABLE_REPLAY', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'HOP_ITEM', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'HOP_FENCED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },  // Identifying the caller registers its seat, and register refuses a lane move for a seat that holds work [C7,M1].
  { code: 'LANE_HELD', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  reached('CHECK_RED'),
];

/** Refusals the verdict moves reach through the timing reservation and main-red classification [M1,C7]. */
export const VERDICT_REACHED_REFUSALS = [
  { code: 'RUNNER_TEST_LEAK', rule: 'tests stop the child processes, servers and handles they start', next: 'make the named tests stop every child process, server and handle they start, commit, and submit again' },
  { code: 'RUNNER_RUN_TIMEOUT', rule: 'the runner completes the test within its existing deadline', next: 'find the test that hangs from the output the refusal shows, make it finish, commit, and submit again' },
  { code: 'MAIN_RED_REDS', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'TIMING_RUNNER_RESTRICTION', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'adjust the runner restriction or gate.timingRunner setting named in the refusal, then retry submit' },
  { code: 'FILE_LEASED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'REVIEW_RESERVED', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'REVIEW_RESERVER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'REVIEW_ITEM', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'JOB_FIELDS', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'JOB_OWNER', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'JOB_MISSING', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'JOB_STEP_NAME', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  { code: 'RUNNER_BRIDGE_DEADLINE', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  // A parent's review composes its submitted slices, and a slice that conflicts refuses [C7,M1].
  { code: 'SLICE_COMPOSE', rule: 'each submitted slice composes onto its parent review and the slices before it', next: 'merge main into the named slice and resubmit it' },
  // Identifying the caller registers its seat, and register refuses a lane move for a seat that holds work [C7,M1].
  { code: 'LANE_HELD', rule: 'the code path this move reaches raises it only when its own precondition fails', next: 'read the message, repair the cause it names, then run the command again' },
  // The strict accept path reaches the fact writer, so these fact refusals are raised there [M1,C7].
  ...['EMPTY_FACT', 'FACT_JUDGEMENT', 'BAD_FACT_ID', 'NO_FACT', 'FACT_INDEX_NOT_READY', 'BAD_FACT_KIND', 'BAR_SELF_SIGN', 'BAD_FACT_REF', 'RIGOR_PERSON_ONLY', 'PROVEN_BREAK_REQUIRED', 'BOARD_REFERENCE'].map(reached),
];

/** Refusals the claim move reaches when a gate-green after-gate claim records its parent note through the fact writer [M1,C7]. */
export const CLAIM_REACHED_REFUSALS = ['EMPTY_FACT', 'FACT_JUDGEMENT', 'BAD_FACT_ID', 'NO_FACT', 'FACT_INDEX_NOT_READY', 'BAD_FACT_KIND', 'NOT_YOURS', 'BAR_SELF_SIGN', 'BAD_FACT_REF', 'RIGOR_PERSON_ONLY', 'BAD_CAUSE'].map(reached);
