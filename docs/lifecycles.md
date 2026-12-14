# Lifecycles

Every move the loop makes, written down from the code as it is on 9 November 2026, so nothing can happen that is not on this page. Each row cites the function that does it (`function` in `file`) and the harness that proves it, or NONE where nothing does; a NONE row is open debt. `packages/state/tests/fixtures/machines.json` holds the same tables as data, and `packages/state/tests/machines.test.js` fails when the code names a status, a move, a job kind or a job step that the map lacks, or the map names one the code lacks.

One invariant runs through all of it: **a job, a lease or an offer whose item is no longer in the state it serves ends at once.** Where the code breaks it, the row says violated and names a gap from the list at the end.

## 1. Item lifecycle

An item has five statuses, declared with its moves as `STATES` and `MOVES` in `packages/state/src/logic/machine/declaration.js`. One function writes a status, `checkedItemMove` in `packages/store/src/io/board.js`, and the board file's own triggers refuse any change that no move declares (UNDECLARED_MOVE) or any status that is not declared (UNDECLARED_STATE).

| Status | Final | Means |
|---|---|---|
| `open` | no | waiting for a builder; claimable once what it waits on is verified |
| `claimed` | no | one seat holds it under a lease, its criterion frozen |
| `submitted` | no | gated green (or intaken from outside) at a pinned commit, waiting on review |
| `verified` | no | accepted at its commit; landed once item_merged_commit is set |
| `withdrawn` | yes | nobody should build it; nothing leaves it |

These are not statuses. Each is a field or an event on top of one:

| Flag | Stored as | Set by | Note |
|---|---|---|---|
| merged | item_merged_commit and a merged event | `merged` in `packages/store/src/io/board/merged.js` | a flag on a verified item, never a status; the display stage is landed |
| held | item_hold_reason, item_hold_by, item_hold_at | `applyItemHold` in `packages/items/src/logic/holds.js` | blocks claim (ITEM_HELD) and landing selection; lifted by applyItemHoldRelease or liftConditionalHold |
| reopened | a reopen event | `reopen` in `packages/store/src/io/board/reopen.js` | an event; the item goes to open |
| in review | item_review_by, item_review_until and a review job | `reserveWithin` in `packages/store/src/io/board/reserve/review.js` | the reserve move; status stays submitted |
| frozen | item_frozen_digest | `claim` in `packages/store/src/io/board/claim.js` | the criterion a claim is judged against |
| lapsed claim | item_lease_until in the past | `current` in `packages/store/src/io/board/query.js` | read as open by every reader; written back only by a later release or claim |

### Transitions

A declared move is in `MOVES`; an undeclared one is a code path the declaration does not name.

