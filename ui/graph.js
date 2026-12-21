// Paths define ownership. Message cycles never influence the tree.
function projectGraph(nodes, active, live, folded) {
  const all = new Map(
    nodes.map((n) => [n.path, { ...n, children: [], calls: 0 }]),
  );
  const seen = new Set(["/root"]);
  for (const e of active) {
    seen.add(e.src);
    if (e.dst) seen.add(e.dst);
    const a = all.get(e.src);
    if (!a) continue;
    if (e.context != null) a.usage = e;
    if (!e.dst) a.lastKind = e.kind;
    if (e.kind === "工具") {
      a.calls++;
      a.tool = e;
    }
  }
  const roots = [],
    visible = new Map(),
    representative = new Map();
  for (const a of [...all.values()].sort(
    (a, b) => a.path.length - b.path.length,
  )) {
    if (!live && !seen.has(a.path) && !(a.start < active.at(-1)?.time))
      continue;
    const p = a.path.slice(0, a.path.lastIndexOf("/"));
    const owner = representative.get(p);
    if (owner && (owner.path !== p || folded.has(p))) {
      owner.hidden++;
      representative.set(a.path, owner);
      continue;
    }
    representative.set(a.path, a);
    visible.set(a.path, a);
    a.hidden = 0;
    a.depth = owner ? owner.depth + 1 : 0;
    a.status = live
      ? a.state
      : ["完成", "失败", "中断"].includes(a.lastKind)
        ? a.lastKind
        : "运行中";
    if (owner) {
      owner.children.push(a);
      a.parentPath = p;
    } else roots.push(a);
  }
  let row = 0,
    depth = 0;
  function visit(a) {
    depth = Math.max(depth, a.depth);
    if (!a.children.length) a.y = row++ * 142;
    else {
      a.children.forEach(visit);
      a.y = (a.children[0].y + a.children.at(-1).y) / 2;
    }
  }
  roots.forEach(visit);
  for (const a of visible.values()) {
    a.x = (a.depth - depth / 2) * 340;
    a.y -= (row - 1) * 71;
  }
  const pairs = new Map();
  function pair(a, b) {
    const key = JSON.stringify([a.path, b.path]);
    if (!pairs.has(key)) pairs.set(key, { a, b, count: 0 });
    return pairs.get(key);
  }
  for (const a of visible.values())
    if (a.parentPath) pair(visible.get(a.parentPath), a).tree = true;
  for (const e of active) {
    const a = representative.get(e.src),
      b = representative.get(e.dst);
    if (a && b && a !== b) {
      const edge = pair(a, b);
      edge.e = e;
      edge.count++;
    }
  }
  const bypass = [...pairs.values()].some(
    ({ a, b }) => Math.abs(a.depth - b.depth) > 1,
  );
  return {
    bypass,
    visible,
    representative,
    edges: [...pairs.values()],
    w: depth * 340 + 344,
    h: row * 142 + (bypass ? 170 : 34),
  };
}
// Diff as a multiset so late arrivals and repeated identical records work.
function arrivals(old, next) {
  const counts = new Map();
  const key = (e) => JSON.stringify([e.time, e.src, e.dst, e.kind, e.text]);
  for (const e of old) {
    const k = key(e);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return next.filter((e) => {
    const k = key(e),
      n = counts.get(k);
    if (!n) return true;
    counts.set(k, n - 1);
    return false;
  });
}
