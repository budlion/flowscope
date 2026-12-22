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
// A tool result or a redaction marker must never replace the last readable
// progress update. Only index content owned by the individual node.
function workText(event) {
  if (!event || typeof event.text !== "string") return "";
  const text = event.text.trim();
  if (text === event.kind || text === "委派子任务" || text === "正文未同步" ||
      text === "日志无正文" || text.startsWith("正文已加密") || text.endsWith(" · 已省略原文")) return "";
  return text.replace(/^摘要 · /, "").replace(/\s+/g," ");
}
// Only the five conversational event types can carry dialogue. Status-only
// replies, shell output and privacy markers must never become speech bubbles.
function conversationText(e) {
  if (!["任务", "派工", "进展", "消息", "回传"].includes(e.kind)) return "";
  const line = workText(e);
  if (!line || line === "回复已生成" || /^子任务(完成|失败|中断)$/.test(line)) return "";
  return line;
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
    if ((e.kind === "消息" || e.kind === "回传") && conversationText(e)) {
      (src.messages ||= []).push(i);
      if (e.dst && e.dst !== e.src) (group(e.dst).messages ||= []).push(i);
    }
    if (["等待确认","已确认","完成","失败","中断"].includes(e.kind)) {
      src.pending = e.kind==="等待确认" ? (src.pending||0)+1 :
        e.kind==="已确认" ? Math.max(0,(src.pending||0)-1) : 0;
      (src.pendingCounts ||= []).push(src.pending);
      (src.confirmations ||= []).push(i);
    }
    // Separate shell returns from work inside an explicitly linked session.
    // A child's own completion does not establish that its caller got a result.
    if (e.dst && e.dst === e.src.slice(0,e.src.lastIndexOf("/")) &&
        (e.kind === "返回" || e.kind === "调用失败" || e.kind === "调用中断"))
      (src.results ||= []).push(i);
    if (!e.dst) {
      src.local.push(i);
      if (e.kind === "任务") (src.tasks ||= []).push(i);
      if ((e.kind === "进展" || e.kind === "任务") && workText(e))
        (src.progress ||= []).push(i);
    }
    else {
      if (e.dst !== e.src) {
        const dst = group(e.dst);
        dst.全部.push(i);
        dst.通信.push(i);
        if (e.kind === "调用" && e.src === e.dst.slice(0,e.dst.lastIndexOf("/"))) dst.request ??= i;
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

// The dialog and canvas read the same prefix, including folded calls. Only
// live snapshots have collector diagnostics. Replay never borrows a later result.
function callObservation(node, index, end, live) {
  const lane = index.paths.get(node.path), results = lane?.results || [];
  const request = lane?.request < end ? index.events[lane.request] : null;
  const result = index.events[results[before(results, end) - 1]];
  const linked = node.role.startsWith("cli-linked:") && (live || lane?.local[0] < end);
  const status = result?.kind === "调用中断" ? "中断" : result?.kind === "调用失败" ? "失败" :
    result ? "已返回" : live && ["已返回", "失败", "中断"].includes(node.state) ? node.state : "已请求";
  return {request, result, linked, status, reason:live ? node.trace : ""};
}
const callReasons = new Map([
  ["no-id","未见明确的子会话 ID。可用带标识的日志或追踪包装器。"],
  ["directory","缺少同一绝对工作目录的证据。请检查启动目录。"],
  ["interval","缺少可靠时间戳，或子会话不在调用时段内。"],
  ["waiting","尚未收到调用结果，暂不能确定会话时段。"],
  ["ambiguous","有多个候选会话或调用方，无法唯一关联。"],
  ["missing","同目录未找到匹配会话。请检查子会话日志或导入文件。"],
  ["filtered","子会话来源未开启。请检查采集来源和上报范围。"],
  ["unsupported","此来源需要追踪包装器或 Hook 才能查看下游。"],
  ["limit","已到展开边界。可在原始任务中继续查看。"],
  ["span","追踪记录提供了明确的父子关系。"],
  ["conflict","调用或会话标识有冲突，无法唯一关联。"],
  ["explicit","启动参数中的会话 ID、目录和时段匹配。"],
  ["output","结构化输出中的会话 ID、目录和时段匹配。"],
]);
function callDescription(obs, live) {
  const returned = obs.status !== "已请求";
  const label = obs.linked ? "已关联子会话" : obs.reason === "span" ? "已记录父子调用" :
    obs.result && !obs.request ? "仅见返回" : returned ? "仅返回结果" : "已见调用";
  const detail = callReasons.get(obs.reason) || (obs.linked ? "已见子会话活动。" :
    live ? "快照未提供关联依据。" : "当前回放位置未见子会话活动。");
  const gap = !obs.request && obs.result ? "当前节选缺少请求事件。" :
    !returned && obs.reason !== "waiting" ? "尚未见返回。" : "";
  return {label, detail:detail + gap};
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
    nodes.map((n) => [n.path, { ...n, children: [],
      calls: live && Number.isSafeInteger(n.tools) ? n.tools : 0 }]),
  );
  const last = (indices) => active[indices[before(indices, end) - 1]];
  for (const a of all.values()) {
    const g = index.paths.get(a.path);
    a.cli = cliRole(a.role);
    if (a.cli) {
      const obs = callObservation(a,index,end,live);
      a.linked = obs.linked;
      a.status = obs.status;
    }
    if (!g || g.全部[0] >= end) continue;
    a.usage = last(g.usage);
    a.lastKind = last(g.local)?.kind;
    a.awaitsConfirmation = !!g.confirmations && g.pendingCounts[before(g.confirmations,end)-1]>0;
    const visibleCalls = before(g.工具, end);
    // The live total may include tools outside the bounded event window.
    // Replay can only count events observed up to its own cursor.
    a.calls = Math.max(a.calls, visibleCalls);
    a.tool = active[g.工具[visibleCalls - 1]];
    // A CLI task is dialogue, not a second handoff for history or spotlight.
    const request = (a.cli && g.tasks && last(g.tasks)) || (g.assignments && last(g.assignments));
    const progress = g.progress && last(g.progress);
    a.assignment = request && ["派工","任务"].includes(request.kind) ? workText(request) : "";
    a.progress = workText(progress);
    // A summary consisting of a verb alone is less useful than the assignment.
    const actionOnly = progress?.text?.startsWith("摘要 · ") && /^(修复|排查|优化|开发|更新|核验|构建|部署)$/.test(a.progress);
    a.work = (actionOnly && a.assignment) || a.progress || a.assignment;
    a.metadataOnly = request?.text === "正文未同步" || last(g.local)?.text === "正文未同步";
    a.omitted = !a.work && ["派工 · 已省略原文","任务 · 已省略原文"].includes(request?.text);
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
    if (!live && ((a.cli && (index.paths.get(a.path)?.request ??
        index.paths.get(a.path)?.全部[0] ?? Infinity) >= end) ||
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
