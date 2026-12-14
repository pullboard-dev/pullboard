# Architecture

How Pullboard is built: the cells its code is cut into, how a judgement about code is made and reused, how long-running work survives a crash, and how work reaches main. Each rule here is one the code follows today, and names the file or check that makes it true.

The item and job state machines are in [lifecycles.md](lifecycles.md).

## The parts

- **The CLI** (`apps/cli`): every command agents and the person run.
- **The board**: one SQLite file in the repository's git common directory, shared by every worktree and never committed.
- **Runners** (`apps/runner`): machines that run gates, tests and landings. With none set up, the local machine is the runner.
- **The view** (`apps/view`): the local page, a client of the local API in [api.md](api.md).

## Cells

The code is a set of cells: every app under `apps/` and every package under `packages/`. `apps/` holds what runs, and nothing imports an app; `packages/` holds what apps use. A cell's front door is its `index.js`, which only re-exports. A cell has its own tests and no metadata file: its name is its folder, its purpose is its front door's comment, and its owner is the lane whose folders include it. The design rules are the CD and CS rows in `DOCTRINE.md`.

Work is cut so that an item changes one cell where it can. Two changes in flight collide only when they share files, so one-cell items keep collisions rare, and the number of agents that can work at once grows with the number of cells instead of being capped by the busiest files.

### Standing rules and the check that enforces each

Each rule names the static check that refuses its breach, as `check: <name>`, and the file that holds it. A name is one in `pullboard doctor`'s static registry; a name after a slash is one of the cell lints' counters. `apps/cli/journeys/docs/cells.test.js` keeps this list and the registry in step.

- A cell is a folder: the folder that holds a file names its cell, and a file outside every cell or the root allowlist is refused (`packages/codemap/src/logic/allowlist.js`, `packages/codemap/src/logic/layout.js`). check: cell-lints/strays
- Cells import each other only through the front door: a deep import into another cell's `src` is refused (`packages/gate/src/io/edges.js`). check: cells-edges
- The allowed cross-cell edges are one declared rule: an undeclared new import is refused (`packages/codemap/data/ceilings/allowed-edges.json`). check: cells-edges
- No import cycle between cells: an edge that closes a cycle is refused (`packages/codemap/src/io/cell/lints.js`). check: cell-lints/cycles
- The shim ratchet: re-export shims only fall, never grow (`packages/codemap/src/io/cell/lints.js`). check: cell-lints/shims
- File size caps: 500 lines is the aim and 1,500 the hard maximum, and an oversized file takes no added lines (`packages/codemap/src/io/cell/lints.js`). check: cell-lints/fileSize

The durable-work cells import top-down only: `land` uses `receipt`, `jobs` and `pin`; `drive` uses `jobs`, `transport`, `receipt` and `pin`; `receipt` and `transport` use `pin`; `jobs` and `pin` use only the kernel, the store and git. No package imports `drive` or `land`. `packages/codemap/tests/io/rfc-0008-edges.test.js` holds the plan to this table.

## Proof: receipts and seals

Every judgement about code is a receipt (`packages/receipt`).

- **Judgement is pure.** A gate's collected results are judged in five sections, in order: static, criterion, proof, cells and comparison. Each comes to pass, fail, skip or infra. The judge reads no file, clock, board or process, so the same results always give the same receipt (`packages/receipt/src/logic/judge.js`).
- **Missing is never a pass.** A missing or malformed section is infra. The verdict is red if any section failed, else infra if any was lost, else green. A result in which every section skipped is red (`ALL_SKIP`). Only a red sends an item back to its builder; an infra outcome is retried by the job that ran it.
- **The verdict comes first.** It is written before caches, accounting and logs run, and they can never change it.
- **A receipt is keyed by three tree ids:** the candidate's tree, the base's tree and the tooling pin's tree (`receiptKey` in `packages/receipt/src/logic/reuse.js`). Commit ids, branch names, paths and hosts are never part of a key, so the same content on two machines has the same key.
- **The tooling pin** is the tree of the last landing (`packages/pin/src/io/tooling.js`). Every job runs that tooling, whatever a seat has checked out; with no pin yet, the tooling is the candidate's own tree.
- **Reuse is exact.** Review and landing reuse a green receipt only when candidate, base and tooling all match (`reusable` in `packages/receipt/src/logic/reuse.js`). Anything else runs again, with the reason recorded (`BASE_MOVED`, `TOOLING_CHANGED`, and so on).
- **Runner results are signed.** A runner signs each result file it returns. A missing or bad signature is `import.invalid`, an infra outcome, never red (`packages/receipt/src/logic/signed.js`).

A cell's seal is its verdict keyed to a content hash of its files plus those of the front doors it imports (`packages/gate/src/io/seals.js`). Invalidation is computed, never judged: a change unseals exactly the cells whose hash it changes, through the import graph, and submit runs only the tests of the cells it unseals. The seal store sits beside the board in the git common directory, so every worktree shares one record.

