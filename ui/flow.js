const { drawAgents } = use("draw-agents"),
  { drawEdges, computeControlPoints, bezierPoint } = use("draw-edges"),
  { drawParticles, buildEdgeMap } = use("draw-particles"),
  { drawToolCalls } = use("draw-tool-calls");
const $ = (x) => document.getElementById(x),
  ctx = $("space").getContext("2d"),
  esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const clock = (s) => new Date(s).toTimeString().slice(0, 8),
  date = (s) => new Date(s).toLocaleString("sv-SE").slice(0, 19),
  name = (p) => (p === "/root" ? "主 Agent" : p.split("/").pop()),
  icon = (d) => '<svg viewBox="0 0 20 20"><path d="' + d + '"/></svg>';
const cyan = "#74d5ff",
  purple = "#b19aff",
  mint = "#5ce5be",
  gold = "#ffc174",
  pink = "#fb93b8";
const color = (e) =>
  e.dst
    ? e.kind === "回传"
      ? mint
      : e.kind === "派工"
        ? purple
        : cyan
    : e.kind === "工具"
      ? gold
      : e.kind === "失败"
        ? pink
        : mint;
document
  .querySelectorAll("[data-icon]")
  .forEach((b) => (b.innerHTML = icon(b.dataset.icon)));
let rows = [],
  id = "",
  rev = 0,
  nodes = [],
  events = [],
  active = [],
  focusId = "",
  cursor = null,
  playing = false,
  speed = 1,
  panel = "通信",
  limit = 80,
  selected = null,
  hover = "",
  showTools = true;
let width = 0,
  height = 0,
  ox = 0,
  oy = 0,
  scale = 1,
  base = 1,
  dx = 0,
  dy = 0,
  zoom = 1,
  drag = null,
  dragged = false,
  agents = new Map(),
  tools = new Map(),
  edges = [],
  links = [],
  linksMap = new Map(),
  hits = [],
  busy = false;
const small = () => innerWidth <= 840;
$("dock").hidden = small();
function fit() {
  zoom = 1;
  dx = dy = 0;
  camera();
}
function camera() {
  const side = $("dock").hidden || small() ? 0 : $("dock").offsetWidth + 24;
  const w = width - side,
    h = height - 228;
  base = Math.max(0.32, Math.min(w / worldW, h / worldH, 1.6));
  scale = base * zoom;
  ox = w / 2 + dx;
  oy = height / 2 + 15 + dy;
  $("zoom").textContent = Math.round(zoom * 100) + "%";
  $("legend").style.right = side + 22 + "px";
  $("toggle").classList.toggle("on", !$("dock").hidden);
}
let worldW = 940,
  worldH = 520;
function resize() {
  width = innerWidth;
  height = innerHeight;
  let d = Math.min(devicePixelRatio || 1, 2);
  $("space").width = width * d;
  $("space").height = height * d;
  camera();
  timeline();
}
function toggle(v) {
  $("dock").hidden = v;
  camera();
}
$("toggle").onclick = () => {
  $("dock").dataset.explicit = "yes";
  toggle(!$("dock").hidden);
};
$("task").onclick = () => {
  $("chooser").hidden = !$("chooser").hidden;
  if (!$("chooser").hidden) {
    list();
    $("search").focus();
  }
};
function source(r) {
  return r?.runtime === "claude" ? "Claude Code" : "Codex";
}
function list() {
  const q = $("search").value.toLowerCase(),
    rs = rows.filter(
      (r) =>
        ($("runtime").value === "all" ||
          $("runtime").value === (r.runtime || "codex")) &&
        ($("project").value === "all" || r.cwd === $("project").value) &&
        (!$("multi").checked || r.count > 1) &&
        (r.title + r.project + r.cwd).toLowerCase().includes(q),
    );
  $("tasks").innerHTML =
    rs
      .map(
        (r) =>
          '<button class="' +
          (r.id === id ? "on" : "") +
          '"><b>' +
          esc(r.title) +
          '</b><small class="cut">' +
          source(r) +
          " · " +
          date(r.start).slice(5, 16) +
          "　" +
          r.count +
          " Agent　" +
          esc(r.project) +
          "</small></button>",
      )
      .join("") || "<p>没有匹配的任务</p>";
  $("tasks")
    .querySelectorAll("button")
    .forEach((b, i) => (b.onclick = () => choose(rs[i].id)));
  return rs;
}
for (let key of ["runtime", "multi", "project", "search"])
  $(key).oninput = list;
