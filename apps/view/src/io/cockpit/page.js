import { readFileSync } from 'node:fs';

import { cockpitMarkup } from "../../logic/cockpit/markup.js";
import { cockpitLive } from "../../logic/cockpit/live.js";
import { cockpitReplay } from "../../logic/cockpit/replay.js";
import { cockpitSidebar } from "../../logic/cockpit/sidebar.js";
import { cockpitProjectMenu } from "../../logic/cockpit/project-menu.js";
import { cockpitRoadmap } from "./roadmap.js";
import { flowHomePanel } from "../flow.js";
import { cockpitProse } from "../../logic/cockpit/prose.js";
import { costTabScript } from "../cost/tab.js";
import { milestoneRowHtml } from "../roadmap/render.js";
import { readMilestoneModel } from "../roadmap/render.js";
import { roadmapRemainingCount } from "../roadmap/render.js";
import { roadmapCardsHtml } from "../roadmap/render.js";
import { groupActivityModel } from "../../logic/render/group.js";
import { groupNeedsHtml } from "../../logic/render/group.js";
import { groupEventHtml } from "../../logic/render/group.js";
import { lifecycleEvent } from "../../../../../packages/items/index.js";
import { lifecycleMove } from "../../../../../packages/items/index.js";
import { revealSegmentedChoices } from "../../logic/reveal.js";
import { segmentedToggle } from "../../logic/reveal.js";
import { activityWords } from "../../logic/activity/words.js";
import { sharedRowHtml } from "../../logic/component.js";
import { activityModel } from "../../logic/activity/model.js";
import { activityFilters } from "../../logic/activity/render.js";
import { lifecycleChart } from "../../logic/lifecycle/chart.js";
import { activityHtml } from "../../logic/activity/render.js";
import { activityFlow } from "../../logic/activity/flow.js";
import { activityPageHtml } from "../../logic/activity/page.js";
import { activityTipHtml } from "../../logic/activity/page.js";
import { activityStep } from "../../logic/activity/slot.js";
import { activityStart } from "../../logic/activity/slot.js";
import { activityRuntime } from "../activity/runtime.js";
import { dashboardModel } from "../dashboard/model.js";
import { dashboardHtml } from "../../logic/render/dashboard.js";
import { comparisonHtml } from "../../logic/render/comparison.js";
import { dashboardRuntime } from "../dashboard/runtime.js";
import { releaseNotice } from "../../logic/notice.js";
import { deriveMilestoneForecasts } from "../../logic/page/milestone-merge.js";
import { approveMessage } from "../../logic/approve-message.js";
import { effectiveGuards } from "../../../../../packages/state/index.js";
import { IN_STATE } from "../../../../../packages/state/index.js";
import { MACHINE } from "../../../../../packages/state/index.js";
import { personNeeds } from "../../../../../packages/spec/index.js";
import { homeCapacity } from "../../logic/home.js";
import { homeRules } from "../../logic/home.js";
import { staleChip } from "../../logic/stale.js";
import { roadmapHeaders } from "../../logic/summary/roadmap.js";
import { roadmapSummary } from "../../logic/summary/roadmap.js";
import { roadmapBlock } from "../roadmap/block.js";
import { openPageDialog } from "../../logic/page/dialog.js";
import { closePageDialog } from "../../logic/page/dialog.js";
import { pageRenderScript } from "../page/render.js";
import { applyStateDelta } from "../../../../../packages/api/index.js";
import { expandItemSummaries } from "../../logic/summary/state.js";
import { pageScriptPart1 } from "../../logic/page/session.js";
import { pageScriptPart2 } from "../page/connect.js";
import { pageScriptPart3 } from "../page/boards.js";
import { pageScriptPart4 } from "../page/actions.js";
import { paletteScript } from "../palette/index.js";
import { shoutsScript } from "../page/shouts.js";
import { menuScript } from "../page/menu.js";
import { settingsMarkup } from "../../logic/settings/page.js";
import { settingsPageScript } from "../../logic/settings/page.js";
import { agentApprovalScript } from "../../logic/agent/approval.js";
/**
 * The repository's web address for the sidebar's GitHub link, read from package.json's repository field so the link
 * never goes stale.
 *
 * @returns {string}
 */
