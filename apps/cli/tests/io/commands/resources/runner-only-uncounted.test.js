/** @pullboard-test-input source-cell apps/cli */
/** @pullboard-test-loads apps/cli/src/io/entry.js */
/** Runner-only uncounted-check case: the registered worker refuses RATCHET_UNCOUNTED, split from runner-only.test.js to fit its file budget [Q1,C7,V4,D1,D3]. */
import { installRunnerOnlyUncountedCase } from '../../../../../../packages/gate/tests/fixtures/resources/runner.js';
import { registerStandInAfterAdd } from '../../../fixtures/runner/registered.js';
import { serveRegisteredRunner } from '../../../fixtures/runner/registered.js';
import { createE2eHelpers } from '../../../fixtures/e2e.js';
import { settledGateJob } from '../../../fixtures/submit/settle.js';


installRunnerOnlyUncountedCase({ helpers: createE2eHelpers(), registerStandInAfterAdd, serveRegisteredRunner, settledGateJob });
