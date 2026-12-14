import {
  heldChip,
  heldNote,
  judgementChip,
  judgementNote,
} from "../held.js";
import { agentFloorModel } from "../../logic/agent/floor/model.js";
import { firstRunKit } from "../first/run.js";
import { agentFloorHtml } from "../../logic/agent/floor/render.js";
import { recordRowHtml } from "../../logic/row.js";
import { verdictHtml as verdictRenderer } from "../../logic/render/verdict.js";
import { visibleVerdictNote } from "../../logic/render/verdict.js";
import { replayItem } from "../../logic/pipeline/model.js";
import { pipelineStage } from "../../logic/pipeline/model.js";
import { pipelineSince } from "../../logic/pipeline/model.js";
import { itemListFields } from "../../logic/pipeline/model.js";
import { itemStagePresentation } from "../../logic/pipeline/model.js";
import { withdrawnFromStatus } from "../../logic/pipeline/model.js";
import { itemStageKey } from "../../logic/pipeline/model.js";
import { itemLanded } from "../../logic/counts.js";
import { gateTraceKit } from "../../logic/gate-trace.js";
import { stageSentence } from "../../logic/pipeline/model.js";
import { pipelineHtml } from "../../logic/pipeline/render.js";
import { pipelineWatchModel } from "../../logic/pipeline/watch.js";
import { pipelineWatchHtml } from "../../logic/pipeline/watch.js";
import { pipelineRuntime } from "../pipeline/runtime.js";
import { lifecycleDiagramHtml } from "../../logic/lifecycle/diagram.js";
import { timelineHtml as renderTimelineHtml } from "../../logic/timeline/render.js";
import { timelineBodyHtml } from "../../logic/timeline/body.js";
/**
 * Part 2 of the page's script, verbatim from apps/cli/src/io/cockpit.js lines 332-1298 (#745): its
 * text is what the page served before the split, with the values its ${} expressions read passed in as scope.
 *
 * @param {Record<string, any>} scope - The values cockpitPage passes for the names this part interpolates.
 * @returns {string} The script text of this part.
 */
