import { AUTOMATIC_DISPATCH_ENGINE } from "../../../../state/browser.js";
/** Durable work-health observations, separate from the person's decisions [A6,H16]. */
import { Refused } from "../../../../kernel/light.js";
import { CPU_SENTINEL_ENGINE } from "../../../../state/browser.js";

/** The allocated engine for ordered sentinel observations; earlier moves keep their meaning. */
import { HEALTH_SENTINEL_ENGINE } from "../../../../state/browser.js";

import { HEALTH_CAP_ENGINE } from "../../../../state/browser.js";

import { HEALTH_QUIET_ENGINE } from "../../../../state/browser.js";
import { HEALTH_EPISODE_ENGINE } from "../../../../state/browser.js";

/** The most stuck or resolved notices one health run shouts one by one (#940). */
export const HEALTH_SHOUT_CAP = 10;

/** Pending CPU deliveries require an engine that can preserve their durable queue [A6,H16]. */
export function hasPendingCpuNotices(board) {
  if (!board) return false;
  const last = board.db.prepare("SELECT event_detail FROM event WHERE event_kind = 'health-scan' ORDER BY event_id DESC LIMIT 1").get();
  return Boolean(last && JSON.parse(last.event_detail).pendingCpu?.length);
}

/** A capped coordinator warning stays durable until a later ordinary sentinel scan can deliver it. */
export function hasPendingDispatchNotices(board) {
  if (!board) return false;
  const last = board.db.prepare("SELECT event_detail FROM event WHERE event_kind='health-scan' ORDER BY event_id DESC LIMIT 1").get();
  return Boolean(last && JSON.parse(last.event_detail).pendingDispatch?.length);
}

/** The most findings one sentinel scan records (#45). */
export const HEALTH_FINDINGS_CAP = 10_000;

/**
 * Keep at most HEALTH_FINDINGS_CAP findings and count the rest, so an oversized scan is recorded capped instead of refused (#45).
 * Why: a refused scan stopped every due sentinel, backups included. Unanswered shouts go last, so the problems they report survive the cap.
 *
 * @param {any[]} findings
 * @returns {{ findings: any[], capped: number }}
 */
export function cappedHealthFindings(findings) {
  if (!Array.isArray(findings) || findings.length <= HEALTH_FINDINGS_CAP) return { findings, capped: 0 };
  const shout = finding => finding?.cause === 'SHOUT_UNANSWERED';
  const ordered = [...findings.filter(finding => !shout(finding)), ...findings.filter(shout)];
  return { findings: ordered.slice(0, HEALTH_FINDINGS_CAP), capped: findings.length - HEALTH_FINDINGS_CAP };
}

/** Validate and retain only the fields needed to identify and explain a health finding. */
export function normalizedHealthFindings(findings, { ownerRole = false } = {}) {
  if (!Array.isArray(findings) || findings.length > HEALTH_FINDINGS_CAP) {
    throw new Refused('HEALTH_FINDINGS', 'a sentinel scan needs at most 10000 health findings; run pullboard health and retry the scan');
  }
  const seen = new Set();
  return findings.map(finding => {
    const text = key => typeof finding?.[key] === 'string' && finding[key].length > 0 && finding[key].length <= 8192;
    if (!['key', 'cause', 'subject', 'title', 'since', 'why', 'next'].every(text)
      || !/^[A-Z][A-Z0-9_]*$/u.test(finding.cause) || !Number.isFinite(Date.parse(finding.since))
      || finding.item !== null && (!Number.isSafeInteger(finding.item) || finding.item < 1)
      || seen.has(finding.key)) {
      throw new Refused('HEALTH_FINDINGS', 'a sentinel finding needs a unique key, cause, subject, time and next step; run pullboard health again');
    }
    const who = finding.owner?.who ?? finding.detail?.reviewer ?? finding.detail?.builder ?? finding.detail?.holder ?? null;
    if (who !== null && (typeof who !== 'string' || !who || who.length > 256)) {
      throw new Refused('HEALTH_FINDINGS', 'a sentinel finding needs its owner address; run pullboard health again');
    }
    seen.add(finding.key);
    const role = ownerRole && typeof finding.owner?.role === 'string' ? [['ownerRole', finding.owner.role]] : [];
    return Object.fromEntries(['key', 'cause', 'item', 'subject', 'title', 'since', 'why', 'next'].map(key => [key, finding[key]]).concat([['owner', who]], role));
  });
}

/** A new lease or owner is a new episode, even if no scan observed the intervening clear state. */
export function healthFindingIdentity(finding) {
  return JSON.stringify([finding.key, finding.since, finding.owner]);
}

