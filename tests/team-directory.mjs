// Run with node tests/team-directory.mjs. No browser or credentials required.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const source = await readFile(new URL('../ui/team/directory.js', import.meta.url));
const {
  addressedIntent,
  spokenRecipient,
  mentionRange,
  replaceMention,
  matchMembers,
  askBlocker,
  selectionStatus,
  missingTools,
} = await import('data:text/javascript;base64,' + source.toString('base64'));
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
assert(askBlocker({ remote: true, allowRun: false, execute: true }));
assert(askBlocker({ execute: false }));
assert.equal(askBlocker({ execute: true }), '');
assert.deepEqual(selectionStatus({ names: ['Ada', 'Eli'] }), { text: '已选择 Ada、Eli 共 2 人', warn: false });
assert.deepEqual(missingTools({ execute: true, available: ['claude'] }, roster), ['apple.agy']);
console.log('PASS recipients, roles, email, aliases, unknown names, permissions and unrestricted member selection');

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

const team = {
  roster: ['pm.claude', 'pm.agy', 'design.agy'],
  people: { 'pm.claude': 'Ada', 'pm.agy': 'Liz', 'design.agy': 'May' },
  titles: { pm: '产品经理', design: '设计师' },
};
const intent = (text) => addressedIntent(text, matchMembers(text, team), team.titles);
for (const text of [
  '@产品经理 给我看看原型',
  '@设计师 不要改用 Claude',
  '“@设计师 改用 Claude”要怎么操作？',
  '@设计师 改用 Claude 可以吗？',
  '@Ada 使用屏幕阅读器看看',
  '@设计师 @Ada 讨论界面',
])
  assert.equal(intent(text).kind, 'chat', text);
for (const text of ['给 @设计师 配置 Apple 设计师模板', '@设计师 改用 Claude 和 Antigravity 并行']) {
  const r = intent(text);
  assert.equal(r.kind, 'assign');
  assert.equal(r.step, 'design');
  assert(!r.text.includes('@'));
}
assert.equal(intent('配置 @产品经理').text, '配置当前节点');
assert.equal(intent('新建需求，支持 @设计师 的消息').kind, 'create');
assert.deepEqual(intent('把 ＠Ada 的职责设为 核对键盘'), { kind: 'duty', duty: '核对键盘' });
assert.deepEqual(intent('@Ada 职责：把关 iOS 交互'), { kind: 'duty', duty: '把关 iOS 交互' });
for (const text of [
  '给@设计师 和 @产品经理 配置 Claude',
  '@产品经理 职责：测试',
  '@Adam 问题',
  '@Ada 职责：',
]) {
  assert.equal(intent(text).kind, 'block', text);
}
for (const [line, to] of [
  ['请帮我问问设计师首页怎么改', '设计师'],
  ['跟产品经理聊聊进度', '产品经理'],
  ['Ada，给我建议', 'ada'],
  ['设计师配置 Claude', ''],
  ['新建需求，支持登录', ''],
  ['Adam，请检查', ''],
]) {
  assert.equal(spokenRecipient(line, team), to);
}
console.log(
  'PASS routing of explicit configuration, duties, chat, plain names, questions and unknown recipients',
);
