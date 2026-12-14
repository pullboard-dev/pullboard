import { pageStore } from "./store.js";
/**
 * Part 1 of the page's script, verbatim from apps/cli/src/io/cockpit.js lines 227-330 (#745): its
 * text is what the page served before the split, with the values its ${} expressions read passed in as scope.
 *
 * @param {Record<string, any>} scope - The values cockpitPage passes for the names this part interpolates.
 * @returns {string} The script text of this part.
 */
export function pageScriptPart1(scope) {
  const { connection, paths, privateCost, readOnly, snapshot } = scope;
return `const snapshot = ${JSON.stringify(snapshot)};
const privateCost = ${JSON.stringify(Boolean(privateCost))};
let readOnly = ${JSON.stringify(readOnly)};
const pageReadOnly = ${JSON.stringify(readOnly)};
const connection = ${connection};
/** The footer's words when a read of this machine's view fails. */
function offlineLine() {
  return 'offline: is pullboard view still running?';
}
// The page reads this machine's view only, through its API and the session's secret.
const localReadBase = connection.base;
const localReadHeaders = { ...connection.headers };
// The boards the last listing named, by id.
const boardRows = new Map();
const localBoardIds = new Set();
const snapshotReplay = { final: null, events: [], index: 0, playing: false, timer: null };
const keep = (name, value) => { name = snapshot ? 'snapshot.' + name : name; try { if (value === undefined) return localStorage.getItem(name); localStorage.setItem(name, value); } catch { return null; } return value; };
// Whether the host serves this page at /roadmap as well as at /, so the Roadmap's address is a path;
// anywhere else it is a #roadmap fragment on the page's own address (N38).
const routed = ${JSON.stringify(Boolean(paths) && !snapshot)};
/** Resolve a routed tab, legacy Home address, or embedded/export fragment before remembered state. */
function addressTab() {
  if (typeof location === 'undefined') return null;
  const tabs = ['progress', 'dashboard', 'home', 'items', 'shouts', 'spec', 'doctrine', 'activity', 'pipeline', 'roadmap', 'settings', ...(privateCost ? ['cost'] : [])];
  const read = value => {
    let parts;
    try { parts = value.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent); }
    catch { return null; }
    const tab = tabs.includes(parts[0]) ? parts[0] : null;
    return tab === 'home' || tab === 'progress' ? 'dashboard' : tab;
  };
  if (snapshot) {
    return read((location.hash || '').slice(1));
  }
  if (routed) {
    const parts = (location.pathname || '/').split('/').filter(Boolean);
    return read(tabs.includes(parts[0]) ? parts[0] : parts[1] || '');
  }
  return read((location.hash || '').slice(1));
}
/** Build an address for an item in the current app or an exported snapshot, preserving repo scope. */
function itemAddress(id, root = view.root) {
  if (snapshot) return location.pathname + location.search + '#items/' + encodeURIComponent(String(id));
  const repo = data?.projects.find((entry) => entry.root === root);
  const group = data?.groups.find((entry) => entry.key === root);
  const name = repo?.name || group?.name;
  const prefix = (data?.projects.filter((entry) => entry.ok).length || 0) > 1 && name ? '/' + encodeURIComponent(name) : '';
  const path = prefix + '/items/' + encodeURIComponent(String(id));
  return routed ? path + location.search : location.pathname + location.search + '#' + path.slice(1);
}
// A migrated saved tab wins over stale embedded history on the first board read.
let startupTabMigration = null;
/** Use Dashboard for a fresh page and migrate saved Home selections; preserve other remembered destinations. */
function landingTab() {
  const kept = keep('pb.tab');
  if (kept === 'progress') { keep('pb.tab', 'dashboard'); return 'dashboard'; }
  if (kept === 'home') { startupTabMigration = 'dashboard'; keep('pb.tab', 'dashboard'); return 'dashboard'; }
  if (kept === 'cost' && !privateCost) { keep('pb.tab', 'dashboard'); return 'dashboard'; }
  return kept || 'dashboard';
}

const view = { roadmapOpen: new Map(), roadmapPage: null, root: keep('pb.project'), tab: addressTab() || landingTab(), itemsView: typeof location !== 'undefined' && location.hash === '#items/pipeline' ? 'pipeline' : 'list', filterOpen: false, seen: {}, code: {}, item: null, adding: false, declining: null, state: 'active', rows: { spec: 'decide', doctrine: 'all' }, row: { spec: null, doctrine: null }, agent: null, shoutFilter: 'all', shoutThread: null, allAgents: false, agentsHidden: keep('pb.agents') === 'hidden', statsOpen: false, costOpen: null, open: {}, addressDetail: null, shout: null, scrollPlace: false };
let switchGeneration = 0;
// Shouts: the open thread and each thread's newest shout as the last draw saw them, each thread's unsent reply, and this viewer's read marks per board.
let shoutOpenKey = null;
let shoutThreadIds = new Map();
let shoutsWasShown = false;
const shoutDrafts = new Map();
const shoutMarks = new Map();
// Each board read in the order it started, and the newest one drawn: an answer older than that one is stale.
let refreshStarted = 0;
let refreshDrawn = { generation: 0, full: true };
if (snapshot) view.state = 'all';
// The one client store (#6613): the board the page shows, its selectors, and the only writer of a drawn part.
const store = (${pageStore.toString()})();
// The board on show; only store.set assigns it, so every reader sees the store's board.
let data = null;
let seen = '';
let addressReady = false;
let heldClickPointer = null;
let deferredClickRender = false; const pageDialogs = new Set(); // open page dialogs; the page holds its redraws while one is open
// Detail replies stay with an unchanged summary, while search results are keyed by board and words.
const itemDetails = new Map();
`;
}