/** Keep a whole owner address and the original cause and next step in each feed notice. */
export function healthFindingNotice(finding, resolved = false) {
  return `${resolved ? 'Resolved' : 'Stuck'}: ${finding.subject} ${finding.title} [${finding.cause}], since ${finding.since}. ${finding.why}. ${finding.owner ? `Owner: ${finding.owner}. ` : ''}Next: ${finding.next}.`;
}

/**
 * Whether a sentinel shout still waits for an answer, given the last recorded active findings; null when the text is no health notice,
 * so the caller keeps its own rule. Resolved notices, held-back counts and digest lines need none. A Stuck notice waits only while
 * the finding it names is still active, and never when that finding is itself an unanswered shout, so notices never pile up on notices (#45).
 *
 * @param {string} text The shout text.
 * @param {{ cause: string, subject: string, title: string, since: string }[]} active The last health scan's active findings.
 * @returns {boolean|null}
 */
export function healthNoticeAwaitsAnswer(text, active) {
  const notice = /^(Stuck|Resolved): .* \[[A-Z][A-Z0-9_]*\], since /u.exec(String(text));
  if (/^Health: \d+ more notices from this run were held back/u.test(text) || /^Digest: \d+ routine findings since /u.test(text)) return false;
  if (!notice) return null;
  if (notice[1] === 'Resolved') return false;
  return active.some(finding => finding.cause !== 'SHOUT_UNANSWERED'
    && text.startsWith(`Stuck: ${finding.subject} ${finding.title} [${finding.cause}], since ${finding.since}.`));
}

/** A finding that clears and returns inside this many milliseconds is the same episode and is not shouted again [C7,#1479]. */
export const FLAP_WINDOW_MS = 30 * 60 * 1000;

/** The causes the coordinator hears whoever owns them: it rules on each (#1479). */
const COORDINATOR_CAUSES = new Set(["UNLANDED_CONFLICT", "UNLANDED_WAITING", "UNLANDED_READY", "UNLANDED_STACKED", "DECISION_UNANSWERED", "REQUEST_UNANSWERED", "STALE_ROW_DECISION"]);

/**
 * Who hears a finding: the coordinator, and its owner when the owner is a known address. From HEALTH_QUIET_ENGINE only the known owner
 * hears it, and the coordinator only when the owner is unknown or the cause is one the coordinator rules on. From HEALTH_CAP_ENGINE an
 * idle seat alone hears that it is idle, so a board of quiet seats never fills the coordinator's feed (#940).
 *
 * @param {{ cause: string, owner: string|null }} finding
 * @param {{ engine: number, coordinator: string, person: string, lanes: string[], agents: { agent_id: string }[] }} context
 * @returns {string[]}
 */
export function healthTargets(finding, { engine, coordinator, person, lanes, agents }) {
  const known = (who) => who === person || lanes.includes(who) || agents.some((agent) => agent.agent_id === who);
  const owner = finding.owner && known(finding.owner) ? finding.owner : null;
  if (engine >= HEALTH_QUIET_ENGINE && owner && !COORDINATOR_CAUSES.has(finding.cause)) return [owner];
  if (engine >= HEALTH_CAP_ENGINE && finding.cause === 'IDLE_AGENT' && owner) return [owner];
  return [...new Set([coordinator, ...(owner ? [owner] : [])])];
}

/**
 * Deliver one run's notices, resolved first: each finding's shouts, then its event, as earlier engines recorded them.
 * Every finding keeps its event. From HEALTH_CAP_ENGINE the run sends at most HEALTH_SHOUT_CAP shouts and one more to
 * the coordinator saying how many it held back, so a backfill never floods a feed (#940). From HEALTH_QUIET_ENGINE a
 * resolved finding is logged and shouted to no one; an earlier engine's run replays with its original shouts.
 * From HEALTH_EPISODE_ENGINE an added finding whose key resolved less than FLAP_WINDOW_MS before `now` is logged and shouted to no one;
 * `recentlyResolved` maps finding key to its resolved instant.
 * With `adviceThroughNext` true a finding whose owner role is builder is logged and shouted to no one: next carries that advice to the builder (#2330).
 *
 * @param {{ resolved: any[], added: any[], recentlyResolved?: Map<string, string>, now?: string | Date | null, engine: number, coordinator: string, targets: (finding: any) => string[],
 *   shout: (to: string, text: string) => void, log: (finding: any, cleared: boolean) => void }} run
 */
