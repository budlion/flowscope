const assert = require("node:assert/strict");
const fs = require("node:fs");
const joinChanges = new Function(
  "on", "scope", "signal", fs.readFileSync("ui/graph.js","utf8") + "\n" + fs.readFileSync("ui/joins.js", "utf8") + "\nreturn joinChanges;",
)(() => {}, {}, new AbortController().signal);

const at = (s) => new Date(1700000000000 + s * 1000).toISOString();
const key = "sync.laptop.test";
const row = { id: key, title: "测试布局", origin: "server", start: at(1), last: at(2) };
const root = { path: "/root", start: at(1) };
const first = { path: "/root/first", role: "worker", start: at(2) };
const second = { path: "/root/second", role: "reviewer", start: at(3) };
const third = { path: "/root/second/third", role: "explorer", start: at(4) };
let previous;
function check(snapshot, paths = [], mode = key) {
  const { state, added } = joinChanges(previous, snapshot, mode);
  assert.deepEqual(added.map((e) => e.path), paths);
  previous = state;
}
function task(nodes, props = {}) {
  return { rows: [{ ...row, count: nodes.length, ...props }], nodes };
}
check(task([root, first])); // Existing agents are the baseline.
check(task([root, first], { title: "重新命名" }));
check(task([root, first, {path:"/root/cli",role:"cli:claude",start:at(3)}]));
check(task([root, first, second, third]), [second.path, third.path]);
check(task([root, first, second, third])); // Identical polling response.
check(task([root]));
check(task([root, third, first, second])); // No repeats when paths reappear.
check(task([root, { path: "/root/delayed", start: at(1) }])); // Backfilled history.
check(task([root], { stale: true }));
check(task([root, first])); // Reconnection.
check({ ...task([root]), sync: { state: "连接中断" } });
check(task([root, third]));
check(task([root], { count: 3 }));
check(task([root, first, second])); // Expanded partial snapshot.
check(task([root], { id: "another" }), [], "another");
check(task([root, first]));
check(task([]));
check(task([root, second])); // Empty graph or reindex.
check(task([root, first], { start: at(100) })); // Replaced task.

function group(letter, children) {
  const id = "sync." + letter + ".test";
  return {
    row: { ...row, id, count: children.length + 1 },
    ref: { key: letter, id },
    nodes: [root, ...children].map((node) => ({
      ...node, path: letter + node.path, cluster: letter,
    })),
  };
}
function overview(groups) {
  return {
    rows: groups.map((entry) => entry.row),
    clusters: groups.map((entry) => entry.ref),
    nodes: groups.flatMap((entry) => entry.nodes),
  };
}
check(overview([group("A", [first]), group("B", [])]), [], "@all:");
check(overview([group("B", [first]), group("A", [first, second])]),
  ["B/root/first", "A/root/second"], "@all:");
check(overview([group("C", [first, second]), group("B", [first])]), [], "@all:");
check(overview([group("A", [first, second, third])]), [], "@all:"); // Reentering cluster.
check(task([root, first, second]));
console.log("Live join baselines, bursts, reconnects, partial snapshots and overlapping clusters OK");