function choose(v) {
  angles.clear();
  id = v;
  rev = 0;
  events = [];
  nodes = [];
  playing = false;
  cursor = null;
  selected = null;
  focusId = "";
  limit = 80;
  $("chooser").hidden = true;
  fit();
  update();
  poll();
}
function localRead(key) {
  return fetch("?" + key, {
    headers: rev ? { "If-None-Match": '"' + rev + '"' } : {},
  });
}
async function poll() {
  if (busy) return;
  let key = id;
  busy = true;
  try {
    let r = await /*READ*/ localRead(key);
    if (!r.ok && r.status !== 304) throw Error();
    $("status").textContent = window.demo ? "演示" : "已连接";
    $("status").style.color = window.demo ? gold : mint;
    if (key !== id || r.status === 304) return;
    const d = await r.json();
    if (key !== id) return;
    rows = d.rows;
    nodes = d.nodes;
    events = d.events;
    rev = d.rev;
    const picker = $("project"),
      previous = picker.value;
    const dirs = [...new Set(rows.map((r) => r.cwd).filter(Boolean))].sort();
    picker.replaceChildren(
      new Option("全部项目", "all"),
      ...dirs.map((path) => {
        const opt = new Option(
          path.split("/").filter(Boolean).slice(-2).join("/") || path,
          path,
        );
        opt.title = path;
        return opt;
      }),
    );
    picker.value = dirs.includes(previous) ? previous : "all";
    if (
      nodes.length > 5 &&
      innerWidth < 1280 &&
      $("dock").dataset.explicit !== "yes"
    )
      toggle(true);
    if (!key || !rows.some((r) => r.id === key)) {
      const rs = list(),
        target =
          rows.find((r) => r.id === location.hash.slice(1)) || rs[0] || rows[0];
      if (target) {
        busy = false;
        choose(target.id);
        return;
      }
    }
    if (!$("chooser").hidden) list();
    update();
  } catch (err) {
    $("status").textContent = "连接中断";
    $("status").style.color = pink;
    console.warn(err);
  } finally {
    busy = false;
    if (key !== id && !rev) setTimeout(poll, 50);
  }
}
function startLocal() {
  poll();
  setInterval(poll, 1100);
}
function layout() {
  agents.clear();
  tools.clear();
  links = [];
  edges = [];
  const visible = nodes.filter(
    (n) => cursor === null || n.start <= active.at(-1)?.time,
  );
  const count = visible.length - 1,
    big = count > 4;
  const narrow = width < 630 && count > 0 && count <= 4;
  worldW = big ? Math.max(980, Math.ceil(count / 2) * 258) : 950;
  worldH = big ? 650 : 535;
  if (narrow) {
    worldW = 560;
    worldH = 745;
  }
  const positions = [
    [],
    [[280, 0]],
    [
      [-277, 0],
      [277, 0],
    ],
    [
      [-278, -95],
      [278, -95],
      [0, 140],
    ],
    [
      [-270, -122],
      [270, -122],
      [-270, 116],
      [270, 116],
    ],
  ];
  const own = new Map(),
    stats = new Map();
  for (const e of active) {
    if (!own.has(e.src)) own.set(e.src, []);
    own.get(e.src).push(e);
    if (e.dst) {
      const key = e.src + "|" + e.dst;
      let l = stats.get(key) || { id: key, from: e.src, to: e.dst, n: 0 };
      l.n++;
      l.e = e;
      stats.set(key, l);
    }
  }
  const current =
    selected ||
    (cursor === null
      ? [...stats.values()]
          .sort((a, b) => a.e.time.localeCompare(b.e.time))
          .at(-1)?.e
      : active.at(-1));
  visible.forEach((n, i) => {
    let x = 0,
      y = count === 3 ? -32 : 0;
    if (!i && count === 1) x = -180;
    if (i && big) {
      let cols = Math.ceil(count / 2),
        row = i > cols ? 1 : 0;
      x = (((i - 1) % cols) - ((row ? count - cols : cols) - 1) / 2) * 254;
      y = row ? 174 : -174;
    } else if (i) [x, y] = positions[count][i - 1];
    if (narrow) {
      if (!i) {
        x = 0;
        y = -40;
      } else
        [x, y] = [
          [0, -260],
          [-146, 160],
          [146, 160],
          [160, -185],
        ][i - 1];
    }
    const all = own.get(n.path) || [],
      calls = all.filter((e) => e.kind === "工具"),
      last = all.filter((e) => !e.dst).at(-1);
    let status =
      cursor === null
        ? n.state
        : ["完成", "中断", "失败"].includes(last?.kind)
          ? last.kind
          : "运行中";
    if (
      !window.demo &&
      status === "运行中" &&
      cursor === null &&
      Date.now() - Date.parse(n.last) > 300000
    )
      status = "静默";
    const col =
      status === "失败" || status === "中断"
        ? pink
        : !i
          ? cyan
          : status === "完成"
            ? mint
            : purple;
    const context = all.findLast((e) => e.context);
    const a = {
      ...n,
      id: n.path,
      x,
      y,
      isMain: !i,
      name: name(n.path),
      runtime: rows.find((r) => r.id === id)?.runtime || "codex",
      state:
        status === "运行中"
          ? "thinking"
          : status === "完成"
            ? "complete"
            : "idle",
      status,
      color: col,
      opacity: 1,
      scale: i ? 1.45 : 1.57,
      externalLabel: true,
      calls,
      context,
    };
    agents.set(n.path, a);
    if (showTools) {
      let spots;
      if (big) spots = i ? [[0, y > 0 ? 126 : -90]] : [];
      else if (!i)
        spots =
          count === 4
            ? [[0, -151]]
            : count === 3
              ? [[0, -187]]
              : count === 0
                ? [
                    [-218, -105],
                    [218, -105],
                    [0, 170],
                  ]
                : [
                    [-84, -157],
                    [84, 166],
                  ];
      else if (count === 3 && i === 3)
        spots = [
          [-201, 39],
          [201, 39],
        ];
      else if (count === 4) spots = [[x < 0 ? -101 : 101, y < 0 ? -91 : 112]];
      else
        spots = [
          [x < 0 ? -69 : 69, -101],
          [x < 0 ? -101 : 101, 135],
        ];
      if (narrow) spots = i ? [[0, y < 0 ? -79 : 123]] : [];
      const grouped = new Map();
      for (let e of calls) {
        let k = e.text.trim();
        if (!grouped.has(k)) grouped.set(k, { e, n: 0 });
        let g = grouped.get(k);
        g.n++;
        g.e = e;
      }
      const groups = Array.from(grouped.values()).sort((a, b) =>
        b.e.time.localeCompare(a.e.time),
      );
      spots.forEach(([u, v], j) => {
        let g = groups[j];
        if (!g) return;
        const tid = n.path + "#" + j,
          caption =
            g.e.text
              .replace(/  +/, " · ")
              .replace(/^(Read|Edit|Test) · /, "$1 ") +
            (g.n > 1 ? " ×" + g.n : "");
        tools.set(tid, {
          id: tid,
          x: x + u,
          y: y + v,
          caption,
          opacity: 1,
          color: gold,
          state: "complete",
          e: g.e,
        });
        edges.push({
          id: tid,
          from: n.path,
          to: tid,
          type: "tool",
          color: gold,
        });
      });
    }
  });
  for (const n of agents.values()) {
    let parent = n.id.slice(0, n.id.lastIndexOf("/"));
    if (agents.has(parent) && !stats.has(parent + "|" + n.id))
      edges.push({
        id: "branch" + n.id,
        from: parent,
        to: n.id,
        color: "#7a8cab",
      });
  }
  for (const l of stats.values()) {
    if (!agents.has(l.from) || !agents.has(l.to)) continue;
    const ret = l.to === l.from.slice(0, l.from.lastIndexOf("/"));
    l.color = ret ? mint : l.e.kind === "派工" ? purple : cyan;
    l.hot = current?.src === l.from && current?.dst === l.to;
    links.push(l);
    edges.push(l);
  }
  linksMap = buildEdgeMap(edges);
  camera();
}
function paint(t) {
  const c = ctx,
    d = Math.min(devicePixelRatio || 1, 2);
  c.setTransform(d, 0, 0, d, 0, 0);
  c.clearRect(0, 0, width, height);
  let rand = 43;
  if (!rack)
    for (let i = 0; i < Math.min(1400, (width * height) / 1000); i++) {
      rand = (rand * 16807) % 2147483647;
      let x = (rand / 2147483647) * width;
      rand = (rand * 16807) % 2147483647;
      let y = (rand / 2147483647) * height;
      c.fillStyle = i % 11 === 0 ? "#84aff065" : "#8cabe12b";
      c.fillRect(x, y, i % 11 === 0 ? 1.7 : 1, i % 11 === 0 ? 1.7 : 1);
    }
  c.translate(ox, oy);
  c.scale(scale, scale);
  hits = [];
  const orbit = (x, y, r, start, end, col, w) => {
    c.strokeStyle = col;
    c.lineWidth = w;
    c.beginPath();
    c.arc(x, y, r, start, end);
    c.stroke();
  };
  const text = (s, x, y, col, font) => {
    c.font = font;
    c.fillStyle = col;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(s, x, y);
  };
  const pill = (s, x, y, col, chosen = false) => {
    c.font = "500 12px -apple-system, sans-serif";
    let w = c.measureText(s).width + 19;
    c.fillStyle = rack
      ? chosen
        ? "#33403f"
        : "#171c1e"
      : chosen
        ? "#1e3446"
        : "#101929";
    c.strokeStyle = col + (chosen ? "cb" : "58");
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(x - w / 2, y - 11, w, 22, 8);
    c.fill();
    c.stroke();
    text(s, x, y, col, c.font);
    return w;
  };
  for (let a of agents.values()) {
    let r = a.isMain ? 132 : 94;
    let g = c.createRadialGradient(a.x, a.y, 0, a.x, a.y, r);
    g.addColorStop(0, a.color + "25");
    g.addColorStop(1, a.color + "00");
    c.fillStyle = g;
    c.fillRect(a.x - r, a.y - r, 2 * r, 2 * r);
  }
  const hot = links.filter((l) => l.hot);
  if (rack)
    for (const edge of edges)
      cable(
        c,
        agents.get(edge.from),
        agents.get(edge.to) || tools.get(edge.to),
      );
  drawEdges(c, edges, agents, tools, new Set(hot.map((l) => l.id)), t);
  const parts = [];
  for (let l of links) {
    let a = agents.get(l.from),
      b = agents.get(l.to),
      p = computeControlPoints(a.x, a.y, b.x, b.y);
    if (!p) continue;
    const at = (k) => [
      bezierPoint(k, a.x, p.cp1x, p.cp2x, b.x),
      bezierPoint(k, a.y, p.cp1y, p.cp2y, b.y),
    ];
    let [x, y] = at(0.68),
      [u, v] = at(0.67);
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(y - v, x - u));
    c.fillStyle = l.color;
    c.beginPath();
    c.moveTo(5, 0);
    c.lineTo(-4, -3.5);
    c.lineTo(-4, 3.5);
    c.fill();
    c.restore();
    if (
      !reduced.matches &&
      l.hot &&
      (playing ||
        window.demo ||
        (!selected &&
          cursor === null &&
          Date.now() - Date.parse(l.e.time) < 6000))
    ) {
      parts.push({
        id: "flow-" + l.id,
        edgeId: l.id,
        color: l.color,
        progress: (t * 0.56) % 1,
        size: 3.6,
      });
    }
    if (agents.size <= 5 || l.hot) {
      let [px, py] = at(0.5);
      const s = l.n > 1 ? l.n + " 条" : l.e.kind;
      hits.push({
        x: px,
        y: py,
        w: pill(s, px, py, l.color, l.hot),
        h: 24,
        e: l.e,
      });
    }
  }
  c.save();
  drawParticles(c, parts, linksMap, agents, tools, t);
  c.restore();
  if (!rack) drawAgents(c, agents, focusId, hover, false, t, "");
  for (let a of agents.values()) {
    const { x, y, color: col } = a,
      r = a.isMain ? 56 : 39;
    if (!rack) orbit(x, y, r, 0, Math.PI * 2, col + "37", 1);
    const pct = a.context?.limit
      ? Math.min(1, a.context.context / a.context.limit)
      : null;
    if (rack) renderDial(c, a, t, pct);
    else if (pct !== null)
      orbit(x, y, r, -Math.PI / 2, -Math.PI / 2 + 6.283 * pct, col, 3);
    else orbit(x, y, r, -2.43, -0.71, col, 2.4);
    if (!rack && a.isMain)
      for (let i = 0; i < 48; i++)
        orbit(
          x,
          y,
          r + 6,
          i * 0.1309,
          i * 0.1309 + 0.018,
          col + "6e",
          i % 6 ? 2 : 4,
        );
    let label = a.isMain ? "主 Agent" : a.name;
    if (label.length > 26) label = label.slice(0, 24) + "…";
    const above = a.isMain && agents.size === 4 && width >= 630;
    let ty = above ? y - r - 44 : y + r + 21;
    c.shadowColor = "#080e1b";
    c.shadowBlur = 6;
    if (agents.size > 5) {
      c.fillStyle = "#0b1426e8";
      c.beginPath();
      c.roundRect(x - 105, ty - 11, 210, 45, 10);
      c.fill();
    }
    text(
      label,
      x,
      ty,
      "#edf5ff",
      "600 " + (a.isMain ? 17 : 15) + "px -apple-system,sans-serif",
    );
    text(
      a.status +
        "  ·  " +
        a.calls.length +
        " 工具" +
        (!rack && pct !== null ? "  ·  " + Math.round(pct * 100) + "%" : ""),
      x,
      ty + 21,
      col,
      "12px -apple-system,sans-serif",
    );
    c.shadowBlur = 0;
    if (a.nick && agents.size <= 5 && !(agents.size === 4 && y > 100))
      text(a.nick, x, y - r - 17, "#a5b9d2", "12px Menlo,monospace");
    hits.push({ x, y: y + 15, w: 132, h: r * 2 + 60, path: a.id });
  }
  drawToolCalls(c, tools, t, null);
  for (let a of tools.values())
    hits.push({ x: a.x, y: a.y, w: 150, h: 31, e: a.e });
}
let prev = 0,
  dirtyUntil = 0;
