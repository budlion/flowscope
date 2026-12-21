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
  endIndex = 0,
  historyIndex = indexEvents(events),
  focusId = "",
  cursor = null,
  playing = false,
  speed = 1,
  panel = "通信",
  limit = 24,
  selected = null,
  hover = "",
  showTools = true;
let width = 0,
  height = 0,
  ox = 0,
  oy = 0,
  dx = 0,
  dy = 0,
  anchorPath = "",
  drag = null,
  dragged = false,
  agents = new Map(),
  edges = [],
  hits = [],
  busy = false;
const small = () => innerWidth <= 840;
$("dock").hidden = small();
// All world coordinates are CSS pixels. Only the backing store uses device pixels.
function centerOn(path) {
  anchorPath = path;
  dx = dy = 0;
  camera();
  invalidate();
}
function panTo(x, y) {
  ox += x - dx;
  oy += y - dy;
  dx = x;
  dy = y;
  invalidate();
}
function camera() {
  const side = $("dock").hidden || small() ? 0 : $("dock").offsetWidth + 24;
  const w = width - side;
  const root = agents.get("/root") || agents.values().next().value;
  // Initially center the graph, unless that would put the root off screen.
  const anchor =
    agents.get(anchorPath) ||
    (root &&
    (Math.abs(root.x) + 100 > w / 2 || Math.abs(root.y) + 200 > height / 2)
      ? root
      : null);
  ox = w / 2 + dx - (anchor?.x ?? 0);
  oy = height / 2 + dy - (anchor?.y ?? 0);
  $("legend").style.right = side + 22 + "px";
  $("toggle").classList.toggle("on", !$("dock").hidden);
}
let pixelRatio = 1;
function resize() {
  width = innerWidth;
  height = innerHeight;
  const native = devicePixelRatio || 1;
  const d = Math.max(
    native,
    Math.min(2, Math.sqrt(6000000 / (width * height))),
  );
  pixelRatio = native;
  // Reassigning even an identical dimension discards the high-DPI buffer.
  const surface = $("space");
  if (surface.width !== Math.round(width * d))
    surface.width = Math.round(width * d);
  if (surface.height !== Math.round(height * d))
    surface.height = Math.round(height * d);
  invalidate();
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
  pendingSeek = null;
  pending = null;
  id = v;
  rev = 0;
  events = [];
  nodes = [];
  playing = false;
  cursor = null;
  selected = null;
  focusId = "";
  limit = 24;
  $("chooser").hidden = true;
  centerOn("");
  update();
  poll();
}
function localRead(key) {
  return fetch("?" + key, {
    headers: rev ? { "If-None-Match": '"' + (pending?.rev ?? rev) + '"' } : {},
  });
}
// A normal poll appends to an unchanged prefix. Keep existing row identities
// and index only the suffix. Late inserts and corrections take the full path.
function acceptSnapshot(d) {
  const next = d.events;
  let shared = 0;
  while (shared < events.length && shared < next.length) {
    const a = events[shared],
      b = next[shared];
    if (
      a.time !== b.time ||
      a.kind !== b.kind ||
      a.src !== b.src ||
      a.dst !== b.dst ||
      a.text !== b.text ||
      a.context !== b.context ||
      a.limit !== b.limit
    )
      break;
    next[shared] = a;
    shared++;
  }
  if (shared === events.length) {
    if (next.length !== shared) {
      if (rev) animateEvents(next.slice(Math.max(shared, next.length - 48)));
      historyIndex = indexEvents(next, historyIndex);
      events = next;
    }
  } else {
    if (rev) animateEvents(arrivals(events, next));
    events = next;
  }
  rows = d.rows;
  nodes = d.nodes;
  rev = d.rev;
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
    acceptSnapshot(d);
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
  dirtyUntil = performance.now() + 35;
}
let pendingSeek = null;
function flushSeek() {
  if (pendingSeek !== null) {
    const v = pendingSeek;
    pendingSeek = null;
    seek(v);
  }
}
function frame(ts) {
  if (pixelRatio !== (devicePixelRatio || 1)) resize();
  flushSeek();
  const running = cursor === null || playing;
  if (running && !document.hidden && !reduced.matches)
    motion += Math.min(90, ts - (lastFrame || ts));
  lastFrame = ts;
  if (
    window.demo &&
    cursor === null &&
    endIndex &&
    !reduced.matches &&
    motion - lastDemo > 1350
  ) {
    const demo = historyIndex.paths
      .get("")
      .通信.slice(-10)
      .map((i) => events[i]);
    if (demo.length) animateEvents([demo[demoIndex++ % demo.length]]);
    lastDemo = motion;
  }
  const rate =
    ts < dirtyUntil ||
    (running && !reduced.matches && (packets.length || motion < layoutUntil))
      ? 0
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
let barData,
  barBins = 0;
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
    lastBin = bins - 1;
  if (barData !== events || barBins !== bins) {
    barData = events;
    barBins = bins;
    let groups = Array.from({ length: bins }, () => []);
    events.forEach((e, k) =>
      groups[Math.min(lastBin, Math.floor((k * bins) / n))].push(e),
    );
    $("bars").innerHTML = groups
      .map((g, j) => {
        let e =
            g.find((x) => x.dst) || g.find((x) => x.kind !== "工具") || g[0],
          ts = g.length ? Date.parse(g.at(-1).time) - Date.parse(g[0].time) : 0;
        const dt =
          g.length && j
            ? Date.parse(g[0].time) -
              Date.parse(
                events[Math.max(0, Math.ceil((j * n) / bins) - 1)].time,
              )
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
          '"></i>'
        );
      })
      .join("");
  }
  $("bars").style.setProperty(
    "--played",
    Math.min(
      100,
      (100 * (Math.floor((i * bins) / Math.max(1, n)) + 1)) / bins,
    ) + "%",
  );
  const sec =
    Math.max(
      0,
      Math.floor((Date.parse(events[endIndex - 1]?.time) - start) / 1000),
    ) || 0;
  $("elapsed").textContent = Math.floor(sec / 60) + "m " + (sec % 60) + "s";
  $("clock").textContent = endIndex ? clock(events[endIndex - 1].time) : "—";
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
let feedState = {},
  expanded = new WeakSet();
