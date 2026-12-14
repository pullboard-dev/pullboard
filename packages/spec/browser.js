/** Browser-safe spec pieces the store light path needs: spec grammar, row drafts, ruling effects and brief sections, with no node: built-in [C7,D3]. */
export { parseSpec } from './src/logic/grammar.js';
export { rowDecisions } from './src/logic/row/draft.js';
export { normalizeRulingEffects } from './src/logic/ruling.js';
export { briefSections } from './src/logic/sections.js';
