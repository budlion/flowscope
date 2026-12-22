// Shared names, compact text marks and CLI accent colours. Only these
// identifiers can claim a runtime; an unknown remote value gets no logo.
const harnessCatalog = new Map([
  ["codex", ["Codex", "", "#257f91"]],
  ["claude", ["Claude Code", "", "#b85f3b"]],
  ["dsh", ["DSH", "DS", "#2865c0"]],
  ["antigravity", ["Antigravity", "AG", "#5361b0"]],
  ["gemini", ["Gemini CLI", "G", "#8357b2"]],
  ["opencode", ["OpenCode", "OC", "#4d647d"]],
  ["cursor", ["Cursor", "CU", "#415469"]],
  ["copilot", ["Copilot CLI", "CP", "#6455b5"]],
  ["kimi", ["Kimi Code", "K", "#206997"]],
  ["qwen", ["Qwen Code", "Q", "#7451c2"]],
  ["pi", ["Pi", "Pi", "#8e513b"]],
  ["aider", ["Aider", "Ai", "#24725b"]],
  ["cline", ["Cline", "CL", "#38639d"]],
  ["goose", ["Goose", "Go", "#645169"]],
  ["amp", ["Amp", "A", "#b74e3b"]],
  ["droid", ["Droid", "Dr", "#99501b"]],
  ["hermes", ["Hermes", "H", "#8b5248"]],
  ["openclaw", ["OpenClaw", "Cl", "#bb414c"]],
  ["windsurf", ["Windsurf", "W", "#247271"]],
  ["custom", ["Custom", "›_", "#53617b"]],
]);
function harnessName(key) {
  return harnessCatalog.get(key)?.[0] || "Custom";
}
function runtimeMark(key) {
  return harnessCatalog.get(key)?.[1] ?? "›_";
}
function harnessTint(key) {
  return harnessCatalog.get(key)?.[2] || "#53617b";
}
// Tool invocations share the path hierarchy but are not additional agents.
function cliRole(role) {
  if (typeof role !== "string" || !role.startsWith("cli")) return "";
  const key = /^cli(?:-linked)?:([a-z]+)$/.exec(role)?.[1];
  return harnessCatalog.has(key) ? key : "";
}
function countNodes(nodes) {
  let calls = 0;
  for (const n of nodes) if (cliRole(n.role)) calls++;
  return (nodes.length - calls) + " 个 Agent" + (calls ? " · " + calls + " 次 CLI 调用" : "");
}
// Sorted event offsets let replay read any prefix without scanning its history.
function before(indices, end) {
  let lo = 0,
    hi = indices.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (indices[mid] < end) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function indexEvents(events, previous) {
  const paths = previous?.paths ?? new Map(),
    pairs = previous?.pairs ?? new Map();
  function group(path) {
    if (!paths.has(path))
      paths.set(path, { 全部: [], 通信: [], 工具: [], usage: [], local: [] });
    return paths.get(path);
  }
  group("");
  for (let i = previous?.events.length ?? 0; i < events.length; i++) {
    const e = events[i];
    const src = group(e.src);
    for (const g of [group(""), src]) {
      g.全部.push(i);
      if (e.kind === "工具") g.工具.push(i);
      if (e.dst) g.通信.push(i);
    }
    if (e.context != null) src.usage.push(i);
    if (["等待确认","已确认","完成","失败","中断"].includes(e.kind)) {
      src.pending = e.kind==="等待确认" ? (src.pending||0)+1 :
        e.kind==="已确认" ? Math.max(0,(src.pending||0)-1) : 0;
      (src.pendingCounts ||= []).push(src.pending);
      (src.confirmations ||= []).push(i);
    }
    // Separate shell returns from work inside an explicitly linked session.
    // A child's own completion does not establish that its caller got a result.
    if (e.dst && (e.kind === "返回" || e.kind === "调用失败" || e.kind === "调用中断"))
      (src.results ||= []).push(i);
    if (!e.dst) src.local.push(i);
    else {
      if (e.dst !== e.src) {
        const dst = group(e.dst);
        dst.全部.push(i);
        dst.通信.push(i);
        if (e.kind === "调用") dst.request ??= i;
        // Index only directional parent/child handoffs. Other messages or a
        // child's own "完成" do not establish a reply to the caller.
        if ((e.kind === "派工" || e.kind === "调用") &&
            e.src === e.dst.slice(0, e.dst.lastIndexOf("/")))
          (dst.assignments ||= []).push(i);
        if (["回传", "返回", "调用中断", "调用失败"].includes(e.kind) &&
            e.dst === e.src.slice(0, e.src.lastIndexOf("/")))
          (src.replies ||= []).push(i);
      }
      let targets = pairs.get(e.src);
      if (!targets) pairs.set(e.src, (targets = new Map()));
      if (!targets.has(e.dst)) targets.set(e.dst, []);
      targets.get(e.dst).push(i);
    }
  }
  return { events, paths, pairs };
}
function projectGraph(
  nodes,
  active,
  live,
  folded,
  index = indexEvents(active),
  end = active.length,
) {
  const all = new Map(
    nodes.map((n) => [n.path, { ...n, children: [], calls: 0 }]),
  );
  const last = (indices) => active[indices[before(indices, end) - 1]];
  for (const a of all.values()) {
    const g = index.paths.get(a.path);
    a.cli = cliRole(a.role);
    if (a.cli) {
      a.linked = a.role.startsWith("cli-linked:") && (live || g?.local[0] < end);
      const result = g?.results && last(g.results);
      a.status = result?.kind === "调用中断" ? "中断" : result?.kind === "调用失败" ? "失败" : result ? "已返回"
        : live && ["已返回", "失败", "中断"].includes(a.state) ? a.state : "已请求";
    }
    if (!g || g.全部[0] >= end) continue;
    a.usage = last(g.usage);
    a.lastKind = last(g.local)?.kind;
    a.awaitsConfirmation = !!g.confirmations && g.pendingCounts[before(g.confirmations,end)-1]>0;
    a.calls = before(g.工具, end);
    a.tool = active[g.工具[a.calls - 1]];
  }
  const roots = [],
    visible = new Map(),
    representative = new Map();
  for (const a of [...all.values()].sort(
    (a, b) => a.path.length - b.path.length,
  )) {
    const p = a.path.slice(0, a.path.lastIndexOf("/"));
    // Never surface a future call (or its descendants) while seeking, even
    // if a linked session contains an earlier timestamp from a resumed task.
    if (!live && ((a.cli && index.paths.get(a.path)?.request >= end) ||
        all.get(p)?.deferred)) {
      a.deferred = true;
      continue;
    }
    if (
      !live &&
      a.path !== "/root" &&
      !(index.paths.get(a.path)?.全部[0] < end) &&
      !(a.start < active[end - 1]?.time)
    )
      continue;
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
    a.runtime = a.cli || owner?.runtime;
    if (!a.cli) a.status = live
      ? a.state
      : ["完成", "失败", "中断"].includes(a.lastKind)
        ? a.lastKind
        : "运行中";
    if (a.status === "运行中" && a.awaitsConfirmation) a.status = "等待确认";
    if (owner) {
      owner.children.push(a);
      a.parentPath = p;
    } else roots.push(a);
  }
  let row = 0,
    depth = 0;
  function visit(a) {
    depth = Math.max(depth, a.depth);
    if (!a.children.length) a.y = row++ * 192;
    else {
      a.children.forEach(visit);
      a.y = (a.children[0].y + a.children.at(-1).y) / 2;
    }
  }
  roots.forEach(visit);
  for (const a of visible.values()) {
    a.x = (a.depth - depth / 2) * 266;
    a.y -= (row - 1) * 96;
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
  for (const [src, targets] of index.pairs) {
    const a = representative.get(src);
    if (!a) continue;
    for (const [dst, indices] of targets) {
      const b = representative.get(dst);
      if (!b || a === b) continue;
      const count = before(indices, end);
      if (!count) continue;
      const edge = pair(a, b),
        i = indices[count - 1];
      edge.count += count;
      if (edge.latest === undefined || i > edge.latest) {
        edge.latest = i;
        edge.e = active[i];
      }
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
    w: hive?.w ?? depth * 266 + 270,
    h: hive?.h ?? row * 192 + (bypass ? 170 : 34),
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
  const radius2 = ({ q, r }) => q * q + q * r + r * r;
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
          : radius2(a) - radius2(b) ||
            Math.abs(a.r) - Math.abs(b.r) ||
            Math.abs(a.q + a.r / 2) - Math.abs(b.q + b.r / 2),
      );
    if (node.children.length > choices.length) return null;
    node.children.forEach((child, i) => {
      const pos = choices[node === root ? order[node.children.length][i] : i];
      used.add([pos.q, pos.r].join());
      queue.push({ ...pos, node: child });
    });
  }
  const pitch = 188;
  const xs = queue.map(({ q, r }) => (q + r / 2) * pitch),
    ys = queue.map(({ r }) => r * (pitch / 2) * Math.sqrt(3));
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
