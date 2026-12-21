const assert = require("node:assert/strict");
const fs = require("node:fs");
const { recapChanges, handoffTrail } = new Function(
  fs.readFileSync("ui/recap.js", "utf8") + "\nreturn {recapChanges, handoffTrail};",
)();

const ms = (s) => 1700000000000 + s * 1000;
const time = (s) => new Date(ms(s)).toISOString();
const root = "/root", qa = "/root/test", sub = qa + "/suite", peer = "/root/code";
const nodes = [root, qa, sub, peer].map(path => ({path}));
const event = (s, kind, src, dst = "") => Object.freeze({
  time: time(s), kind, src, dst, text: "正文未同步",
});
const task = (key, events, extra) => ({ key, nodes, events, ...extra });
const change = (events, extra, until = 30) =>
  recapChanges([task("test", events, extra)], ms(0), ms(until))[0];
const kind = (...args) => change(...args).items[0].kind;

const dispatch = event(1, "派工", root, qa);
const crash = event(7, "失败", qa);
const progress = event(8, "进展", qa);
const reply = event(9, "回传", qa, root);
const complete = event(10, "完成", qa);
const abort = event(11, "中断", peer);
const done = event(12, "完成", root);
assert.equal(change([event(0, "失败", qa), event(31, "完成", qa)]), undefined);
assert.equal(change([event(2, "失败", "/missing")]), undefined);
assert.equal(kind([event(30, "启动", qa)]), "有变化");
assert.equal(kind([reply]), "回传");
assert.deepEqual(change([dispatch]).items.map(item => item.path), [root]);
assert.equal(kind([crash, reply, done]), "失败"); // No cross-branch recovery.
assert.equal(kind([crash, event(7, "完成", qa)]), "失败"); // Ambiguous timestamp.
assert.equal(kind([crash, progress, complete], {}, 9), "失败");
assert.equal(kind([crash, event(9, "完成", qa, root)]), "失败");
const recovered = change(Object.freeze([complete, crash, crash, progress, reply]));
assert.equal(recovered.items.length, 1);
assert.equal(recovered.latest, ms(10));
assert.equal(recovered.items[0].kind, "已恢复");
assert.strictEqual(recovered.items[0].priorFailure, crash);
assert.strictEqual(recovered.items[0].event, complete);
assert.equal(kind([crash, complete, event(14, "中断", qa)]), "中断");

const sorted = recapChanges([
  task("done", [done]), task("earlier", [crash]),
  task("mixed", [crash, abort, done]), task("recovered", [crash, complete]),
  task("abort", [abort]), task("reply", [reply]),
], ms(0), ms(30));
assert.deepEqual(sorted.map(x => x.key),
  ["mixed", "earlier", "abort", "recovered", "reply", "done"]);
assert.deepEqual(sorted[0].items.map(i => i.kind), ["失败", "中断", "完成"]);
assert.strictEqual(sorted[0].items[0].event, crash);
const running = { nodes: [{ path: qa, state: "运行中", last: time(8) }] };
assert.equal(kind([progress], running), "运行中");
assert.equal(kind([progress], running, 309), "有变化");
assert.equal(kind([progress], { ...running, stale: true }), "有变化");
const failure = { nodes: [{ path: qa, state: "失败", last: time(9) }] };
assert.equal(kind([reply], failure), "失败");
assert.equal(kind([reply], { ...failure, stale: true }), "回传");
assert.equal(kind([progress], failure, 8), "有变化");
const partial = change([crash, { ...progress, time: "" }], {stale: true});
assert.ok(partial.partial && partial.stale);
assert.equal(partial.items[0].kind, "失败");

const nested = event(3, "派工", qa, sub);
const direct = event(4, "消息", qa, sub);
const failureEvent = event(6, "失败", sub);
const log = Object.freeze([
  dispatch, event(2, "消息", qa, sub), nested, direct,
  event(5, "消息", peer, sub), event(5, "派工", sub, sub),
  { ...nested, cluster: "other" }, event(10, "派工", root, sub),
  failureEvent, event(7, "回传", sub, qa),
]);
const chain = handoffTrail(log, failureEvent);
assert.deepEqual(chain, [dispatch, nested, direct, failureEvent]);
assert.strictEqual(chain.at(-1), failureEvent);
assert.deepEqual(handoffTrail(log, { ...failureEvent }), []);
assert.deepEqual(handoffTrail([dispatch, reply, done], done), [dispatch, reply, done]);
assert.deepEqual(handoffTrail([event(2, "工具", root), crash], crash), [crash]);
assert.deepEqual(handoffTrail([direct, failureEvent], failureEvent), [direct, failureEvent]);
const deep = Array.from({ length: 16 }, (_, i) => event(i, "派工", "n" + i, "n" + (i+1)));
assert.deepEqual(handoffTrail(deep, deep.at(-1)), deep.slice(-8));
console.log("Recap time windows, recovery evidence, stale snapshots and handoff trails OK");

const cli = [event(1,"调用",root,qa),event(2,"调用",qa,sub),event(3,"调用失败",sub,qa)];
assert.deepEqual(handoffTrail(cli,cli[2]),cli);
assert.equal(recapChanges([task("tools",cli)],ms(0),ms(4))[0].items[0].kind,"失败");