function repository() {
  const manifest = JSON.parse(readFileSync(new URL("../../../../../package.json", import.meta.url), 'utf8'));
  const url = String(manifest.repository?.url || manifest.repository || '');
  return url.replace(/^git\+/u, '').replace(/\.git$/u, '');
}
/**
 * The compatibility rows the cockpit draws from GET /api/v1/compat-cells (C7): one row per language, one cell per stage in
 * the feed's stage order, each cell carrying its outcome and the run id that recorded it.
 * Why: the page says what each setup does at each pipeline stage and which run said so. The page script carries this
 * function by its source, so it uses no names from outside itself.
 *
 * @param {{ stage: string, cells: { language: string, outcome: string, run: string | null }[] }[]} groups
 * @returns {string}
 */
export function compatRowsHtml(groups) {
  const esc = (value) => String(value ?? '').replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const list = Array.isArray(groups) ? groups.filter((group) => group && Array.isArray(group.cells)) : [];
  const languages = [...new Set(list.flatMap((group) => group.cells.map((cell) => String(cell.language))))].sort();
  const head = '<tr><th scope="col">Setup</th>' + list.map((group) => '<th scope="col">' + esc(group.stage) + '</th>').join('') + '</tr>';
  const rows = languages.map((language) => '<tr data-language="' + esc(language) + '"><th scope="row">' + esc(language) + '</th>' + list.map((group) => {
    const cell = group.cells.find((entry) => String(entry.language) === language);
    const outcome = cell ? cell.outcome : 'unknown', run = cell && cell.run ? cell.run : '';
    return '<td data-stage="' + esc(group.stage) + '" data-outcome="' + esc(outcome) + '" data-run="' + esc(run) + '">' + esc(outcome) + (run ? ' <code>' + esc(run) + '</code>' : '') + '</td>';
  }).join('') + '</tr>');
  return '<table class="compat-cells"><thead>' + head + '</thead><tbody>' + rows.join('') + '</tbody></table>';
}
/**
 * The page script part that fetches GET /api/v1/compat-cells and draws its rows on the Pipeline tab (C7).
 * Why: a snapshot has no server to ask, so it draws nothing; a failed read leaves the section hidden.
 *
 * @returns {string}
 */
function compatScript() {
  return `
/** Fetch the compat cells and draw one row per conformance setup under the Pipeline tab [C7]. */
const compatRowsHtml = ${compatRowsHtml.toString()};
let compatAt = 0;
function drawCompatCells() {
  if (snapshot || Date.now() - compatAt < 30000) return;
  compatAt = Date.now();
  api('/api/v1/compat-cells').then((groups) => {
    const anchor = document.getElementById('insights-pipeline');
    if (!anchor || !Array.isArray(groups)) return;
    let section = document.getElementById('compat-cells');
    if (!section) {
      section = document.createElement('section');
      section.id = 'compat-cells';
      section.className = 'card-panel';
      section.dataset.pane = 'pipeline';
      section.setAttribute('aria-label', 'Compatibility by stage');
      section.hidden = view.tab !== 'pipeline';
      anchor.after(section);
    }
    section.innerHTML = '<h2>Compatibility by stage</h2>' + compatRowsHtml(groups);
  }, () => {});
}
// Asked for only when the Pipeline tab is drawn, so no other tab reads it.
const renderBeforeCompat = render;
render = function (...given) { const drawn = renderBeforeCompat.apply(this, given); if (view.tab === 'pipeline') drawCompatCells(); return drawn; };
`;
}
/**
 * The item lifecycle as the page draws it (M1): each state with what it means and, for a final
 * state, what every way in checks; each move with who makes it, its command or the clock's
 * condition, and the rules it checks in order, each with the code it refuses with. The page lays
 * this out itself, so the drawing is the declaration and cannot go stale.
 *
 * @returns {{ initial: string, states: object[], moves: object[] }}
 */
