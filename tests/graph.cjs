const assert = require("node:assert/strict"),
  fs = require("node:fs");
const { projectGraph, arrivals, indexEvents, cliRole, countNodes, harnessName, runtimeMark, conversationText } = new Function(
  fs.readFileSync("ui/graph.js", "utf8") +
    ";return {projectGraph,arrivals,indexEvents,cliRole,countNodes,harnessName,runtimeMark,conversationText}",
)();
const nodes = [{ path: "/root" }];
{
  const parent = "/root", child = "/root/worker", peer = "/root/peer";
  const event = (src, dst, kind) => ({src, dst, kind});
  const steps = [
    event(parent,child,"派工"), event(child,"","完成"), event(child,peer,"回传"),
    event(child,parent,"回传"), event(child,parent,"消息"), event(parent,child,"派工"),
    event(child,"","等待确认"), event(child,parent,"调用失败"), event(child,parent,"调用中断"),
    event(child,"","已确认"), event(child,parent,"返回"),
  ];
  const index = indexEvents(steps);
  const paths = [parent,child,peer].map(path=>({path}));
  const snap = (end, fold=false) => projectGraph(paths, steps, false,
    fold ? new Set([parent]) : new Set(), index, end).visible;
  const actual = steps.map((_,i)=>snap(i+1).get(child).replyIndex);
  assert.deepEqual(actual,[-1,-1,-1,3,3,-1,-1,-1,-1,-1,10],
    "only upward replies in the current assignment and replay prefix");
  const hidden = end => snap(end,true).get(parent).concealed.find(a=>a.path===child);
  assert.equal(hidden(7).status,"等待确认");
  assert.equal(hidden(10).status,"运行中");
  assert.equal(hidden(11).replyIndex,10);
  const tools = projectGraph([
    {path:parent,runtime:"codex"},
    {path:child,role:"cli-linked:claude"},
    {path:child+"/review"},
    {path:child+"/image",role:"cli:antigravity"},
    {path:child+"/opaque",runtime:"unknown"},
  ], [], true, new Set()).visible;
  assert.equal(tools.get(child+"/review").runtime,"claude");
  assert.equal(tools.get(child+"/image").runtime,"antigravity");
  assert.equal(tools.get(child+"/opaque").runtime,"unknown");
}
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
{
  for (const [kind,text] of [
    ["工具","Read · secret.txt"],["返回","command output"],["完成","finished"],
    ["任务","正文未同步"],["进展","回复已生成"],["派工","委派子任务"],["回传","子任务完成"],
    ["消息","正文已加密 · 仅显示通信记录"],["消息","日志无正文"],["消息","消息 · 已省略原文"]
  ]) assert.equal(conversationText({kind,text}),"");
  assert.equal(conversationText({kind:"进展",text:"摘要 · 核验 · 键盘导航"}),"核验 · 键盘导航");
  const chat = [{...msg,text:"检查搜索框"}, {...msg,kind:"工具",text:"Test",dst:""},
    {...msg,kind:"回传",text:"子任务完成"}, {...msg,kind:"回传",text:"键盘导航正常"}];
  const index = indexEvents(chat,indexEvents(chat.slice(0,2)));
  for (const key of [a,b]) assert.deepEqual(index.paths.get(key).messages,[0,3]);
}
{
  const stream = [
    {time:"1",kind:"派工",src:"/root",dst:branch,text:"摘要 · 核验 · 访问控制"},
    {time:"2",kind:"进展",src:"/root",text:"主控的说明"},
    {time:"3",kind:"进展",src:branch,text:"新增登录测试"},
    {time:"4",kind:"进展",src:branch,text:"进展 · 已省略原文"},
    {time:"5",kind:"工具",src:branch,text:"Bash"},
    {time:"6",kind:"回传",src:branch,dst:"/root",text:"子任务完成"},
  ];
  const index = indexEvents(stream,indexEvents(stream.slice(0,2)));
  const at = end => projectGraph(nodes.slice(0,2),stream,false,new Set(),index,end).visible.get(branch);
  assert.equal(at(2).assignment, "核验 · 访问控制");
  assert.equal(at(2).progress, "");
  assert.equal(at(3).progress, "新增登录测试");
  assert.equal(at(6).progress, "新增登录测试");
  const hidden = stream.map(e=>({...e,text:"正文未同步"}));
  const agent = projectGraph(nodes.slice(0,2),hidden,true,new Set()).visible.get(branch);
  assert.equal(agent.assignment, "");
  assert.equal(agent.progress, "");
  assert.equal(agent.calls, 1);
  const bounded = [nodes[0],{...nodes[1],tools:42}];
  const trimmed = [stream[0], {...stream[2],text:"摘要 · 更新"},stream[4]];
  const live = projectGraph(bounded,trimmed,true,new Set()).visible.get(branch);
  assert.equal(live.calls,42);
  assert.equal(live.tool.text,"Bash");
  assert.equal(live.work,"核验 · 访问控制");
  assert.equal(projectGraph(bounded,trimmed,false,new Set()).visible.get(branch).calls,1);
  const omitted = [{...stream[0],text:"派工 · 已省略原文"}];
  assert.equal(projectGraph(bounded,omitted,true,new Set()).visible.get(branch).omitted,true);
}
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
assert.equal(graph.hive, true);