function invalidate() {
  dirtyUntil = performance.now() + 700;
}
function frame(ts) {
  const recent =
    active.length && Date.now() - Date.parse(active.at(-1).time) < 6000;
  const animated = !reduced.matches && (window.demo || recent || playing);
  const alive =
    !reduced.matches &&
    cursor === null &&
    nodes.some((a) => a.state === "运行中");
  const rate = animated || ts < dirtyUntil ? 32 : alive ? 95 : 1000;
  if (!document.hidden && ts - prev >= rate) {
    prev = ts;
    paint(reduced.matches ? 0 : ts / 1000);
  }
  requestAnimationFrame(frame);
}
for (const event of [
  "pointermove",
  "pointerdown",
  "pointerup",
  "input",
  "keydown",
  "wheel",
  "resize",
  "click",
])
  window.addEventListener(event, invalidate, { passive: true });
document.addEventListener("visibilitychange", invalidate);
function timeline() {
  const n = events.length,
    i = cursor ?? n - 1;
  $("tick").max = Math.max(0, n - 1);
  $("tick").value = i;
  $("head").style.left = (n < 2 ? 100 : (100 * i) / (n - 1)) + "%";
  const bins = Math.max(
      8,
      Math.min(Math.floor($("scrub").clientWidth / 5), Math.max(22, n)),
    ),
    start = Date.parse(events[0]?.time),
    end = Date.parse(events.at(-1)?.time);
  let groups = Array.from({ length: bins }, () => []);
  events.forEach((e, k) =>
    groups[Math.min(bins - 1, Math.floor((k * bins) / n))].push(e),
  );
  $("bars").innerHTML = groups
    .map((g, j) => {
      let e = g.find((x) => x.dst) || g.find((x) => x.kind !== "工具") || g[0],
        ts = g.length ? Date.parse(g.at(-1).time) - Date.parse(g[0].time) : 0;
      const dt =
        g.length && j
          ? Date.parse(g[0].time) -
            Date.parse(events[Math.max(0, Math.ceil((j * n) / bins) - 1)].time)
          : 0;
      const h = g.length
        ? Math.min(
            36,
            6 +
              g.filter((x) => x.dst).length * 6 +
              Math.min(20, (g.length * 24000) / (ts + dt + 3000)),
          )
        : 2;
      return (
        '<i style="height:' +
        h +
        "px;background:" +
        (e ? color(e) : "#41516b") +
        ";opacity:" +
        ((j * n) / bins > i ? 0.2 : 0.87) +
        '"></i>'
      );
    })
    .join("");
  const sec =
    Math.max(0, Math.floor((Date.parse(active.at(-1)?.time) - start) / 1000)) ||
    0;
  $("elapsed").textContent = Math.floor(sec / 60) + "m " + (sec % 60) + "s";
  $("clock").textContent = active.length ? clock(active.at(-1).time) : "—";
  $("play").innerHTML = icon(
    playing ? "M5 4h3v12H5zM12 4h3v12h-3z" : "M6 3l10 7L6 17z",
  );
  $("live").className = cursor === null ? "on" : "";
}
function feed() {
  const entries = active
    .filter(
      (e) =>
        (!focusId || [e.src, e.dst].includes(focusId)) &&
        (panel === "全部" || (panel === "通信" ? e.dst : e.kind === "工具")),
    )
    .reverse();
  document
    .querySelectorAll("nav button")
    .forEach((b) => (b.className = b.textContent === panel ? "on" : ""));
  $("context").innerHTML =
    '<span class="cut">' +
    esc(focusId ? name(focusId) : "全部节点") +
    " · " +
    entries.length +
    ' 条</span><span class="space"></span>' +
    (focusId ? "<button>清除 ×</button>" : "<small>最新在前</small>");
  if (focusId)
    $("context").querySelector("button").onclick = () => {
      focusId = "";
      selected = null;
      update();
    };
  const feed = $("feed"),
    opened = new Set(
      [...feed.querySelectorAll("details[open]")].map((b) => b.dataset.key),
    );
  feed.innerHTML =
    entries
      .slice(0, limit)
      .map((e, i) => {
        const key = esc(e.time + e.src + e.kind);
        return (
          '<details style="--c:' +
          color(e) +
          '" data-key="' +
          key +
          '" ' +
          (e === selected || opened.has(key) ? "open" : "") +
          '><summary><div class="row"><b>' +
          esc(name(e.src) + (e.dst ? " → " + name(e.dst) : " · " + e.kind)) +
          '</b><span class="space"></span><time>' +
          clock(e.time) +
          "</time></div><p>" +
          esc(e.text) +
          "</p></summary><pre>" +
          esc(e.text) +
          "</pre><button>定位到此刻 ↗</button></details>"
        );
      })
      .join("") || '<p class="sub">暂无记录，试试「全部」。</p>';
  feed.querySelectorAll("details").forEach((el, i) => {
    el.querySelector("summary").onclick = () => {
      selected = el.open ? null : entries[i];
      layout();
    };
    el.querySelector("button").onclick = () => seek(events.indexOf(entries[i]));
  });
  if (entries.length > limit) {
    let b = document.createElement("button");
    b.textContent = "加载更多";
    b.onclick = () => {
      limit += 80;
      feedRender();
    };
    feed.append(b);
  }
}
const feedRender = feed;
function update() {
  invalidate();
  let r = rows.find((x) => x.id === id);
  active = cursor === null ? events : events.slice(0, cursor + 1);
  $("projectName").textContent = r?.project || "选择项目";
  $("heading").textContent = r?.title || "";
  $("heading").title = r?.title || "";
  $("start").textContent = r
    ? source(r) +
      "  /  " +
      date(r.start) +
      "  /  " +
      (cursor === null ? "当前进度" : "历史回放")
    : "";
  $("empty").hidden = !!nodes.length;
  $("empty").textContent = r ? "正在载入任务…" : "暂无会话，点击左上角选择项目";
  layout();
  $("stats").innerHTML = [
    [agents.size, "Agent", cyan],
    [active.filter((e) => e.dst).length, "通信", mint],
    [active.filter((e) => e.kind === "工具").length, "工具", gold],
  ]
    .map(
      ([n, k, c]) =>
        '<span><i style="--c:' + c + '"></i><b>' + n + "</b> " + k + "</span>",
    )
    .join("");
  feed();
  timeline();
}
function seek(v) {
  cursor = v;
  playing = false;
  selected = null;
  update();
}
$("play").onclick = () => {
  if (!events.length) return;
  if (cursor === null || cursor >= events.length - 1) cursor = 0;
  playing = !playing;
  selected = null;
  update();
};
$("speed").onclick = () => {
  speed = speed >= 8 ? 1 : speed * 2;
  $("speed").textContent = speed + "×";
};
let lastStep = 0;
setInterval(() => {
  if (playing && performance.now() - lastStep >= 440 / speed) {
    lastStep = performance.now();
    if (cursor >= events.length - 1) playing = false;
    else cursor++;
    update();
  }
}, 45);
$("tick").oninput = (e) => seek(+e.target.value);
$("live").onclick = () => seek(null);
document.querySelectorAll("nav button").forEach(
  (b) =>
    (b.onclick = () => {
      panel = b.textContent;
      limit = 80;
      feed();
    }),
);
$("tools").onclick = () => {
  showTools = !showTools;
  $("tools").classList.toggle("on", showTools);
  layout();
};
$("pop").onclick = () =>
  window.open(
    location.pathname + "#" + id,
    "_blank",
    "noopener,width=1260,height=820",
  );
