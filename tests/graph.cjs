const assert = require("node:assert/strict"),
  fs = require("node:fs");
const { projectGraph, arrivals, indexEvents, cliRole, countNodes, harnessName, runtimeMark } = new Function(
  fs.readFileSync("ui/graph.js", "utf8") +
    ";return {projectGraph,arrivals,indexEvents,cliRole,countNodes,harnessName,runtimeMark}",
)();
const nodes = [{ path: "/root" }];
for (let i = 0; i < 10; i++) {
  const path = "/root/branch" + i;
  nodes.push({ path });
  for (let j = 0; j < 9; j++) nodes.push({ path: path + "/worker" + j });
}
const a = nodes[2].path,
  b = nodes[12].path;
const msg = { time: "1", kind: "消息", src: a, dst: b };
const feed = [msg, { ...msg, src: b, dst: a }, msg, { ...msg, dst: "/root" }];
const graph = projectGraph(nodes, feed, true, new Set());
assert.equal(graph.visible.size, 101);
assert.equal(
  new Set([...graph.visible.values()].map((n) => [n.x, n.y].join())).size,
  101,
);
assert.equal(graph.edges.filter((e) => e.tree).length, 100);
assert.equal(
  graph.edges.find((e) => e.a.path === a && e.b.path === b).count,
  2,
);
assert.ok(graph.bypass);
const branch = nodes[1].path;
const folded = projectGraph(nodes, feed, true, new Set([branch]));
assert.equal(folded.visible.size, 92);
assert.equal(folded.visible.get(branch).hidden, 9);
assert.equal(folded.representative.get(a).path, branch);
assert.equal(projectGraph(nodes, [], false, new Set()).visible.size, 1);
assert.deepEqual(arrivals([msg], [feed[1], msg, msg]), [feed[1], msg]);
assert.deepEqual(arrivals(feed, feed), []);
console.log("101 nodes, reverse links, folding, history and late events OK");
const cells = projectGraph(
  nodes
    .slice(0, 1)
    .concat(nodes.filter((n) => n.path.split("/").length === 3).slice(0, 6)),
  [],
  true,
  new Set(),
);
assert.ok(cells.hive);
assert.equal(cells.visible.size, 7);
for (const n of cells.visible.values()) {
  if (n.depth) assert.ok(Math.abs(Math.hypot(n.x, n.y) - 188) < 0.01);
}
assert.equal(graph.hive, false);

const log = [
  ...feed,
  { time: "2", src: a, kind: "工具", text: "test" },
  { time: "3", src: a, kind: "完成", context: 40, limit: 100 },
];
const index = indexEvents(log, indexEvents(log.slice(0, 2)));
assert.deepEqual(index, indexEvents(log));
for (let end = 0; end <= log.length; end++) {
  const folded = new Set([branch]);
  assert.deepEqual(
    projectGraph(nodes, log, false, folded, index, end),
    projectGraph(nodes, log.slice(0, end), false, folded),
  );
}

// A shell request, a linked child's own completion and a shell return are
// three separate observations. Their ordering must hold at every seek point.
const caller = "/root", child = caller + "/cli", grandchild = child + "/cli";
const cliNodes = [
  {path:caller, state:"运行中"},
  {path:child, role:"cli-linked:claude", state:"已返回", start:"0"},
  {path:grandchild, role:"cli:antigravity", state:"失败", start:"3"},
  {path:child + "/review", role:"reviewer", state:"完成", start:"4"}
];
const trail = [
  {time:"1",src:caller,kind:"工具"},
  {time:"1",src:caller,dst:child,kind:"调用"},
  {time:"2",src:child,kind:"启动"},
  {time:"3",src:child,dst:grandchild,kind:"调用"},
  {time:"4",src:child,dst:child+"/review",kind:"派工"},
  {time:"5",src:grandchild,dst:child,kind:"调用失败"},
  {time:"6",src:child,kind:"完成"},
  {time:"7",src:child,dst:caller,kind:"返回"}
];
const interrupted = trail.map(e=>e.kind==="调用失败" ? {...e,kind:"调用中断"} : e);
assert.equal(projectGraph(cliNodes,interrupted,false,new Set()).visible.get(grandchild).status,"中断");
const timeline = indexEvents(trail,indexEvents(trail.slice(0,5)));
const replay = (end, folded = new Set()) => projectGraph(cliNodes,trail,false,folded,timeline,end);
assert.equal(cliRole("cli:dsh"),"dsh");
assert.equal(cliRole("cli:gemini"),"gemini");
assert.equal(cliRole("cli-linked:codex"),"codex");
assert.equal(cliRole("claude"),"");
assert.equal(cliRole("cli:unknown"),"");
assert.equal(countNodes(cliNodes),"2 个 Agent · 2 次 CLI 调用");
assert.equal(replay(1).visible.size,1);
assert.equal(replay(2).visible.get(caller).calls,1);
assert.equal(replay(2).visible.get(child).linked,false);
assert.equal(replay(2).visible.get(child).status,"已请求");
assert.equal(replay(3).visible.get(child).linked,true);
assert.equal(replay(4).visible.get(grandchild).status,"已请求");
assert.equal(replay(5).visible.get(child+"/review").runtime,"claude");
assert.equal(replay(6).visible.get(grandchild).status,"失败");
assert.equal(replay(6).visible.get(child).status,"已请求");
assert.equal(replay(7).visible.get(child).status,"已请求");
assert.equal(replay(8).visible.get(child).status,"已返回");
assert.equal(replay(8).visible.get(caller).status,"运行中");
assert.equal(replay(8,new Set([child])).visible.get(child).hidden,2);
const linked = projectGraph(cliNodes,trail,true,new Set());
assert.equal(linked.edges.find(e=>e.a.path===caller && e.b.path===child).e.kind,"调用");
assert.equal(linked.edges.find(e=>e.a.path===child && e.b.path===caller).e.kind,"返回");
assert.equal(linked.edges.find(e=>e.a.path===grandchild && e.b.path===child).e.kind,"调用失败");
console.log("Nested CLI requests, explicit session links, return direction and replay boundaries OK");
for (const key of ["codex","claude","dsh","antigravity","gemini","opencode","cursor","copilot",
    "kimi","qwen","pi","aider","cline","goose","amp","droid","hermes","openclaw","windsurf","custom"]) {
  assert.equal(cliRole("cli:" + key),key);
  assert.equal(cliRole("cli-linked:" + key),key);
  if (key !== "custom") assert.notEqual(harnessName(key),"Custom");
  assert.equal(!!runtimeMark(key),!["codex","claude"].includes(key));
}
assert.equal(harnessName("constructor"),"Custom");
assert.equal(cliRole("cli:constructor"),"");
assert.equal(harnessName("opencode"),"OpenCode");
assert.equal(harnessName("dsh"),"DSH");
