import test from 'node:test';
import assert from 'node:assert/strict';

import { mentionedUsers } from '../src/lib/bill-tracking/mentions.ts';

const users = [
  { id: 'das', name: 'Amit Das' },
  { id: 'dash', name: 'Amit Dash' },
  { id: 'amit', name: 'Amit' },
  { id: 'rao', name: 'K. Rao (Site)' },
  { id: 'hindi', name: 'अमित दास' },
  { id: 'blank', name: '  ' },
];

test('a name that begins another name is not mentioned with it', () => {
  assert.deepEqual(mentionedUsers('Please check, @Amit Dash', users), ['dash']);
  assert.deepEqual(mentionedUsers('Please check, @Amit Das', users), ['das']);
  assert.deepEqual(mentionedUsers('@Amit please check', users), ['amit']);
});

test('several people, in the order they appear, each once', () => {
  assert.deepEqual(mentionedUsers('@Amit Dash and @Amit Das, then @Amit Dash again', users), ['dash', 'das']);
  assert.deepEqual(mentionedUsers('@Amit Dash @Amit Das\n@Amit', users), ['dash', 'das', 'amit']);
});

test('the name ends at a word end', () => {
  assert.deepEqual(mentionedUsers('@Amit Dasgupta', users), ['amit']);
  assert.deepEqual(mentionedUsers('@Amitabh', users), []);
  assert.deepEqual(mentionedUsers('@Amit Das, @Amit Dash. (@Amit)', users), ['das', 'dash', 'amit']);
  assert.deepEqual(mentionedUsers('@अमित दास जी', users), ['hindi']);
});

test('names with punctuation, other capitals and wider spaces', () => {
  assert.deepEqual(mentionedUsers('Ask @K. Rao (Site) today', users), ['rao']);
  assert.deepEqual(mentionedUsers('Ask @amit  dash today', users), ['dash']);
});

test('no "@", an e-mail address or an unknown name mentions nobody', () => {
  assert.deepEqual(mentionedUsers('Amit Das has the file', users), []);
  assert.deepEqual(mentionedUsers('Mail accounts@amit.example', users), []);
  assert.deepEqual(mentionedUsers('@Nobody Here', users), []);
  assert.deepEqual(mentionedUsers('@Amit Das', []), []);
});

test('two people of one name: the one picked from the list', () => {
  const twins = [...users, { id: 'das2', name: 'Amit Das' }];
  assert.deepEqual(mentionedUsers('@Amit Das', twins, ['das2']), ['das2']);
  assert.deepEqual(mentionedUsers('@Amit Das', twins, ['das', 'das2']), ['das2'], 'the first pick was removed from the text');
  assert.deepEqual(mentionedUsers('@Amit Das and @Amit Das', twins, ['das', 'das2']), ['das', 'das2']);
  assert.deepEqual(mentionedUsers('@Amit Das', twins).sort(), ['das', 'das2'], 'typed by hand: both are told');
  assert.deepEqual(mentionedUsers('@Amit Dash', twins, ['das2']), ['dash'], 'a pick no longer in the text is not told');
});