function checkHive(view, size, dense = true) {
  assert.equal(view.hive, true);
  assert.equal(view.visible.size, size);
  const agents = [...view.visible.values()];
  const used = new Set();
  for (const n of agents) {
    assert.equal(n.dense, dense);
    assert.ok(Number.isInteger(n.hiveQ) && Number.isInteger(n.hiveR));
    const key = [n.hiveQ, n.hiveR].join();
    assert.ok(!used.has(key), "occupied cell " + key);
    used.add(key);
    const first = agents[0], dq = n.hiveQ - first.hiveQ, dr = n.hiveR - first.hiveR;
    assert.equal(n.x - first.x, 188 * (dq + dr / 2));
    assert.ok(Math.abs(n.y - first.y - 94 * Math.sqrt(3) * dr) < 1e-8);
  }
  for (const axis of ["x", "y"]) {
    const values = agents.map((n) => n[axis]);
    const min = Math.min(...values), max = Math.max(...values);
    assert.ok(Math.abs(min + max) < 1e-8, "overview needs centered bounds");
    const span = axis === "x" ? view.w - 262 : view.h - 254;
    assert.ok(Math.abs(max - min - span) < 1e-8);
  }
  assert.ok(Math.max(view.w / view.h, view.h / view.w) < 1.7);
  assert.ok(view.w * view.h < 3 * size * 188 ** 2, "avoid sparse grids");
}
const positions = (view) => new Map([...view.visible].map(
  ([path, n]) => [path, [n.hiveQ, n.hiveR]],
));
const ring = (q, r) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
{
  // A late child with a short name must not rearrange earlier siblings.
  const fan = [nodes[0], ...Array.from({length: 100}, (_, i) => ({
    path: "/root/" + (i === 6 ? "x" : "worker" + i),
  }))];
  const events = fan.slice(1).map(({path}, i) => ({
    src: "/root", dst: path, kind: "派工", time: String(i),
  }));
  const timeline = indexEvents(events);
  const replay = (end, folded = new Set()) => projectGraph(fan, events, false, folded, timeline, end);
  let earlier = new Map();
  for (const width of [4, 6, 7, 12, 18, 19, 30, 100]) {
    const view = projectGraph(fan.slice(0, width + 1), [], true, new Set());
    checkHive(view, width + 1, width > 6);
    const here = positions(view);
    assert.deepEqual(positions(replay(width)), here);
    if (width > 6) for (const [path, pos] of earlier) assert.deepEqual(here.get(path), pos);
    earlier = here;
    let radius = 0;
    for (let i = 0; i <= width; i++) {
      if (i > 3 * radius * (radius + 1)) radius++;
      assert.equal(ring(...here.get(fan[i].path)), radius);
    }
    const root = view.visible.get("/root");
    assert.ok(Math.hypot(root.x, root.y) <= 94);
  }
  const collapsed = replay(100, new Set(["/root"]));
  assert.equal(collapsed.visible.size, 1);
  assert.equal(collapsed.visible.get("/root").hidden, 100);
  assert.deepEqual(positions(replay(100)), earlier);
  assert.deepEqual(positions(replay(7)), positions(projectGraph(fan.slice(0, 8), [], true, new Set())));

  // A wide nested branch can outgrow the original disk. Preserve occupied
  // cells while expanding, even when new slots closer to this parent open.
  const mixed = fan.slice(0, 13);
  const parent = mixed.at(-1).path;
  earlier = new Map();
  for (const width of [4, 7, 12, 30, 100]) {
    const batch = mixed.concat(Array.from({length: width}, (_, i) => ({path: parent + "/n" + i})));
    const view = projectGraph(batch, [], true, new Set());
    checkHive(view, batch.length);
    const here = positions(view);
    for (const [path, pos] of earlier) assert.deepEqual(here.get(path), pos);
    earlier = here;
  }
}
{
  checkHive(graph, 101);
  checkHive(folded, 92);
  const distances = graph.edges.filter((e) => e.tree)
    .map(({a, b}) => Math.hypot(b.x - a.x, b.y - a.y));
  assert.ok(distances.reduce((a, b) => a + b, 0) / distances.length < 3 * 188);
  const chain = Array.from({length: 100}, (_, i) => ({path: "/root" + "/n".repeat(i)}));
  const deep = projectGraph(chain, [], true, new Set());
  checkHive(deep, chain.length);
  for (const {a, b} of deep.edges) assert.equal(ring(b.hiveQ - a.hiveQ, b.hiveR - a.hiveR), 1);
  const disjoint = [...nodes, {path: "/other"}, {path: "/other/child"}];
  const forest = projectGraph(disjoint, [], true, new Set());
  checkHive(forest, disjoint.length);
  assert.equal(forest.edges.length, disjoint.length - 2);
  assert.equal(forest.visible.get("/other").parentPath, undefined);
}
{
  // Exercise the collector's full linked-session limit. Report timing without
  // requiring a particular machine speed in CI.
  const large = Array.from({length: 1024}, (_, i) => ({
    path: i ? "/root/b" + ((i - 1) % 33) + (i > 33 ? "/n" + i : "") : "/root",
  }));
  const start = performance.now();
  const view = projectGraph(large, [], true, new Set());
  const elapsed = performance.now() - start;
  checkHive(view, large.length);
  assert.equal(view.edges.length, large.length - 1);
  console.log("1,024-node mixed hive projected in " + elapsed.toFixed(1) + " ms");
}
console.log("Fixed-pitch concentric hives, append stability, replay, folds, deep and disjoint trees OK");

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

