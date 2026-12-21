const assert = require("node:assert/strict");
const { deliveryRows, deliveryUpdate } = new Function(
  require("node:fs").readFileSync("ui/delivery.js", "utf8") +
    ";return { deliveryRows, deliveryUpdate }",
)();

const root = "/root", qa = "/root/private", sub = qa + "/helper";
const nodes = [root, qa, sub].map(path => ({ path, start: "2026-01-01T10:00:00Z" }));
const event = (sec, kind, src, dst) => ({
  time: "2026-01-01T10:00:" + sec + "Z", kind, src, dst, text:"sensitive",
});
const send = event(10, "派工", root, qa);
const returned = event(13, "回传", qa, root);
const nested = event(18, "回传", sub, qa);
const task = {
  key: "private-task", nodes, events: [
    send, returned, event(15, "派工", qa, sub), nested,
    event(19, "回传", root, qa), event(20, "回传", sub, root),
    event(21, "消息", qa, root), event(22, "完成", qa, ""),
  ],
};
const [branch, child] = deliveryRows(task);
assert.equal(branch.assign, send);
assert.equal(branch.reply, returned);
assert.equal(child.reply, nested);
assert.equal(branch.seen, false);
const saved = deliveryUpdate(undefined, branch, "测试", true);
assert.doesNotMatch(JSON.stringify(saved), /sensitive|private|root|2026/);
assert.equal(deliveryRows(task, saved)[0].seen, true);
assert.equal(deliveryRows({ ...task, key:"other-task" }, saved)[0].seen, false);
const overview = {
  ...task, prefix:"g0",
  nodes:nodes.map(n => ({...n, path:"g0" + n.path})),
  events:task.events.map(e => ({...e, src:"g0" + e.src, dst:e.dst && "g0" + e.dst})),
};
assert.equal(deliveryRows(overview, saved)[0].seen, true);
const changed = events => deliveryRows({ ...task, events }, saved)[0];
assert.equal(changed([returned, event(12, "回传", qa, root)]).seen, true);
assert.equal(changed([returned, event(14, "回传", qa, root)]).seen, false);
assert.equal(changed([returned, {...returned}]).seen, false);
assert.equal(changed([returned, event(17, "派工", root, qa)]).laterAssignment, true);
assert.equal(changed([send]).reply, null);
assert.equal(changed([send]).label, "测试");
assert.equal(changed([send]).seen, false);
assert.equal(changed([]).assign, null);
assert.equal(changed([event(20, "工具", qa, root)]).reply, null);
assert.deepEqual(deliveryUpdate(saved, branch, "关联环节", false), {});
assert.deepEqual(deliveryRows({ ...task, nodes: [nodes[0]] }), []);
console.log("Delivery direction, nested branches, view isolation and fresh returns OK");

const invoked=event(10,"调用",root,qa), failed=event(12,"调用失败",qa,root);
const calls=deliveryRows({...task,events:[invoked,failed]},{}).find(r=>r.node.path===qa);
assert.equal(calls.assign,invoked);
assert.equal(calls.reply,failed);
