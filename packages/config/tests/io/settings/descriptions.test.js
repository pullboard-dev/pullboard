/** @pullboard-test-input source-cell config */
/** The live-seats-only setting is described under its level name, line.level.liveOnly, and no line.route.liveOnly row remains [C7,#11112]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeSetting } from '../../../src/io/settings/descriptions.js';

test('config.settings-descriptions.level-live-only-row: clause 1: the descriptions list line.level.liveOnly with the Live seats only text and no line.route.liveOnly row [C7,#11112]', () => {
  const row = describeSetting('line.level.liveOnly');
  assert.ok(row, 'line.level.liveOnly has a description row');
  assert.equal(row.label, 'Live seats only');
  assert.equal(describeSetting('line.route.liveOnly'), null);
});

test('config.settings-descriptions.items-bar-rules-at-add-row: clause 3: the descriptions list items.barRulesAtAdd as an on/off row [C7,#11738]', () => {
  const row = describeSetting('items.barRulesAtAdd');
  assert.ok(row, 'items.barRulesAtAdd has a description row');
  assert.equal(row.label, 'Refuse a bar that breaks a bar path rule at add');
});

test('config.settings-descriptions.route-reservations-row: clause 3: the descriptions list route.reservations as an on/off row [C7,#9177]', () => {
  const row = describeSetting('route.reservations');
  assert.ok(row, 'route.reservations has a description row');
  assert.equal(row.label, 'Route reservations');
});

test('config.settings-descriptions.pace-says-what-sprint-does: clause 1: pace description says what sprint does: it lands screened work before review and a reject removes it from main; steady stays the default and nothing says the setting is unread [V37,#40]', () => {
  const row = describeSetting('pace');
  assert.ok(row, 'pace has a description row');
  assert.match(row.description, /steady \(default\)/u);
  assert.match(row.description, /sprint: screened work lands before review/u);
  assert.match(row.description, /reject removes it from main/u);
  assert.match(row.description, /strict: .*proven break/u);
  assert.doesNotMatch(row.description, /strict[^.]*landing screen/u);
  assert.doesNotMatch(row.description, /nothing reads/u);
});
