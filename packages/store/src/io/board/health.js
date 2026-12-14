import { hasPendingDispatchNotices } from "../../logic/board/receipts.js";
import { AUTOMATIC_DISPATCH_ENGINE } from "../../../../state/light.js";
/** Health mutation extracted without changing its transaction or notice order [A6]. */
import { ENGINE_VERSION } from "../../../../state/index.js";
import {
  itemById,
  listAgents,
} from "./query.js";
import { logEvent } from "./event/log.js";
import { pruneHealthScans } from "./event/log.js";
import { Refused } from "../../../../kernel/index.js";
import { normalizedHealthFindings } from "../../logic/board/receipts.js";
import { healthFindingIdentity } from "../../logic/board/receipts.js";
import { healthTargets } from "../../logic/board/receipts.js";
import { deliverHealthNotices } from "../../logic/board/receipts.js";
import { HEALTH_SENTINEL_ENGINE } from "../../../../state/browser.js";
import { COORDINATOR } from "../../../../config/index.js";
import { adviceThroughNextEnabled } from "../../../../config/index.js";
import { PERSON } from "./query.js";
import { agentModel } from "./query.js";

import { CPU_SENTINEL_ENGINE } from "../../../../state/light.js";
import { hasPendingCpuNotices } from "../../logic/board/receipts.js";
import { REJECTED_WORK_RETURN_ENGINE } from "../../../../state/light.js";
import { HEALTH_EPISODE_ENGINE } from "../../../../state/light.js";
import { FLAP_WINDOW_MS } from "../../logic/board/receipts.js";
import { DIGEST_WINDOW_MS } from "../../logic/board/receipts.js";
import { healthDigestPlan } from "../../logic/board/receipts.js";
import { healthFindingNotice } from "../../logic/board/receipts.js";
/** Record one current health snapshot atomically, notifying each new or resolved episode once [A6]. */
export function applyHealthFindings(board, { agentId, observedRevision, findings, dispatch, returnRejected = false, adviceThroughNext }, { atomic, insertShout, normalizedDispatch, rejectedWorkReturns }) {
  return atomic(board, () => {
    const existingMinimum = dispatch !== undefined || hasPendingDispatchNotices(board) ? AUTOMATIC_DISPATCH_ENGINE
      : hasPendingCpuNotices(board) || (Array.isArray(findings) && findings.some(finding => finding?.cause === 'AGENT_CPU')) ? CPU_SENTINEL_ENGINE : HEALTH_SENTINEL_ENGINE;
    const minimum = Math.max(existingMinimum, returnRejected !== false ? REJECTED_WORK_RETURN_ENGINE : 1);
    if ((board.executionEngineVersion ?? ENGINE_VERSION) < minimum) {
      throw new Refused('ENGINE_VERSION', `sentinel receipts require engine ${minimum}; upgrade Pullboard before scanning`);
    }
    if (!board.db.prepare('SELECT 1 FROM agent WHERE agent_id = ?').get(agentId)) {
      throw new Refused('NOT_JOINED', 'join this board before recording a health scan: pullboard join <lane>');
    }
    const revision = board.db.prepare('SELECT COALESCE(MAX(event_id), 0) AS revision FROM event').get().revision;
    if (!Number.isSafeInteger(observedRevision) || observedRevision !== revision) {
      throw new Refused('HEALTH_SCAN_STALE', 'the board changed while health was scanning; run pullboard resume again');
    }
    if (typeof returnRejected !== 'boolean') throw new Refused('HEALTH_FINDINGS', 'returnRejected must be a boolean coordinator scan option');
    if (returnRejected && agentId !== COORDINATOR) {
      throw new Refused('COORDINATOR_ONLY', 'the coordinator returns unattended rejects; ask it to run pullboard sentinel run');
    }
    // The setting is read once here and frozen into the health-scan event below, so a replica or a replay needs no local setting [#2330].
    const advice = (adviceThroughNext ?? adviceThroughNextEnabled()) === true;
    const active = normalizedHealthFindings(findings, { ownerRole: advice });
    const returns = returnRejected ? rejectedWorkReturns(board, findings) : [];
    const last = board.db.prepare("SELECT event_detail FROM event WHERE event_kind = 'health-scan' ORDER BY event_id DESC LIMIT 1").get();
    const previous = last ? JSON.parse(last.event_detail).active : [];
    const prospective = dispatch === undefined ? undefined : normalizedDispatch(dispatch);
    const dispatchChanged = prospective !== undefined && JSON.stringify(prospective) !== JSON.stringify(last ? JSON.parse(last.event_detail).dispatch ?? [] : []);
    const before = new Map(previous.map(finding => [healthFindingIdentity(finding), finding]));
    const after = new Map(active.map(finding => [healthFindingIdentity(finding), finding]));
    const added = active.filter(finding => !before.has(healthFindingIdentity(finding)));
    const resolved = previous.filter(finding => !after.has(healthFindingIdentity(finding)));
    const pending = last ? [...JSON.parse(last.event_detail).pendingCpu ?? [],
      ...(JSON.parse(last.event_detail).pendingDispatch ?? []).filter(finding => after.has(healthFindingIdentity(finding)))] : [];
    const engine = board.executionEngineVersion ?? ENGINE_VERSION;
    const now = board.clock.now();
    // From HEALTH_EPISODE_ENGINE routine findings wait in a per-reader buffer kept in the health-scan event, so a scan whose buffer is due must still run [#1479].
    const digestOn = engine >= HEALTH_EPISODE_ENGINE;
    const kept = last ? JSON.parse(last.event_detail).digest ?? {} : {};
    const digestDue = digestOn && Object.keys(kept.buffered ?? {}).some(reader => kept.lastFlush?.[reader] !== undefined && now.getTime() - Date.parse(kept.lastFlush[reader]) >= DIGEST_WINDOW_MS);
    if (!added.length && !resolved.length && !pending.length && !dispatchChanged && !returns.length && !digestDue) return { added: [], resolved: [] };
    const agents = listAgents(board);
    const lanes = [...new Set(agents.map(agent => agent.agent_lane))];
    // The sentinel is no seat, so what it records names the model of the seat whose scan sent it.
    const model = agentModel(board, agentId) ?? 'unknown';
    /** Deliver through ordinary feed/inbox records without registering a synthetic worktree seat. */
    const log = (finding, cleared) => {
      const item = finding.item === null ? null : itemById(board, finding.item);
      logEvent(board, 'sentinel', cleared ? 'health-resolved' : 'health-failure', finding.item, {
        key: finding.key, cause: `refusal:${finding.cause}`, since: finding.since, subject: finding.subject,
        owner: finding.owner, commit: item?.item_commit ?? null, engine: HEALTH_SENTINEL_ENGINE, model,
      });
    };
    const recentlyResolved = engine >= HEALTH_EPISODE_ENGINE && added.length ? recentlyResolvedKeys(board, now) : new Map();
    const targets = finding => healthTargets(finding, { engine, coordinator: COORDINATOR, person: PERSON, lanes, agents });
    const sendTo = (to, text) => insertShout(board, { from: 'sentinel', to, text, lanes, detail: { model } });
    let plan = null;
    let routine = [];
    if (digestOn) {
      const quiet = finding => recentlyResolved.has(finding.key) || advice && finding.ownerRole === 'builder';
      plan = healthDigestPlan({ added: added.filter(finding => !quiet(finding)), resolved, buffered: kept.buffered ?? {}, lastFlush: kept.lastFlush ?? {}, now, targets });
      const immediate = new Set(plan.immediate.map(([, finding]) => finding.key));
      routine = added.filter(finding => !quiet(finding) && !immediate.has(finding.key) && targets(finding).length);
    }
    const routineKeys = new Set(routine.map(finding => finding.key));
    const deferred = deliverHealthNotices({ resolved, added: added.filter(finding => !routineKeys.has(finding.key)), pending, recentlyResolved, now, engine, log, adviceThroughNext: advice, coordinator: COORDINATOR, shout: (to, text) => insertShout(board, { from: 'sentinel', to, text, lanes, detail: { model } }),
      targets });
    for (const finding of routine) log(finding, false);
    for (const [reader, text] of plan?.lines ?? []) sendTo(reader, text);
    for (const returned of returns) {
      const { item, ...detail } = returned;
      logEvent(board, agentId, 'reject_returned', item, { ...detail, engine: REJECTED_WORK_RETURN_ENGINE });
    }
    logEvent(board, agentId, 'health-scan', null, { active, ...(advice ? { adviceThroughNext: true } : {}), ...(prospective === undefined ? {} : { dispatch: prospective }), ...(deferred === undefined ? {} : { pendingCpu: deferred.filter(finding => finding.cause === 'AGENT_CPU') }),
      ...(plan && (Object.keys(plan.buffered).length || Object.keys(plan.lastFlush).length) ? { digest: { buffered: plan.buffered, lastFlush: plan.lastFlush } } : {}),
      ...(deferred?.some(finding => finding.cause === 'UNPAIRED_WORK') || last && JSON.parse(last.event_detail).pendingDispatch ? { pendingDispatch: deferred?.filter(finding => finding.cause === 'UNPAIRED_WORK') ?? [] } : {}), engine: HEALTH_SENTINEL_ENGINE });
    // Readers take only the newest scan, so the older ones go as this one lands; without this a busy board grew without bound [#13126].
    pruneHealthScans(board);
    return { added: added.map(finding => finding.key), resolved: resolved.map(finding => finding.key) };
  });
}

/**
 * Each finding key that a health-resolved event closed in the FLAP_WINDOW_MS before `now`, with the instant it resolved, by the board clock [C7,#1479].
 * Why: a finding that clears and returns inside the window is the same episode, so the sentinel does not shout it a second time.
 *
 * @param {any} board
 * @param {Date} now
 * @returns {Map<string, string>}
 */
export function recentlyResolvedKeys(board, now) {
  const since = new Date(now.getTime() - FLAP_WINDOW_MS).toISOString();
  const rows = board.db.prepare("SELECT event_at, event_detail FROM event WHERE event_kind = 'health-resolved' AND event_at >= ? ORDER BY event_id").all(since);
  return new Map(rows.map(row => [JSON.parse(row.event_detail).key, row.event_at]));
}
