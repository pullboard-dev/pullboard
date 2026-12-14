/** A board move sent over the API stays literal CLI arguments, never shell text or an engine operation [A2,P7]. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveArgs } from '../../index.js';
import { Refused } from '../../../kernel/light.js';

test('person.request.intents-become-args: [A2,P7] each supported move becomes literal CLI arguments', () => {
  const cases = [
    [{ verb: 'add', args: { lane: 'app', title: 'A title' } }, ['add', '--json', '--', 'app', 'A title']],
    [{ verb: 'shout', args: { to: 'coordinator', text: 'Please review' } }, ['shout', '--json', '--', 'coordinator', 'Please review']],
    [{ verb: 'answer', item: 7, args: { text: 'done', as: 'person' } }, ['answer', '7', '--as=person', '--json', '--', 'done']],
    [{ verb: 'hold', args: { lane: 'app', reason: 'Waiting for review' } }, ['hold', '--reason=Waiting for review', '--json', '--', 'app']],
    [{ verb: 'spec-approve', args: { ids: 'A4', by: 'person', text: 'Looks good' } }, ['spec', 'approve', '--by=person', '--text=Looks good', '--json', '--', 'A4']],
    [{ verb: 'spec-decline', args: { ids: 'A4', reason: 'Needs evidence' } }, ['spec', 'decline', '--reason=Needs evidence', '--json', '--', 'A4']],
  ];

  for (const [intent, expected] of cases) {
    assert.deepEqual(moveArgs(intent), expected, intent.verb);
  }
});

test('person.request.keeps-dash-values: [A2,P7] a move keeps literal leading-dash values and refuses unknown or malformed arguments', () => {
  assert.deepEqual(moveArgs({ verb: 'add', args: { lane: 'app', title: '--looks-like-a-flag' } }), ['add', '--json', '--', 'app', '--looks-like-a-flag']);
  assert.deepEqual(moveArgs({ verb: 'shout', args: { text: '--not-a-recipient' } }), ['shout', '--json', '--', '--not-a-recipient']);
  const refused = (call) => assert.throws(call, error => error instanceof Refused && error.code === 'BAD_REQUEST');
  refused(() => moveArgs({ verb: 'no-such-move', args: {} }));
  refused(() => moveArgs({ verb: 'add', args: { lane: 'app', title: 'A title', mystery: true } }));
  refused(() => moveArgs({ verb: 'add', args: ['app', 'A title'] }));
});

