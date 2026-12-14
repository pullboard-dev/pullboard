/** Review reservations as job leases: reserve, renew, reclaim on the 2-minute rule [C7]. */
import { Refused } from "../../../kernel/light.js";
import { LEASE_MS } from "../logic/rules.js";
import { createJob } from "./store.js";
import { writeStep } from "./store.js";
import { jobView } from "./store.js";
import { atomically } from "./store.js";
import { takeJob } from "./lease.js";
import { renewLease } from "./lease.js";
import { finishJob } from "./lease.js";

/**
 * The job id that carries an item's review reservation.
 *
 * @param {number} item
 * @returns {string}
 */
export function reviewJobId(item) {
  if (!Number.isInteger(item) || item < 1) throw new Refused('REVIEW_ITEM', 'A review reservation needs an item number: pass the item id.');
  return `review:${item}`;
}

/**
 * Reserve an item's review for a reviewer: a lease on the item's review job. Fails while another reviewer's lease is live.
 *
 * Why: a reservation held by a process that died used to keep an item "in review" for hours; as a lease it frees itself.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} item
 * @param {string} reviewer
 * @param {{now?: number, leaseMs?: number}} [options]
 * @returns {{reserved: boolean, holder: string|null}}
 */
export function reserveReview(db, item, reviewer, { now = Date.now(), leaseMs = LEASE_MS } = {}) {
  if (!reviewer) throw new Refused('REVIEW_RESERVER', 'A review reservation needs a reviewer: pass the agent id.');
  const id = reviewJobId(item);
  createJob(db, { id, kind: 'review', item, now });
  const { taken, job } = takeJob(db, id, reviewer, { now, leaseMs });
  if (taken) writeStep(db, id, 'reserved', { reviewer }, { seq: job.attempt, now });
  return { reserved: taken, holder: taken ? reviewer : job.leaseOwner };
}

/**
 * Renew a reviewer's reservation: the reviewer's heartbeat. False when the lease lapsed or moved to another reviewer.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} item
 * @param {string} reviewer
 * @param {{now?: number, leaseMs?: number}} [options]
 * @returns {boolean}
 */
export function renewReview(db, item, reviewer, { now = Date.now(), leaseMs = LEASE_MS } = {}) {
  return renewLease(db, reviewJobId(item), reviewer, { now, leaseMs });
}

/**
 * Reclaim every review reservation whose lease lapsed: record a `lapsed` step naming the silent reviewer and clear the
 * holder, so the item is offered again. A reservation renewed in the meantime is left alone.
 *
 * Why `seen`: a reviewer's heartbeat lives off the board, so the board reads it here. A reviewer seen within the lease
 * window is not silent: its lease is extended to that sighting plus the window, if its item is `submitted`.
 *
 * Why `silentMs`: the lease lasts as long as the reservation, so a reviewer whose agent is gone is reclaimed by its
 * silence instead: with silentMs set, a live lease whose reviewer was last seen silentMs ago or more (or never) is
 * reclaimed too, if its item is `submitted`. A reviewer whose agent runs keeps beating, so it keeps the lease [C7,V15,#43].
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{now?: number, leaseMs?: number, seen?: (reviewer: string) => number|null, submitted?: (item: number) => boolean, silentMs?: number|null}} [options] -
 *   seen: the reviewer's last heartbeat (epoch ms) or null; silentMs: the silence that ends a live lease, or null for none.
 * @returns {{item: number, reviewer: string, lapsedMs: number}[]} The reservations reclaimed by this pass.
 */
export function reclaimLapsedReviews(db, { now = Date.now(), leaseMs = LEASE_MS, seen = () => null, submitted = () => true, silentMs = null } = {}) {
  const rows = db.prepare("SELECT job_id, job_item, job_attempt, job_lease_owner, job_lease_until FROM job WHERE job_kind = 'review' AND job_lease_owner IS NOT NULL AND (job_lease_until < ? OR ?) ORDER BY job_lease_until").all(now, silentMs === null ? 0 : 1);
  const reclaimed = [];
  for (const row of rows) {
    const sighting = seen(row.job_lease_owner);
    let lapsedMs = now - row.job_lease_until;
    if (row.job_lease_until >= now) {
      if ((Number.isFinite(sighting) && now - sighting < silentMs) || submitted(row.job_item) !== true) continue;
      lapsedMs = Number.isFinite(sighting) ? now - sighting : 0;
    } else if (Number.isFinite(sighting) && sighting <= now && sighting + leaseMs >= now && submitted(row.job_item) === true) {
      db.prepare('UPDATE job SET job_lease_until = ? WHERE job_id = ? AND job_lease_owner = ?').run(sighting + leaseMs, row.job_id, row.job_lease_owner);
      continue;
    }
    // A live lease ended by silence is ended outright, as releaseReview ends one, so the next reviewer can take it now.
    const cleared = db.prepare('UPDATE job SET job_lease_owner = NULL, job_lease_until = ?, job_attempt = job_attempt + 1, job_updated = ? WHERE job_id = ? AND job_lease_owner = ? AND job_lease_until = ?')
      .run(row.job_lease_until >= now ? 0 : row.job_lease_until, now, row.job_id, row.job_lease_owner, row.job_lease_until);
    if (cleared.changes !== 1) continue;
    const lapse = { item: row.job_item, reviewer: row.job_lease_owner, lapsedMs };
    writeStep(db, row.job_id, 'lapsed', lapse, { seq: row.job_attempt, now });
    reclaimed.push(lapse);
  }
  return reclaimed;
}

/**
 * End an item's review job whoever holds it: a live holder gets a `released` step, then the job is done (SM5).
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} item
 * @param {{now?: number}} [options]
 * @returns {string|null} The reviewer whose lease ended, or null.
 */
export function releaseReview(db, item, { now = Date.now() } = {}) {
  return atomically(db, () => {
    const job = jobView(db, reviewJobId(item));
    if (!job || job.step === 'done') return null;
    const owner = job.leaseOwner;
    if (owner) {
      db.prepare('UPDATE job SET job_lease_owner = NULL, job_lease_until = 0, job_attempt = job_attempt + 1, job_updated = ? WHERE job_id = ?').run(now, job.id);
      writeStep(db, job.id, 'released', { reviewer: owner }, { seq: job.attempt, now });
    }
    finishJob(db, job.id, '', { now });
    return owner;
  });
}

/**
 * Who holds an item's review at `now`: the live reviewer, or null when the item is open for review.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} item
 * @param {{now?: number}} [options]
 * @returns {{offered: boolean, holder: string|null, lapses: {reviewer: string, lapsedMs: number, at: number}[]}}
 */
export function reviewOffer(db, item, { now = Date.now() } = {}) {
  const job = jobView(db, reviewJobId(item));
  if (!job) return { offered: true, holder: null, lapses: [] };
  const live = job.leaseOwner !== null && job.leaseUntil >= now;
  const lapses = job.steps.filter(step => step.name === 'lapsed').map(step => ({ reviewer: step.payload.reviewer, lapsedMs: step.payload.lapsedMs, at: step.at }));
  return { offered: !live, holder: live ? job.leaseOwner : null, lapses };
}
