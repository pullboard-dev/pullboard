/** The landing.badges setting is a described on/off setting, off unless a project sets it [B3,V1]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configFromSource } from '../../index.js';
import { SETTING_DESCRIPTIONS } from '../../index.js';

test('config.io-landing-badges.clause-1-landing-badges-defaults-off: clause 1: landing.badges defaults off, is a described on/off setting and accepts only a boolean [B3,V1]', () => {
  assert.equal(configFromSource('{}').landing?.badges, undefined, 'a project that never sets it has it off');
  assert.equal(configFromSource('{"landing":{"badges":true}}').landing.badges, true, 'a project may turn it on');
  assert.equal(SETTING_DESCRIPTIONS['landing.badges'].unit, 'on/off', 'it is a described on/off setting');
  assert.throws(() => configFromSource('{"landing":{"badges":"yes"}}'), /landing\.badges/u, 'only a boolean is accepted');
});
