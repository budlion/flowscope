// node --test team-ask-data.mjs — loads the browser module through a data: URI (no package "type" needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(p, import.meta.url), 'utf8');
const code = await read('../ui/team/ask-data.js');
const { answerQuestion } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
);

const task = {
  title: '登录页',
  id: 'T-1',
  rev: 3,
  items: ['a', 'b'],
  done: { qa: { text: '已测' } },
  problems: [],
  templates: { qa: { instructions: '核对验收项' } },
  agents: {},
};
const data = {
  writable: true,
  project: '示例项目',
  people: { 'dev.codex': '小李', 'qa.claude': '小王' },
  duties: { 'dev.codex': '实现页面' },
  templates: { qa: { instructions: '核对验收项' } },
  tasks: [task, { title: '导出', id: 'T-2' }],
  defaults: {},
};
const ctx = (over = {}) => ({
  data,
  task,
  role: '',
  member: '',
  titles: { dev: '开发', qa: '测试', review: '评审' },
  peopleFor: (t, r) => Object.keys(data.people).filter((k) => k.startsWith(`${r}.`)),
  state: (t, r) => (r === 'dev' ? '进行中' : '等待'),
  explain: (t) => `${t.id} 排队中`,
  stepNow: () => 'dev',
  ...over,
});
const plain = (r) =>
  ['title', 'body', 'source'].every((k) => typeof r[k] === 'string') && typeof r.can === 'boolean';

test('queue lists every task with explain()', () => {
  const r = answerQuestion('查看项目队列', ctx());
  assert.ok(plain(r) && r.can);
  assert.equal(r.title, '示例项目');
  assert.deepEqual(r.rows, [
    ['登录页', 'T-1 排队中'],
    ['导出', 'T-2 排队中'],
  ]);
  assert.equal(answerQuestion('查看项目队列', ctx({ data: { ...data, tasks: [] } })).can, false);
});

test('duty: empty scope uses current step, real names, separate state', () => {
  const r = answerQuestion('查看当前分工', ctx());
  assert.deepEqual([r.title, r.body, r.state, r.can], ['小李', '实现页面', '进行中', true]);
  assert.ok(plain(r));
});

test('status: role scope falls back to template instructions; role named in the question wins', () => {
  const r = answerQuestion('当前状态', ctx({ role: 'qa' }));
  assert.deepEqual([r.title, r.state, r.can], ['小王', '等待', true]);
  assert.match(r.body, /核对验收项/);
  assert.equal(answerQuestion('测试谁负责', ctx()).title, '小王');
});

test('duty: nothing known gives a fact-only fallback and can=false', () => {
  const r = answerQuestion('查看当前分工', ctx({ role: 'review', state: () => '' }));
  assert.equal(r.title, '评审');
  assert.equal(r.can, false);
  assert.ok(!('state' in r) && plain(r));
});

test('gaps: QA and review evidence only, no per-item status', () => {
  const r = answerQuestion('列出验收缺口', ctx());
  assert.deepEqual(r.rows, [
    ['测试', '已有证据'],
    ['评审', '缺少证据'],
  ]);

  assert.match(r.body, /2 项/);
  assert.ok(r.can && plain(r) && !r.body.includes('已测'));
  assert.equal(answerQuestion('列出验收缺口', ctx({ task: undefined })).can, false);
});

test('rejects operations, raw logs and unknown questions', () => {
  for (const q of ['发布', '请批准并交接', '把状态改成完成', '查看队列并发布', 'approve release']) {
    const r = answerQuestion(q, ctx());
    assert.deepEqual([r.can, r.title, r.rows], [false, '不能执行操作', undefined], q);
  }
  assert.equal(answerQuestion('查看原始日志', ctx()).title, '不提供原始记录');
  for (const q of ['今天天气如何', '', null]) assert.equal(answerQuestion(q, ctx()).can, false);
  assert.equal(answerQuestion('查看项目队列').can, false); // missing ctx must not throw
});

test('one member keeps their own status and only the local owner sees their custom duty', () => {
  const state = ctx({
    role: 'dev',
    member: 'dev.codex',
    peopleFor: () => ['dev.codex', 'dev.claude'],
    memberStatus: (t, k) => (k === 'dev.codex' ? '待命' : '执行中'),
    task: { ...task, templates: { dev: { instructions: '开发模板' } } },
  });
  const answer = answerQuestion('查看当前分工', state);
  assert.deepEqual([answer.title, answer.state, answer.body], ['小李', '待命', '实现页面']);
  for (const limits of [{ remote: true }, { writable: false }]) {
    assert.equal(answerQuestion('当前状态', { ...state, data: { ...data, ...limits } }).body, '开发模板');
  }
});

test('release node questions do not authorize release', () => {
  const state = ctx({
    task: { ...task, templates: { release: { instructions: '确认交付' } } },
    titles: { release: '发布' },
  });
  assert.equal(answerQuestion('发布节点谁负责', state).body, '确认交付');
  assert.equal(answerQuestion('帮我发布', state).can, false);
});