function lifecycle() {
  const guards = new Map(MACHINE.guards.map((guard) => [guard.id, guard]));
  const rule = (move, id) => (id === IN_STATE ? `the item is ${move.from.join(' or ')} (${move.refuse})` : `${guards.get(id).rule} (${guards.get(id).refuse})`);
  return {
    initial: MACHINE.initial,
    states: MACHINE.states.map((state) => ({ id: state.id, means: state.means, final: Boolean(state.final), entry: (MACHINE.exitGuards[state.id] ?? []).map((id) => guards.get(id).rule) })),
    moves: MACHINE.moves.map((move) => ({ verb: move.verb, from: move.from, to: move.to, by: move.by, how: move.command ?? `when ${move.when}`, checks: effectiveGuards(move).map((id) => rule(move, id)) })),
  };
}
/**
 * The page `pullboard view` serves (N26): one self-contained file, no assets from anywhere, that
 * reads the board through the server's JSON and follows its events. The layout is the one the person
 * asked for: a sidebar listing every project on the machine with what needs them there, and a main
 * column with the tabs over two panes, a list and the selected thing's detail. Activity draws the
 * item lifecycle from the state cell with this board's counts. Under 900px wide the sidebar folds
 * into a top bar. Forms post actions that the server runs as CLI commands (N27), so the page never
 * decides a rule itself, and every field a person types in sits outside what the refresh rebuilds.
 * Its shared styles are src/view.css plus Doctrine and item-panel presentation from
 * src/view/doctrine.css and src/view/item-panel.css; the authenticated local view appends private Cost styles
 * from src/view/cost.css. The linked stylesheet carries the session's secret, so the policy refuses inline styles. The serving host
 * supplies the API base and credential headers; clients need no loopback-specific connection.
 * The Roadmap tab has its own address (N38): /roadmap on a host that serves the page there too,
 * which `paths` declares, and a #roadmap fragment anywhere else, such as a snapshot hosted under a
 * folder, where a path the host does not serve would leave a reload with nothing.
 *
 * @param {string} [key] - The session's secret.
 * @param {{snapshot?: boolean, readOnly?: boolean, apiBase?: string, apiHeaders?: Record<string, string>, stylesheet?: string, paths?: boolean, costPrices?: Record<string, {freshInput?: number, cacheReadInput?: number, cacheWriteInput?: number, output?: number}>|null}} [options] - Served connection and assets, host routes, or a static page with event replay.
 * @returns {string}
 */
export function cockpitPage(key = '', { snapshot = false, readOnly = false, apiBase = '', apiHeaders = { 'x-pullboard-key': key }, stylesheet = null, paths = false, costPrices = null, milestoneDelta = null, commandPhrases, readFlow = null } = {}) {
  if (typeof commandPhrases !== 'function') throw new TypeError('the page needs its higher renderer to provide commandPhrases');
  // Derive the current CLI inventory for every served or exported page.
  const COMMAND_SOURCE = 'pullboard (?:' + commandPhrases().join('|') + ')(?![\\w-])(?: (?:--?[\\w-]+|\\d+|#\\d+|"[^"\\n]*"|[A-Z][A-Z0-9_]*|[\\w-]*[\\/.:@][^\\s"]*|[a-z]+-\\d+)(?![\\w-]))*';

  const connection = JSON.stringify({ base: apiBase.replace(/\/$/, ''), headers: apiHeaders }).replace(/</g, '\\u003c');
  // Cost is private native-session accounting; static exports and read-only pages never expose it.
  const privateCost = !snapshot && !readOnly;
  const privateCostPrices = privateCost ? costPrices : null;
  const css = stylesheet ?? (snapshot ? 'view.css' : '/view.css?k=' + encodeURIComponent(key));
  const cssAttribute = css.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const firstRunCoordinate = commandPhrases().includes('coordinate');
  const pageScope = { approveMessage, firstRunCoordinate, sharedRowHtml, activityWords, activityModel, activityHtml, activityFilters, activityFlow, activityPageHtml, activityTipHtml, activityStep, activityStart, activityRuntime, lifecycleChart, segmentedToggle, revealSegmentedChoices, dashboardModel, dashboardHtml, comparisonHtml, dashboardRuntime, releaseNotice, deriveMilestoneForecasts, milestoneForecast: milestoneDelta?.forecast ?? null, applyStateDelta, expandItemSummaries, closePageDialog, connection, costPrices: privateCostPrices, costTabScript, homeCapacity, homeRules, lifecycle, lifecycleEvent, lifecycleMove, openPageDialog, paths, personNeeds, privateCost, readOnly, roadmapBlock, roadmapHeaders, roadmapSummary, snapshot, staleChip };
  const repositoryAttribute = repository().replace(/[&<>"']/gu, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const sections = { repositoryAttribute, cssAttribute, snapshot, readOnly, privateCost, settingsMarkup,
    pageScope, pageScriptPart1, pageScriptPart2, pageScriptPart3, COMMAND_SOURCE, groupActivityModel, groupNeedsHtml, groupEventHtml,
    milestoneRowHtml, readMilestoneModel, roadmapRemainingCount, roadmapCardsHtml, releaseNotice, pageRenderScript, settingsPageScript,
    flowPanel: snapshot ? '' : flowHomePanel(readFlow), agentApprovalScript, pageScriptPart4, paletteScript, shoutsScript, menuScript, compatScript };
  return cockpitMarkup(sections) + cockpitLive(sections) + cockpitReplay(sections) + cockpitSidebar(sections) + cockpitProjectMenu()
    + cockpitRoadmap(sections) + cockpitProse(sections);
}
