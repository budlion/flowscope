const { bezierPoint } = use("draw-edges");
const $ = (x) => scope.getElementById(x),
  ctx = $("space").getContext("2d"),
  esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const clock = (s) => new Date(s).toTimeString().slice(0, 8),
  date = (s) => new Date(s).toLocaleString("sv-SE").slice(0, 19),
  name = (p) => aliases.get(p) || (p.endsWith("/root")
      ? "主 Agent"
      : p
          .split("/")
          .pop()
          .replace(/^agent-([a-f0-9]{6})[a-f0-9]{6}$/, "Agent · $1")),
  icon = (d) => '<svg viewBox="0 0 20 20"><path d="' + d + '"/></svg>';
const cyan = "#3588b6",
  purple = "#9269c3",
  mint = "#15876f",
  gold = "#c77b2d",
  pink = "#dc5379";
const stateColors = {
  运行中: mint,
  完成: cyan,
  失败: pink,
  中断: "#b56a32",
  静默: "#7d8497",
  待同步: "#ac8144",
};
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
scope
  .querySelectorAll("[data-icon]")
  .forEach((b) => (b.innerHTML = icon(b.dataset.icon)));
const appImages = {};
for (const runtime of ["claude","codex"]) {
  const t = scope.createElement("template");
  t.innerHTML = brands[runtime];
  const img = new Image();
  img.onload = () => invalidate();
  img.src = t.content.firstElementChild.src;
  appImages[runtime] = img;
}
function runtimeIcon(row) {
  return row?.runtime === "claude" ? brands.claude : brands.codex;
}
let aliases = new Map();
let syncInfo = null;
let pending = null,
  rows = [],
  id = initialKey,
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
let width = board.clientWidth,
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
const small = () => width <= 840;
function reveal(element, offset = 7) {
  if (reduced.matches || !element.animate) return;
  element.getAnimations().forEach((a) => a.cancel());
  element.animate(
    [
      { opacity: 0.28, transform: "translateY(" + offset + "px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 215, easing: "cubic-bezier(.2,.7,.25,1)" },
  );
}
function machine(r) {
  return r?.origin === "server"
    ? "服务器 · " + r.deviceLabel + (r.stale ? " · 上次快照" : "")
    : r?.deviceLabel || $("source").textContent;
}
function machineKey(r) {
  return r.origin === "server" ? "remote:" + r.device : "local";
}
function refreshStatus() {
  const stale = syncInfo && syncInfo.state !== "已同步";
  $("status").textContent = window.demo
    ? "演示"
    : syncInfo
      ? (syncInfo.mode === "hybrid" ? "混合" : "服务器") +
        " · " +
        syncInfo.state
      : macHost && $("source").textContent.includes("本地")
        ? "本机已连接"
        : "已连接";
  $("status").style.color = window.demo || stale ? gold : mint;
}
$("swarm").onclick = () => {
  if (!overview()) choose("@all:" + id);
  else homeView();
};
$("single").onclick = () => {
  if (overview())
    choose(
      groups.get(currentGroup)?.row.id ||
        [...groups.values()][0]?.row.id ||
        rows[0]?.id ||
        "",
    );
};
$("dock").hidden = small();
// All world coordinates are CSS pixels. Only the backing store uses device pixels.
function centerOn(path) {
  tips.close();
  anchorPath = path;
  dx = dy = 0;
  camera();
  invalidate();
}
function panTo(x, y) {
  tips.close();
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
    ((!overview() || w < 970 || (root && Math.abs(root.x) > w / 2 - 75)) &&
    root &&
    (Math.abs(root.x) + 100 > w / 2 || Math.abs(root.y) + 200 > height / 2)
      ? root
      : null);
  // A short screen may need vertical panning even when both columns fit.
  const fitsAcross = overview() && !anchorPath && graph?.w <= w - 24;
  ox = w / 2 + dx - (fitsAcross ? 0 : anchor?.x ?? 0);
  oy =
    height / 2 +
    dy -
    (anchor?.y ?? 0) -
    (macHost && overview() && !anchor ? 22 : 0);
  if (glideState) {
    glideState.tx = ox;
    glideState.ty = oy;
    stepGlide(performance.now());
  }
  $("legend").style.right = side + 22 + "px";
  $("toggle").classList.toggle("on", !$("dock").hidden);
}
let glideState = null;
function glide(change) {
  const x = ox,
    y = oy;
  glideState = null;
  change();
  const distance = Math.hypot(ox - x, oy - y);
  if (reduced.matches || !agents.size || distance < 1) return;
  if (distance > Math.max(width, height) * 2) {
    reveal(cv);
    return;
  }
  glideState = { x, y, tx: ox, ty: oy, start: performance.now() };
  ox = x;
  oy = y;
  invalidate();
}
function stopGlide() {
  if (glideState) {
    dx += ox - glideState.tx;
    dy += oy - glideState.ty;
    glideState = null;
  }
}
function stepGlide(ts) {
  const g = glideState;
  if (!g) return;
  const f = 1 - Math.pow(1 - Math.max(0, Math.min(1, (ts - g.start) / 255)), 3);
  ox = g.x + (g.tx - g.x) * f;
  oy = g.y + (g.ty - g.y) * f;
  if (f === 1) {
    glideState = null;
    invalidate();
  }
}
let pixelRatio = 1;
function resize() {
  tips.close();
  glideState = null;
  width = board.clientWidth;
  height = board.clientHeight;
  if (!width || !height) return;
  if ($("locate").length) $("locate").options[0].text = width < 651 ? "定位" : "定位 Agent";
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
  if (overview() && graph) layout();
  else camera();
  timeline();
}
function toggle(v) {
  if (!v && board.classList.contains("station")) return;
  if ($("dock").hidden === v) return;
  $("dock").hidden = v;
  if (!v) reveal($("dock"));
  glide(camera);
}
$("toggle").onclick = () => {
  $("dock").dataset.explicit = "yes";
  toggle(!$("dock").hidden);
};
$("task").onclick = () => {
  $("chooser").hidden = !$("chooser").hidden;
  if (!$("chooser").hidden) {
    list();
    reveal($("chooser"), -6);
    if (!matchMedia("(pointer: coarse)").matches) $("search").focus();
  }
};
function source(r) {
  return r?.runtime === "claude" ? "Claude Code" : "Codex";
}
const editable = (r) => r?.canRename === true && !!(board.dataset.hosted || board.dataset.view);
const editor = $("rename"), titleField = $("newTitle"), renameResult = $("renameResult");
let editing = null, savingName = false;
function editTitle(r) {
  if (!editable(r) || savingName) return;
  editing = r;
  $("renameScope").textContent = r.origin === "server"
    ? "名称将同步给这台服务器的所有查看者。请勿填写敏感信息。"
    : "仅在这台设备显示，原始会话保持不变。";
  $("restoreName").hidden = !r.renamed;
  titleField.value = r.title;
  renameResult.textContent = "";
  editor.showModal();
  titleField.focus();
  titleField.select();
}
$("renameTask").onclick = () => editTitle(rows.find((r) => r.id === id));
$("renameCancel").onclick = () => editor.close();
editor.oncancel = (e) => { if (savingName) e.preventDefault(); };
editor.onclose = () => { editing = null; titleField.value = ""; };
async function saveTitle(reset) {
  if (!editing || savingName) return;
  const name = reset ? "" : titleField.value.normalize("NFC").trim();
  const error = (message) => {
    renameResult.classList.add("invalid");
    renameResult.textContent = message;
  };
  if (!reset && (!name || [...name].length > 64))
    return error("请输入 1 至 64 个字符。");
  savingName = true;
  const fields = editor.querySelectorAll("button,input");
  fields.forEach((el) => el.disabled = true);
  renameResult.classList.remove("invalid");
  renameResult.textContent = "正在保存…";
  const headers = {"Content-Type":"application/json", "X-FlowScope":"rename"};
  if (board.dataset.view) headers["X-FlowScope-View"] = board.dataset.view;
  try {
    const res = await fetch("task-name", {
      method:"POST", headers, signal, redirect:"error",
      body:JSON.stringify({id:editing.id, name}),
    });
    if (res.status === 401 && board.dataset.hosted) return location.replace("/");
    if (!res.ok) {
      return error(({
        400:"请使用 1 至 64 个可见字符。",
        403:"当前没有改名权限。",
        404:"快照中已没有这个任务。",
        409:"连接已更改，请刷新页面后再试。",
        429:"请稍后再试。",
      })[res.status] || "未能保存，请检查连接并重试。");
    }
    editor.close();
    poll();
  } catch {
    error("未能确认保存结果，请检查连接。");
  } finally {
    savingName = false;
    fields.forEach((el) => el.disabled = false);
  }
}
$("renameForm").onsubmit = (e) => { e.preventDefault(); saveTitle(false); };
$("restoreName").onclick = () => saveTitle(true);
function list() {
  const q = $("search").value.toLowerCase(),
    rs = rows.filter(
      (r) =>
        (!$("machine").value || machineKey(r) === $("machine").value) &&
        ($("runtime").value === "all" ||
          $("runtime").value === (r.runtime || "codex")) &&
        ($("project").value === "all" || r.cwd === $("project").value) &&
        (!$("multi").checked || r.count > 1) &&
        (r.title + r.project + r.cwd + machine(r)).toLowerCase().includes(q),
    );
  $("tasks").innerHTML =
    rs
      .map(
        (r) =>
          '<div class="taskItem"><button class="openTask ' +
          (r.id === id ? "on" : "") +
          '"><b>' +
          runtimeIcon(r) + esc(r.title) +
          '</b><small class="cut">' +
          source(r) +
          " · " +
          esc(machine(r)) +
          " · " +
          date(r.start).slice(5, 16) +
          "　" +
          r.count +
          " Agent　" +
          esc(r.project) +
          "</small></button>" +
          (editable(r) ? '<button class="pencil" title="修改任务名称" aria-label="修改任务名称 · ' +
            esc(r.title) + '">' + $("renameTask").innerHTML + '</button>' : "") + "</div>",
      )
      .join("") || "<p>没有匹配的任务</p>";
  $("tasks")
    .querySelectorAll(".taskItem")
    .forEach((item, i) => {
      item.firstElementChild.onclick = () => choose(rs[i].id);
      const edit = item.querySelector(".pencil");
      if (edit) edit.onclick = () => editTitle(rs[i]);
    });
  return rs;
}
for (let key of ["machine", "runtime", "multi", "project", "search"])
  $(key).oninput = list;
function choose(v) {
  review.reset();
  if (v === id && rev) {
    $("chooser").hidden = true;
    return;
  }
  resetJoins();
  aliases.clear();
  const wasOverview = overview();
  glideState = null;
  folded.clear();
  packets = [];
  pendingSeek = null;
  pending = null;
  id = v;
  switchMode(wasOverview);
  textFrames.clear();
  textUntil = 0;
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
function embedded(key) {
  return readFromHost(key, pending?.rev ?? rev);
}
function localRead(key) {
  if (window.demoRead) return window.demoRead(key);
  return fetch("?" + encodeURIComponent(key), {
    signal,
    headers: rev ? { "If-None-Match": '"' + (pending?.rev ?? rev) + '"' } : {},
  });
}
// A normal poll appends to an unchanged prefix. Keep existing row identities
// and index only the suffix. Late inserts and corrections take the full path.
function acceptSnapshot(d) {
  if (overview()) acceptGroups(d);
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
  syncInfo = d.sync || null;
  refreshStatus();
  nodes = d.nodes;
  aliases = new Map(nodes.filter(n => n.nick).map(n => [n.path, n.nick]));
  rev = d.rev;
}
async function poll() {
  if (busy || signal.aborted) return;
  let key = id;
  busy = true;
  try {
    let r = await /*READ*/ localRead(key);
    if (board.dataset.hosted && [401, 403].includes(r.status)) {
      location.replace("/");
      return;
    }
    if (!r.ok && r.status !== 304) throw Error();
    if (signal.aborted) return;
    refreshStatus();
    if (key !== id) return;
    review.connection(true);
    if (r.status === 304) {
      review.unchanged();
      if (
        cursor === null &&
        !window.demo &&
        [...agents.values()].some(
          (n) =>
            n.status === "运行中" && Date.now() - Date.parse(n.last) > 300000,
        )
      )
        update();
      return;
    }
    const d = await r.json();
    if (key === id && d.sync) {
      syncInfo = d.sync;
      refreshStatus();
    }
    if (key !== id || signal.aborted) return;
    watchJoins(d, key);
    review.observe(d);
    if (
      cursor !== null &&
      (d.sync?.state === "查看权限失效" ||
        !d.rows.some((row) => row.id === id)) &&
      (overview()
        ? d.sync?.state === "查看权限失效" ||
          [...groups.values()].some(
            (g) => !d.rows.some((r) => r.id === g.row.id),
          )
        : rows.find((r) => r.id === id)?.origin === "server")
    ) {
      review.reset();
      tips.close();
      selected = null;
      focusId = "";
      pendingSeek = null;
      pending = null;
      cursor = null;
      playing = false;
      packets = [];
    }
    if (cursor !== null) {
      // Keep replay frozen while labels and their permissions follow the server.
      const incoming = new Map(d.rows.map((row) => [row.id, row]));
      let changed = false;
      for (const row of rows) {
        const next = incoming.get(row.id);
        if (next && (row.title !== next.title || row.renamed !== next.renamed ||
                     row.canRename !== next.canRename)) {
          row.title = next.title;
          row.renamed = next.renamed;
          row.canRename = next.canRename;
          changed = true;
        }
      }
      if (changed) {
        if (!$("chooser").hidden) list();
        update();
      }
      pending = d;
      return;
    }
    const entering = !rev && key;
    acceptSnapshot(d);
    if (entering) {
      reveal(cv);
      reveal($("title"));
    }
    const machines = new Map(
      rows.map((r) => [
        machineKey(r),
        r.origin === "server" ? r.deviceLabel + " · " + r.device : "本机",
      ]),
    );
    const sourcePicker = $("machine"),
      prior = sourcePicker.value;
    sourcePicker.replaceChildren(
      new Option("全部设备", ""),
      ...[...machines].map(([k, v]) => new Option(v, k)),
    );
    sourcePicker.value = machines.has(prior) ? prior : "";
    sourcePicker.hidden = machines.size < 2;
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
      width < 1280 &&
      $("dock").dataset.explicit !== "yes"
    )
      toggle(true);
    if (!overview() && (!key || !rows.some((r) => r.id === key))) {
      if (review.station && key) {
        review.missingLock();
        return;
      }
      const rs = list(),
        target =
          rows.find(
            (r) => encodeURIComponent(r.id) === location.hash.slice(1),
          ) ||
          rs[0] ||
          rows[0];
      if (target && target.id !== key) {
        choose(target.id);
        return;
      }
    }
    if (!$("chooser").hidden) list();
    update();
  } catch (err) {
    if (signal.aborted) return;
    review.connection(false);
    resetJoins();
    $("status").textContent = "连接中断";
    $("status").style.color = pink;
    console.warn(err);
  } finally {
    busy = false;
    if (!signal.aborted && key !== id && !rev) queueMicrotask(poll);
  }
}
function start() {
  poll();
  if (!window.demo) interval(poll, window !== parent ? 2500 : 1100);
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
  if (signal.aborted) return;
  stepGlide(ts);
  if (pixelRatio !== (devicePixelRatio || 1)) resize();
  flushSeek();
  const running = cursor === null || playing;
  const elapsed = Math.max(0, Math.min(75, ts - (lastFrame || ts)));
  if (!document.hidden && !reduced.matches) {
    if (running) motion += elapsed;
    layoutTime += elapsed;
  }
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
    if (demo.length) {
      const item = demo[demoIndex++ % demo.length];
      animateEvents([item]);
      if (overview()) {
        const g = groups.get(item.cluster);
        if (g) g.latest = item;
        updateGroups(item);
      }
    }
    lastDemo = motion;
  }
  const rate =
    ts < dirtyUntil ||
    glideState ||
    (!reduced.matches &&
      ((running && (packets.length || motion < textUntil)) ||
        layoutTime < layoutUntil))
      ? 0
      : running && !reduced.matches && nodes.some((a) => a.state === "运行中")
        ? 32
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
  on(board, event, invalidate, { passive: true });
on(document, "visibilitychange", invalidate);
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
  const focus = agents.get(focusId);
  const note = focus ? roleOf(focus) + " · " + focus.status : "";
  if (
    feedState.list === list &&
    feedState.count === count &&
    feedState.note === note &&
    feedState.limit === limit &&
    feedState.selected === selected
  )
    return;
  feedState = { list, count, limit, selected, note };
  scope
    .querySelectorAll("nav button")
    .forEach((b) => b.classList.toggle("on", b.textContent === panel));
  $("context").innerHTML =
    '<span class="cut">' +
    esc(focusId ? name(focusId) + (note ? " · " + note : "") : "全部节点") +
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
    (playing || scope.activeElement === $("tick"))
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
        (e.cluster ? groups.get(e.cluster)?.letter + " · " : "") +
        name(e.src) +
        (e.dst ? " → " + name(e.dst) : " · " + e.kind);
      row.querySelector("time").textContent = clock(e.time);
      row.querySelector("p").textContent = String(e.text ?? "").slice(0, 240);
      row.querySelector("summary").onclick = () => {
        selected = row.open ? null : e;
        if (!row.open) row.querySelector("pre").textContent = e.text;
        invalidate();
      };
      row.querySelector("button").onclick = () => {
        seek(i);
        reveal(cv);
      };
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
let summaryKey = "";
function stateSummary() {
  const groups = new Map();
  for (const agent of agents.values()) {
    const state = agent.status || "未知";
    if (!groups.has(state)) groups.set(state, []);
    groups.get(state).push(agent.path);
  }
  const key = JSON.stringify([...groups]);
  if (key === summaryKey) return;
  summaryKey = key;
  const rank = ["失败", "中断", "待同步", "运行中", "静默", "完成"];
  $("signals").replaceChildren(
    ...[...groups]
      .sort(([a], [b]) => rank.indexOf(a) - rank.indexOf(b))
      .map(([state, paths]) => {
        const button = document.createElement("button");
        button.textContent = paths.length + " " + state;
        button.style.setProperty("--c", stateColors[state] || "#7d8497");
        button.title = "定位下一位" + state + "的 Agent";
        button.onclick = () =>
          locate(paths[(paths.indexOf(focusId) + 1) % paths.length]);
        return button;
      }),
  );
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
  $("projectName").textContent = r?.project || "选择对话";
  const runtime = r?.runtime || "";
  const sourceIcon = $("sourceIcon");
  sourceIcon.hidden = !runtime;
  if (sourceIcon.dataset.runtime !== runtime) {
    sourceIcon.dataset.runtime = runtime;
    sourceIcon.innerHTML = runtime ? runtimeIcon(r) : "";
  }
  $("renameTask").hidden = !editable(r);
  if ($("heading").textContent !== (r?.title || "")) {
    $("heading").textContent = r?.title || "";
    reveal($("heading"), 3);
  }
  $("heading").title = r?.title || "";
  $("start").title = r?.stale ? "上次上报 " + date(r.seen * 1000) : "";
  $("start").textContent = r
    ? source(r) +
      (r.origin || window.demo ? "  /  " + machine(r) : "") +
      "  /  " +
      date(r.start) +
      "  /  " +
      (cursor === null ? "当前进度" : "历史回放")
    : "";
  $("source").hidden = !!(r?.origin || window.demo);
  if (overview()) $("projectName").textContent = "近期对话 · " + groups.size;
  $("empty").hidden = !!nodes.length;
  $("empty").textContent = r
    ? "正在载入任务…"
    : board.dataset.hosted
      ? "等待执行设备上报…"
      : macHost
        ? "暂无会话，按 ⌘K 选择对话"
        : "暂无会话，点击左上角选择对话";
  layout();
  tips.refresh();
  stateSummary();
  if (overview()) updateGroups();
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
  review.sync();
}
function seek(v) {
  review.endTrace();
  pendingSeek = null;
  packets = [];
  if (v === null && pending) {
    acceptSnapshot(pending);
    pending = null;
  }
  cursor = v;
  playing = false;
  scrubbing = v !== null;
  selected = null;
  update();
  scrubbing = false;
}
$("play").onclick = () => {
  if (review.station) return;
  review.endTrace();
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
interval(() => {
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
  glideState = null;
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
  } else {
    seek(null);
    reveal(cv);
  }
};
$("locate").onchange = (e) => locate(e.target.value);
scope.querySelectorAll("nav button").forEach(
  (b) =>
    (b.onclick = () => {
      panel = b.textContent;
      reveal($("feed"));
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
    location.pathname + "#" + encodeURIComponent(id),
    "_blank",
    "noopener,width=1260,height=820",
  );
if (window.demo) {
  $("source").textContent = "模拟数据";
  $("pop").hidden = true;
}
const macHost = navigator.userAgent.includes("FlowScopeMac");
if (macHost) {
  document.documentElement.classList.add("mac-host");
  board.querySelector(".actions").prepend($("status"));
}
if (window !== parent || macHost || /FlowScope(Pad|Phone)/.test(navigator.userAgent)) $("pop").hidden = true;

$("center").onclick = () => homeView();
const cv = $("space");
const tips = installTips(cv);
const review = installReview();
cv.onwheel = (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey || drag) return;
  stopGlide();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
  if (e.shiftKey && !e.deltaX) panTo(dx - e.deltaY * unit, dy);
  else panTo(dx - e.deltaX * unit, dy - e.deltaY * unit);
};
for (const gesture of ["gesturestart", "gesturechange"])
  cv.addEventListener(gesture, (e) => e.preventDefault(), { passive: false });
const relative = (e) => {
  const rect = board.getBoundingClientRect();
  return { clientX: e.clientX - rect.left, clientY: e.clientY - rect.top };
};
const hit = (event) => {
  const e = relative(event);
  return hits.findLast(
    (h) =>
      Math.abs(e.clientX - ox - h.x) < h.w / 2 &&
      Math.abs(e.clientY - oy - h.y) < h.h / 2 &&
      (!h.hex ||
        Math.abs(e.clientX - ox - h.x) / Math.sqrt(3) +
          Math.abs(e.clientY - oy - h.y) <=
          h.h / 2),
  );
};
cv.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  stopGlide();
  scope.activeElement?.blur();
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
  if (e.pointerType === "touch") return;
  const h = hit(e);
  cv.style.cursor = h ? "pointer" : "grab";
  tips.preview(h?.hex ? h.path : "");
};
cv.onpointercancel = (e) => {
  if (e.pointerId === drag?.[4]) {
    drag = null;
    cv.style.cursor = "grab";
  }
};
function foldBranch(path) {
  const branch = agents.get(path);
  if (!branch) return;
  if (folded.has(path)) folded.delete(path);
  else folded.add(path);
  focusId = "";
  selected = null;
  // Keep the branch under the pointer while its children relayout.
  const x = ox + branch.px, y = oy + branch.py;
  centerOn(path);
  panTo(x - ox - branch.x, y - oy - branch.y);
  update();
}
cv.onpointerup = (e) => {
  if (!drag || e.pointerId !== drag[4]) return;
  drag = null;
  cv.style.cursor = "grab";
  if (dragged) return;
  review.endTrace();
  let h = hit(e);
  if (h?.group) {
    selectGroup(h.group);
    return;
  }
  if (overview() && h?.path)
    currentGroup = agents.get(h.path)?.cluster || currentGroup;
  if (h?.fold && agents.has(h.path)) return foldBranch(h.path);
  if (h?.hex) return tips.show(h.path);
  if (review.station && h?.e) return locate(h.e.src);
  selected = h?.e || null;
  focusId = h?.path === focusId ? "" : h?.path || "";
  if (h) {
    $("dock").dataset.explicit = "yes";
    toggle(false);
    panel = h.e ? (h.e.dst ? "通信" : "工具") : "全部";
  }
  if (selected) {
    if (overview() && selected.cluster) currentGroup = selected.cluster;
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
on(window, "keydown", (e) => {
  if (e.key === "Escape" && !scope.querySelector("dialog[open]")) {
    if (review.escape()) return;
    const hadTip = !$("agentTip").hidden;
    tips.close();
    if (hadTip) return;
    $("chooser").hidden = true;
    focusId = "";
    selected = null;
    update();
  }
  if (e.code === "Space" && e.target === document.body && !review.station) {
    e.preventDefault();
    $("play").click();
  }
});
const observer = new ResizeObserver(() => {
  if (width !== board.clientWidth || height !== board.clientHeight) resize();
});
observer.observe(board);
on(reduced, "change", () => {
  if (reduced.matches) {
    for (const a of board.getAnimations({ subtree: true })) a.cancel();
    packets = [];
    glideState = null;
    textFrames.clear();
    layoutUntil = textUntil = 0;
    for (const n of agents.values()) {
      n.fromX = n.x;
      n.fromY = n.y;
    }
    camera();
  }
  invalidate();
});
installConsole();
switchMode(false);
window.flowShowMode = (mode) => {
  if (overview() !== (mode === "overview"))
    $(mode === "overview" ? "swarm" : "single").click();
};
requestAnimationFrame(frame);
/*CHECK*/
on(window, "pagehide", (e) => {
  if (!e.persisted) {
    lifecycle.abort();
    observer.disconnect();
  }
});
return { start, choose };