| Move | From | To | By | Cause | Where | Guard (refusals) | Emits | Harness |
|---|---|---|---|---|---|---|---|---|
| `add` (undeclared) | (new) | `open` | agent, coordinator | pullboard add | `insertItem` in `packages/store/src/io/board/add.js` | machine_item_start trigger (UNDECLARED_MOVE) | add | `apps/cli/journeys/verify/machine.test.js` |
| `claim` | `open`, `claimed` | `claimed` | agent, coordinator | pullboard claim, next, next --take | `claim` in `packages/store/src/io/board/claim.js` | NOT_CLAIMABLE, HELD, ITEM_HELD, LANE_HELD, BLOCKED, WRONG_LANE, ROUTE, ITEM_BUILD_BUDGET, ONE_CLAIM, REOPEN_HELD_FOR_BUILDER, PENDING_REFREEZE, LINE_WIP_LIMIT | claim or renew | `apps/lib/tests/claim.test.js` |
| `release` | `open`, `claimed` | `open` | agent, coordinator | pullboard release; stale and idle maintenance | `releaseClaim` in `packages/store/src/logic/board/claim.js` | NOT_YOURS, RELEASE_REASON, ENGINE_VERSION | release (+hold_item after a second release) | `apps/lib/tests/hold.test.js` |
| `lapse` | `claimed` | `open` | clock | a claim lease runs out; written only by an edit of an expired claim or by stale maintenance as a release | `applyStaleState` in `packages/store/src/logic/board/stale/apply.js` | caller checks STALE_STATE_CHANGED; the move's state check is passed as null | release {expiredClaim} and stale_maintenance; never a lapse event | `apps/lib/tests/lapse/claim.test.js` |
| `submit` | `claimed` | `submitted` | agent, coordinator | pullboard submit, after its queued gate is green | `submit` in `packages/store/src/io/board/submit.js` | NOT_YOURS, PENDING_REFREEZE, BAR_NOT_READY, CLAUSE_UNTICKED, SUBMISSION_PROOF, CHILDREN_OPEN, HEAD_NOT_NEW; CLI: DIRTY, OUTSIDE_LANE, GATE_RED | submit | `apps/cli/tests/io/submit/handoff.test.js` |
| `submit-merge` | `claimed` | `verified` | agent, coordinator | pullboard submit of a carried acceptance | `submit` in `packages/store/src/io/board/submit.js` | the submit guards, MERGE_ONLY_PROOF, SELF_VERIFY, PROOF_REQUIRED | merge-only-accept, submit | `apps/cli/journeys/verify/machine.test.js` |
| `intake` | `open` | `submitted` | agent, coordinator | pullboard intake <PR> | `applyOutsideIntake` in `packages/store/src/io/outside.js` | NOT_CLAIMABLE, OUTSIDE_HEAD_CHANGED | outside-intake | `apps/cli/journeys/verify/machine.test.js` |
| `reserve` | `submitted` | `submitted` | agent, coordinator | next --verify, plain next's mandatory review | `reserveWithin` in `packages/store/src/io/board/reserve/review.js` | NOT_SUBMITTED, GATE_PENDING, REVIEW_COOLDOWN, COMPANION_WINDOW, SELF_VERIFY, SAME_FAMILY, REQUIRED_REVIEW_FAMILY, ROUTE, REVIEW_HELD | reserve | `packages/moves/tests/logic/moves/reserveNextReview/durable.test.js` |
| `accept` | `submitted`, `verified` | `verified` | agent, coordinator | pullboard verify <id> accept; verified to verified only for a new review on newer engines | `verify` in `packages/store/src/io/board/verify.js` | NOT_SUBMITTED, GATE_PENDING, ALREADY_MERGED, SELF_VERIFY, CRITERIA_CHANGED, PROOF_REQUIRED, CHECK_RED | accept and a verdict row | `apps/cli/journeys/verify/machine.test.js` |
| `accept (machine)` (undeclared) | `submitted` | `verified` | coordinator | a machine-proved submission is accepted after submit | `acceptMachineSubmission` in `packages/verify/src/io/machine.js` | every accept guard passed as null; only the caller's MACHINE_PROOF check and the database proof trigger | accept by coordinator | NONE |
| `reject` | `submitted`, `verified` | `open` | agent, coordinator | pullboard verify <id> reject | `verify` in `packages/store/src/io/board/verify.js` | as accept, plus BAD_REASON, NOTE_REQUIRED, BAR_CLAUSE_REQUIRED | reject and a verdict row (+hold_item, bar-sharpen) | `packages/board/tests/from-store/any.test.js` |
| `reopen` | `submitted`, `verified` | `open` | agent, coordinator | pullboard reopen; automatic trunk conflict; verdict withdrawal; stale verdict at landing | `reopen` in `packages/store/src/io/board/reopen.js` | NOT_SUBMITTED, COORDINATOR_ONLY, ALREADY_MERGED, VERDICT_WITHDRAW_*, NOTE_REQUIRED, BAD_CONFLICT | reopen | `apps/cli/journeys/land/merge.test.js` |
| `escalate` | `open`, `claimed` | `open` | agent, coordinator | pullboard escalate | `escalate` in `packages/store/src/logic/board/escalate.js` | CLOSED, NOTE_REQUIRED, NOT_YOURS | escalate | `apps/cli/journeys/verify/machine.test.js` |
| `refreeze` | `open`, `claimed`, `submitted`, `verified` | `open` | coordinator | pullboard refreeze (edit --criterion) | `refreeze` in `packages/store/src/io/board/refreeze.js` | COORDINATOR_ONLY, CLOSED (verified only inside a spec correction, never merged), BAR_NOT_READY | refreeze | `apps/cli/journeys/verify/machine.test.js` |
| `refreeze` | `claimed` | `claimed` | agent, coordinator | the holder takes a refrozen bar | `refreeze` in `packages/store/src/io/board/refreeze.js` | NOT_YOURS, UNKNOWN_SPEC | refreeze | `apps/cli/journeys/verify/machine.test.js` |
| `withdraw` | `open`, `claimed`, `submitted`, `verified` | `withdrawn` | coordinator | pullboard withdraw; a forced merged on an unverified item | `withdraw` in `packages/store/src/io/board/withdraw.js` | CLOSED, COORDINATOR_ONLY, NOTE_REQUIRED, STALE_MAIN_RED | withdraw; ends a queued or running hand-off record | `apps/cli/journeys/verify/machine.test.js` |
| `patch` | `submitted`, `verified` | `submitted` | coordinator | pullboard patch attach or remove | `invalidateItemPatch` in `packages/items/src/io/patches.js` | ITEM_PATCH_STATE, COORDINATOR_ONLY, ALREADY_MERGED | item_patch_attach or item_patch_remove | `apps/cli/journeys/verify/machine.test.js` |
| `patch-claimed` | `claimed` | `claimed` | coordinator | pullboard patch on a claimed item | `invalidateItemPatch` in `packages/items/src/io/patches.js` | ITEM_PATCH_STATE, COORDINATOR_ONLY | item_patch_attach | `apps/cli/journeys/verify/machine.test.js` |
| `patch-objected` | `claimed`, `submitted` | `open` | agent | pullboard patch object | `applyItemPatchObjection` in `packages/items/src/io/patches.js` | ITEM_PATCH_WINDOW, NOTE_REQUIRED | item_patch_object | `apps/cli/journeys/verify/machine.test.js` |
| `rehomeImport` | `open` | `verified` | agent | pullboard rehome with a carried ACCEPT | `applyRehomeItem` in `packages/items/src/io/rehome.js` | REHOME_VERDICT, NOT_AT_COMMIT, SELF_VERIFY, CRITERIA_CHANGED, PROOF_REQUIRED | rehome_import, rehome_applied | `apps/cli/journeys/verify/machine.test.js` |
| `reland` | `open` | `verified` | coordinator | landing re-lands an accepted green item | `relandAccepted` in `packages/store/src/logic/board/reland.js` | COORDINATOR_ONLY, RELAND_NOT_ELIGIBLE, NOT_AT_COMMIT, SELF_VERIFY, CRITERIA_CHANGED, PROOF_REQUIRED; declared in `packages/state/src/logic/machine/move/reopen.js` | reland | `packages/moves/tests/reopen.test.js` |
| `red return` (undeclared) | `claimed` | `claimed` | clock | a queued gate comes back red; the builder keeps the claim with a renewed lease | `returnToBuilder` in `packages/store/src/io/submit/handoff/retry.js` | the hand-off record's own state; lease set with setItem | renew {queuedRedReturn}, submit_handoff_returned | `apps/cli/tests/io/submit/handoff.test.js` |
| `merged` (undeclared) | `verified` | `verified` | coordinator | pullboard merged, or a landing batch finishing | `merged` in `packages/store/src/io/board/merged.js` | COORDINATOR_ONLY, NOT_VERIFIED, FORCED_REASON; no check for an existing item_merged_commit on the CLI path (the batch path checks it) | merged | `apps/cli/journeys/land/main.test.js` |

### Refused changes

No move declares these, so the board file refuses them whatever command asks. A harness can assert each one.

| Change | Enforced by | Harness |
|---|---|---|
| submitted → claimed | `storeTriggers` in `packages/state/src/io/machine.js` | `apps/cli/journeys/verify/machine.test.js` |
| verified → claimed | `storeTriggers` in `packages/state/src/io/machine.js` | `apps/cli/journeys/verify/machine.test.js` |
| withdrawn → open | `storeTriggers` in `packages/state/src/io/machine.js` | `apps/cli/journeys/verify/machine.test.js` |
| withdrawn → claimed | `storeTriggers` in `packages/state/src/io/machine.js` | `apps/cli/journeys/verify/machine.test.js` |
| withdrawn → submitted | `storeTriggers` in `packages/state/src/io/machine.js` | `apps/cli/journeys/verify/machine.test.js` |
| withdrawn → verified | `storeTriggers` in `packages/state/src/io/machine.js` | `apps/cli/journeys/verify/machine.test.js` |
| verified and merged to open or submitted (guard only: the trigger allows verified to open and to submitted; only the ALREADY_MERGED guards in verify, reopen and patch, and CLOSED in refreeze, stop it) | `reopen` in `packages/store/src/io/board/reopen.js` | `packages/moves/tests/reopen.test.js` |

### Writes that bypass the declaration

- `restoreDocument` in `packages/store/src/io/exchange.js`: board import drops the machine triggers and insert any item_status.
- `acceptMachineSubmission` in `packages/verify/src/io/machine.js`: accept with every guard passed as null.
- `merged` in `packages/store/src/io/board/merged.js`: a second pullboard merged overwrites item_merged_commit and logs a second merged event.

## 2. Job lifecycles

A job is a row with append-only steps and a lease (see Jobs and leases above). Its current step is the last one written; `done` is a mark set only by `finishJob` in `packages/jobs/src/io/lease.js`. Job leases are `LEASE_MS`, 2 minutes. Each table names the item state the job serves, and whether the code ends the job once the item leaves it.

