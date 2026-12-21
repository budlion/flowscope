const assert = require("node:assert/strict"),
  fs = require("node:fs");
const { projectGraph, arrivals, indexEvents } = new Function(
  fs.readFileSync("ui/graph.js", "utf8") +
    ";return {projectGraph,arrivals,indexEvents}",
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
  if (n.depth) assert.ok(Math.abs(Math.hypot(n.x, n.y) - 228) < 0.01);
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