// A shortened server window may contain only a reply. The inspector must
// describe the gap without inventing the missing request or exposing a future ID.
const {callObservation,callDescription} = new Function(
  fs.readFileSync("ui/graph.js","utf8")+";return {callObservation,callDescription}")();
const childLink = {...cliNodes[1],trace:"output"};
const pending = callObservation(childLink,timeline,2,false);
assert.deepEqual(pending,{request:trail[1],result:undefined,
  status:"已请求",reason:"",linked:false});
assert.equal(callDescription(pending,false).label,"已见调用");
assert.doesNotMatch(callDescription(pending,false).detail,/结构化|ID/);
const unreturned = callObservation(childLink,timeline,7,false);
assert.equal(callDescription(unreturned,false).label,"已关联子会话");
assert.match(callDescription(unreturned,false).detail,/尚未见返回/);
const received = callObservation(childLink,timeline,8,true);
assert.equal(received.status,"已返回");
assert.match(callDescription(received,true).detail,/结构化输出/);
const truncated = [trail[0],trail[7]], truncatedIndex = indexEvents(truncated);
const missing = {...childLink,role:"cli:claude",trace:"no-id"};
assert.equal(projectGraph([cliNodes[0],missing],truncated,false,new Set(),truncatedIndex,1).visible.size,1);
const only = callDescription(callObservation(missing,truncatedIndex,2,true),true);
assert.equal(only.label,"仅见返回");
assert.match(only.detail,/缺少请求/);
assert.match(only.detail,/子会话 ID/);
assert.equal(callDescription({...received,reason:"no-id",linked:false},true).label,"仅返回结果");
assert.doesNotMatch(callDescription({...received,reason:"PRIVATE"},true).detail,/PRIVATE/);
console.log("Invocation diagnostics, partial windows and replay metadata OK");
