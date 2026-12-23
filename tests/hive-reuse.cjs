const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");

const graphSource = fs.readFileSync(
  path.join(__dirname, "..", "ui", "graph.js"),
  "utf8",
);

function loadGraph() {
  let packCalls = 0;
  const api = new Function(
    "onPack",
    graphSource +
      "\nconst _origPackHive = packHive;\n" +
      "packHive = function(...args) { onPack(); return _origPackHive.apply(this, args); };\n" +
      "return { projectGraph, indexEvents, hiveLayoutCache };",
  )(() => {
    packCalls++;
  });
  return {
    ...api,
    get packCalls() {
      return packCalls;
    },
    resetPackCalls() {
      packCalls = 0;
    },
  };
}

// Fresh evaluation has an empty geometry cache and serves as the cold baseline.
function coldProject(nodes, active, live, folded, index, end) {
  const fresh = loadGraph();
  const view = fresh.projectGraph(nodes, active, live, folded, index, end);
  assert.equal(fresh.packCalls, view.hive ? 1 : 0);
  return view;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Build a synthetic 121-node honeycomb (1 root, 12 branches, 9 workers each)
// including linked and unlinked CLI calls, followed by a dense activity phase.
const nodes = [{ path: "/root", state: "运行中", runtime: "codex", tools: 12 }];
const branches = [];
const workers = [];
for (let b = 0; b < 12; b++) {
  const branchPath = "/root/branch" + b;
  const branchNode =
    b === 10
      ? { path: branchPath, role: "cli-linked:claude", state: "已返回", trace: "explicit" }
      : b === 11
        ? { path: branchPath, role: "cli:gemini", state: "失败", trace: "no-id" }
        : { path: branchPath, state: "运行中", tools: 20 + b };
  nodes.push(branchNode);
  branches.push(branchPath);
  for (let w = 0; w < 9; w++) {
    const workerPath = branchPath + "/worker" + w;
    const workerNode =
      w === 8 && b < 10
        ? { path: workerPath, role: "cli:antigravity", state: "已返回", trace: "output" }
        : { path: workerPath, state: "运行中", tools: w + 1 };
    nodes.push(workerNode);
    workers.push({ path: workerPath, parent: branchPath, b, w, cli: w === 8 && b < 10 });
  }
}
assert.equal(nodes.length, 121);

const events = [];
let tick = 1;
const nextTime = () => String(tick++).padStart(4, "0");

// Phase 1: spawn all branches, then all workers. Keep branch0/worker8 last so
// we can test a hidden child spawning under a folded branch without changing
// the visible topology.
for (let b = 0; b < branches.length; b++) {
  const bp = branches[b];
  const isCli = b >= 10;
  events.push({
    time: nextTime(),
    src: "/root",
    dst: bp,
    kind: isCli ? "调用" : "派工",
    text: "派工分支 " + b,
  });
  if (b === 10) {
    events.push({ time: nextTime(), src: bp, kind: "启动", text: "linked start" });
  }
}
const lastSpawnWorker = workers.find((w) => w.b === 0 && w.w === 8);
for (const w of workers) {
  if (w === lastSpawnWorker) continue;
  events.push({
    time: nextTime(),
    src: w.parent,
    dst: w.path,
    kind: w.cli ? "调用" : "派工",
    text: "任务 " + w.b + "-" + w.w,
  });
}
events.push({
  time: nextTime(),
  src: lastSpawnWorker.parent,
  dst: lastSpawnWorker.path,
  kind: lastSpawnWorker.cli ? "调用" : "派工",
  text: "任务 0-8",
});
const spawnEnd = events.length;

// Phase 2: steady-topology activity events (progress, tools, cross-branch
// messages, confirmations, completions, CLI returns, usage updates).
const randBuild = mulberry32(0x12345678);
for (let step = 0; step < 260; step++) {
  const w = workers[Math.floor(randBuild() * workers.length)];
  const peer = workers[Math.floor(randBuild() * workers.length)];
  const roll = step % 9;
  if (roll === 0) {
    events.push({ time: nextTime(), src: w.path, kind: "进展", text: "步骤进展 " + step });
  } else if (roll === 1) {
    events.push({ time: nextTime(), src: w.path, kind: "工具", text: "Edit · file" + step });
  } else if (roll === 2 && peer.path !== w.path) {
    events.push({
      time: nextTime(),
      src: w.path,
      dst: peer.path,
      kind: "消息",
      text: "跨分支同步 " + step,
    });
  } else if (roll === 3 && !w.cli) {
    events.push({ time: nextTime(), src: w.path, kind: "等待确认", text: "等待审批 " + step });
  } else if (roll === 4 && !w.cli) {
    events.push({ time: nextTime(), src: w.path, kind: "已确认", text: "已放行 " + step });
  } else if (roll === 5) {
    events.push({
      time: nextTime(),
      src: w.path,
      dst: w.parent,
      kind: w.cli ? "返回" : "回传",
      text: "回报结果 " + step,
    });
  } else if (roll === 6 && !w.cli) {
    events.push({
      time: nextTime(),
      src: w.path,
      kind: step % 18 === 6 ? "完成" : "进展",
      text: "更新状态 " + step,
      context: 1000 + step * 7,
      limit: 100000,
    });
  } else if (roll === 7) {
    events.push({
      time: nextTime(),
      src: branches[10],
      dst: "/root",
      kind: "返回",
      text: "linked return " + step,
    });
  } else {
    events.push({
      time: nextTime(),
      src: branches[11],
      dst: "/root",
      kind: "调用失败",
      text: "cli err " + step,
    });
  }
}

const warm = loadGraph();
const index = warm.indexEvents(events);
const rand = mulberry32(0x51a7f00d);

// 1. Random forward/backward seeks across the steady 121-node plateau must
// match cold projections exactly and invoke packHive only once.
{
  warm.resetPackCalls();
  const plateauLength = events.length - spawnEnd + 1;
  for (let i = 0; i < 60; i++) {
    const end = spawnEnd + Math.floor(rand() * plateauLength);
    const actual = warm.projectGraph(nodes, events, false, new Set(), index, end);
    const expected = coldProject(nodes, events, false, new Set(), index, end);
    assert.equal(actual.visible.size, 121);
    assert.deepEqual(actual, expected);
  }
  assert.equal(warm.packCalls, 1, "60 random steady-topology seeks must reuse one packHive call");

  // Live projection over the same 121 visible nodes also reuses geometry while
  // computing live-only fields (state, bounded tools, trace) freshly.
  const liveActual = warm.projectGraph(nodes, events, true, new Set(), index, events.length);
  const liveExpected = coldProject(nodes, events, true, new Set(), index, events.length);
  assert.deepEqual(liveActual, liveExpected);
  assert.equal(warm.packCalls, 1, "live projection with identical topology must reuse geometry");

  // Confirm mutable state/edges genuinely varied across the reused frames.
  const early = warm.projectGraph(nodes, events, false, new Set(), index, spawnEnd);
  const late = warm.projectGraph(nodes, events, false, new Set(), index, events.length);
  assert.equal(warm.packCalls, 1);
  assert.notEqual(early.edges.length, late.edges.length);
  assert.notEqual(
    early.visible.get(branches[10]).status,
    late.visible.get(branches[10]).status,
  );
}

// 2. Random seeks across the entire timeline (including spawns) combined with
// random fold sets must preserve exact semantic parity vs cold projections.
{
  const foldSets = [
    new Set(),
    new Set([branches[0]]),
    new Set([branches[0], branches[3], branches[7]]),
    new Set([branches[10]]),
    new Set(["/root"]),
    new Set([workers[0].path]),
  ];
  for (let i = 0; i < 80; i++) {
    const end = Math.floor(rand() * (events.length + 1));
    const folded = foldSets[Math.floor(rand() * foldSets.length)];
    const actual = warm.projectGraph(nodes, events, false, folded, index, end);
    const expected = coldProject(nodes, events, false, folded, index, end);
    assert.deepEqual(actual, expected);
    if (i % 10 === 0) {
      // Also verify against a cold projection built strictly from prefix events.
      const prefixCold = coldProject(nodes, events.slice(0, end), false, folded);
      assert.deepEqual(actual, prefixCold);
    }
  }
}

// 3. Folds: leaf fold reuses geometry; branch fold invalidates; switching to a
// different branch of equal size invalidates; hidden child spawn under folded
// branch reuses geometry while updating hidden/concealed counts.
{
  const inst = loadGraph();
  const idx = inst.indexEvents(events);
  const full = inst.projectGraph(nodes, events, false, new Set(), idx, events.length);
  assert.equal(inst.packCalls, 1);
  assert.deepEqual(full, coldProject(nodes, events, false, new Set(), idx, events.length));

  // Folding a leaf does not alter visible topology.
  const leafFold = inst.projectGraph(nodes, events, false, new Set([workers[0].path]), idx, events.length);
  assert.equal(inst.packCalls, 1);
  assert.deepEqual(leafFold, coldProject(nodes, events, false, new Set([workers[0].path]), idx, events.length));

  // Folding branch0 hides 9 workers (121 -> 112 visible).
  const fold0 = new Set([branches[0]]);
  const beforeHiddenSpawn = inst.projectGraph(nodes, events, false, fold0, idx, spawnEnd - 1);
  assert.equal(inst.packCalls, 2);
  assert.equal(beforeHiddenSpawn.visible.size, 112);
  assert.equal(beforeHiddenSpawn.visible.get(branches[0]).hidden, 8);
  assert.deepEqual(beforeHiddenSpawn, coldProject(nodes, events, false, fold0, idx, spawnEnd - 1));

  // Spawning branch0/worker8 while branch0 is folded keeps visible topology
  // identical (still 112 nodes), so geometry is reused while hidden rises to 9.
  const afterHiddenSpawn = inst.projectGraph(nodes, events, false, fold0, idx, spawnEnd);
  assert.equal(inst.packCalls, 2);
  assert.equal(afterHiddenSpawn.visible.get(branches[0]).hidden, 9);
  assert.equal(afterHiddenSpawn.visible.get(branches[0]).concealed.length, 9);
  assert.deepEqual(afterHiddenSpawn, coldProject(nodes, events, false, fold0, idx, spawnEnd));

  // Seeking across Phase 2 while branch0 stays folded continues reusing.
  for (const end of [spawnEnd + 50, spawnEnd + 150, events.length, spawnEnd + 10]) {
    const view = inst.projectGraph(nodes, events, false, fold0, idx, end);
    assert.deepEqual(view, coldProject(nodes, events, false, fold0, idx, end));
  }
  assert.equal(inst.packCalls, 2);

  // Folding branch1 instead of branch0 has the exact same visible size (112)
  // but different visible paths -> must recompute packHive.
  const fold1 = new Set([branches[1]]);
  const folded1 = inst.projectGraph(nodes, events, false, fold1, idx, events.length);
  assert.equal(inst.packCalls, 3);
  assert.equal(folded1.visible.size, 112);
  assert.deepEqual(folded1, coldProject(nodes, events, false, fold1, idx, events.length));
}

// 4. Graph changes: node addition, removal, sibling reordering, parent path
// changes, root cluster change, and duplicate-path rank changes must all
// invalidate and match cold projections.
{
  const inst = loadGraph();
  const base = inst.projectGraph(nodes, events, true, new Set());
  assert.equal(inst.packCalls, 1);
  assert.deepEqual(base, coldProject(nodes, events, true, new Set()));

  // 4a. Add a node.
  const added = [...nodes, { path: branches[0] + "/worker9", state: "运行中" }];
  const addedView = inst.projectGraph(added, events, true, new Set());
  assert.equal(inst.packCalls, 2);
  assert.deepEqual(addedView, coldProject(added, events, true, new Set()));

  // 4b. Remove a node.
  const removed = nodes.slice(0, -1);
  const removedView = inst.projectGraph(removed, events, true, new Set());
  assert.equal(inst.packCalls, 3);
  assert.deepEqual(removedView, coldProject(removed, events, true, new Set()));

  // 4c. Reorder siblings in nodes (same paths, same parent paths, same size).
  const reordered = nodes.slice();
  const i0 = reordered.findIndex((n) => n.path === branches[0]);
  const i1 = reordered.findIndex((n) => n.path === branches[1]);
  [reordered[i0], reordered[i1]] = [reordered[i1], reordered[i0]];
  const reorderedView = inst.projectGraph(reordered, events, true, new Set());
  assert.equal(inst.packCalls, 4);
  assert.deepEqual(reorderedView, coldProject(reordered, events, true, new Set()));
  assert.notDeepEqual(
    [base.visible.get(branches[0]).hiveQ, base.visible.get(branches[0]).hiveR],
    [reorderedView.visible.get(branches[0]).hiveQ, reorderedView.visible.get(branches[0]).hiveR],
  );

  // 4d. Parent path change: child starts as a detached root before its parent
  // spawns, then attaches to its parent once the parent appears.
  const attachNodes = [
    { path: "/root" },
    { path: "/root/mid" },
    { path: "/root/mid/child" },
  ];
  const attachEvents = [
    { time: "1", src: "/root/mid/child", kind: "进展", text: "early" },
    { time: "2", src: "/root", dst: "/root/mid", kind: "派工" },
  ];
  const attachIdx = inst.indexEvents(attachEvents);
  const detached = inst.projectGraph(attachNodes, attachEvents, false, new Set(), attachIdx, 1);
  assert.equal(detached.visible.get("/root/mid/child").parentPath, undefined);
  assert.deepEqual(detached, coldProject(attachNodes, attachEvents, false, new Set(), attachIdx, 1));
  const attached = inst.projectGraph(attachNodes, attachEvents, false, new Set(), attachIdx, 2);
  assert.equal(attached.visible.get("/root/mid/child").parentPath, "/root/mid");
  assert.deepEqual(attached, coldProject(attachNodes, attachEvents, false, new Set(), attachIdx, 2));

  // A future CLI call is different from a detached ordinary agent. Even a
  // previously warmed, fully visible branch must disappear before its call.
  const cli = attachNodes.map(n => n.path === "/root/mid" ? {...n, role:"cli:codex"} : n);
  const calls = [attachEvents[0], {...attachEvents[1], kind:"调用"}];
  const callIndex = inst.indexEvents(calls);
  for (const end of [2, 1, 2, 1]) {
    const replay = inst.projectGraph(cli, calls, false, new Set(), callIndex, end);
    assert.equal(replay.visible.has("/root/mid/child"), end === 2);
    assert.equal(replay.visible.has("/root/mid"), end === 2);
  }

  // Same visible size, different parent paths via swapping /root/x vs /root/a.
  const pA = [{ path: "/root" }, { path: "/root/x" }, { path: "/root/a/b" }];
  const pB = [{ path: "/root" }, { path: "/root/a" }, { path: "/root/a/b" }];
  const callsBeforeParent = inst.packCalls;
  const vA = inst.projectGraph(pA, [], true, new Set());
  const vB = inst.projectGraph(pB, [], true, new Set());
  assert.equal(inst.packCalls, callsBeforeParent + 2);
  assert.equal(vA.visible.get("/root/a/b").parentPath, undefined);
  assert.equal(vB.visible.get("/root/a/b").parentPath, "/root/a");
  assert.deepEqual(vA, coldProject(pA, [], true, new Set()));
  assert.deepEqual(vB, coldProject(pB, [], true, new Set()));

  // 4e. Cluster property changing which detached root sits at (0, 0).
  const cA = [{ path: "/alpha" }, { path: "/c/root", cluster: "/c" }];
  const cB = [{ path: "/alpha" }, { path: "/c/root" }];
  const callsBeforeCluster = inst.packCalls;
  const vcA = inst.projectGraph(cA, [], true, new Set());
  const vcB = inst.projectGraph(cB, [], true, new Set());
  assert.equal(inst.packCalls, callsBeforeCluster + 2);
  assert.equal(vcA.visible.get("/c/root").hiveQ, 0);
  assert.equal(vcB.visible.get("/alpha").hiveQ, 0);
  assert.deepEqual(vcA, coldProject(cA, [], true, new Set()));
  assert.deepEqual(vcB, coldProject(cB, [], true, new Set()));

  // 4f. Duplicate path entries changing rank order.
  const dA = [{ path: "/root" }, { path: "/root/a" }, { path: "/root/b" }];
  const dB = [{ path: "/root" }, { path: "/root/a" }, { path: "/root/b" }, { path: "/root/a" }];
  const callsBeforeDup = inst.packCalls;
  const vdA = inst.projectGraph(dA, [], true, new Set());
  const vdB = inst.projectGraph(dB, [], true, new Set());
  assert.equal(inst.packCalls, callsBeforeDup + 2);
  assert.notEqual(vdA.visible.get("/root/a").hiveQ, vdB.visible.get("/root/a").hiveQ);
  assert.deepEqual(vdA, coldProject(dA, [], true, new Set()));
  assert.deepEqual(vdB, coldProject(dB, [], true, new Set()));
}

// 5. Mutation isolation and bounded cache size: mutating returned views or
// mutable node attributes never corrupts cached geometry, and cache stays bounded.
{
  const inst = loadGraph();
  const mutableNodes = nodes.map((n) => ({ ...n }));
  const first = inst.projectGraph(mutableNodes, events, true, new Set());
  assert.equal(inst.packCalls, 1);

  // Mutate returned view geometry and state aggressively.
  const rootNode = first.visible.get("/root");
  rootNode.x = 999999;
  rootNode.y = -999999;
  rootNode.hiveQ = 777;
  rootNode.hiveR = -777;
  rootNode.dense = !rootNode.dense;
  rootNode.status = "CORRUPTED";
  first.w = -1;
  first.h = -1;

  // Mutate live-only fields on input nodes without changing topology.
  mutableNodes[0].state = "完成";
  mutableNodes[1].tools = 999;
  const second = inst.projectGraph(mutableNodes, events, true, new Set());
  assert.equal(inst.packCalls, 1, "metadata-only input change must reuse geometry");
  assert.equal(second.visible.get("/root").status, "完成");
  assert.equal(second.visible.get(branches[0]).calls, 999);
  assert.deepEqual(second, coldProject(mutableNodes, events, true, new Set()));

  // Push many distinct topologies and assert the cache remains strictly bounded.
  for (let extra = 1; extra <= 12; extra++) {
    const grown = nodes.concat(
      Array.from({ length: extra }, (_, k) => ({ path: branches[0] + "/extra" + k })),
    );
    const view = inst.projectGraph(grown, events, true, new Set());
    assert.deepEqual(view, coldProject(grown, events, true, new Set()));
  }
  assert.ok(inst.hiveLayoutCache.length <= 4, "geometry cache must stay bounded");
  const callsBeforeEvicted = inst.packCalls;
  const reloaded = inst.projectGraph(mutableNodes, events, true, new Set());
  assert.equal(inst.packCalls, callsBeforeEvicted + 1, "evicted topology must recompute");
  assert.deepEqual(reloaded, coldProject(mutableNodes, events, true, new Set()));
}

// Four concurrent tasks share a timeline. Scaling and translating one overview
// cell must never leak into another projection or change a later replay.
{
  const inst = loadGraph();
  const groups = ["A", "B", "C", "D"].map(cluster =>
    Array.from({length:128}, (_, i) => ({
      path:cluster + "/root" + (i ? "/worker" + i : ""),
      cluster, start:"00", state:"运行中",
    })));
  const log = groups.map(([root, child]) => ({
    src:root.path, dst:child.path, time:"01", kind:"派工", text:"测试",
  })).concat(groups.map(([root, child]) => ({
    src:child.path, dst:root.path, time:"02", kind:"回传", text:"完成",
  })));
  const index = inst.indexEvents(log);
  for (const end of [4, 8, 5, 7, 4]) {
    for (const batch of groups) {
      const view = inst.projectGraph(batch, log, false, new Set(), index, end);
      assert.equal(view.visible.size, 128);
      assert.deepEqual(view, coldProject(batch, log, false, new Set(), index, end));
      for (const cell of view.visible.values()) {
        cell.x = cell.x * 0.6 + 270;
        cell.y = cell.y * 0.6 + 120;
      }
    }
  }
  assert.equal(inst.packCalls, 4, "reuse each of the four overview layouts");
}
console.log("Hive geometry reuse, random seeks, folds, topology changes and bounded cache OK");