export function deliverHealthNotices({ resolved, added, pending = [], recentlyResolved = new Map(), now = null, engine, coordinator, targets, shout, log, adviceThroughNext = false }) {
  const capped = engine >= HEALTH_CAP_ENGINE;
  const durableCpu = engine >= CPU_SENTINEL_ENGINE;
  const deferred = [];
  let sent = 0;
  let held = 0;
  for (const [finding, cleared, retry] of [...(durableCpu ? pending : []).map(entry => [entry, false, true]),
    ...resolved.map(entry => [entry, true, false]), ...added.map(entry => [entry, false, false])]) {
    let coordinatorSent = false;
    const flap = !cleared && !retry && engine >= HEALTH_EPISODE_ENGINE && now !== null && recentlyResolved.has(finding.key)
      && Date.parse(String(now instanceof Date ? now.toISOString() : now)) - Date.parse(recentlyResolved.get(finding.key)) < FLAP_WINDOW_MS;
    const advice = adviceThroughNext === true && finding.ownerRole === 'builder';
    for (const to of cleared && engine >= HEALTH_QUIET_ENGINE || flap || advice ? [] : targets(finding)) {
      if (capped && sent >= HEALTH_SHOUT_CAP) { held += 1; continue; }
      shout(to, healthFindingNotice(finding, cleared));
      sent += 1;
      if (to === coordinator) coordinatorSent = true;
    }
    if (!cleared && !flap && !coordinatorSent && (durableCpu && finding.cause === 'AGENT_CPU'
      || engine >= AUTOMATIC_DISPATCH_ENGINE && finding.cause === 'UNPAIRED_WORK')) deferred.push(finding);
    if (!retry) log(finding, cleared);
  }
  if (held) shout(coordinator, `Health: ${held} more notices from this run were held back, so one run never floods a feed; pullboard health lists every finding.`);
  return durableCpu ? deferred : undefined;
}

/** One reader hears a buffered batch at most once in this many milliseconds (#1479). */
export const DIGEST_WINDOW_MS = 10 * 60 * 1000;

/** The findings a reader hears at once: each needs a ruling or a landing the reader must act on (#1479). */
const DIGEST_IMMEDIATE_CAUSES = new Set(["UNLANDED_HELD", "UNLANDED_WAITING", "UNLANDED_CONFLICT", "DECISION_UNANSWERED", "REQUEST_UNANSWERED"]);

/**
 * Plan one run's notices as a digest: an immediate-cause finding goes to each of its readers now, every other added finding is buffered per
 * reader, a resolved finding leaves every buffer, and a reader whose last flush is at least DIGEST_WINDOW_MS old gets one line naming every
 * buffered subject. A reader with no last flush starts its window at `now`. No I/O; the caller stores `buffered` and `lastFlush`.
 *
 * @param {{ added: any[], resolved: any[], buffered?: Record<string, {key: string, subject: string}[]>, lastFlush?: Record<string, string>,
 *   now: string | Date, targets: (finding: any) => string[] }} run
 * @returns {{ immediate: [string, any][], buffered: Record<string, {key: string, subject: string}[]>, lastFlush: Record<string, string>, lines: [string, string][] }}
 */
export function healthDigestPlan({ added, resolved, buffered = {}, lastFlush = {}, now, targets }) {
  const instant = String(now instanceof Date ? now.toISOString() : now);
  const gone = new Set(resolved.map(finding => finding.key));
  const next = {};
  for (const [reader, entries] of Object.entries(buffered)) {
    const kept = entries.filter(entry => !gone.has(entry.key));
    if (kept.length) next[reader] = kept;
  }
  const immediate = [];
  for (const finding of added) {
    for (const reader of targets(finding)) {
      if (DIGEST_IMMEDIATE_CAUSES.has(finding.cause)) immediate.push([reader, finding]);
      else if (!(next[reader] ??= []).some(entry => entry.key === finding.key)) next[reader].push({ key: finding.key, subject: finding.subject });
    }
  }
  const flushed = { ...lastFlush };
  const lines = [];
  for (const reader of Object.keys(next)) {
    if (flushed[reader] === undefined) { flushed[reader] = instant; continue; }
    if (Date.parse(instant) - Date.parse(flushed[reader]) < DIGEST_WINDOW_MS) continue;
    const subjects = [...new Set(next[reader].map(entry => entry.subject))];
    lines.push([reader, `Digest: ${next[reader].length} routine findings since ${flushed[reader]}: ${subjects.join(", ")}. pullboard health lists each with its next step.`]);
    delete next[reader];
    flushed[reader] = instant;
  }
  return { immediate, buffered: next, lastFlush: flushed, lines };
}
