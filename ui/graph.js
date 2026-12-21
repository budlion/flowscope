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
    if (!a.children.length) a.y = row++ * 240;
    else {
      a.children.forEach(visit);
      a.y = (a.children[0].y + a.children.at(-1).y) / 2;
    }
  }
  roots.forEach(visit);
  for (const a of visible.values()) {
    a.x = (a.depth - depth / 2) * 340;
    a.y -= (row - 1) * 120;
  }
  const hive =
    roots.length === 1 && visible.size <= 19 ? packHive(roots[0]) : null;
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
    hive: !!hive,
    w: hive?.w ?? depth * 340 + 344,
    h: hive?.h ?? row * 240 + (bypass ? 170 : 34),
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

// Axial hex coordinates. Keep ownership neighbours adjacent whenever possible.
function packHive(root) {
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [0, -1],
    [1, -1],
  ];
  const order = [
    [0],
    [0],
    [3, 0],
    [3, 5, 1],
    [4, 5, 2, 1],
    [3, 4, 5, 1, 2],
    [3, 4, 5, 0, 1, 2],
  ];
  const queue = [{ node: root, q: 0, r: 0 }],
    used = new Set(["0,0"]);
  for (const { node, q, r } of queue) {
    if (node.children.length > 6) return null;
    const choices = dirs
      .map(([dq, dr], i) => ({ i, q: q + dq, r: r + dr }))
      .filter((k) => !used.has([k.q, k.r].join()))
      .sort((a, b) =>
        node === root
          ? 0
          : Math.abs(a.r) - Math.abs(b.r) ||
            Math.abs(a.q + a.r / 2) - Math.abs(b.q + b.r / 2),
      );
    if (node.children.length > choices.length) return null;
    node.children.forEach((child, i) => {
      const pos = choices[node === root ? order[node.children.length][i] : i];
      used.add([pos.q, pos.r].join());
      queue.push({ ...pos, node: child });
    });
  }
  const xs = queue.map(({ q, r }) => (q + r / 2) * 258),
    ys = queue.map(({ r }) => r * 129 * Math.sqrt(3));
  const l = Math.min(...xs),
    r = Math.max(...xs),
    t = Math.min(...ys),
    b = Math.max(...ys);
  queue.forEach(({ node }, i) => {
    node.x = xs[i] - (l + r) / 2;
    node.y = ys[i] - (t + b) / 2;
  });
  return { w: r - l + 262, h: b - t + 254 };
}