### `gate`: submit hand-off record

- **Id:** `<hand-off id>`. Created by `shadowSubmitHandoff` in `packages/jobs/src/io/shadow.js`.
- **Serves:** item claimed by the hand-off's seat at its commit and frozen digest, until the gate's green turns into the submit.
- **States:** `queued`, `captured`, `running`, `collected`, `green`, `submitted`, `red`, `incomplete`, `infrastructure`, `ownership-wait`, `ended`, `reoffered`, `withdrawn`, `done`. Terminal: `green`, `submitted`, `red`, `incomplete`, `ownership-wait`, `ended`, `withdrawn`, `done`.
- **Lease:** none in production since f226542983; legacy handoff-drive rows carried a 2-minute lease (LEASE_MS).
- **Ends when its item moves on:** partial, at `startSubmitHandoff` in `packages/store/src/io/submit/handoff/retry.js`: checked on queue and on queued to running; a running record is resumed with no item check (no driver resumes one since #6580 deleted the hand-off worker). The fallback's predicate is submitted-at-commit (submittedAt), which is the wrong serving state for a pre-submit gate.
- **Harness:** `apps/cli/tests/io/submit/handoff.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `queued` | pullboard submit queues its gate; checks claimed, owner, live lease, digest | `queueSubmitHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `queued` | `running` | the driver starts; checks claimed, owner, digest | `startSubmitHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `running` | `green` | code 0 and the item is submitted at the result commit | `completeSubmitHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `running` | `red` | a red gate; the builder keeps the claim | `completeSubmitHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `running` | `ownership-wait` | the source needs another lane's file | `completeSubmitHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `running` | `infrastructure` | SUBMIT_HANDOFF_DEAD or another infrastructure stop | `recordInfrastructureStop` in `packages/store/src/io/submit/handoff/retry.js` |
| `infrastructure` | `queued` | a retry under a new id, up to INFRASTRUCTURE_RETRY_LIMIT (3) | `retryStoppedHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `queued` | `ended` | the item is withdrawn | `endWithdrawnHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `running` | `ended` | the item is withdrawn; the running driver is not told | `endWithdrawnHandoff` in `packages/store/src/io/submit/handoff/retry.js` |
| `running` | `withdrawn` | legacy leased row only: the fallback finds its item no longer submitted at its commit | `endDeadGateJobs` in `packages/drive/src/io/reclaim.js` |
| `running` | `ended` | legacy leased row only: the fallback finds no step for 20 minutes | `endDeadGateJobs` in `packages/drive/src/io/reclaim.js` |
| `ended` | `reoffered` | gate.reofferInfraEnd is on and the job ended as infrastructure: one more gate job is offered for the same candidate, then this one is done | `reofferGateJob` in `packages/drive/src/io/reclaim.js` |

### `review`: review reservation

- **Id:** `review:<item>`. Created by `reserveReview` in `packages/jobs/src/io/review.js`.
- **Serves:** item submitted at the reserved commit and digest, reserved by this reviewer.
- **States:** `reserved`, `lapsed`, `released`, `accept-queued`, `accept-settled`. Terminal: none (released, never done).
- **Lease:** LEASE_MS 120 s on the job; item_review_until follows the reviewLease setting (30 m); renewed only when the same reviewer reserves again; extended by a sweep while the reviewer heartbeats.
- **Ends when its item moves on:** violated (gap SM5), at `sweepLapsedReviews` in `packages/store/src/io/board/review/lease.js`: no verdict, withdraw or reopen releases the job; reclaimLapsedReviews extends the lease while the reviewer heartbeats whatever the item's state
- **Harness:** `packages/moves/tests/logic/moves/reserveNextReview/durable.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `reserved` | next --verify reserves | `reserveReview` in `packages/jobs/src/io/review.js` |
| `reserved` | `reserved` | the same reviewer reserves again | `renewReview` in `packages/jobs/src/io/review.js` |
| `reserved` | `lapsed` | a sweep finds the lease lapsed and the reviewer silent | `reclaimLapsedReviews` in `packages/jobs/src/io/review.js` |
| `reserved` | `released` | another reviewer takes it over | `releaseReview` in `packages/jobs/src/io/review.js` |
| `reserved` | `accept-queued` | verify accept queues the frozen check as a runner job and names it on the review job (ae1fb799be, #8636) | `ACCEPT_QUEUED` in `apps/cli/src/io/test/accept.js` |
| `accept-queued` | `accept-settled` | the check job's receipt records the reviewer's accept or reject once (ae1fb799be, #8636) | `settleQueuedAccept` in `packages/api/src/io/test/accept.js` |

### `landing-run`: landing run

- **Id:** `land:run:<uuid>`. Created by `driveLanding` in `packages/drive/src/io/landing.js`.
- **Serves:** the verified, unmerged items of one landing pass.
- **States:** `started`, `finished`, `failed`, `done`. Terminal: `done`.
- **Lease:** LEASE_MS 120 s renewed every 5 s until the run returns; LANDING_STALL_MS 10 min without progress stalls it.
- **Ends when its item moves on:** held, at `mergeGroup` in `packages/landing/src/io/step/merge.js`: the job never reads items, but every landing step re-checks verified at the commit (selection, merge, trunk, publish)
- **Harness:** `apps/cli/journeys/land/main.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `started` | automatic landing or pullboard land | `driveLanding` in `packages/drive/src/io/landing.js` |
| `started` | `finished` | the run returned; then done | `driveLanding` in `packages/drive/src/io/landing.js` |
| `started` | `failed` | LAND_STALLED or a throw; lease released, never done | `driveLanding` in `packages/drive/src/io/landing.js` |

### `landing`: landing finish sequence

- **Id:** `land:batch:<batch> or land:merged:<ids>:<commit>`. Created by `landBatch` in `packages/land/src/io/runs.js`.
- **Serves:** the batch's verified items at their recorded commits.
- **States:** `select`, `compose`, `prove`, `merge`, `record`, `publish`, `done`. Terminal: `done`.
- **Lease:** taken or renewed between steps; LAND_PROOF_NOT_GREEN and JOB_LEASED leave the lease to lapse with no done.
- **Ends when its item moves on:** partial, at `landMerged` in `packages/land/src/io/runs.js`: the batch steps check items; landMerged relies on its caller's check
- **Harness:** `apps/lib/tests/durable/land/done.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `select` | a batch or pullboard merged starts the sequence | `finishSequence` in `packages/land/src/io/sequence.js` |
| `select` | `compose` | next step | `finishSequence` in `packages/land/src/io/sequence.js` |
| `compose` | `prove` | next step | `finishSequence` in `packages/land/src/io/sequence.js` |
| `prove` | `merge` | proof green | `finishSequence` in `packages/land/src/io/sequence.js` |
| `merge` | `record` | next step | `finishSequence` in `packages/land/src/io/sequence.js` |
| `record` | `publish` | next step | `finishSequence` in `packages/land/src/io/sequence.js` |
| `publish` | `done` | finished | `finishSequence` in `packages/land/src/io/sequence.js` |

### `main-test`: main-red comparison

- **Id:** `main-test:<key>`. Created by `mainRedLookup` in `packages/drive/src/io/main/red.js`.
- **Serves:** no item: main's tree and one test file.
- **States:** `queued`, `offered`, `unoffered`, `receipt`. Terminal: `receipt`.
- **Lease:** none.
- **Ends when its item moves on:** n/a, at `mainRedLookup` in `packages/drive/src/io/main/red.js`: keyed by tree; no driver ends a job queued by receiptComparison
- **Harness:** NONE.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `queued` | a red file is looked up on main | `receiptComparison` in `packages/landing/src/io/main/red/receipt.js` |
| `queued` | `offered` | the recheck offers the queued file to a runner | `offerMainTests` in `packages/api/src/io/recheck.js` |
| `queued` | `unoffered` | the queued tree is not among trunk's recent commits | `offerMainTests` in `packages/api/src/io/recheck.js` |
| `queued` | `receipt` | submit returns a main test result | `returnMainTest` in `packages/gate/src/io/main/verdict.js` |

### `gate-verdict`: main-owned gate verdict

- **Id:** `gate-verdict:<item>:<candidate>`. Created by `recordGateVerdict` in `packages/gate/src/io/main/verdict.js`.
- **Serves:** item submitted at the candidate, waiting on main's own test result.
- **States:** `awaiting-main`, `verdict`. Terminal: `verdict`.
- **Lease:** none; finished on each drain pass (5 s).
- **Ends when its item moves on:** violated (gap SM16), at `finishAwaitingVerdicts` in `packages/gate/src/io/main/verdict.js`: no item check
- **Harness:** NONE.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `awaiting-main` | a gate red only where main is red | `recordGateVerdict` in `packages/gate/src/io/main/verdict.js` |
| `awaiting-main` | `verdict` | main's result arrives | `finishAwaitingVerdicts` in `packages/gate/src/io/main/verdict.js` |

### `flake-diagnose`: flake diagnosis

- **Id:** `flakeDiagnoseKey(tree, file, case)`. Created by `queueFlakeDiagnoses` in `packages/drive/src/io/diagnose.js`.
- **Serves:** a finished gate's verdict.
- **States:** `queued`, `diagnosed`, `attached`. Terminal: `attached`.
- **Lease:** released when finished.
- **Ends when its item moves on:** n/a, at `finishFlakeDiagnose` in `packages/drive/src/io/diagnose.js`: runs after the verdict; never changes the item
- **Harness:** NONE.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `queued` | a verdict with flaky tests | `queueFlakeDiagnoses` in `packages/drive/src/io/diagnose.js` |
| `queued` | `diagnosed` | diagnosis done | `finishFlakeDiagnose` in `packages/drive/src/io/diagnose.js` |
| `diagnosed` | `attached` | attached to the item | `finishFlakeDiagnose` in `packages/drive/src/io/diagnose.js` |

### `cells-inventory`: keyed derived result

- **Id:** `<kind>:<tree>`. Created by `keyedResult` in `packages/drive/src/io/keyed.js`.
- **Serves:** no item: a tree id.
- **States:** `produce.started`, `part.<name>`, `result`. Terminal: `result`.
- **Lease:** LEASE_MS 120 s renewed every 5 s until produce settles, with no stall bound.
- **Ends when its item moves on:** n/a, at `produceUnderLease` in `packages/drive/src/io/keyed.js`: keyed by content
- **Harness:** NONE.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `produce.started` | the first reader takes the lease | `produceUnderLease` in `packages/drive/src/io/keyed.js` |
| `produce.started` | `result` | produce returned | `produceUnderLease` in `packages/drive/src/io/keyed.js` |

### `test-run`: queued test run

- **Id:** `test-run:<uuid>`. Created by `queueTestRun` in `packages/drive/src/io/queue.js`.
- **Serves:** no item that it ends: the seat that queued it, and an optional item for display.
- **States:** `queued`, `running`, `pulled`, `result`, `lost`, `cancelled`, `delivered`. Terminal: `delivered`.
- **Lease:** LEASE_MS 120 s, taken by the worker and renewed every RENEW_MS; a worker that dies stops renewing and the run is reported lost 2 minutes later.
- **Ends when its item moves on:** n/a, at `workTestRun` in `packages/drive/src/io/queue.js`: serves the queuing seat, never an item state; no driver ends it on an item move
- **Harness:** NONE.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `queued` | pullboard test queues a run and starts its detached worker | `queueTestRun` in `packages/drive/src/io/queue.js` |
| `queued` | `running` | the worker takes the lease | `workTestRun` in `packages/drive/src/io/queue.js` |
| `running` | `result` | the work returned or failed; lease released | `workTestRun` in `packages/drive/src/io/queue.js` |
| `running` | `pulled` | the worker offered its runner job and names it (job id, and how long it may wait unclaimed), so the receipt settles the run if the worker stops | `runJobFor` in `apps/cli/src/io/test/pull.js` |
| `pulled` | `result` | the worker records the runner receipt; or, once the worker is gone, the receipt is read as the result and the lease released | `endLostTestRuns` in `packages/drive/src/io/queue.js` |
| `running` | `lost` | the lease lapsed and the worker process is gone; lost step recorded and lease released | `endLostTestRuns` in `packages/drive/src/io/queue.js` |
| `result` | `delivered` | next hands the finished run to its seat once | `deliverTestRun` in `packages/drive/src/io/queue.js` |
| `queued` | `cancelled` | the seat cancels its run; the job ends and the worker group stops | `cancelTestRun` in `packages/drive/src/io/queue.js` |
| `lost` | `delivered` | next hands the lost run to its seat once | `deliverTestRun` in `packages/drive/src/io/queue.js` |

### `land`: pulled landing job

- **Id:** `land:<items>:<key>`. Created by `offerLandingJob` in `packages/api/src/io/landing.js`.
- **Serves:** the landing's accepted items at the trunk sha they were accepted against; the runner re-checks each and the board applies the receipt.
- **States:** `request`, `offered`, `claimed`, `receipt`, `runaway`, `done`. Terminal: `done`.
- **Lease:** LEASE_MS 120 s taken by the claiming runner and renewed by it; a lapsed lease is claimable again with no sweeper.
- **Ends when its item moves on:** held, at `offerLandingJob` in `packages/api/src/io/landing.js`: the runner re-checks each item before it pushes and the board checks the permit on every renewal
- **Harness:** `apps/lib/tests/durable/land.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `request` | the offer carries a request, recorded before it is offered | `offerJob` in `packages/api/src/io/jobs.js` |
| (none) | `offered` | the job is offered with the capabilities a runner needs | `offerLandingJob` in `packages/api/src/io/landing.js` |
| `offered` | `claimed` | a runner with every capability takes the lease | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `claimed` | a lapsed lease is taken by another runner, as the next attempt | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `receipt` | the holding runner posts its receipt | `postReceipt` in `packages/api/src/io/jobs.js` |
| `receipt` | `done` | the receipt is recorded and the lease released | `postReceipt` in `packages/api/src/io/jobs.js` |
| `claimed` | `runaway` | the job has been claimed gate.jobMaxAttempts times without a receipt, so it ends and the coordinator hears once | `endRunaway` in `packages/api/src/io/jobs.js` |
| `runaway` | `done` | the ended job is finished so no runner takes it again | `endRunaway` in `packages/api/src/io/jobs.js` |

### `gate-shard`: pulled gate proof shard

- **Id:** `<gate job>:shard:<n>`. Created by `offerProofShards` in `packages/api/src/io/gate.js`.
- **Serves:** item submitted at the candidate, one slice of its proof files; the gate result applies when the last shard posts.
- **States:** `request`, `offered`, `claimed`, `receipt`, `runaway`, `done`. Terminal: `done`.
- **Lease:** LEASE_MS 120 s taken by the claiming runner and renewed by it; a lapsed lease is claimable again with no sweeper.
- **Ends when its item moves on:** n/a, at `offerProofShards` in `packages/api/src/io/gate.js`: a shard serves its gate job; the gate result applies once and a moved item refuses it
- **Harness:** NONE.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `request` | the offer carries a request, recorded before it is offered | `offerJob` in `packages/api/src/io/jobs.js` |
| (none) | `offered` | the job is offered with the capabilities a runner needs | `offerProofShards` in `packages/api/src/io/gate.js` |
| `offered` | `claimed` | a runner with every capability takes the lease | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `claimed` | a lapsed lease is taken by another runner, as the next attempt | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `receipt` | the holding runner posts its receipt | `postReceipt` in `packages/api/src/io/jobs.js` |
| `receipt` | `done` | the receipt is recorded and the lease released | `postReceipt` in `packages/api/src/io/jobs.js` |
| `claimed` | `runaway` | the job has been claimed gate.jobMaxAttempts times without a receipt, so it ends and the coordinator hears once | `endRunaway` in `packages/api/src/io/jobs.js` |
| `runaway` | `done` | the ended job is finished so no runner takes it again | `endRunaway` in `packages/api/src/io/jobs.js` |

### `test`: pulled test run

- **Id:** `test:<commit>:<tag>`. Created by `offerTestJob` in `apps/cli/src/io/test/pull.js`.
- **Serves:** no item that it ends: the seat waiting on pullboard test; the board records the receipt and applies nothing.
- **States:** `request`, `pending`, `offered`, `claimed`, `receipt`, `runaway`, `done`. Terminal: `done`.
- **Lease:** LEASE_MS 120 s taken by the claiming runner and renewed by it; a lapsed lease is claimable again with no sweeper.
- **Ends when its item moves on:** n/a, at `offerTestJob` in `apps/cli/src/io/test/pull.js`: serves the pulling runner's work; no driver ends it on an item move
- **Harness:** `apps/cli/tests/io/resident/board.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `request` | the offer carries a request, recorded before it is offered | `offerJob` in `packages/api/src/io/jobs.js` |
| (none) | `pending` | the board writes the job with its whole request, unclaimable until its run row commits | `intend` in `packages/store/src/io/board/runs.js` |
| `pending` | `offered` | the run row has committed, so the job is offered | `confirm` in `packages/store/src/io/board/runs.js` |
| (none) | `offered` | the job is offered with the capabilities a runner needs | `offerTestJob` in `apps/cli/src/io/test/pull.js` |
| `offered` | `claimed` | a runner with every capability takes the lease | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `claimed` | a lapsed lease is taken by another runner, as the next attempt | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `receipt` | the holding runner posts its receipt | `postReceipt` in `packages/api/src/io/jobs.js` |
| `receipt` | `done` | the receipt is recorded and the lease released | `postReceipt` in `packages/api/src/io/jobs.js` |
| `claimed` | `runaway` | the job has been claimed gate.jobMaxAttempts times without a receipt, so it ends and the coordinator hears once | `endRunaway` in `packages/api/src/io/jobs.js` |
| `runaway` | `done` | the ended job is finished so no runner takes it again | `endRunaway` in `packages/api/src/io/jobs.js` |

### `check-baseline`: pulled check baseline

- **Id:** `baseline:<item>:<request>`. Created by `offerCheckBaseline` in `packages/api/src/io/baseline.js`.
- **Serves:** item whose frozen check is measured at main; the receipt is recorded on the item's pending baseline.
- **States:** `offered`, `claimed`, `receipt`, `runaway`, `done`. Terminal: `done`.
- **Lease:** LEASE_MS 120 s taken by the claiming runner and renewed by it; a lapsed lease is claimable again with no sweeper.
- **Ends when its item moves on:** n/a, at `applyCheckBaselineReceipt` in `packages/api/src/io/baseline.js`: a moved request refuses the result (stale); no driver ends the job on an item move
- **Harness:** `packages/board/tests/from-store/check-baseline-worker.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `offered` | add or edit offers the check at main's captured commit, or returns the open job for that request | `offerCheckBaseline` in `packages/api/src/io/baseline.js` |
| `offered` | `claimed` | a runner with every capability takes the lease | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `claimed` | a lapsed lease is taken by another runner, as the next attempt | `claimJob` in `packages/api/src/io/jobs.js` |
| `claimed` | `receipt` | the holding runner posts its receipt | `postReceipt` in `packages/api/src/io/jobs.js` |
| `receipt` | `done` | the receipt is recorded, applied to the item's baseline by applyCheckBaselineReceipt, and the lease released | `applyCheckBaselineReceipt` in `packages/api/src/io/baseline.js` |
| `claimed` | `runaway` | the job has been claimed gate.jobMaxAttempts times without a receipt, so it ends and the coordinator hears once | `endRunaway` in `packages/api/src/io/jobs.js` |
| `runaway` | `done` | the ended job is finished so no runner takes it again | `endRunaway` in `packages/api/src/io/jobs.js` |

### `screen`: keyed sprint screen

- **Id:** `screen:<commit>:<digest>@<base>`. Created by `runScreenJob` in `packages/drive/src/io/screen.js`.
- **Serves:** a submitted sprint item at its commit on the current base: the merge, static checks on its changed files, and secrets and hook rules re-checked by trusted code.
- **States:** `produce.started`, `part.<name>`, `result`. Terminal: `result`.
- **Lease:** LEASE_MS 120 s renewed every 5 s until the screen settles, with no stall bound.
- **Ends when its item moves on:** n/a, at `runScreenJob` in `packages/drive/src/io/screen.js`: keyed by commit, digest and base, so a moved item or base names a new screen; items not frozen at sprint are never screened
- **Harness:** `packages/drive/tests/io/screen.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `produce.started` | the first driver to screen a sprint item at this commit, digest and base takes the lease | `produceUnderLease` in `packages/drive/src/io/keyed.js` |
| `produce.started` | `result` | the scratch-tree merge, static checks and trusted re-check returned one green or red receipt | `produceUnderLease` in `packages/drive/src/io/keyed.js` |

### `pull-out`: sprint pull-out

- **Id:** `pull-out:<item>:<landed commit, 12 hex>`. Created by `runPullOutJob` in `packages/landing/src/io/step/pull.js`.
- **Serves:** an item whose landing is pulling: the lander reverts its landed commit on main and records pulled.
- **States:** `queued`, `reverted`, `pushed`, `blocked`, `done`. Terminal: `blocked`, `done`.
- **Lease:** none: one runPullOutJob call reverts, pushes and records in turn; a rerun finds the item no longer pulling.
- **Ends when its item moves on:** held, at `runPullOutJob` in `packages/landing/src/io/step/pull.js`: created only while the item's landing is pulling, and recordPulled refuses NOT_PULLING, so a moved item is never pulled twice; only a sprint item reaches pulling
- **Harness:** `packages/landing/tests/io/step/pull.test.js`.

| From | To | Trigger | Where |
|---|---|---|---|
| (none) | `queued` | the item's landing is pulling, so the lander creates its pull-out job at the landed commit and the fetched trunk | `runPullOutJob` in `packages/landing/src/io/step/pull.js` |
| `queued` | `blocked` | the revert of the landed commit conflicts on the trunk tip; the step names the conflicted paths and the landing stays pulling | `runPullOutJob` in `packages/landing/src/io/step/pull.js` |
| `queued` | `reverted` | revertLanded wrote the revert commit on the trunk tip | `runPullOutJob` in `packages/landing/src/io/step/pull.js` |
| `reverted` | `pushed` | pushTrunkThroughFence pushed the revert to trunk under the item's hop epoch | `runPullOutJob` in `packages/landing/src/io/step/pull.js` |
| `pushed` | `done` | recordPulled wrote the pulled event at the pushed revert, and the job finished | `runPullOutJob` in `packages/landing/src/io/step/pull.js` |

### Processes that are not job rows

| Process | What it does | Where | Serves | Harness |
|---|---|---|---|---|
| test-run | pullboard test --compare-main runs files on runners under a gate-slot lease; its queued run is the test-run job | `runTestFiles` in `packages/gate/src/io/test/run.js` | no item | `packages/gate/tests/fixtures/pipeline/e2e.js` |
| main-red refresh | refreshes main-red comparisons under a resource lease and a cache file; no job row | `refreshMainRedComparisons` in `packages/landing/src/io/main/red.js` | no item | NONE |
| sentinels | board sentinels run under an activeRun deadline of timeout + 10 s; no job row | `beginSentinelRun` in `packages/sentinels/src/io/main.js` | no item | NONE |
| seat heartbeat | a heartbeat row every 60 s; proves the seat alive and never selects or claims | `heartbeatSeat` in `packages/store/src/io/presence.js` | the seat | `apps/cli/tests/io/resume/heartbeat.test.js` |
| claim heartbeat | re-claims or re-reserves at half the lease while a queued gate runs; stops with ITEM_LEASE_LOST when the item is no longer claimed or submitted by this seat at its digest and commit | `createQueuedItemLease` in `packages/git/src/io/lease.js` | item claimed or submitted by this seat | `apps/cli/journeys/submit/handoff/queued.test.js` |
| landing lease | board_meta landing_lease, 120 s, renewed every 5 s by the lander | `landingLeaseMove` in `packages/store/src/logic/board/landing/lease.js` | one lander per board | `apps/lib/tests/landing/lease.test.js` |

## 3. What `next` hands out

Branches run in this order. P runs once per command; B is plain `next`, `--build` and `--wait`; C is `next --take` (and plain `next` when a main-red repair routes there); D is `next --verify`; E is the idle end. Fresh says whether the hand-out is re-checked where it is printed: guarded means re-checked inside the write transaction that claims or reserves; advisory means nothing is written and the later claim or reserve is guarded; stale means it can name an item that is no longer in the state shown.

| # | Path | Inspects | Returns | Side effects | Hands out | Fresh | Where |
|---|---|---|---|---|---|---|---|
| P1 | all | lapsed leased gate jobs | nothing | DJ15 fallback: ends stale and idle legacy gate jobs, drives at most one by one transition within 1 s | nothing | n/a | `fallbackReclaim` in `apps/cli/src/io/reclaim.js` |
| P2 | builder | an undelivered red queued gate for this seat | red queued gate on #N; #N stays claimed by you until <lease> | records delivery | `claimed` | stale (gap SM13) | `queuedReds` in `packages/store/src/io/queued/red.js` |
| B1 | builder --wait | an unread shout that asks this seat to act on #N | a shout asks you to act on #N | marks the inbox read | `open`, `claimed`, `submitted` | stale (gap SM7) | `takeWaitShouts` in `packages/activity/src/io/shouts.js` |
| B2 | builder | an ownership wait in this lane | #N waits on your ownership of ... | none | nothing | fresh | `nextWithProgress` in `apps/cli/src/io/commands/next.js` |
| B3 | builder | open main-red items main already passes | nothing | withdraws them as coordinator | nothing | fresh | `closePassingMainReds` in `packages/sandbox/src/io/take.js` |
| B4 | builder | a routable main-red repair with no mandatory review | switches to the next --take path | none | nothing | fresh | `mainRedBuildOffer` in `packages/sandbox/src/io/take.js` |
| B6 | builder | a mandatory review (plain next) and no own claim | next to verify: #N; reserved for you until ... | reserves a review | `submitted` | guarded | `reserveWithin` in `packages/store/src/io/board/reserve/review.js` |
| B7 | builder | this seat's own claim | you hold #N | parks it on unmet deps; opens the item folder; never renews the lease | `claimed` | stale (gap SM6) | `nextOnce` in `apps/cli/src/io/next.js` |
| B8 | builder | a review worth offering beside a build | review offered: #N; build available: ... | none (advisory) | `submitted`, `open` | advisory | `sayReviewOffer` in `apps/cli/src/io/next/say.js` |
| B9 | builder | nothing picked, another lane's pick, or a route mismatch | idle reason | next-idle event | nothing | n/a | `otherLaneWork` in `packages/moves/src/io/selection.js` |
| B10 | builder | a light item with no diagnosis and a light seat active | diagnose #N | none (advisory) | `open` | advisory | `nextPick` in `packages/moves/src/io/selection.js` |
| B11 | builder --wait | the pick is still open | available #N; claim it when ready | does not claim | `open` | advisory | `nextOnce` in `apps/cli/src/io/next.js` |
| B12 | builder | a live item folder for the pick | skipped #N | omits it and retries | nothing | n/a | `liveFolderRefusal` in `apps/cli/src/io/item/folder.js` |
| B13 | builder | the pick | claimed #N with criterion, check, brief and any returned red | claims in one write transaction | `open`, lapsed claim | guarded | `claimOrdered` in `apps/cli/src/io/claim.js` |
| C1 | take | a mandatory review and no held build | next to verify: #N | reserves a review | `submitted` | guarded | `nextTake` in `packages/sandbox/src/io/take.js` |
| C2 | take | main-red build routing | claimed #N, or an offer to another seat, or a release request | claims, wakes a routed seat, or releases ROUTED_ELSEWHERE | `open` | guarded | `nextTake` in `packages/sandbox/src/io/take.js` |
| C3 | take | held claim, held review, any review, infra-stopped claim, then a build | you hold #N; next to verify; claimed #N | renews a held review; reserves; claims; a held claim is not renewed | `claimed`, `submitted`, `open` | stale (gap SM6) | `dispatchWork` in `packages/store/src/io/eligibility.js` |
| D1 | reviewer | submitted heads that conflict with trunk | returned #N to its builder unreviewed | reopens, or shouts the live review holder once | nothing | guarded | `returnUnmergeable` in `packages/verify/src/logic/next.js` |
| D2 | reviewer | next --verify N | next to verify: #N | reserves that review | `submitted` | guarded | `nextReview` in `packages/verify/src/logic/next.js` |
| D3 | reviewer | the best eligible review | next to verify: #N, reserved for you until ... | reserves after re-checking status, commit and digest | `submitted` | guarded | `reserveChosen` in `packages/store/src/io/board/reserve/next.js` |
| E1 | all | nothing to do | plain next waits up to 90 s, then answers work (exit 0), board finished (exit 3) or IDLE_TIMEOUT (exit 4); next --no-wait answers at once; or NOTHING_FREE, REVIEW_NOT_READY, NEXT_TIMEOUT | next-idle event; the wait re-checks after 1, 2, 4, 8 and 16 s, then every 30 s, waking early on board and git file changes | nothing | n/a | `refuseNextIdle` in `apps/cli/src/io/next/steps.js` |

Every build claim and every review reservation is checked in one write transaction, so two seats never both win and no reviewer gets its own work. The stale branches only print: none of them writes a claim, but each can tell a seat to act on an item that has moved on.

## 4. What could happen

| Case | Today | Intended | Harness |
|---|---|---|---|
| two seats claim the same item | the claim move runs in one write transaction; the second gets HELD and next retries | same | `apps/lib/tests/claim.test.js` |
| two reviewers reserve the same item | reserveChosen re-checks status, commit and digest inside the transaction; the second gets REVIEW_HELD and retries | same | `packages/store/tests/io/board/reserve/next.test.js` |
| a reviewer is offered its own work | notBuilder and the session skip list refuse it in the transaction (SELF_VERIFY) | same | `apps/cli/journeys/verify/machine.test.js` |
| dead seat holding a claim | the lease runs out; readers see open; the next write frees it with builder first refusal | same | `apps/lib/tests/lapse/claim.test.js` |
| heartbeat-only claim (seat alive, no work) | a live holder heartbeat vetoes expiry; idle maintenance releases it after health.stuck | a heartbeat proves the seat, never the work; an untouched claim frees after its idle window | `apps/lib/tests/lapse/idle.test.js` |
| dead reviewer | the review job lapses after 2 minutes and the item is offered again | same | `packages/moves/tests/logic/moves/reserveNextReview/durable.test.js` |
| red gate | the hand-off ends red; the builder keeps the claim with a renewed lease and next tells it once | same | `apps/cli/tests/io/submit/red.test.js` |
| red notice after the claim lapsed | next still says the item stays claimed by you until a past time | the notice reads the live lease and says the claim lapsed | `packages/gate/tests/fixtures/pipeline/red-notice-after-the-claim-lapsed.js` |
| a red from an older head shown at claim | returnedRecord shows the newest red or infrastructure gate without matching the current commit | only a red at the item's current commit is shown | `packages/gate/tests/fixtures/pipeline/a-red-from-an-older-head-shown-at-claim.js` |
| main moved while an item was in review | a clean move keeps the verdict; a real conflict reopens the item naming the file | same | `apps/cli/journeys/land/merge.test.js` |
| main moved after acceptance, before landing | the land job merges on the moved trunk and checks there; a red or a conflict leaves trunk where it was | same | `apps/lib/tests/durable/land.test.js` |
| gate driver lease lost | a refused renewal retakes the lease on the next tick | same, but only while its item still is in its serving state | NONE |
| gate driver killed | the gate is requeued on the same candidate within seconds, with no builder red | same | NONE |
| live driver mistaken for dead | a sweep never declares a live, same-incarnation driver dead for a lapsed lease alone | same | NONE |
| runner lost mid-shard | the idle probe stops the orphan worker; the gate requeues with attempt + 1; three infrastructure stops end it | same | `apps/runner/tests/io/pipeline/worker.test.js` |
| seat runs a stale CLI | a worktree runs the main checkout's current CLI | same | `apps/cli/journeys/worktree/current.test.js` |
| landing crash | killing the lander at any stage lets the next accept land both items without manual recovery | same | `apps/cli/journeys/land/main.test.js` |
| two landers | the board landing lease admits one; nothing else can block the holder's heartbeat | same | `apps/lib/tests/landing/lease.test.js` |
| a reject or reopen during landing | every landing step re-checks verified at the commit, so the item drops out of the batch | same, proven between select and merge | `packages/gate/tests/fixtures/pipeline/a-reject-or-reopen-during-landing.js` |
| withdrawal mid-gate | the hand-off record ends withdrawn and its ticket is dropped, but a running driver is not stopped and runs to its verdict | the driver ends at its next renewal tick | `apps/cli/journeys/verify/machine.test.js` |
| reopen or reject mid-gate | next skips a gate older than the reopen; the driver keeps running | the driver ends at its next renewal tick | `packages/store/tests/io/board/next/gate.test.js` |
| new head submitted while a gate runs | the old worker is signalled, its slot freed and the new head queued | same | `apps/cli/journeys/submit/handoff/queued.test.js` |
| lapsed gate job whose item moved on (zombie) | a fallback pass ends legacy kind gate rows | every job kind ends at once when its item leaves its serving state | `apps/cli/tests/io/submit/handoff.test.js` |
| review held on an item that was withdrawn or verified | the review job is not released; a heartbeating reviewer keeps extending it | a verdict, withdraw or reopen releases it in the same transaction | `packages/gate/tests/fixtures/pipeline/review-held-on-an-item-that-was-withdraw.js` |
| next resumes a claim that changed in the same moment | you hold #N prints from the read snapshot | re-read in the transaction that prints | `packages/gate/tests/fixtures/pipeline/next-resumes-a-claim-that-changed-in-the.js` |
| a shout names an item this seat cannot act on | next --wait returns a shout asks you to act on #N only for an item open in the seat's lane, claimed by it or reservable by it | same | `packages/gate/tests/fixtures/pipeline/a-shout-names-an-item-this-seat-cannot-a.js` |
| pullboard merged run twice | the same commit is a no-op naming the record; a different commit is refused MERGED_ALREADY and nothing is overwritten | same | `packages/gate/tests/fixtures/pipeline/pullboard-merged-run-twice.js` |
| board restored from an export with an undeclared status | the import refuses it UNDECLARED_STATE before it inserts any row | same | `packages/gate/tests/fixtures/pipeline/board-restored-from-an-export-with-an-un.js` |
| queued main-test job never driven | stays queued with no end | driven or ended within its lease | `packages/gate/tests/fixtures/pipeline/queued-main-test-job-never-driven.js` |
| landing run fails or its proof is not green | the job is lease-freed but never done; nothing lists it again | it ends failed and done | `packages/gate/tests/fixtures/pipeline/landing-run-fails-or-its-proof-is-not-gr.js` |
| machine sleeps past every lease | every lease lapses at once; the next command's fallback and the drain retake them | same, with no job driven for an item that moved on meanwhile | `packages/gate/tests/fixtures/pipeline/machine-sleeps-past-every-lease.js` |
| board write contention | a write holds the board lock under 1 s past slow commands, readers, gate workers and dead holders | same | `packages/gate/tests/fixtures/pipeline/board/write.js` |
| the P7 chaos test | SPEC P7 names test/durable-chaos-26.test.js as its gate; the file does not exist | the chaos test kills drivers at random and asserts each job finishes once | NONE |

## 5. Gaps

Ordered by severity. Each is a brief the coordinator can file as it stands; a test marked (new) does not exist yet.

- **SM2 (high): the fallback lists only kind gate.** Files: `packages/drive/src/io/reclaim.js`, `apps/cli/src/io/reclaim.js`. Test: `apps/cli/tests/io/submit/handoff.test.js`. Criterion: lapsedGateJobs lists kinds gate and gate-drive; a lapsed gate-drive job whose hand-off is ended, or whose item left its serving state, ends stale on the next next or status, never driven.
- **SM3 (high): a running hand-off resumes with no item check.** Files: `packages/store/src/io/submit/handoff/retry.js`. Test: NONE. Criterion: startSubmitHandoff on a running record checks the item is claimed by the record's seat at its digest, as it does for a queued one, and refuses SUBMIT_HANDOFF_CHANGED otherwise; the worker then ends the job.
- **SM4 (high): the fallback's serving predicate is wrong for pre-submit gates.** Files: `apps/cli/src/io/reclaim.js`. Test: `apps/cli/tests/io/submit/handoff.test.js`. Criterion: the active predicate takes the hand-off record: a queued or running gate serves claimed by its seat at its digest, and only a post-submit job serves submitted at its commit; a pre-submit gate for a claimed item is never ended stale.
- **SM5 (medium): review jobs outlive their item's review.** Files: `packages/jobs/src/io/review.js`, `packages/store/src/io/board/review/lease.js`, `packages/store/src/io/board/verify.js`. Test: `packages/moves/tests/logic/moves/reserveNextReview/durable.test.js`. Criterion: verify, withdraw and reopen release the item's review job (step released, done) in the same transaction; reclaimLapsedReviews never extends a lease whose item is not submitted.
- **SM6 (medium): next resumes a held claim from a snapshot.** Files: `apps/cli/src/io/next.js`, `packages/store/src/io/eligibility.js`. Test: test/next-held-claim-fresh.test.js (new). Criterion: next and next --take print you hold #N only after re-reading, in the board read that prints, that #N is claimed by this seat with a live lease; otherwise they fall through to selection.
- **SM7 (medium): next --wait shouts can hand out any item.** Files: `packages/activity/src/io/shouts.js`. Test: test/next-wait-shout-scope.test.js (new). Criterion: a shout ends next --wait with a shout asks you to act on #N only when #N is open in this seat's lane, claimed by this seat, or reservable by it; any other shout is printed and the wait continues.
- **SM8 (medium): landing jobs and freed gate drivers never reach done.** Files: `packages/drive/src/io/landing.js`, `packages/land/src/io/sequence.js`. Test: test/jobs-reach-done.test.js (new). Criterion: a failed landing run, a finish sequence stopped by LAND_PROOF_NOT_GREEN, and a gate driver freed by a signal each end with a failed or ended step and done, so no job row is left unowned and not done.
- **SM9 (medium): queued main-test jobs have no driver.** Files: `packages/landing/src/io/main/red/receipt.js`, `packages/drive/src/io/main/red.js`. Test: test/main-test-job-ends.test.js (new). Criterion: a main-test job queued by receiptComparison is driven to a receipt or ended within one drain pass after its lease would lapse.
- **SM10 (medium): pullboard merged runs twice.** Files: `packages/store/src/io/board/merged.js`. Test: test/merged-twice.test.js (new). Criterion: merged on an item that already has item_merged_commit refuses ALREADY_MERGED unless it names the same commit, which writes nothing.
- **SM12 (medium): machine acceptance skips the accept guards.** Files: `packages/verify/src/io/machine.js`. Test: test/machine-verification-guards.test.js (new). Criterion: acceptMachineSubmission passes the accept move's state and notBuilder checks, and refuses NOT_SUBMITTED for an item that left submitted.
- **SM13 (low): the red notice ignores a lapsed claim.** Files: `packages/store/src/io/queued/red.js`. Test: test/queued-red-notice-lease.test.js (new). Criterion: queuedReds reads the item through current(), and the notice says the claim lapsed when it did.
- **SM14 (low): a returned red is not tied to the current head.** Files: `packages/store/src/io/board/next.js`. Test: test/next-returned-red-head.test.js (new). Criterion: returnedRecord shows a red or infrastructure gate only when its commit and digest match the item's current head.
- **SM15 (low): board import accepts undeclared statuses.** Files: `packages/store/src/io/exchange.js`. Test: test/import-undeclared-status.test.js (new). Criterion: restoreDocument refuses UNDECLARED_STATE for any item_status not in STATES before it inserts.
- **SM16 (low): gate-verdict jobs never check their item.** Files: `packages/gate/src/io/main/verdict.js`. Test: test/gate-verdict-item-state.test.js (new). Criterion: finishAwaitingVerdicts ends a job whose item is no longer submitted at its candidate with a withdrawn step and writes no verdict.
- **SM17 (low): the P7 chaos gate is missing.** Files: test/durable-chaos-26.test.js (new). Test: test/durable-chaos-26.test.js (new). Criterion: the chaos test SPEC P7 names exists: it kills drivers and runner channels at random points and asserts every job finishes exactly once.
