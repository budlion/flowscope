// A single coordinate system and playback clock. Paths are scoped to a task on the collector.
let groups = new Map(),
  currentGroup = "",
  lastNotice = null;
const overview = () => id.startsWith("@all:");
// Two fixed layouts. Never scale the canvas or its text to fit the window.
const overviewRadius = 50;
const swatches = ["#126f5e", "#69569f", "#216489", "#95512f"];
const prettyPath = (p) =>
  overview()
    ? (groups.get(p.split("/")[0])?.letter || "") +
      " · " +
      (aliases.get(p) || p.slice(p.indexOf("/")))
    : aliases.get(p) || p;
function switchMode(was) {
  const enabled = overview();
  window.webkit?.messageHandlers?.flowMode?.postMessage(
    enabled ? "overview" : "task",
  );
  if (enabled !== was) {
    if (enabled) {
      board.previousDock = $("dock").hidden;
      $("dock").hidden = true;
      panel = "全部";
    } else {
      $("dock").hidden = board.previousDock ?? small();
      panel = "通信";
    }
  }
  groups.clear();
  currentGroup = "";
  lastNotice = null;
  $("clusterTabs").replaceChildren();
  $("now").hidden = true;
  $("clusterTabs").hidden = !enabled;
  board.classList.toggle("overview", enabled);
  for (const key of ["swarm", "single"]) {
    const chosen = enabled === (key === "swarm");
    $(key).classList.toggle("on", chosen);
    $(key).setAttribute("aria-pressed", String(chosen));
  }
}
function acceptGroups(d) {
  const remaining = new Map((d.clusters || []).map((item) => [item.key, item]));
  const keys = [...groups.keys()].filter((k) => remaining.has(k));
  for (const key of remaining.keys()) if (!keys.includes(key)) keys.push(key);
  const changed = keys.join(",") !== [...groups.keys()].join(",");
  const next = new Map();
  keys.forEach((key, i) => {
    const item = remaining.get(key);
    const row = d.rows.find((r) => r.id === item.id);
    if (!row) return;
    next.set(key, {
      ...item,
      row,
      letter: String.fromCharCode(65 + i),
      color: swatches[i % 4],
    });
  });
  groups = next;
  if (!groups.has(currentGroup)) currentGroup = keys[0] || "";
  if (changed) {
    const paths = new Set(d.nodes.map((n) => n.path));
    for (const path of folded) if (!paths.has(path)) folded.delete(path);
    if (!paths.has(anchorPath)) {
      anchorPath = "";
      dx = dy = 0;
      glideState = null;
    }
    if (!paths.has(focusId)) {
      focusId = "";
      selected = null;
    }
    $("clusterTabs").replaceChildren(
      ...[...groups.values()].map((g) => {
        const b = document.createElement("button");
        b.textContent = g.letter;
        b.style.setProperty("--accent", g.color);
        b.onclick = () => selectGroup(g.key);
        return b;
      }),
    );
  }
}
function swarmGraph() {
  const out = {
    visible: new Map(),
    representative: new Map(),
    edges: [],
    hive: false,
    w: 0,
  };

  const boxes = [];
  for (const g of groups.values()) {
    const batch = nodes.filter((n) => n.cluster === g.key);
    const graph = projectGraph(
      batch,
      events,
      cursor === null,
      folded,
      historyIndex,
      endIndex,
    );
    const cells = [...graph.visible.values()];
    g.latest = null;
    g.visible = !!cells.length;
    if (!cells.length) continue;
    // Pack at a 113px pitch, leaving room for directed links.
    for (const a of cells) {
      a.x *= 0.6;
      a.y *= 0.6;
    }
    const bounds = (axis) => {
      const values = cells.map((n) => n[axis]);
      return Math.max(...values) - Math.min(...values);
    };
    const w = Math.max(258, bounds("x") + 94),
      h = bounds("y") + 105;
    boxes.push({ g, graph, cells, w, h });
  }
  const bandHeight = (idx) =>
    Math.max(0, ...boxes.slice(idx, idx + 2).map((b) => b.h));
  const fullHeight = bandHeight(0) + 89 + bandHeight(2);
  const shift =
    boxes.length > 2 && fullHeight < height - (macHost ? 195 : 235)
      ? -(89 + bandHeight(2)) / 2
      : 0;
  let top = 0;
  for (let i = 0; i < boxes.length; i += 2) {
    const band = boxes.slice(i, i + 2);
    const h = Math.max(...band.map((b) => b.h));
    const gap = 44;
    let x =
      -(band.reduce((sum, b) => sum + b.w, 0) + (band.length - 1) * gap) / 2;
    out.w = Math.max(out.w, -2 * x);
    const y = i === 0 ? shift : top + h / 2;
    top = y + h / 2 + 89;
    for (const { g, graph, cells, w } of band) {
      g.x = x + w / 2;
      g.y = y;
      g.head = y - h / 2 - 36;
      g.root = cells.find((n) => n.path === g.key + "/root") || cells[0];
      g.countLabel = countNodes(cells);
      for (const a of cells) {
        a.x += g.x;
        a.y += g.y;
        a.packed = graph.hive;
        a.bandY = y;
        a.bandH = graph.h * 0.6;
        out.visible.set(a.path, a);
      }
      for (const [k, v] of graph.representative) out.representative.set(k, v);
      out.edges.push(...graph.edges);
      x += w + gap;
    }
  }
  for (let i = endIndex - 1; i >= 0; i--) {
    const g = groups.get(events[i].cluster);
    if (g && !g.latest) g.latest = events[i];
  }
  return out;
}
function homeView() {
  spotlight.follow(false);
  currentGroup = overview() ? [...groups.keys()][0] || "" : "";
  glide(() => centerOn(overview() ? "" : "/root"));
  if (overview()) updateGroups();
}
function selectGroup(key) {
  spotlight.follow(false);
  const g = groups.get(key);
  if (!g?.visible) return;
  currentGroup = key;
  selected = null;
  focusId = "";
  glide(() => {
    centerOn(g.root.path);
    panTo(g.root.x - g.x, g.root.y - g.y - (macHost ? 22 : 0));
  });
  updateGroups();
  feed();
}
function invocationLabel(e) {
  switch (e?.kind) {
    case "调用": return "发起 CLI 调用";
    case "返回": return "CLI 已返回";
    case "调用中断": return "CLI 调用中断";
    case "调用失败": return "CLI 调用失败";
    default: return "";
  }
}
function callerLabel(path, row) {
  const caller = agents.get(path);
  if (!caller || caller.cli) return name(path);
  const tool = source(caller?.runtime ? caller : row);
  return path.endsWith("/root") ? tool : tool + " · " + name(path);
}
function activity(e) {
  if (e.dst && invocationLabel(e)) {
    const row = groups.get(e.cluster)?.row || rows.find(r => r.id === id);
    return callerLabel(e.src, row) + " → " + callerLabel(e.dst, row);
  }
  if (hiddenTool(e)) return name(e.src) + " · 调用工具";
  return name(e.src) + (e.dst ? " → " + name(e.dst) : " · " + e.kind);
}
function updateGroups(simulated) {
  [...$("clusterTabs").children].forEach((b, i) => {
    const g = [...groups.values()][i];
    if (!g) return;
    b.classList.toggle("chosen", g.key === currentGroup);
    b.title = "定位 " + g.row.title;
    b.disabled = !g.visible;
  });
  const e = simulated || events[endIndex - 1],
    g = groups.get(e?.cluster),
    line = $("now");
  const badge =
    cursor !== null ? "历史回放" : window.demo ? "模拟动态" : "最新动态";
  line.hidden = !e || !g;
  if (line.hidden) return;
  line.querySelector(".air").textContent = badge;
  if (e === lastNotice) return;
  lastNotice = e;
  line.style.setProperty("--accent", g.color);
  line.querySelector("time").textContent = clock(e.time);
  line.querySelector("b").textContent = g.letter + " · " + activity(e);
  line.querySelector(".cut").textContent = invocationLabel(e) || (hiddenTool(e) ? "已隐藏详情" : e.text || e.kind);
  if (!scrubbing) {
    reveal(line.querySelector("b"), 4);
    reveal(line.querySelector(".cut"), 4);
  }
  line.onclick = () => {
    currentGroup = g.key;
    locate(e.src);
  };
}
function paintGroups() {
  const c = ctx;
  for (const g of groups.values()) {
    if (!g.visible) continue;
    const x = g.x,
      y = g.head;
    if (
      ox + x < -210 ||
      ox + x > width + 210 ||
      oy + y < -80 - canvasTop ||
      oy + y > height + 70
    )
      continue;
    c.save();
    c.translate(x, y);
    if (spotlight.active && g.key !== agents.get(spotlight.target)?.cluster)
      c.globalAlpha *= 0.35;
    c.textAlign = "center";
    const accent = rack
      ? g.color
      : ["#89deca", "#c6b4f9", "#8dcbf2", "#ffb890"][
          g.letter.charCodeAt(0) - 65
        ];
    c.font = "600 14px -apple-system, BlinkMacSystemFont, sans-serif";
    const text = shortLabel(c, g.row.title, 190);
    const half = c.measureText(text).width / 2;
    const cx = -half - 20;
    hex(cx, -9, 12);
    c.fillStyle = g.color;
    c.fill();
    c.fillStyle = rack ? "#213f39" : "#e4f3ff";
    c.fillText(text, 1, -4);
    const app = appImages[g.row.runtime];
    if (app?.naturalWidth) c.drawImage(app, half + 8, -19, 20, 20);
    const mark = runtimeMark(g.row.runtime || "codex");
    if (mark) {
      c.beginPath();
      c.roundRect(half + 8, -19, 20, 20, 6);
      c.fillStyle = harnessTint(g.row.runtime);
      c.fill();
      c.fillStyle = "#fff";
      c.font = "700 10px -apple-system, sans-serif";
      c.fillText(mark, half + 18, -5.5);
    }
    c.fillStyle = "#fff";
    c.font = "bold 12px Georgia";
    c.fillText(g.letter, cx, -5);
    if (g.latest) {
      c.fillStyle = accent;
      c.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      const msg =
        !hiddenTool(g.latest) && g.latest.text &&
        g.latest.text !== "正文未同步" &&
        g.latest.kind !== g.latest.text
          ? " · " + g.latest.text
          : "";
      const line = g.countLabel + (g.partial ? "（节选） · " : " · ") + activity(g.latest) +
        (invocationLabel(g.latest) ? "" : msg);
      const label = shortLabel(c, line, 250);
      changingText("group:" + g.key, label, (s, off) =>
        c.fillText(s, 0, 15 + off),
      );
    }
    c.restore();
    hits.push({ x, y, w: 254, h: 46, group: g.key });
  }
}
