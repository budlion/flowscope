// Run with node tests/team-directory.mjs. No browser or credentials required.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const source = await readFile(new URL('../ui/team/directory.js', import.meta.url));
const { mentionRange, replaceMention, matchMembers, askBlocker, selectionStatus, missingTools } =
  await import('data:text/javascript;base64,' + source.toString('base64'));
const roster = ['apple.claude', 'apple.agy', 'ui.claude'];
const names = {
  roster,
  people: Object.fromEntries(roster.map((r, i) => [r, ['Ada', 'Eli', 'Lee'][i]])),
  titles: { apple: 'Apple 设计师', ui: 'iOS / UI' },
};
for (const [msg, ids] of [
  ['＠Apple　设计师，请看看', [0, 1]],
  ['@iOS ／ UI 还有 @Ada', [0, 2]],
  ['@Ada @ada @Apple 设计师', [0, 1]],
  ['mail+test@ada.example, @Lee请确认', [2]],
  ['email@ada.com', []],
]) {
  const found = matchMembers(msg, names);
  assert.deepEqual(
    found.members,
    ids.map((i) => roster[i]),
  );
  assert.deepEqual(found.unknown, []);
}
assert.deepEqual(matchMembers('@Adam', names).unknown, ['@Adam']);
assert(askBlocker({ remote: true, allowRun: false, execute: true, remaining: 5 }));
assert(askBlocker({ execute: true, remaining: 2, freeCalls: 0 }));
assert(selectionStatus({ names: ['Ada', 'Eli'], remaining: 1 }).warn);
assert.deepEqual(missingTools({ execute: true, available: ['claude'] }, roster), ['apple.agy']);
console.log('PASS recipients, roles, email, aliases, unknown names, permissions and budget');

assert.deepEqual(mentionRange('你好＠设'), { start: 2, end: 4, query: '设' });
assert.equal(mentionRange('a@site.org'), null);
assert.equal(mentionRange('@Apple '), null);
assert.equal(mentionRange('＠Apple 设计师').query, 'Apple 设计师');
assert.equal(
  replaceMention('请@设，检查', mentionRange('请@设，检查', 3), '设计师').text,
  '请 @设计师 ，检查',
);
assert.deepEqual(
  matchMembers('@界面开发节点 确认', { ...names, aliases: { ui: ['界面开发节点'] } }).members,
  ['ui.claude'],
);
console.log('PASS inline Chinese mentions, caret, space, node alias and punctuation');