function feed() {
  const list = historyIndex.paths.get(focusId)?.[panel] || [];
  const count = before(list, endIndex);
  if (
    feedState.list === list &&
    feedState.count === count &&
    feedState.limit === limit &&
    feedState.selected === selected
  )
    return;
  feedState = { list, count, limit, selected };
  document
    .querySelectorAll("nav button")
    .forEach((b) => b.classList.toggle("on", b.textContent === panel));
  $("context").innerHTML =
    '<span class="cut">' +
    esc(focusId ? name(focusId) : "全部节点") +
    " · " +
    count +
    ' 条</span><span class="space"></span>' +
    (focusId ? "<button>清除 ×</button>" : "<small>最新在前</small>");
  if (focusId)
    $("context").querySelector("button").onclick = () => {
      focusId = "";
      selected = null;
      update();
    };
  const container = $("feed");
  const offsets = list.slice(Math.max(0, count - limit), count).reverse();
  if (selected) {
    const i = events.indexOf(selected);
    if (
      i >= 0 &&
      i < endIndex &&
      !offsets.includes(i) &&
      list[before(list, i)] === i
    )
      offsets.push(i);
  }
  if (
    cursor !== null &&
    !selected &&
    (playing || document.activeElement === $("tick"))
  )
    container.scrollTop = 0;
  const pool = new Map();
  for (const row of container.querySelectorAll("details")) {
    if (row.open) expanded.add(row.event);
    else expanded.delete(row.event);
    pool.set(row.event, row);
  }
  let anchor = container.firstElementChild;
  for (const i of offsets) {
    const e = events[i];
    let row = pool.get(e);
    if (!row) {
      row = document.createElement("details");
      row.event = e;
      row.style.setProperty("--c", color(e));
      row.innerHTML =
        '<summary><div class="row"><b></b><span class="space"></span><time></time></div><p></p></summary><pre></pre><button>定位到此刻 ↗</button>';
      row.querySelector("b").textContent =
        name(e.src) + (e.dst ? " → " + name(e.dst) : " · " + e.kind);
      row.querySelector("time").textContent = clock(e.time);
      row.querySelector("p").textContent = String(e.text ?? "").slice(0, 240);
      row.querySelector("summary").onclick = () => {
        selected = row.open ? null : e;
        if (!row.open) row.querySelector("pre").textContent = e.text;
        invalidate();
      };
      row.querySelector("button").onclick = () => seek(i);
    }
    if (e === selected || expanded.has(e)) {
      row.open = true;
      row.querySelector("pre").textContent = e.text;
    }
    if (row !== anchor) container.insertBefore(row, anchor);
    anchor = row.nextElementSibling;
  }
  while (anchor) {
    const next = anchor.nextElementSibling;
    anchor.remove();
    anchor = next;
  }
  if (!count)
    container.innerHTML = '<p class="sub">暂无记录，试试「全部」。</p>';
  if (count > limit) {
    const more = document.createElement("button");
    more.textContent = "加载更多";
    more.onclick = () => {
      limit += 40;
      feed();
    };
    container.append(more);
  }
}
function update() {
  invalidate();
  let r = rows.find((x) => x.id === id);
  if (historyIndex.events !== events) {
    historyIndex = indexEvents(events);
    expanded = new WeakSet();
  }
  endIndex = cursor === null ? events.length : cursor + 1;
  const total = historyIndex.paths.get("");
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
    [before(total.通信, endIndex), "通信", mint],
    [before(total.工具, endIndex), "工具", gold],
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
  pendingSeek = null;
  packets = [];
  if (v === null && pending) {
    acceptSnapshot(pending);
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
$("tick").oninput = (e) => {
  pendingSeek = +e.target.value;
  playing = false;
  $("head").style.left =
    (100 * pendingSeek) / Math.max(1, events.length - 1) + "%";
};
$("tick").onchange = flushSeek;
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
      limit = 24;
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
const macHost = navigator.userAgent.includes("FlowScopeMac");
if (macHost) document.documentElement.classList.add("mac-host");
if (window !== parent || macHost) $("pop").hidden = true;
$("center").onclick = () => centerOn("/root");
const cv = $("space");
cv.onwheel = (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey || drag) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
  if (e.shiftKey && !e.deltaX) panTo(dx - e.deltaY * unit, dy);
  else panTo(dx - e.deltaX * unit, dy - e.deltaY * unit);
  hover = "";
};
for (const gesture of ["gesturestart", "gesturechange"])
  cv.addEventListener(gesture, (e) => e.preventDefault(), { passive: false });
const hit = (e) =>
  hits.findLast(
    (h) =>
      Math.abs(e.clientX - ox - h.x) < h.w / 2 &&
      Math.abs(e.clientY - oy - h.y) < h.h / 2 &&
      (!h.hex ||
        Math.abs(e.clientX - ox - h.x) / Math.sqrt(3) +
          Math.abs(e.clientY - oy - h.y) <=
          102),
  );
cv.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  document.activeElement?.blur();
  cv.setPointerCapture(e.pointerId);
  drag = [e.clientX, e.clientY, dx, dy, e.pointerId];
  dragged = false;
  $("chooser").hidden = true;
  cv.style.cursor = "grabbing";
};
cv.onpointermove = (e) => {
  if (drag) {
    if (e.pointerId !== drag[4]) return;
    const x = e.clientX - drag[0],
      y = e.clientY - drag[1];
    if (Math.hypot(x, y) > 3) dragged = true;
    if (dragged) {
      panTo(drag[2] + x, drag[3] + y);
    }
    return;
  }
  let h = hit(e);
  hover = h?.path || "";
  cv.style.cursor = h ? "pointer" : "grab";
  cv.title = h?.path
    ? h.path +
      " · " +
      (agents.get(h.path)?.model || "") +
      " · 百分比为最近一次上下文占用估计"
    : h?.e?.text || "";
};
cv.onpointercancel = (e) => {
  if (e.pointerId === drag?.[4]) {
    drag = null;
    cv.style.cursor = "grab";
  }
};
cv.onpointerup = (e) => {
  if (!drag || e.pointerId !== drag[4]) return;
  drag = null;
  cv.style.cursor = "grab";
  if (dragged) return;
  let h = hit(e);
  if (h?.fold && agents.has(h.path)) {
    if (folded.has(h.path)) folded.delete(h.path);
    else folded.add(h.path);
    focusId = "";
    // Keep the branch under the pointer while its children relayout.
    const branch = agents.get(h.path);
    const x = ox + branch.px,
      y = oy + branch.py;
    centerOn(h.path);
    panTo(x - ox - branch.x, y - oy - branch.y);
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
  }
  update();
  if (selected)
    $("feed")
      .querySelectorAll("details[open]")
      .forEach((b) => {
        if (b.event === selected) b.scrollIntoView({ block: "center" });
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
