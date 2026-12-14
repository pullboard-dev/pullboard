/** @pullboard-test-input source-cell apps/cli */
/** @pullboard-test-loads apps/cli/src/io/entry.js */
/** Runner-only doctrine case: the registered worker refuses a rising count with RATCHET_ROSE, split from runner-only.test.js to fit its file budget [Q1,C7,V4,D1,D3]. */
import { installRunnerOnlyDoctrineCase } from '../../../../../../packages/gate/tests/fixtures/resources/runner.js';
import { registerStandInAfterAdd } from '../../../fixtures/runner/registered.js';
import { serveRegisteredRunner } from '../../../fixtures/runner/registered.js';
import { createE2eHelpers } from '../../../fixtures/e2e.js';
import { settledGateJob } from '../../../fixtures/submit/settle.js';


installRunnerOnlyDoctrineCase({ helpers: createE2eHelpers(), registerStandInAfterAdd, serveRegisteredRunner, settledGateJob });
