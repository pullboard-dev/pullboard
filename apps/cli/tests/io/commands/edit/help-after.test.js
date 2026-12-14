/** `pullboard edit --help` lists --after and --after-gate as edit means them: they replace the item's dependencies (#64) [N2]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectedHelp } from '../../../../src/io/help.js';

/** The flag lines of one command's help. */
function flagLines(command) {
  return selectedHelp(command, '12', undefined, [], { help: true }).text.split('\n').filter((line) => line.startsWith('  --'));
}

test('cli.io-commands-edit-help-after.lists-after: [N2] pullboard edit --help lists --after and --after-gate with their id lists, that they replace the dependencies, and that none clears them', () => {
  const flags = flagLines('edit');
  const after = flags.find((line) => /^ {2}--after\s/u.test(line));
  const gate = flags.find((line) => /^ {2}--after-gate\s/u.test(line));
  assert.equal(after, '  --after <id>[,<id>...]|none — replaces what the item waits for: claiming waits until each one is verified; none clears it');
  assert.equal(gate, '  --after-gate <id>[,<id>...]|none — replaces the ids the item waits on until their gate is green; none clears them');
});

test('cli.io-commands-edit-help-after.add-unchanged: [N2] pullboard add --help still gives --after its own meaning for a new item', () => {
  const after = flagLines('add').find((line) => /^ {2}--after\s/u.test(line));
  assert.match(after, /claiming waits for verified items on their own boards/u);
  assert.doesNotMatch(after, /replaces/u);
});