if (window !== parent || navigator.userAgent.includes("FlowScopeMac"))
  $("pop").hidden = true;
$("zoom").onclick = $("fit").onclick = fit;
function magnify(k, x = ox, y = oy) {
  const z = Math.max(0.44, Math.min(4, zoom * k));
  dx += (x - ox) * (1 - z / zoom);
  dy += (y - oy) * (1 - z / zoom);
  zoom = z;
  camera();
}
$("plus").onclick = () => magnify(1.2);
$("minus").onclick = () => magnify(1 / 1.2);
const cv = $("space");
cv.onwheel = (e) => {
  e.preventDefault();
  magnify(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY);
};
const hit = (e) =>
  hits.findLast(
    (h) =>
      Math.abs((e.clientX - ox) / scale - h.x) < h.w / 2 &&
      Math.abs((e.clientY - oy) / scale - h.y) < h.h / 2,
  );
cv.onpointerdown = (e) => {
  document.activeElement?.blur();
  cv.setPointerCapture(e.pointerId);
  drag = [e.clientX, e.clientY, dx, dy];
  dragged = false;
  $("chooser").hidden = true;
};
cv.onpointermove = (e) => {
  if (drag) {
    const x = e.clientX - drag[0],
      y = e.clientY - drag[1];
    if (Math.hypot(x, y) > 3) dragged = true;
    if (dragged) {
      dx = drag[2] + x;
      dy = drag[3] + y;
      camera();
    }
    return;
  }
  let h = hit(e);
  hover = h?.path || "";
  cv.style.cursor = h ? "pointer" : "grab";
  cv.title = h?.path
    ? h.path +
      " · " +
      agents.get(h.path).model +
      " · 百分比为最近一次上下文占用估计"
    : h?.e?.text || "";
};
cv.onpointercancel = () => (drag = null);
cv.onpointerup = (e) => {
  drag = null;
  if (dragged) return;
  let h = hit(e);
  selected = h?.e || null;
  focusId = h?.path === focusId ? "" : h?.path || "";
  if (h) {
    $("dock").dataset.explicit = "yes";
    toggle(false);
    panel = h.e ? (h.e.dst ? "通信" : "工具") : "全部";
  }
  if (selected) {
    focusId = selected.src;
    limit = Math.max(80, active.length - active.indexOf(selected));
  }
  update();
  if (selected)
    $("feed")
      .querySelectorAll("details[open]")
      .forEach((b) => {
        if (b.dataset.key === selected.time + selected.src + selected.kind)
          b.scrollIntoView({ block: "center" });
      });
};
window.onkeydown = (e) => {
  if (e.key === "Escape") {
    $("chooser").hidden = true;
    focusId = "";
    selected = null;
    update();
  }
  if (e.code === "Space" && e.target === document.body) {
    e.preventDefault();
    $("play").click();
  }
};
window.onresize = resize;
installConsole();
requestAnimationFrame(frame);
/*BOOT*/ startLocal();
