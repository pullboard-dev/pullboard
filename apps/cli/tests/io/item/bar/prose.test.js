/** add and edit read a file the item creates and slash-joined prose for what they are, not as paths missing or out of lane [C7,#61]. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { test } from 'node:test';
import { after } from 'node:test';
import { missingPathRefusal } from '../../../../src/io/item/bar.js';
import { briefFilesAbsentFromMain } from '../../../../src/io/item/bar.js';
import { briefInLane } from '../../../../src/io/add.js';
import { loadConfig } from '../../../../../../packages/config/index.js';
import { createE2eHelpers } from '../../../fixtures/e2e.js';

const helpers = createE2eHelpers();
after(helpers.cleanup);

/** A fixture repo (lanes web/ and api/, shared docs/) whose main holds web/app.js and api/server/index.js, as the context add reads. */
function repo() {
  const box = helpers.project('true', helpers.sandbox());
  for (const file of ['web/app.js', 'api/server/index.js']) {
    mkdirSync(dirname(join(box.repo, file)), { recursive: true });
    writeFileSync(join(box.repo, file), '// fixture\n');
  }
  box.git(box.repo, 'add', '-A');
  box.git(box.repo, 'commit', '-q', '-m', 'docs: fixture');
  return { info: { root: box.repo }, config: loadConfig(box.repo) };
}

test('cli.io-item-bar-prose.created-path-is-not-missing: clause 1: a bar naming config/paddle.php, absent from main and owned by no lane, is accepted when its clause marks the file new or created, or when the item is a coordinator item, and still refused BAR_PATH_MISSING for a web item that only cites it [C7,#61]', async () => {
  const ctx = repo();
  assert.equal(await missingPathRefusal(ctx, { criterion: '1. config/paddle.php is created with the two price ids [test]', lane: 'web' }), null);
  assert.equal(await missingPathRefusal(ctx, { criterion: '1. web/app.js reads the price ids [test]\n2. a new config/paddle.php holds them [test]', lane: 'web' }), null);
  assert.equal(await missingPathRefusal(ctx, { criterion: '1. config/paddle.php holds the two price ids [test]', lane: 'coordinator' }), null);
  const refused = await missingPathRefusal(ctx, { criterion: '1. config/paddle.php holds the two price ids [test]', lane: 'web' });
  assert.equal(refused?.code, 'BAR_PATH_MISSING');
  assert.match(refused.message, /config\/paddle\.php/u);
  // "new" in another clause does not mark this one's path.
  const other = await missingPathRefusal(ctx, { criterion: '1. web/app.js shows a new price [test]\n2. config/paddle.php holds it [test]', lane: 'web' });
  assert.equal(other?.code, 'BAR_PATH_MISSING');
});

test('cli.io-item-bar-prose.slash-words-are-not-paths: clause 2: a brief whose Files section says "existing tests that assert LEAD_PIPELINE_FIXED for create/reorder/delete" passes briefInLane for the web lane and briefFilesAbsentFromMain, while an extensionless path under the api root is still refused BRIEF_LANE [C7,#61]', () => {
  const ctx = repo();
  const brief = 'Files:\n- web/app.js\n- existing tests that assert LEAD_PIPELINE_FIXED for create/reorder/delete';
  assert.equal(briefInLane(ctx, 'web', brief), brief);
  briefFilesAbsentFromMain(ctx, { criterion: '1. web/app.js renders [test]', brief }, true);
  assert.throws(() => briefInLane(ctx, 'web', 'Files:\n- web/app.js\n- api/server'), error => {
    assert.equal(error.code, 'BRIEF_LANE');
    assert.match(error.message, /api\/server \(api's\)/u);
    return true;
  });
  assert.throws(() => briefInLane(ctx, 'web', 'Files:\n- create/reorder/delete.js'), error => error.code === 'BRIEF_LANE');
});