## Jobs and leases

No process is load-bearing. Every activity that takes time (a gate, a landing, a test run, a derived result) is a job row on the board (`packages/jobs`):

- **Steps are append-only** rows, unique on job, name and sequence. Writing a step that exists writes nothing and returns the stored payload, so a resumed driver can replay any step without doubling an event (`packages/jobs/src/io/store.js`).
- **Payloads name inputs by id:** commit and tree ids, runner, shard list, receipt id. Temporary copies are caches named by tree id and rebuilt when missing (`packages/pin`).
- **A lease is 2 minutes** (`LEASE_MS` in `packages/jobs/src/logic/rules.js`). A driver takes a job in one statement that succeeds only where the lease has lapsed, so two drivers never both win. The holder renews every 5 seconds (`packages/drive/src/io/drain.js`); a job whose lease lapses is free for any driver.
- **A stalled job shows as stalled.** `show` and `status` print a job whose lease lapsed as "stalled (reclaimable)" with its age, never as running (`packages/jobs/src/logic/panel.js`).
- **Infra retries are bounded.** A lost runner or lapsed lease requeues the job and keeps every finished shard; past the retry limit the job ends `GATE_INFRA_EXHAUSTED` (`packages/drive/src/io/once.js`).

Runners are reached two ways: over SSH for registered machines, and by pull, where a runner asks the board for a job (`POST /api/v1/boards/:board/jobs`), runs the project's own command and posts a signed receipt. A job never knows which way its shards ran.

## Resources

A resource has a name, a capacity, a scope (machine, repo or board) and a queue. Taking a full resource puts the taker in line, first come first served, and tells it what it waits behind. A holder holds it under a lease, so a holder that dies frees it when the lease lapses. The first resource is the gate: each gate run takes one of its machine's gate slots, two by default (`gateSlots` in `pullboard settings`), and a cached pass takes none. The rows are Q1 to Q4 in `SPEC.md`.

## Landing on the exact tree

Main moves only to a tree that was proven as it lands (SPEC rows V34 to V38, `packages/landing/src/io/exact.js`):

1. **Stage.** The lander merges the batch onto main's tip and records the tree id main will point to. A landing's proof is keyed by that tree; an item's tip and a past main are only inputs.
2. **Prove.** Static checks run on that tree, then each changed cell's tests. The first red stops the proof and is named. A red file gets one rerun on the same tree; it counts as a flake only when the rerun is green and main holds a green receipt for that file.
3. **Move.** Main moves by compare-and-set from the tip the batch was staged on. If main moved first, the batch restages and proves again, up to 3 times (`RESTAGE_LIMIT`), then yields its turn.

The exact-tree record holds the tree id, the tooling pin, the cells run and the result, and `pullboard show <id>` prints it beside the landing. With `landing.exactTreeCheck` on (off by default), the store refuses to move main to any tree without a green exact-tree record, whichever path moves it: the lander, a pull-out revert or a coordinator commit.

## Local main-facts cache

Facts derived from main are cached in a private SQLite file in the Git common directory, holding current main and the 8 most recent commit groups.
`PULLBOARD_MAIN_FACTS_MAX_BYTES` caps its size (default 512 MiB, minimum 16384); `PULLBOARD_MAIN_FACTS_RECENT_COMMITS` sets how many recent groups it keeps (1 to 1000). Invalid values use the defaults.
If the cache is missing, busy or cannot write, the facts are derived without it; the board keeps working and nothing it decides changes.

## Pipeline hops: Build → Gate → Review → Land

Every item travels the same hops from claim to merged. Each row below names the invariant the hop must keep, the harness that proves it, and the live receipt that shows it in production. A harness runs real git, a real SQLite board and real child processes in its own temp folders, never in a checkout, and its after-hook fails it if any process it started is still alive. NONE means no harness exists yet: that is real debt, not a pass. A row is current only when its harness passes and the live receipt agrees.

`node packages/gate/src/io/matrix.js --live` runs every harness under `packages/gate/tests/fixtures/pipeline/` one after another and prints this matrix with PASS, FAIL or NONE and each timing; `--json` prints the same rows for a view screen. A repro row names the fix commit it must fail before: `node packages/gate/src/io/matrix.js --only <harness> --against <commit>^` runs it on the older tree. The harnesses are slow and are not part of the gate; `packages/gate/tests/io/matrix.test.js` keeps this table, the harness files and the runner in step.

