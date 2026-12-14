/** @pullboard-test-input source-cell apps/cli */
/** @pullboard-test-loads apps/cli/src/io/entry.js */
/** Runner-only ordinary case: candidate and baseline are counted only in their real registered worker, split from runner-only.test.js to fit its file budget [Q1,C7,V4,D1,D3]. */
import { installRunnerOnlyOrdinaryCase } from '../../../../../../packages/gate/tests/fixtures/resources/runner.js';
import { registerStandInAfterAdd } from '../../../fixtures/runner/registered.js';
import { serveRegisteredRunner } from '../../../fixtures/runner/registered.js';
import { createE2eHelpers } from '../../../fixtures/e2e.js';
import { settledGateJob } from '../../../fixtures/submit/settle.js';
import { HOST } from '../../../fixtures/runner/ssh.js';

installRunnerOnlyOrdinaryCase({ helpers: createE2eHelpers(), HOST, registerStandInAfterAdd, serveRegisteredRunner, settledGateJob });
