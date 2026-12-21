const { bezierPoint } = use("draw-edges");
const $ = (x) => document.getElementById(x),
  ctx = $("space").getContext("2d"),
  esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const clock = (s) => new Date(s).toTimeString().slice(0, 8),
  date = (s) => new Date(s).toLocaleString("sv-SE").slice(0, 19),
  name = (p) => (p === "/root" ? "主 Agent" : p.split("/").pop()),
  icon = (d) => '<svg viewBox="0 0 20 20"><path d="' + d + '"/></svg>';
const cyan = "#3588b6",
  purple = "#9269c3",
  mint = "#15876f",
  gold = "#c77b2d",
  pink = "#dc5379";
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
let pending = null,
  rows = [],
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
  edges = [],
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
    h = height - 318;
  base = Math.max(0.001, Math.min(w / worldW, Math.max(85, h) / worldH, 1.35));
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
  folded.clear();
  packets = [];
  pending = null;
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
    if (cursor !== null) {
      pending = d;
      return;
    }
    if (rev) animateEvents(arrivals(events, d.events));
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
let lastFrame = 0,
  prev = 0,
  dirtyUntil = 0;
function invalidate() {
  dirtyUntil = performance.now() + 700;
}
function frame(ts) {
  const running = cursor === null || playing;
  if (running && !document.hidden && !reduced.matches)
    motion += Math.min(90, ts - (lastFrame || ts));
  lastFrame = ts;
  if (
    window.demo &&
    cursor === null &&
    active.length &&
    !reduced.matches &&
    motion - lastDemo > 1350
  ) {
    const demo = active.filter((e) => e.dst).slice(-10);
    if (demo.length) animateEvents([demo[demoIndex++ % demo.length]]);
    lastDemo = motion;
  }
  const rate =
    ts < dirtyUntil || (running && !reduced.matches && packets.length)
      ? 15
      : running && !reduced.matches && nodes.some((a) => a.state === "运行中")
        ? 48
        : 1000;
  if (!document.hidden && ts - prev >= rate) {
    prev = ts;
    paint(motion);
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
  $("live").textContent =
    cursor === null
      ? window.demo
        ? "暂停演示"
        : "暂停实时"
      : window.demo
        ? "返回演示"
        : "跟随实时";
  $("play").title = playing
    ? "暂停回放"
    : cursor === null || cursor === events.length - 1
      ? "从头播放"
      : "继续播放";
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
  packets = [];
  if (v === null && pending) {
    animateEvents(arrivals(events, pending.events));
    ({ rows, nodes, events, rev } = pending);
    pending = null;
  }
  cursor = v;
  playing = false;
  selected = null;
  update();
}
$("play").onclick = () => {
  if (!events.length) return;
  if (!playing && (cursor === null || cursor >= events.length - 1)) {
    cursor = 0;
    packets = [];
    animateEvents([events[0]]);
  }
  if (playing) {
    playing = false;
    timeline();
    return;
  }
  lastStep = performance.now();
  playing = true;
  selected = null;
  update();
};
$("speed").onclick = () => {
  speed = speed >= 8 ? 1 : speed * 2;
  $("speed").textContent = speed + "×";
};
let lastStep = 0;
setInterval(() => {
  if (
    playing &&
    performance.now() - lastStep >=
      (cursor === events.length - 1 ? 1350 : 900 / speed)
  ) {
    lastStep = performance.now();
    if (cursor >= events.length - 1) playing = false;
    else {
      cursor++;
      animateEvents([events[cursor]]);
    }
    update();
  }
}, 45);
$("tick").oninput = (e) => seek(+e.target.value);
$("live").onclick = () => {
  if (cursor === null && events.length) {
    cursor = events.length - 1;
    playing = false;
    timeline();
  } else seek(null);
};
$("locate").onchange = (e) => locate(e.target.value);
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
  const z = Math.max(0.44, Math.min(Math.max(4, 2 / base), zoom * k));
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
      Math.abs((e.clientY - oy) / scale - h.y) < h.h / 2 &&
      (!h.hex ||
        Math.abs((e.clientX - ox) / scale - h.x) / Math.sqrt(3) +
          Math.abs((e.clientY - oy) / scale - h.y) <=
          102),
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
  if (h?.fold) {
    if (folded.has(h.path)) folded.delete(h.path);
    else folded.add(h.path);
    focusId = "";
    fit();
    update();
    return;
  }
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