| Hop | Invariant | Harness | Live receipt | Status |
|---|---|---|---|---|
| <a id="hop-claim"></a>claim | A claim leases the item to one seat and freezes its criterion. | `packages/gate/tests/fixtures/pipeline/e2e.js` (8 Nov): `claim` on a scratch board, 1-4 s | none | PASS |
| <a id="hop-submit-queued"></a>submit → queued | Submit returns with the gate queued on the submitted commit; it never waits on the gate. | `packages/gate/tests/fixtures/pipeline/e2e.js` (8 Nov): returns `queued: true` in 3-6 s | queued p50 18.6 s over 50 gates | PASS |
| <a id="hop-analysis-on-runner"></a>analysis job on runner | Authorization, cells, doctrine and static run as one runner job and return their artifact. | `packages/gate/tests/fixtures/pipeline/analysis-on-runner.js` (12 Nov), on a counting stand-in runner: one runner job for the four parts | remote-analysis p50 3m38s over 17 gates | PASS |
| <a id="hop-runner-admission"></a>runner admission | With a free slot, a gate is admitted to a runner in under 1 s. | `packages/gate/tests/fixtures/pipeline/budget.js` (8 Nov), on the repo's local SSH stand-in runner: admitted in 121 ms | admission p50 1.8 s over 29 gates | PASS, live disagrees |
| <a id="hop-orphan-worker"></a>orphaned runner worker is reclaimed | The idle probe stops a runner worker its controller no longer names and proves the runner idle again. | `apps/runner/tests/io/pipeline/worker.test.js` (8 Nov), repro, fails on `6166bf85ca^`: real worker processes on a local runner root, the orphan gone in 0.3-2 s | none | PASS |
| <a id="hop-ready-budget"></a>dispatch → READY | A dispatch reaches READY on its first attempt with a full startup budget, even after a long analysis. | `packages/gate/tests/fixtures/pipeline/budget.js` (8 Nov), repro, refused RUNNER_WAIT_DEADLINE on `8f7c4c7024^`: one dispatch, green, no runner held | 17 admission-deadline readiness misses | PASS, live disagrees |
| <a id="hop-proof-lanes"></a>proof shards: at most 3 lanes | One gate runs at most 3 runner-controllers at once, however many slots are free. | `packages/gate/tests/fixtures/pipeline/lanes.js` (8 Nov), repro, 13 at once on `cc0a573570^`: 3 with 13 free slots | none | PASS |
| <a id="hop-runner-spec"></a>proof shards: spec under 1 MiB | A runner request naming every test file of this repository builds a spec under 1 MiB. | `apps/runner/tests/io/pipeline/spec.test.js` (8 Nov), repro, refused RUNNER_REQUEST_LIMIT on `2640738102^`: 58 KiB for 1,445 files | none | PASS |
| <a id="hop-test-receipt"></a>test run → receipt | A green gate leaves a proof receipt naming the submitted commit. | `packages/gate/tests/fixtures/pipeline/e2e.js` (8 Nov): release to green with its receipts in 6-16 s | result p50 737 ms over 29 gates | PASS |
| <a id="hop-green-review"></a>green → review | A green gate puts the item in review, waiting on an independent reviewer. | `packages/gate/tests/fixtures/pipeline/e2e.js` (8 Nov): submitted (in review) | none | PASS |
| <a id="hop-accept-merged"></a>accept → landing batch → merged | An accept lands through a batch: main moves to the recorded merge and is pushed. | `packages/gate/tests/fixtures/pipeline/e2e.js` (8 Nov): accept, then `pullboard land`, in 5-19 s | none | PASS |
| <a id="hop-landing-reopen"></a>reject or reopen during landing | An item reopened between selection and merge drops out of the landing batch: main never takes its commit and it records no merge. | `packages/gate/tests/fixtures/pipeline/a-reject-or-reopen-during-landing.js` (12 Nov): reopen while the landing gate holds | none | PASS |
| <a id="hop-shout-scope"></a>a shout names an item this seat cannot act on | A shout ends next --wait only for an item open in the seat's lane, claimed by it or reservable by it; any other shout is printed and the wait goes on. | `packages/gate/tests/fixtures/pipeline/a-shout-names-an-item-this-seat-cannot-a.js` (12 Nov): a shout naming another lane's item, then one naming its own | none | PASS |
| <a id="hop-next-claim-fresh"></a>next resumes a claim that changed in the same moment | next prints you hold #N only after re-reading that the seat holds #N with a live lease; a lapsed lease selects again. | `packages/gate/tests/fixtures/pipeline/next-resumes-a-claim-that-changed-in-the.js` (13 Nov): a claim printed held, then its lease lapses | none | PASS |
| <a id="hop-merged-twice"></a>pullboard merged run twice | A second merged for a recorded item appends nothing and names the record; a different commit is refused MERGED_ALREADY. | `packages/gate/tests/fixtures/pipeline/pullboard-merged-run-twice.js` (12 Nov): forced merge twice, then a different commit | none | PASS |
| <a id="hop-command-latency"></a>board command latency | Seat commands answer in under 200 ms, and none loads more modules than its ratcheted ceiling. | `packages/gate/tests/fixtures/pipeline/board/commands.js` (9 Nov), the check the main audit runs, `node packages/gate/src/io/matrix.js --only board-commands`: warm medians show 109 ms, whoami 175 ms, inbox 186 ms, status 221 ms, claim 313 ms, next 410 ms; 1,415-1,674 modules each in a fresh process | `pullboard status` 6 min on this board before its disk walk left the command | FAIL: status, claim and next over 200 ms |
| <a id="hop-board-write"></a>board write never queues | A write in a busy checkout answers, and holds the board lock under 1 s, past a slow same-session command, a long reader, a gate worker and dead holders. | `packages/gate/tests/fixtures/pipeline/board/write.js` (9 Nov), repro, fails on `58f204a4af^` (the add waits behind the slow command): see the commit for timings | none | PASS |
| <a id="hop-import-undeclared"></a>board restored from an export with an undeclared status | An import whose item row carries an undeclared status is refused UNDECLARED_STATE before anything is inserted. | `packages/gate/tests/fixtures/pipeline/board-restored-from-an-export-with-an-un.js` (12 Nov): a forged status refused, the unchanged export restored | none | PASS |
| <a id="hop-red-at-head"></a>red gate at the current head is shown at claim | A red gate is handed back at claim when it ran on the item's current commit. | `packages/gate/tests/fixtures/pipeline/a-red-from-an-older-head-shown-at-claim.js` (13 Nov) | none | PASS |
| <a id="hop-red-older-head"></a>red gate from an older head is not shown at claim | A red gate that ran on an older head is never handed back once the item moved to a new commit. | `packages/gate/tests/fixtures/pipeline/a-red-from-an-older-head-shown-at-claim.js` (13 Nov) | none | PASS |
| <a id="hop-landing-run-throws"></a>landing run that throws ends failed | A landing run that throws ends failed with its lease freed, and the next landing starts. | `packages/gate/tests/fixtures/pipeline/landing-run-fails-or-its-proof-is-not-gr.js` (13 Nov) | none | PASS |
| <a id="hop-landing-run-stalled"></a>landing run with a stalled batch ends failed | A landing run whose batch stalled, so its proof is not green, ends failed with its lease freed. | `packages/gate/tests/fixtures/pipeline/landing-run-fails-or-its-proof-is-not-gr.js` (13 Nov) | none | PASS |
| <a id="hop-sleep-past-leases"></a>machine sleeps past every lease | After a sleep past every lease, the fallback ends the job whose item moved on and drives only the live one. | `packages/gate/tests/fixtures/pipeline/machine-sleeps-past-every-lease.js` (13 Nov) | none | PASS |
| <a id="hop-main-test-offered"></a>queued main-test job is offered or ended | A queued main-test job is offered at its main commit, or ended unoffered with why: none stays queued. | `packages/gate/tests/fixtures/pipeline/queued-main-test-job-never-driven.js` (13 Nov) | none | PASS |
| <a id="hop-main-test-lapsed"></a>taken main-test job is renewed or lapses | A main-test job a runner took is renewed while it runs, and listed as lapsed once its lease runs out. | `packages/gate/tests/fixtures/pipeline/queued-main-test-job-never-driven.js` (13 Nov) | none | PASS |
| <a id="hop-red-notice-live"></a>red notice for a live claim | A red notice for a live claim says it stays claimed until the lease. | `packages/gate/tests/fixtures/pipeline/red-notice-after-the-claim-lapsed.js` (13 Nov) | none | PASS |
| <a id="hop-red-notice-lapsed"></a>red notice after the claim lapsed | A red notice read after the lease ran out says the claim lapsed, never that it stays claimed. | `packages/gate/tests/fixtures/pipeline/red-notice-after-the-claim-lapsed.js` (13 Nov) | none | PASS |
| <a id="hop-review-held-verdict"></a>review job ends with a verdict | A verdict ends the item's review job in the same transaction, freeing its lease. | `packages/gate/tests/fixtures/pipeline/review-held-on-an-item-that-was-withdraw.js` (13 Nov) | none | PASS |
| <a id="hop-review-held-withdraw"></a>review job ends with a withdraw | A withdraw ends the item's review job in the same transaction, freeing its lease. | `packages/gate/tests/fixtures/pipeline/review-held-on-an-item-that-was-withdraw.js` (13 Nov) | none | PASS |
| <a id="hop-review-held-reopen"></a>review job ends with a reopen | A reopen ends the item's review job in the same transaction, freeing its lease. | `packages/gate/tests/fixtures/pipeline/review-held-on-an-item-that-was-withdraw.js` (13 Nov) | none | PASS |