export function pageScriptPart2(scope) {
  const { firstRunCoordinate, sharedRowHtml, activityWords, activityModel, activityHtml, activityFilters, activityFlow, activityPageHtml, activityTipHtml, activityStep, activityStart, activityRuntime, lifecycleChart, segmentedToggle, revealSegmentedChoices, dashboardModel, dashboardHtml, comparisonHtml, dashboardRuntime, closePageDialog, connection, homeCapacity, homeRules, lifecycle, lifecycleEvent, lifecycleMove, openPageDialog, personNeeds, roadmapBlock, roadmapHeaders, roadmapSummary, staleChip } = scope;
return `let detailRead = null;
const addressedShouts = new Map();
const $ = (id) => document.getElementById(id);
/**
 * The page's one runtime stylesheet: geometry that only the running page can measure (a windowing spacer, a menu's
 * position, a scroll margin). An element names its rule with data-geo="key" and the rule is written here, so no element
 * carries an inline style; the sheet is built through the style API, which the page's policy allows. Declarations are
 * { 'css-property': 'value' }; a key given null or no declarations drops its rule.
 */
const geometryRules = new Map();
let geometrySheet = null;
function geometry(key, declarations) {
  if (declarations && Object.keys(declarations).length) {
    const rule = '[data-geo="' + key + '"]{' + Object.entries(declarations).map(([property, value]) => property + ':' + value).join(';') + '}';
    if (geometryRules.get(key) === rule) return;
    geometryRules.set(key, rule);
  } else if (!geometryRules.delete(key)) return;
  if (typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in document)) return;
  if (!geometrySheet) { geometrySheet = new CSSStyleSheet(); document.adoptedStyleSheets = [...document.adoptedStyleSheets, geometrySheet]; }
  geometrySheet.replaceSync([...geometryRules.values()].join(''));
}
const sharedRowHtml = (${sharedRowHtml.toString()});
const activityWords = (${activityWords.toString()});
const activityModel = (${activityModel.toString()});
const activityFilters = (${activityFilters.toString()});
const segmentedToggle = (${segmentedToggle.toString()});
const revealSegmentedChoices = (${revealSegmentedChoices.toString()});
const activityHtml = (${activityHtml.toString()});
const activityFlow = (${activityFlow.toString()});
const activityPageHtml = (${activityPageHtml.toString()});
const activityTipHtml = (${activityTipHtml.toString()});
const activityStep = (${activityStep.toString()});
const activityStart = (${activityStart.toString()});
const lifecycleChart = (${lifecycleChart.toString()});
const itemLanded = (${itemLanded.toString()});
const dashboardModel = (${dashboardModel.toString()});
const gateTrace = (${gateTraceKit.toString()})().gateTrace;
const comparisonHtml = (${comparisonHtml.toString()});
/** Defer the shared clock lookup until the page has initialized its formatter. */
const dashboardWhen = iso => when(iso);
const dashboardView = (${dashboardRuntime.toString()})({ model: dashboardModel, html: (${dashboardHtml.toString()}), gateTrace, stagePresentation: (${itemStagePresentation.toString()}), when: dashboardWhen, working: project => store.select('nav-numbers', [project, view.allAgents, Math.floor(Date.now() / 60_000)], navNumbers).agentIds, api, boardPath, current: () => view.root, redraw: () => { if (view.tab === 'dashboard' && data?.project) render(); }, summary: (entry, context) => roadmapSummary(entry, context), firstRun: { kit: (${firstRunKit.toString()})({ coordinate: ${firstRunCoordinate === true} }), hidden: root => keep('pb.firstrun.' + root) === 'hidden', href: (tab, detail) => { const kept = view.addressDetail; view.addressDetail = detail; try { return tabHref(tab); } finally { view.addressDetail = kept; } } }, agentsTable: () => view.tab === 'dashboard' && view.addressDetail === 'agents', floor: { open: () => view.tab === 'dashboard' && view.addressDetail === 'floor', model: (${agentFloorModel.toString()}), html: (${agentFloorHtml.toString()}), href: (detail) => { const kept = view.addressDetail; view.addressDetail = detail; try { return tabHref('dashboard'); } finally { view.addressDetail = kept; } } } });
// The Activity page: the board's last hours of events and the live snapshot, drawn into #activity (#6916).
const activityView = (${activityRuntime.toString()})({ flow: activityFlow, html: activityPageHtml, tip: activityTipHtml, step: activityStep, start: activityStart, api, boardPath,
  current: () => view.root, view: () => view, project: () => data?.project, active: () => view.tab === 'activity',
  itemHref: id => itemAddress(id),
  working: project => store.select('nav-numbers', [project, view.allAgents, Math.floor(Date.now() / 60_000)], navNumbers).agentIds,
  controls: () => pageControlsHtml({ tab: 'activity', by: view.activityBy || null, people: view.activityPeople || [], activity: view.activityFilter || 'all', counts: view.activityCounts || null, win: view.activityWin || 24 }),
  onFilter: value => { view.activityFilter = value; address(); drawPageControls(); }, after: () => drawPageControls(),
  remember: (root, value) => value === undefined ? (Number(keep('pb.activity.left.' + root)) || null) : keep('pb.activity.left.' + root, String(value)) });
// The Insights Pipeline page (#6869): the held event history the Dashboard reads, this machine's CPU samples, and the pure model and markup.
const pipelineView = (${pipelineRuntime.toString()})({ model: (${pipelineWatchModel.toString()}), html: (${pipelineWatchHtml.toString()}), api, boardPath, current: () => view.root,
  redraw: () => { if (view.tab === 'pipeline' && data?.project) render(); }, windowMinutes: () => ({ '15m': 15, '30m': 30, '3h': 180 })[view.pipelineWindow] ?? 60,
  itemsHref: ids => itemsIdsHref(ids), itemHref: id => itemAddress(id), openItems: ids => openPipelineItems(ids), machineHere: privateCost });
/** Mark primary pointer targets whose click would be lost if a refresh replaces them. */
function holdClickPointer(event) {
  if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element && event.target.closest('#pipeline .pipeline-item, #spec-detail [data-row-decision="decline"], #spec-decline-submit, #roadmap-panel [data-roadmap-jump]'))) return;
  heldClickPointer = event.pointerId;
}

/** Flush a deferred refresh only after the browser has had the chance to dispatch the resulting click. */
function releaseClickPointer(event) {
  if (event.pointerId !== heldClickPointer) return;
  heldClickPointer = null;
  if (deferredClickRender) requestAnimationFrame(() => {
    if (heldClickPointer === null && deferredClickRender) {
      deferredClickRender = false;
      render();
    }
  });
}

document.addEventListener('pointerdown', holdClickPointer, true);
document.addEventListener('pointerup', releaseClickPointer, true);
document.addEventListener('pointercancel', releaseClickPointer, true);
/**
 * Draw the page in the theme the person picked, light or dark; with none picked it follows the system, live. The button
 * only ever offers the other of the two: it shows the scheme on screen, and a press picks the opposite. Following the
 * system again waits for a settings page. The tokens hold both values, so only the scheme they answer to changes.
 */
function theme(pick) {
  if (pick === 'light' || pick === 'dark') document.documentElement.dataset.theme = pick;
  else delete document.documentElement.dataset.theme;
  const now = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.scheme = now;
}
theme(keep('pb.theme'));
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => theme(keep('pb.theme')));
/** The project list is always the switcher's dropdown, never a docked sidebar. */
document.documentElement.dataset.side = 'collapsed';
/** The navigation sits at the top or in the sidebar, as the pin last chose on this device; a phone always gets the top. */
const widePage = matchMedia('(min-width: 901px)');
function placeNav() {
  const layout = navLayout({ stored: keep('pb.nav'), wide: widePage.matches });
  document.documentElement.dataset.nav = layout;
  const pin = document.getElementById('nav-pin');
  if (!pin) return;
  const words = layout === 'side' ? 'Move the navigation to the top' : 'Move the navigation to the sidebar';
  pin.setAttribute?.('aria-pressed', String(layout === 'side'));
  pin.setAttribute?.('aria-label', words);
  pin.title = words + ' (\\\\)';
  pin.querySelector?.('.pg')?.classList?.toggle('up', layout === 'side');
}
/** The pin flips the layout and this device remembers it. */
function flipNav() {
  keep('pb.nav', document.documentElement.dataset.nav === 'side' ? 'top' : 'side');
  placeNav();
  placeControls();
}
placeNav();
widePage.addEventListener?.('change', () => { placeNav(); placeControls(); });
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Inline code: a short chip stays whole on its line; one wider than a phone line's worth may wrap. Width
// is in columns, as a terminal counts them: CJK, full-width and emoji characters take two.
const wideChar = (c) => { const p = c.codePointAt(0); return (p >= 0x1100 && p <= 0x115f) || (p >= 0x2e80 && p <= 0xa4cf) || (p >= 0xac00 && p <= 0xd7a3) || (p >= 0xf900 && p <= 0xfaff) || (p >= 0xfe30 && p <= 0xfe4f) || (p >= 0xff00 && p <= 0xff60) || (p >= 0xffe0 && p <= 0xffe6) || (p >= 0x1f300 && p <= 0x1faff) || (p >= 0x20000 && p <= 0x3fffd); };
const columns = (text) => [...String(text)].reduce((n, c) => n + (wideChar(c) ? 2 : 1), 0);
const codeChip = (text, kind = '') => (kind === 'sha' || /^[0-9a-fA-F]{40}$/.test(String(text))) && String(text).length > 10
  ? '<button class="hash-copy" type="button" title="' + esc(text) + '" aria-label="Copy full hash ' + esc(text) + '" data-copy="' + esc(text) + '"><code class="inline sha" title="' + esc(text) + '">' + esc(String(text).slice(0, 12)) + '</code></button>'
  : '<code class="inline' + (kind ? ' ' + kind : '') + (columns(text) > 24 ? ' long" title="' + esc(text) : '') + '">' + esc(text) + '</code>';
// An age said in words, as a shout's card shows it: now, 2m ago, 1h ago.
const agoLong = (iso) => { const short = ago(iso); return short === 'now' ? 'now' : short + ' ago'; };
const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 2880 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
// An age as the page shows it: the moment it counts from stays on it, so tickAges can move it on.
const age = (iso) => '<time data-ago="' + esc(iso) + '">' + ago(iso) + '</time>';
// The browser's date words come from formatters made once: making one per moment cost an item's history 100 ms (#6851).
const dateWords = {};
const dateFormat = (name, options) => dateWords[name] || (dateWords[name] = new Intl.DateTimeFormat([], options));
const clock = (iso) => dateFormat('clock', { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
const when = (iso) => (new Date(iso).toDateString() === new Date().toDateString() ? '' : dateFormat('day', { month: 'short', day: 'numeric' }).format(new Date(iso)) + ' ') + clock(iso);
/** Keep the Roadmap detail's existing local display at the browser boundary. */
const roadmapTime = iso => { const moment = new Date(iso), clock = dateFormat('roadmap', { hour: 'numeric', minute: '2-digit' }).format(moment); return moment.toDateString() === new Date().toDateString() ? clock : dateFormat('day', { month: 'short', day: 'numeric' }).format(moment) + ' ' + clock; };
// A day as a feed names it: Today, Yesterday, or its weekday and date.
const dayName = (iso) => {
  const then = new Date(iso).toDateString(), today = new Date();
  if (then === today.toDateString()) return 'Today';
  today.setDate(today.getDate() - 1);
  return then === today.toDateString() ? 'Yesterday' : new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};
// When the page last named days, so tickDays can rename them in place once the clock passes midnight (#644).
let daysNamedAt = new Date();
// A feed's rows, newest first, with the day named above each run of rows from the same day.
const byDay = (rows, at, row) => { daysNamedAt = new Date(); return rows.map((x, i) => (i && new Date(at(x)).toDateString() === new Date(at(rows[i - 1])).toDateString() ? '' : '<h4 class="day">' + dayName(at(x)) + '</h4>') + row(x)).join(''); };
// Where the shouts cross into an earlier day, a rule names it in the middle; today needs no label at the top.
const dayRules = (rows, at, row) => { daysNamedAt = new Date(); return rows.map((x, i) => {
  const day = new Date(at(x)).toDateString(), before = i ? new Date(at(rows[i - 1])).toDateString() : new Date().toDateString();
  return (day === before ? '' : '<div class="day-rule" role="separator"><span>' + dayName(at(x)) + '</span></div>') + row(x);
}).join(''); };
const firstLine = (text) => String(text ?? '').split('\\n').map((line) => line.trim()).find(Boolean) || '';
const visibleVerdictNote = (${visibleVerdictNote.toString()});
const verdictRenderer = (${verdictRenderer.toString()});
// The latest verdict is a reject and no accept followed: open again, being reworked, resubmitted, or
// withdrawn after it.
const rejected = (i) => i.status !== 'verified' && !!i.verdict && i.verdict.decision === 'REJECT';
/** Resolve visible agent text from this board's API without changing action identities. */
function agentName(id, project = data?.project) {
  const agent = project?.agents?.find((entry) => entry.agent_id === id);
  const model = [agent?.model, agent?.agent_model].find(value => typeof value === 'string' && value.trim() && value.trim().toLowerCase() !== 'unknown');
  if (!model) return id;
  if (!privateCost) return agent.displayName || id + ' (' + model + ')';
  const named = modelPresentation(model, agent.family).name;
  return agent.displayName?.endsWith('-' + id) ? named + '-' + id : id + ' (' + named + ')';
}
/** Project model labels for private renderers while preserving the native API and public pages. */
function privateModelProject(project) {
  if (!privateCost || !project) return project;
  return { ...project, agents: (project.agents || []).map(agent => {
    const raw = agent.model || agent.agent_model;
    if (typeof raw !== 'string' || !raw.trim()) return agent;
    const name = modelPresentation(raw, agent.family).name;
    const id = agent.agent_id || agent.id;
    return { ...agent, model: name, agent_model: name,
      displayName: agent.displayName?.endsWith('-' + id) ? name + '-' + id : id + ' (' + name + ')' };
  }) };
}
/** Name a typed native event without changing its operation or replay identity. */
const eventWords = kind => activityWords({ kind }).label;
/** Name a lifecycle boundary as a noun, without exposing its internal operation. */
const eventMoment = kind => ({ lapse: 'lease expiry', claim: 'start of building', renew: 'lease renewal', submit: 'submission for review', accept: 'review approval', reject: 'return for rework', reopen: 'reopening', merged: 'landing', add: 'creation', release: 'release', refreeze: 'criterion refreeze', rehomeImport: 'work import', intake: 'arrival for review', 'submit-merge': 'submission update', patch: 'work update' }[kind] || 'recorded update');
/** Prepare browser clock labels before the pure notice formatter sees any presentation text. */
function findingWords(finding, preserveWords = false) {
  const timestampLabels = new Map();
  for (const text of [finding.why, finding.next, finding.since]) {
    for (const match of String(text ?? '').matchAll(/\\b\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(?:\\.\\d+)?(?:Z|[+-]\\d\\d:\\d\\d)\\b/gu))
      if (Number.isFinite(Date.parse(match[0]))) timestampLabels.set(match[0], when(match[0]));
  }
  return activityWords(finding, { now: Date.now(), timestampLabels, preserveWords });
}
/** Display a plain reason while retaining its exact native code as a tooltip. */
const reasonHtml = code => '<span title="' + esc(code) + '">' + esc(activityWords({ cause: code }).label) + '</span>';
/** Keep a shout address whole while its model can shorten, retaining the API name for assistive readers. */
function shoutAgentName(id) {
  const name = agentName(id);
  if (name === id) return '<span class="agent-address" role="group" aria-label="' + esc(id) + '">' + esc(id) + '</span>';
  const prefix = name.endsWith('-' + id);
  const model = prefix ? name.slice(0, -id.length) : name.slice(id.length);
  const address = '<span class="agent-id">' + esc(id) + '</span>';
  const label = '<span class="agent-model">' + esc(model) + '</span>';
  return '<span class="agent-label' + (prefix ? ' prefix' : '') + '" title="' + esc(name) + '" role="group" aria-label="' + esc(name) + '">' + (prefix ? label + address : address + label) + '</span>';
}
/** Render a review note with escaped text and references bound to the selected board. */
const verdictHtml = (v, titles) => verdictRenderer({ verdict: v, decisionLabel: v.decision === 'ACCEPT' ? 'Accepted' : 'Sent back', reasonLabel: activityWords({ cause: v.reason }).label, agentLabel: agentName(v.by), timeLabel: when(v.at), noteHtml: inline(visibleVerdictNote(v.reason, v.note), titles) });
const homeRules = (${homeRules.toString()});
const homeCapacity = (${homeCapacity.toString()});
const roadmapSummary = (${roadmapSummary.toString()}), roadmapHeaders = (${roadmapHeaders.toString()});
const stateOf = (i) => i.status === 'claimed' ? 'building' : i.status === 'submitted' ? 'verify' : i.status === 'verified' ? 'verified' : i.status === 'withdrawn' ? 'withdrawn' : i.verdict && i.verdict.decision === 'REJECT' ? 'back' : 'open';
const STATES = { building: ['building', 'busy'], verify: ['to verify', 'warn'], back: ['sent back', 'no'], verified: ['verified', 'ok'], open: ['unclaimed', 'free'], withdrawn: ['withdrawn', ''] };
const chip = (s) => '<span class="chip ' + STATES[s][1] + '">' + STATES[s][0] + '</span>';
// A verified item's stale mark from src/view/stale.js (#726): Core publishes verdictState and the page only draws it.
const staleChip = (${staleChip.toString()});
// A roadmap item's blocker dot and unfolded reason from src/view/roadmap-block.js (#605), read from the summaries held.
const roadmapBlock = (${roadmapBlock.toString()});
// Whether a list row reads held, and its chip, by the Roadmap header's rule, from src/view/held-items.js (#1256).
const heldNote = (${heldNote.toString()}), heldChip = (${heldChip.toString()});
const judgementNote = (${judgementNote.toString()}), judgementChip = (${judgementChip.toString()});
const openPageDialog = (${openPageDialog.toString()}), closePageDialog = (${closePageDialog.toString()});
/** Parse the bounded reference syntax before requesting additional committed line windows. */
function codeReferenceParts(ref) {
  const match = /^(.+):(\\d+)(?:-(\\d+))?@([0-9a-f]{7,40})$/.exec(String(ref));
  if (!match) return null;
  const from = Number(match[2]);
  const to = Number(match[3] ?? match[2]);
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from > 0 && to >= from
    ? { path: match[1], from, to, commit: match[4] } : null;
}
/**
 * Escape and color a source line using a small language-neutral set of common code tokens. A block comment or a
 * template string still open at the line's end is left in state.open, and the next line given the same state goes on
 * inside it, so a comment or a string spanning lines is colored on every one of them.
 */
function highlightCodeLine(line, path, state = {}) {
  const source = String(line);
  const extension = String(path).split('.').at(-1).toLowerCase();
  let output = '', i = 0;
  if (state.open) {
    let end = -1;
    if (state.open === 'comment') { const at = source.indexOf('*/'); end = at < 0 ? -1 : at + 2; }
    else for (let k = 0; k < source.length; k++) { if (source.charCodeAt(k) === 92) { k++; continue; } if (source.charCodeAt(k) === 96) { end = k + 1; break; } }
    const kind = state.open === 'comment' ? 'tok-comment' : 'tok-string';
    if (end < 0) return '<span class="' + kind + '">' + esc(source) + '</span>';
    output = '<span class="' + kind + '">' + esc(source.slice(0, end)) + '</span>';
    i = end;
    state.open = null;
  } else {
    // A preview may start inside a block comment, so a line that reads as one is all comment, and so is a whole-line
    // hash comment where the language has them: their apostrophes are words, not strings.
    const lead = source.trimStart();
    if (/^(?:\\*\\/|\\*(?:\\s|$))/.test(lead) || (['py', 'sh', 'yml', 'yaml', 'rb', 'toml'].includes(extension) && lead.startsWith('#'))) return '<span class="tok-comment">' + esc(source) + '</span>';
  }
  const keywords = new Set(['const', 'let', 'var', 'function', 'return', 'if', 'else', 'new', 'class', 'export', 'import', 'from', 'async', 'await', 'throw', 'try', 'catch', 'true', 'false', 'null', 'undefined']);
  while (i < source.length) {
    if (source.startsWith('//', i) || (extension === 'py' && source[i] === '#')) {
      output += '<span class="tok-comment">' + esc(source.slice(i)) + '</span>';
      break;
    }
    if (source.startsWith('/*', i)) {
      const at = source.indexOf('*/', i + 2), end = at < 0 ? source.length : at + 2;
      output += '<span class="tok-comment">' + esc(source.slice(i, end)) + '</span>';
      if (at < 0) state.open = 'comment';
      i = end;
      continue;
    }
    const char = source[i];
    if (char === '"' || char === "'" || char.charCodeAt(0) === 96) {
      let end = i + 1, closed = false;
      while (end < source.length) {
        if (source.charCodeAt(end) === 92) { end += 2; continue; }
        if (source[end++] === char) { closed = true; break; }
      }
      if (!closed && char.charCodeAt(0) === 96) state.open = 'template';
      output += '<span class="tok-string">' + esc(source.slice(i, end)) + '</span>';
      i = end;
      continue;
    }
    const wordStart = (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z') || char === '_' || char === '$';
    if (wordStart) {
      let end = i + 1;
      while (end < source.length && ((source[end] >= 'A' && source[end] <= 'Z') || (source[end] >= 'a' && source[end] <= 'z') || (source[end] >= '0' && source[end] <= '9') || source[end] === '_' || source[end] === '$')) end++;
      const word = source.slice(i, end);
      output += keywords.has(word) ? '<span class="tok-keyword">' + esc(word) + '</span>' : esc(word);
      i = end;
      continue;
    }
    if (char >= '0' && char <= '9') {
      let end = i + 1;
      while (end < source.length && ((source[end] >= '0' && source[end] <= '9') || source[end] === '.')) end++;
      output += '<span class="tok-number">' + esc(source.slice(i, end)) + '</span>';
      i = end;
      continue;
    }
    output += esc(char);
    i++;
  }
  return output;
}
// A shout or thread fact's path:lines@commit reference: keep only the reference in this button until
// the person opens it. The text before a shout ref is retained so ambiguous paths can be refused.
const codeRef = (ref, before, block = false, hashLength = 12, labelText = null) => {
  const c = view.code[view.root + '\\n' + before + '\\n' + ref];
  const open = Boolean(c && c.open);
  const shownLines = c?.all ? c.allLines : c?.lines, carry = {};
  const shown = !open ? '' : c.error ? '<span class="code no" role="status">' + esc(c.error) + '</span>' : !shownLines ? '<span class="code more">loading…</span>'
    : '<div class="code-wrap"><pre class="code">' + shownLines.map((line, n) => '<span><i>' + (c.from + n) + '</i>' + highlightCodeLine(line, c.path, carry) + '</span>').join('') + '</pre>'
      + (c.more && !c.all ? '<button class="code-control" data-code-all="' + esc(ref) + '"' + (before ? ' data-before="' + esc(before) + '"' : '') + ' type="button"' + (c.allLoading ? ' disabled' : '') + '>' + (c.allLoading ? 'loading all lines…' : 'show all lines') + '</button>' : '')
      + (c.all ? '<button class="code-control" data-code-less="' + esc(ref) + '"' + (before ? ' data-before="' + esc(before) + '"' : '') + ' type="button">show less</button>' : '')
      + '</div>';
  // Its label is one piece: the path, cut short first where the line is narrow, then the lines and the commit's first
  // twelve characters by default. The whole reference is on hover.
  const colon = ref.indexOf(':'), at = ref.lastIndexOf('@');
  const label = labelText === null ? '<span class="ref-path">' + esc(ref.slice(0, colon)) + '</span><span class="ref-at">' + esc(ref.slice(colon, at)) + '<span class="ref-sha">' + esc(ref.slice(at, at + 1 + hashLength)) + '</span></span>' : esc(labelText);
  const button = (asBlock) => '<button class="ref' + (asBlock ? ' block' : '') + '" data-code="' + esc(ref) + '"' + (before ? ' data-before="' + esc(before) + '"' : '') + ' title="' + esc(ref) + '" aria-label="Open code reference ' + esc(ref) + '" type="button" aria-expanded="' + open + '">' + label + '</button>';
  // A reference on a line of its own is a block, collapsed until asked: a caret, the path and lines, the short commit.
  // One inside a sentence keeps its label, so the prose reads on, and opens that same block below it.
  return block ? '<div class="code-ref' + (open ? ' open' : '') + '">' + button(true) + shown + '</div>'
    : button(false) + (open ? '<div class="code-ref open">' + button(true) + shown + '</div>' : '');
};
/** Format the API's structured fact binding as the live reference the code preview accepts. */
function factCodeRef(ref) {
  if (!ref || typeof ref !== 'object') return String(ref ?? '');
  const lines = ref.start === ref.end ? String(ref.start) : ref.start + '-' + ref.end;
  return ref.path + ':' + lines + '@' + ref.commit;
}
const tone = (s) => s === 'approved' ? 'ok' : s === 'pending' ? 'no' : s === 'draft' ? 'warn' : '';
/** Name the visible source category while keeping the full version and override detail in the title. */
const ruleSource = (row) => row.standardVersion != null && !row.overrides ? 'Standard' : 'This repo';
/** Keep the actual packaged version or repository override available on hover. */
const ruleSourceTitle = (row) => row.standardVersion != null ? 'Pullboard v' + row.standardVersion + (row.overrides ? row.status === 'wont' ? ', declined here' : ', overridden here' : '') : 'This repo';
// The same data-in, HTML-out renderer runs here and in the pure view tests.
const recordRow = (${recordRowHtml.toString()});
const count = (n, one, many = one) => n + ' ' + (n === 1 ? one : many);
// What needs the person in a project, as its Rulings list counts it: only the person's calls (B26),
// the decisions passed up to them, spec rows waiting for them, and held lanes, which only the main
// checkout, the person's seat, can set. Work waiting for a verdict or sent back belongs to the agents,
// and the line under the project says so without counting it.
const needCount = (x) => x.ok && !x.loading ? x.decisions + x.pending + x.drafts + x.holds : 0;
const doing = (x) => [x.decisions && count(x.decisions, 'decision', 'decisions'), x.pending && count(x.pending, 'question', 'questions'), x.drafts && count(x.drafts, 'draft row', 'draft rows'), x.holds && count(x.holds, 'lane held', 'lanes held'), x.sentBack && count(x.sentBack, 'sent back'), x.awaiting && count(x.awaiting, 'to verify'), x.building && count(x.building, 'building')].filter(Boolean).join(' · ') || (x.open ? count(x.open, 'item open', 'items open') : 'nothing open');
// Embed the standalone shared builder for every page; the binding also lets the page fixture substitute its output.
let personNeeds = (${personNeeds.toString()});
/** The person's calls in one repo, reused by a combined project view. */
function projectNeeds(p) {
  return personNeeds(p);
}
// The item lifecycle as pullboard declares it in src/machine.js, embedded when the page is served.
const FLOW = ${JSON.stringify(lifecycle()).replaceAll('<', '\\u003c')};
// These standalone native helpers retain one matcher in live timelines and snapshot replay.
const lifecycleEvent = (${lifecycleEvent.toString()});
const lifecycleMove = (${lifecycleMove.toString()});
const renderTimelineHtml = (${renderTimelineHtml.toString()});
const timelineBodyHtml = (${timelineBodyHtml.toString()});

/**
 * An item's history replayed through the lifecycle: each event with the state it found the item in
 * and the move it made, if it made one. The board logs a move under its verb, and a claim on a
 * claimed item as renew, but never the clock's lapse: an event that cannot start where the replay
 * stands, or an item that reads otherwise than where its history leaves it, means the clock moved
 * first, and the replay puts that lapse in, with no time of its own.
 */
const replayItem = (${replayItem.toString()});
const pipelineStage = (${pipelineStage.toString()});
const itemStagePresentation = (${itemStagePresentation.toString()});
const withdrawnFromStatus = (${withdrawnFromStatus.toString()});
const itemStageKey = (${itemStageKey.toString()});
const stageSentence = (${stageSentence.toString()});
const pipelineSince = (${pipelineSince.toString()});
const itemListFields = (${itemListFields.toString()});
/** Bind the current lifecycle declaration at the page adapter boundary. */
function replay(item) { return replayItem(item, FLOW, lifecycleMove); }
/** Keep summary payloads and full snapshot projections on the same pure list path. */
function listFields(item, fresh = false) { return itemListFields(item, FLOW, { fresh, match: lifecycleMove }); }

/** Resolve a builder from the full item's owner or the live claim in an API summary. */
const holderOf = (item) => item.status === 'claimed' ? item.claim?.by ?? item.owner ?? null : null;
/** Resolve a reviewer from the full item or the live claim in an API summary. */
const reviewerOf = (item) => item.status === 'submitted' ? item.claim?.by ?? item.reviewer ?? null : null;

const pipelineHtml = (${pipelineHtml.toString()});
/** Resolve live navigation and clock presentation before calling the pure renderer. */
function pipelineCard(items) {
  return pipelineHtml(items.map(item => {
    const fields = listFields(item);
    const landing = (data.project?.landingBatches || []).find(batch => (batch.items || []).some(entry => entry.id === item.id));
    const gated = Boolean(item.blockedBy?.length || heldNote(item, data.project, undefined, Date.now()));
    const stage = itemStagePresentation(fields, { gated, landingBatchAt: landing ? when(landing.startedAt) : null,
      withdrawnFrom: item.withdrawnFrom || withdrawnFromStatus(fields), gateDetail: item.withdrawnReason || '' });
    return { ...fields, ...stage, stageKey: itemStageKey(stage.stage), stageHtml: stageMarkup(item, data.project, gated, item.withdrawnReason || '', itemStageMarks(item, data.project)), href: itemAddress(item.id), ageHtml: age(fields.since) };
  }), { selectedId: view.item });
}

/** How often each move was made on this board, keyed from>to:verb, from every item's replay. */
function moveCounts(items) {
  const counts = new Map();
  for (const item of items) {
    for (const s of replay(item)) {
      if (s.move) counts.set(s.from + '>' + s.move.to + ':' + s.move.verb, (counts.get(s.from + '>' + s.move.to + ':' + s.move.verb) || 0) + 1);
    }
  }
  return counts;
}

// A finished stay as the timeline says it: 45m, 3h 20m, 2d 4h.
const span = (ms) => {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 1 ? 'under a minute' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '') : Math.floor(m / 1440) + 'd' + (Math.floor((m % 1440) / 60) ? ' ' + Math.floor((m % 1440) / 60) + 'h' : '');
};

/**
 * An item's history drawn as a timeline. Each move is a dot in the colour of the state it led to, a
 * reject in the colour of work sent back, and the item's creation (logged as add) one in the start
 * state's colour; an event that moves nothing is a hollow dot. Between the dots runs a line in the
 * colour of the state the item stayed in, and under each dot that began a stay, how long it lasted,
 * or how long so far while the item can still leave. A lapse has a row but no time, so a stay that
 * ends or begins at one says its length was not logged rather than guess it.
 */
function timeline(item, { newestFirst = false } = {}) {
  const fromThread = Array.isArray(item.thread) && item.thread.length > 0;
  const recorded = fromThread
    ? item.thread
    : item.history.filter((entry) => entry.kind !== 'fact').map((entry, eventId) => ({ type: 'move', eventId: eventId + 1, ...entry }));
  // Bookkeeping records are not states or findings: usage, rule-based milestone placement, and the
  // verifier's background review-comparison receipts stay out of the person's history.
  const bookkeeping = (entry) => ['usage', 'shared-usage', 'milestone_placed'].includes(entry.kind)
    || (entry.type === 'fact' && String(entry.text ?? '').startsWith('Review comparison: '));
  const entries = recorded.filter((entry) => !bookkeeping(entry));
  // A placement keeps its event identity with the row of the event before it, so every API event is still found once [B33,B29].
  const folded = recorded.flatMap((entry, at) => entry.kind === 'milestone_placed' ? [{ eventId: entry.eventId, after: recorded.slice(0, at).findLast((before) => !bookkeeping(before))?.eventId ?? null }] : []);
  // Native thread moves keep their event detail nested; project it through the shared lifecycle adapter
  // before replay so retained refreezes and other declared event facts match the API history projection.
  const replayEntries = entries.map((entry) => entry.type === 'move' && fromThread
    ? { ...entry, ...lifecycleEvent({ event_kind: entry.kind, event_by: entry.by, event_at: entry.at,
      event_detail: JSON.stringify(entry.detail ?? {}) }) }
    : entry);
  const moves = replayEntries.filter((entry) => entry.type === 'move');
  const steps = replay({ ...item, history: moves });
  /** Resolve model metadata from this board without appending it to the seat address. */
  const modelFor = by => {
    const agent = data?.project?.agents?.find(row => row.agent_id === by);
    const model = agent?.model || agent?.agent_model;
    return model && String(model).toLowerCase() !== 'unknown' ? (privateCost ? modelPresentation(model, agent.family).name : model) : '';
  };
  const presentedEntries = replayEntries.map((entry) => entry.type === 'fact'
    ? { ...entry, text: findingWords({ why: entry.text }, true).text, kindLabel: eventWords(entry.kind), timeLabel: when(entry.at), ageHtml: age(entry.at), model: modelFor(entry.by),
      bodyHtml: timelineBodyHtml(entry.text, { itemHref: itemAddress, codeLink: ref => codeRef(ref, '', false, 12), timeLabel: when, commit: item.commit || item.head || '',
        refusalTitles: { ONE_CLAIM: 'An agent can hold only one building claim at a time.' } }),
      hasCodeRef: Boolean(entry.ref), codeHtml: entry.ref ? codeRef(factCodeRef(entry.ref), '', false, 12) : '' }
    : entry);
  const presentedSteps = steps.map((step) => ({ ...step, kindLabel: eventWords(step.kind), momentLabel: eventMoment(step.kind), timeLabel: step.at ? when(step.at) : '',
    ageHtml: step.at ? age(step.at) : '', model: modelFor(step.by) }));
  return renderTimelineHtml({ entries: presentedEntries, steps: presentedSteps, flow: FLOW, folded,
    open: view.timelineOpen?.get(JSON.stringify([view.root, item.id])) || [], newestFirst });
}

/**
 * The lifecycle drawn as SVG with this board's counts, the way the README's figure draws it. The
 * longest way from the start to a final state runs along a row, the first-declared final winning a
 * tie, its states joined by straight arrows. A pair of states a move leads back along takes a dashed
 * square route above the row, the further back the higher. Forward shortcuts use separate lanes
 * below the row, leaving return labels above it. The moves that keep a state are written
 * in its box after a ↻. A state off the row sits below the last state on the row that leads to it,
 * and routes into it from the row join into one, labelled once. Moves out of those states take
 * separate routes below the boxes, with their words above each route. Final states have a double border. Boxes
 * count the items there now; labels count the moves made along each route, or name its moves when
 * none was. Words are wrapped and placed by a generous estimate of their width, so none overlaps.
 */
const lifecycleDiagramHtml = (${lifecycleDiagramHtml.toString()});
/** Select the actual board counts before drawing the pure declaration diagram. */
function flowSvg(p) {
  const counts = p.moveCounts ? new Map(Object.entries(p.moveCounts)) : moveCounts(p.items);
  return lifecycleDiagramHtml(p, FLOW, counts);
}

/** Read or move through API v1, retaining the rule and repair guidance in a refusal. */
async function api(path, body) {
  path = snapshot ? path.split('?')[0].slice(1) + '.json' : path;
  if (snapshot) {
    if (body !== undefined && body !== null) throw new Error('This is a read-only snapshot.');
    return jsonRequest(path, undefined, '', {});
  }
  if (path === '/api/v1/boards') return listedBoards();
  const boardId = /^\\/api\\/v1\\/boards\\/([0-9a-f]{32})(?:\\/|$)/u.exec(path)?.[1];
  const row = boardId ? boardRows.get(boardId) : null;
  if (boardId && !row) throw new Error('This board is not available in the current view. Refresh the board list and retry.');
  if (body && pageReadOnly) throw new Error('This is a read-only view.');
  const reply = await jsonRequest(path, body, connection.base, connection.headers);
  if (row && path.includes('/state') && reply?.state) return { ...reply, state: { ...reply.state, root: row.root } };
  return reply;
}

// Transport-only report identities never become public state fields or persisted browser data.
const reportValidators = new WeakMap();

/** Use one JSON request primitive, capturing its local route and session before awaiting a reply. */
async function jsonRequest(path, body, base, headers, cache, format = 'json') {
  path = base + path;
  const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache });
  const json = format === 'html' && res.ok ? await res.text() : await res.json();
  if (!res.ok) {
    const refusal = json.error;
    const message = refusal && typeof refusal === 'object' ? '[' + refusal.code + '] ' + refusal.message : refusal || res.status;
    const error = new Error(message);
    if (refusal && typeof refusal === 'object') error.code = refusal.code;
    throw error;
  }
  const report = json?.state?.proofStats?.flow?.report ?? json?.delta?.replace?.proofStats?.flow?.report;
  const reportValidator = res.headers.get('x-pullboard-report-validator');
  if (report && typeof report === 'object' && /^[a-f0-9]{64}:[0-9]+$/.test(reportValidator ?? '')) reportValidators.set(report, reportValidator);
  return json;
}

// The list is only a preview: the local view checks the registry again after this one confirmation.
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-forget-unreadable]');
  if (!button || snapshot || pageReadOnly) return;
  const root = button.dataset.forgetUnreadable || null;
  if (!confirm(root ? 'Forget this board if it is still unreadable? A recovered board will be kept.' : 'Forget the boards that are unreadable now? Boards recovered since this list was shown will be kept.')) return;
  button.disabled = true;
  try {
    const body = { confirm: true };
    if (root) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(root));
      body.board = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    const result = await jsonRequest('/api/v1/projects/forget-unreadable', body, connection.base, connection.headers);
    await refresh();
    $('live').textContent = result.forgotten
      ? 'Forgot ' + result.forgotten + ' unreadable ' + (result.forgotten === 1 ? 'board.' : 'boards.')
      : 'No unreadable boards needed forgetting.';
  } catch (error) {
    $('live').textContent = String(error.message || error);
    button.disabled = false;
  }
});

/** Read this machine's board list. */
async function listedBoards() {
  const local = await jsonRequest('/api/v1/boards', undefined, connection.base, connection.headers, 'no-store');
  boardRows.clear();
  localBoardIds.clear();
  const boards = [];
  for (const board of local.boards || []) {
    if (typeof board.id !== 'string') continue;
    const row = { ...board, source: 'local' };
    boardRows.set(row.id, row);
    localBoardIds.add(row.id);
    boards.push(row);
  }
  return { version: 1, boards, warnings: local.warnings || [] };
}

/** Set presentation controls for the selected board; API routing still checks the target board independently. */
`;
}
