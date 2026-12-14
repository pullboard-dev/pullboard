/** The places a red gate receipt's static checks reported, for the red fact behind gate.redFactLocation [C7,#9083]; and the failing part for a gate job that printed no receipt, for gate.receiptMissingCause [C7,#9925]. */
import { join } from 'node:path';

const LOCATION = /(?:^|[\s("'])((?:[\w.@-]+\/)*[\w.@-]+\.(?:m?js|cjs|json|md|ts)):(\d+)(?::\d+)?/gu;
const SHOWN = 3;

/** Every text of a receipt a lint or guard check printed its findings in: refusal messages first, then each red phase's own output. */
function reportedTexts(receipt) {
  const gate = receipt?.gate ?? {};
  const refusals = (gate.analysis?.refusals ?? []).map(row => row?.message);
  const phases = (gate.phases ?? []).filter(phase => phase?.status !== 0).flatMap(phase => [phase.digest, phase.exit, phase.tail]);
  return [...refusals, ...phases].filter(text => typeof text === 'string' && text);
}

/**
 * One short line naming the first few file:line places a red receipt's checks reported, then a count of the rest; null when
 * they named none. Why: the lint's location sat only in the runner's full log, so a builder had to open it [C7].
 *
 * @param {Record<string, any>} receipt
 * @returns {string | null}
 */
export function redLocationLine(receipt) {
  const seen = new Set();
  for (const text of reportedTexts(receipt)) for (const match of text.matchAll(LOCATION)) seen.add(`${match[1]}:${match[2]}`);
  const found = [...seen];
  if (!found.length) return null;
  const more = found.length - SHOWN;
  return `red at: ${found.slice(0, SHOWN).join(', ')}${more > 0 ? `; ${more} more` : ''}`;
}

const LEAD = /^the gate job printed no PULLBOARD_GATE_RECEIPT line \(exit ([^)]*)\): ([\s\S]*)$/u;
const PROOF_NAME = /"[^"\n]*\.js"/gu;
const KEPT_LINES = 20;
const KEPT_BYTES = 2048;
const KEPT_NAMES = 5;
const SECRET = /sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|xox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|secret|token|password)['"]?\s*[:=]\s*['"]?[A-Za-z0-9/+_=-]{12,}/iu;

/**
 * The part text for a missing-receipt gate error: its last output lines first, scrubbed and cut to 2 KB, then the proof
 * file list cut to its first 5 names and a count. Null when the error is not the missing-receipt one, so the caller keeps its own text.
 * Why: the worker's own error sat behind a file list of tens of KB, so a red said the receipt was missing and never why.
 *
 * @param {unknown} error - The gate error the runner recorded.
 * @returns {string | null}
 */
export function missingReceiptPart(error) {
  const found = LEAD.exec(String(error ?? ''));
  if (!found) return null;
  const names = [];
  const said = [];
  for (const line of found[2].split(/\r?\n/u)) {
    const listed = line.match(PROOF_NAME) ?? [];
    if (listed.length > 1) { names.push(...listed.map(name => name.slice(1, -1))); continue; }
    if (line.trim()) said.push(SECRET.test(line) ? '[redacted line]' : line.trim().slice(0, 300));
  }
  const output = said.slice(-KEPT_LINES).join(' | ').slice(-KEPT_BYTES);
  const files = names.length ? `; proof files: ${names.slice(0, KEPT_NAMES).join(', ')}${names.length > KEPT_NAMES ? ` (+${names.length - KEPT_NAMES} more)` : ''}` : '';
  return `gate: the gate job printed no PULLBOARD_GATE_RECEIPT line (exit ${found[1]}); worker output ended: ${output || 'nothing'}${files}`;
}

/**
 * One red shard's own account: each `not ok` case its TAP printed, by file and name, and the full log its runner kept.
 * Why: a shard's tail often ends on its passing subtests, so without these no one can name the failing test [C7].
 */
export function redShard(part) {
  const phase = part.phase ?? {};
  const rows = Array.isArray(phase.errors) && phase.errors.length ? phase.errors : Array.isArray(phase.failures) ? phase.failures : [];
  const cases = rows.filter(row => typeof row?.name === 'string' && row.name)
    .map(row => ({ file: typeof row.file === 'string' && row.file ? row.file : null, name: row.name }));
  const omitted = Math.max(0, (Number(phase.errorCount) || rows.length) - cases.length);
  const folder = typeof part.output?.folder === 'string' && part.output.folder ? part.output.folder : null;
  // The proof phase's own log when the gate entry kept one, else the job's whole output the runner kept beside it.
  const log = folder ? join(folder, typeof phase.kept === 'string' && /^[\w.-]+$/u.test(phase.kept) ? phase.kept : 'job.log') : null;
  return { job: part.job, runner: part.output?.runner ?? part.runner, log, cases, omitted };
}

/** Where each red shard of a phase keeps its full log, one line per shard. */
export function shardLogLines(phase) {
  return (Array.isArray(phase?.shardReds) ? phase.shardReds : [])
    .map(red => `${phase.role} shard ${red.job} log: ${red.log ? `${red.log} on runner ${red.runner ?? 'unknown'}` : `none kept on runner ${red.runner ?? 'unknown'}`}`);
}

/**
 * Where a green pulled gate ran: the tree the runner composed from main and the head when it composed them, else on main.
 * Why: a runner that composes says so with the tree it proved, so a reviewer knows main is already merged in (GitHub #56).
 */
export function composedOn(receipt, main) {
  const composed = receipt?.gate?.composed;
  return composed && typeof composed.tree === 'string' && /^[0-9a-f]{40,64}$/u.test(composed.tree)
    ? `composed with main ${String(composed.main).slice(0, 12)} as tree ${composed.tree.slice(0, 12)}` : `on main ${String(main).slice(0, 12)}`;
}
