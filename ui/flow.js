// Cubic interpolation adapted from ui/vendor/draw-edges.ts (Apache-2.0).
// The canvas needs only this helper from the original drawing modules.
function bezierPoint(t, p0, p1, p2, p3) {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}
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
  等待确认: "#bf721b",
  已请求: gold,
  已返回: mint,
  运行中: mint,
  完成: cyan,
  失败: pink,
  中断: "#b56a32",
  静默: "#7d8497",
  待同步: "#ac8144",
};
function color(e) {
  if (e.kind === "等待确认") return stateColors.等待确认;
  if (e.kind === "调用" || e.kind === "工具") return gold;
  if (e.kind === "调用中断") return stateColors.中断;
  if (e.kind === "调用失败" || e.kind === "失败") return pink;
  if (e.kind === "派工") return purple;
  return e.dst && e.kind !== "回传" && e.kind !== "返回" ? cyan : mint;
}
scope
  .querySelectorAll("[data-icon]")
  .forEach((b) => (b.innerHTML = icon(b.dataset.icon)));
const appImages = Object.create(null);
function appImage(runtime) {
  if (!Object.hasOwn(brands, runtime)) return null;
  if (appImages[runtime]) return appImages[runtime];
  const t = scope.createElement("template");
  t.innerHTML = brands[runtime];
  const img = new Image();
  img.onload = img.onerror = () => { if (!signal.aborted) invalidate(); };
  img.src = t.content.firstElementChild.src;
  appImages[runtime] = img;
  return img;
}
function runtimeIcon(row) {
  const runtime = row?.runtime || "codex";
  if (Object.hasOwn(brands, runtime)) return brands[runtime];
  return '<span class="cliIcon" style="--cli:' + harnessTint(runtime) +
    '" aria-hidden="true">' + runtimeMark(runtime) + '</span>';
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
  showTools = false;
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
const reveals = new WeakMap();
function reveal(element, offset = 7) {
  if (reduced.matches || !element.animate) return;
  // A second update during entry should not flash back to the first frame.
  // Individual translate leaves any CSS positioning transform intact.
  if (reveals.get(element)?.playState === "running") return;
  const transition = element.animate(
    [
      { opacity: 0.28, translate: "0 " + offset + "px" },
      { opacity: 1, translate: "0 0" },
    ],
    { duration: 180, easing: "cubic-bezier(.2,.7,.25,1)" },
  );
  reveals.set(element, transition);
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
  activityTip.clear();
  tips.close();
  ox += x - dx;
  oy += y - dy;
  dx = x;
  dy = y;
  invalidate();
}
// Reuse geometry during replay. Reading offsets after each DOM change
// otherwise makes the browser lay out the whole board multiple times per seek.
let dockWidth = 0, scrubWidth = 0;
function camera() {
  const side = board.hasAttribute('data-map') || $("dock").hidden || small() ? 0 : (dockWidth ||= $("dock").offsetWidth) + 24;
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
    height / 2 - spotlight.lift +
    dy -
    (anchor?.y ?? 0) -
    (macHost && overview() && !anchor ? 22 : 0);
  // A hinge is an obstacle to the focused node, never a canvas boundary.
  // Offset the camera origin only. Manual panning retains its full range.
  const hinge = board.mapHinge;
  if (hinge?.book) {
    const target = agents.get(anchorPath) || agents.get(focusId) || root;
    const x = ox - dx + (target?.x ?? 0);
    if (x > hinge.near - 56 && x < hinge.far + 56)
      ox += (x <= (hinge.near + hinge.far) / 2 ? hinge.near - 62 : hinge.far + 62) - x;
  } else if (hinge) {
    oy += (hinge.near - height) / 2;
  }
  if (glideState) {
    glideState.tx = ox;
    glideState.ty = oy;
    stepGlide(performance.now());
  }
  $("toggle").classList.toggle("on", !$("dock").hidden);
  $("toggle").setAttribute("aria-pressed", String(!$("dock").hidden));
}
let glideState = null;
function glide(change) {
  const x = ox,
    y = oy;
  glideState = null;
  change();
  invalidate();
  const distance = Math.hypot(ox - x, oy - y);
  if (reduced.matches || !agents.size || distance < 1) return;
  if (distance > Math.max(width, height) * 2) {
    reveal(cv);
    return;
  }
  glideState = { x, y, tx: ox, ty: oy, start: performance.now() };
  ox = x;
  oy = y;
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
    if (g.tip && focusId === g.tip) tips.show(g.tip);
    trail.edge();
  }
}
let pixelRatio = 1, canvasTop = 0;
function resize() {
  activityTip.clear();
  tips.close();
  glideState = null;
  width = board.clientWidth;
  height = board.clientHeight;
  canvasTop = macHost ? board.offsetTop : 0;
  dockWidth = scrubWidth = 0;
  if (!width || !height) return;
  const native = devicePixelRatio || 1;
  const d = Math.max(
    native,
    Math.min(2, Math.sqrt(6000000 / (width * (height + canvasTop)))),
  );
  pixelRatio = native;
  // Reassigning even an identical dimension discards the high-DPI buffer.
  const surface = $("space");
  if (surface.width !== Math.round(width * d))
    surface.width = Math.round(width * d);
  const pixels = Math.round((height + canvasTop) * d);
  if (surface.height !== pixels) surface.height = pixels;
  invalidate();
  if (overview() && graph) layout();
  else camera();
  timeline();
}
function toggle(v) {
  if (!v && board.classList.contains("station")) return;
  if ($("dock").hidden === v) return;
  $("dock").hidden = v;
  // Drop rows as soon as the inspector closes, even when the stream is idle.
  feed();
  if (!v) {
    reveal($("dock"));
  }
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
  return harnessName(r?.runtime || "codex");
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
  const headers = {"Content-Type":"application/json", "X-RelayComb":"rename"};
  if (board.dataset.view) headers["X-RelayComb-View"] = board.dataset.view;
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
// A hidden picker should not create hundreds of buttons, icons and listeners.
let pickerRows;
function refreshPickers() {
  if (pickerRows === rows) return;
  pickerRows = rows;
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
}
function matchingRows() {
  const query = $("search").value.toLowerCase();
  const device = $("machine").value, runtime = $("runtime").value;
  const project = $("project").value, multi = $("multi").checked;
  return rows.filter(r =>
    (!device || machineKey(r) === device) &&
    (runtime === "all" || runtime === (r.runtime || "codex")) &&
    (project === "all" || r.cwd === project) &&
    (!multi || r.count > 1) &&
    (!query || (r.title + r.project + r.cwd + machine(r)).toLowerCase().includes(query))
  );
}
const tasks = $("tasks");
let matches = [], rendered = 0;
function rowLabel(r) {
  return JSON.stringify([r.id, r.id === id, r.title, r.runtime, machine(r),
                         r.start, r.count, r.project, editable(r)]);
}
function moreTasks(count = 40) {
  const batch = matches.slice(rendered, rendered + count);
  if (!batch.length) return;
  tasks.insertAdjacentHTML("beforeend", batch.map((r) =>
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
    " 节点　" +
    esc(r.project) +
    "</small></button>" +
    (editable(r) ? '<button class="pencil" title="修改任务名称" aria-label="修改任务名称 · ' +
      esc(r.title) + '">' + $("renameTask").innerHTML + '</button>' : "") + "</div>"
  ).join(""));
  for (const row of batch) {
    const item = tasks.children[rendered++];
    item.task = row;
    item.labelKey = rowLabel(row);
  }
}
function list(preserve = false) {
  refreshPickers();
  matches = matchingRows();
  const count = preserve ? Math.max(rendered, 40) : 40;
  // Retain keyboard focus and the loaded pages during live polling. Labels
  // can change in-place during replay, so compare with what was rendered.
  if (preserve && rendered && Math.min(matches.length, count) === rendered &&
      matches.slice(0, rendered).every((r, i) => rowLabel(r) === tasks.children[i].labelKey)) {
    for (let i = 0; i < rendered; i++) tasks.children[i].task = matches[i];
    return;
  }
  const chooser = $("chooser");
  const top = preserve ? chooser.scrollTop : 0;
  const focus = preserve && scope.activeElement?.closest(".taskItem");
  const taskId = focus?.task?.id;
  const pencil = focus && scope.activeElement.matches(".pencil");
  rendered = 0;
  tasks.innerHTML = matches.length ? "" : "<p>没有匹配的任务</p>";
  moreTasks(count);
  if (taskId) {
    const i = matches.findIndex(row => row.id === taskId);
    tasks.children[i]?.querySelector(pencil ? ".pencil" : ".openTask")?.focus({preventScroll:true});
  }
  chooser.scrollTop = top;
}
function refreshList() {
  if (!$("chooser").hidden) list(true);
  else if (syncInfo?.state === "查看权限失效") {
    matches = [];
    rendered = 0;
    tasks.replaceChildren();
    refreshPickers();
  }
}
on($("chooser"), "scroll", ({currentTarget: el}) => {
  if (rendered < matches.length && el.scrollHeight - el.scrollTop - el.clientHeight < 480) moreTasks();
}, {passive:true});
on(tasks,"focusin",e=>{
  if (e.target.closest(".taskItem") === tasks.lastElementChild) moreTasks();
});
on(tasks,"click",e=>{
  const row = e.target.closest(".taskItem")?.task;
  if (!row) return;
  if (e.target.closest(".openTask")) choose(row.id);
  else if (e.target.closest(".pencil")) editTitle(row);
});
for (let key of ["machine", "runtime", "multi", "project", "search"])
  $(key).oninput = () => list();
function clearGeometry() {
  hiveLayoutCache.length = 0;
  corridors.clear();
}
signal.addEventListener("abort", clearGeometry, {once:true});
function choose(v) {
  trail.reset();
  nodeNavigator.close();
  activityTip.clear();
  if (v === id && rev) {
    $("chooser").hidden = true;
    return;
  }
  review.reset();
  spotlight.reset();
  // Superseded HTTP reads must not hold the next selection behind a slow poll.
  activeRead?.abort();
  resetJoins();
  aliases.clear();
  const wasOverview = overview();
  glideState = null;
  folded.clear();
  packets = [];
  resetDrag();
  pendingSeek = null;
  pending = null;
  id = v;
  switchMode(wasOverview);
  clearGeometry();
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
let activeRead = null, initialRetry = null;
signal.addEventListener("abort", () => clearTimeout(initialRetry), {once:true});
signal.addEventListener("abort", () => activeRead?.abort(), {once:true});
function localRead(key) {
  if (window.demoRead) return window.demoRead(key);
  activeRead = new AbortController();
  return fetch("?" + encodeURIComponent(key), {
    signal: activeRead.signal,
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
    // A correction may remove previously shared text. Never replay a backfill
    // as current speech, or retain a caption from the discarded snapshot.
    activityTip.clear();
    if (rev) animateEvents(arrivals(events, next), events.at(-1)?.time);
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
    // The loopback collector can return the first task and index in one read.
    // Embedded clients, explicit deep links and SSH retain their existing protocol.
    const first = !key && !location.hash && board.dataset.settings && !window.demo;
    const r = first ? await localRead("@first:") : await /*READ*/ localRead(key);
    if (activeRead?.signal.aborted || signal.aborted) return;
    if (board.dataset.hosted && [401, 403].includes(r.status)) {
      activityTip.clear();
      operations.reset();
      spotlight.reset();
      review.reset();
      budgets.update({state:"查看权限失效"});
      location.replace("/");
      return;
    }
    if (!r.ok && r.status !== 304) throw Error();
    if (key !== id) return;
    review.connection(true);
    if (r.status === 304) {
      refreshStatus();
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
    if (activeRead?.signal.aborted || signal.aborted || key !== id) return;
    if (first && d.rows.length && d.nodes.length) {
      key = id = d.rows[0].id;
      rev = 0;
    } else if (board.dataset.settings && !initialRetry && d.sync?.state === "连接中" && !d.rows.length) {
      // One early loopback check for a slow first pull. The worker alone
      // contacts the remote server and subsequent polls keep their cadence.
      initialRetry = setTimeout(poll, 100);
    }
    const enteringServer = d.sync?.mode === "server" && syncInfo?.mode !== "server";
    if (cursor !== null && d.sync) {
      syncInfo = d.sync;
      refreshStatus();
    }
    budgets.update(d.sync);
    watchJoins(d, key);
    review.observe(d);
    const sourceRestricted = d.sync?.state === "查看权限失效" ||
      (d.sync?.mode === "server" && rows.some(r => r.origin === "local" || !r.origin));
    if (sourceRestricted) {
      nodeNavigator.close();
      // Clear private drafts on revocation or a source transition. A later
      // snapshot in the same mode may contain new watched activity.
      if (enteringServer || d.sync?.state === "查看权限失效") review.reset();
      operations.reset();
      spotlight.reset();
      if (editor.open) editor.close();
      tasks.replaceChildren();
      matches = [];
      rendered = 0;
    }
    if (cursor !== null && (sourceRestricted || (overview()
        ? [...groups.values()].some(g => !d.rows.some(r => r.id === g.row.id))
        : rows.some(r => r.id === id && r.origin === "server") &&
          !d.rows.some(r => r.id === id)))) {
      review.reset();
      tips.close();
      selected = null;
      focusId = "";
      resetDrag();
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
        refreshList();
        update();
      }
      pending = d;
      return;
    }
    const entering = !rev && key;
    acceptSnapshot(d);
    if (bookmark.restore()) return;
    if (sourceRestricted) {
      nodeNavigator.close();
      activityTip.clear();
      refreshPickers();
    }
    if (entering) {
      reveal(cv);
      reveal($("title"));
    }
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
      refreshPickers();
      const rs = matchingRows(),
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
    refreshList();
    update();
    operations.refresh();
    spotlight.live();
  } catch (err) {
    if (signal.aborted || activeRead?.signal.aborted || key !== id) return;
    activityTip.clear();
    review.connection(false);
    resetJoins();
    $("status").textContent = "连接中断";
    $("status").style.color = pink;
    console.warn(err);
  } finally {
    const cancelled = activeRead?.signal.aborted;
    activeRead = null;
    busy = false;
    if (!signal.aborted && (cancelled || key !== id) && !rev) queueMicrotask(poll);
  }
}
function start() {
  poll();
  if (!window.demo) interval(poll, window !== parent ? 2500 : 1100);
}
// One outstanding callback per canvas. Sleep until a real visual change
// when paused, offscreen, or showing only settled nodes.
let frameHandle = null, lastFrame = 0, dirty = false, surfaceLost = false;
function requestFrame() {
  if (frameHandle === null && !surfaceLost && !document.hidden && !signal.aborted)
    frameHandle = requestAnimationFrame(frame);
}
function invalidate() {
  dirty = true;
  requestFrame();
}
function suspend() {
  if (frameHandle !== null) cancelAnimationFrame(frameHandle);
  frameHandle = null;
  lastFrame = 0;
}
signal.addEventListener("abort", suspend, {once:true});
const dragPauseMs = 140, previewRows = 3;
let pendingSeek = null, lastDragInput = -Infinity, restoreFeed = null;
function resetDrag() {
  clearTimeout(restoreFeed);
  restoreFeed = null;
  lastDragInput = -Infinity;
}
function finishDrag() {
  const previewing = restoreFeed !== null;
  resetDrag();
  flushSeek();
  if (feedState.preview) feed();
  if (previewing) invalidate();
}
signal.addEventListener("abort", resetDrag, {once:true});
function flushSeek() {
  if (pendingSeek !== null) {
    const v = pendingSeek;
    pendingSeek = null;
    if (v !== cursor || playing || selected) seek(v);
  }
}
function frame(ts) {
  if (signal.aborted || document.hidden || surfaceLost) return suspend();
  const moving = !!glideState || layoutTime < layoutUntil || motion < textUntil;
  stepGlide(ts);
  if (pixelRatio !== (devicePixelRatio || 1)) resize();
  flushSeek();
  advancePlayback(ts);
  const running = cursor === null || playing;
  const elapsed = Math.max(0, Math.min(75, ts - (lastFrame || ts)));
  if (!reduced.matches) {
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
        spotlight.live(item);
      }
    }
    lastDemo = motion;
  }
  if (dirty || glideState || (!reduced.matches &&
      (moving || (running && packets.length)))) {
    dirty = false;
    paint(motion);
  }
  frameHandle = null;
  if (dirty || playing || glideState || (!reduced.matches &&
      (layoutTime < layoutUntil || (running && (packets.length ||
        motion < textUntil || (window.demo && endIndex)))))) {
    requestFrame();
  } else lastFrame = 0;
}
on(window, "resize", invalidate, {passive:true});
on(document, "visibilitychange", () => {
  if (document.hidden) suspend();
  else {
    if (playing) lastStep = performance.now();
    invalidate();
  }
});
let barData,
  displayedPlaying,
  barBins = 0;
function timeline() {
  spotlight.tracks();
  const n = events.length,
    i = cursor ?? n - 1;
  $("tick").max = Math.max(0, n - 1);
  $("tick").value = i;
  $("head").style.left = (n < 2 ? 100 : (100 * i) / (n - 1)) + "%";
  if (!scrubWidth) scrubWidth = $("scrub").clientWidth;
  const bins = Math.max(
      8,
      Math.min(Math.floor(scrubWidth / 5), Math.max(22, n)),
    ),
    start = Date.parse(events[0]?.time),
    lastBin = bins - 1;
  if (barData !== events || barBins !== bins) {
    barData = events;
    barBins = bins;
    const groups = Array.from({ length: bins }, () => []);
    events.forEach((e, k) =>
      groups[Math.min(lastBin, Math.floor((k * bins) / n))].push(e),
    );
    $("bars").innerHTML = groups
      .map((g, j) => {
        const pending = g.find(x => x.kind === "等待确认"),
          reply = g.find(x => (x.kind === "回传" || x.kind === "返回") &&
            x.dst && x.dst === x.src.slice(0,x.src.lastIndexOf("/"))),
          e = pending || reply || g.find(x => x.dst) || g.find(x => x.kind !== "工具") || g[0],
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
          '<i class="' + (pending ? 'pending' : reply ? 'return' : '') + '" style="height:' +
          h +
          "px;--c:" +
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
  if (displayedPlaying !== playing) {
    $("play").innerHTML = icon(
      playing ? "M5 4h3v12H5zM12 4h3v12h-3z" : "M6 3l10 7L6 17z",
    );
    displayedPlaying = playing;
  }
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
  expanded = new WeakSet(),
  feedScrolled = false;
on($("feed"), "scroll", e => { feedScrolled = e.target.scrollTop !== 0; }, {passive:true});
function feed() {
  // A collapsed inspector has no readers. Discard the old selection and
  // rows, especially when seeking back across a private event or signing out.
  if ($("dock").hidden) {
    if (feedState.list) {
      for (const row of $("feed").querySelectorAll("details")) {
        if (row.open) expanded.add(row.event);
        else expanded.delete(row.event);
      }
      $("feed").replaceChildren();
      $("context").replaceChildren();
      feedState = {};
      feedScrolled = false;
    }
    return;
  }
  const list = historyIndex.paths.get(focusId)?.[panel] || [];
  const count = before(list, endIndex);
  // During a dense slider drag, project just the newest three rows at the
  // current cursor. Never leave future messages on screen while moving back.
  const preview = scrubbing && restoreFeed !== null && count > previewRows;
  const visibleLimit = preview ? previewRows : limit;
  const focus = agents.get(focusId);
  const note = focus ? roleOf(focus) + " · " + focus.status : "";
  if (
    feedState.list === list &&
    feedState.count === count &&
    feedState.note === note &&
    feedState.limit === visibleLimit &&
    feedState.selected === selected
  )
    return;
  feedState = { list, count, limit: visibleLimit, selected, note, preview };
  scope
    .querySelectorAll("nav button")
    .forEach((b) => b.classList.toggle("on", b.textContent === panel));
  $("context").innerHTML =
    '<span class="cut">' +
    esc(focusId ? name(focusId) + (note ? " · " + note : "") : "全部节点") +
    " · " +
    count +
    ' 条</span><span class="space"></span>' +
    (focusId ? "<button>清除 ×</button>" :
      preview ? "<small>预览最近 " + previewRows + " 条</small>" : "<small>最新在前</small>");
  if (focusId)
    $("context").querySelector("button").onclick = () => {
      focusId = "";
      selected = null;
      update();
    };
  const container = $("feed");
  const offsets = list.slice(Math.max(0, count - visibleLimit), count).reverse();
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
    feedScrolled && cursor !== null &&
    !selected &&
    (playing || scope.activeElement === $("tick"))
  ) {
    container.scrollTop = 0;
    feedScrolled = false;
  }
  if (!feed.ui) {
    const template = document.createElement("template");
    template.innerHTML = '<details><summary><div class="row"><b></b><span class="space"></span><time></time></div><p></p></summary><pre></pre><button>定位到此刻 ↗</button></details>';
    const more = document.createElement("button");
    more.textContent = "加载更多";
    more.onclick = () => { limit += 40; feed(); };
    on(container, "click", ev => {
      const row = ev.target.closest("details");
      if (!row?.event) return;
      if (ev.target.closest("summary")) {
        selected = row.open ? null : row.event;
        if (!row.open) row.parts.pre.textContent = row.event.text;
        invalidate();
      } else if (ev.target.closest("button")) {
        seek(row.seekIndex);
        reveal(cv);
      }
    });
    feed.ui = { template, more };
  }
  const {template, more} = feed.ui;
  // Recycle only within this pass. Never retain detached events or previews.
  const pool = new Map(), spare = [];
  const keep = new Set(offsets.map(i => events[i]));
  for (let row = container.firstElementChild, next; row; row = next) {
    next = row.nextElementSibling;
    if (row === more) continue;
    if (!row.event) { row.remove(); continue; }
    if (row.open) expanded.add(row.event);
    else expanded.delete(row.event);
    if (keep.has(row.event)) pool.set(row.event, row);
    else { row.remove(); spare.push(row); }
  }
  let anchor = container.firstElementChild;
  for (const i of offsets) {
    const e = events[i];
    let row = pool.get(e);
    if (!row) {
      row = spare.pop();
      if (!row) {
        row = template.content.firstElementChild.cloneNode(true);
        const [summary, pre] = row.children, [top, message] = summary.children;
        row.parts = {title:top.firstElementChild, time:top.lastElementChild, message, pre};
      }
      row.open = false;
      row.event = e;
      row.style.setProperty("--c", color(e));
      const {title,time,message,pre} = row.parts;
      title.textContent = (e.cluster ? groups.get(e.cluster)?.letter + " · " : "") + activity(e);
      time.textContent = clock(e.time);
      message.textContent = invocationLabel(e) || String(e.text ?? "").slice(0, 240);
      pre.textContent = "";
    }
    row.seekIndex = i;
    if (!row.open && (e === selected || expanded.has(e))) {
      row.open = true;
      row.parts.pre.textContent = e.text;
    }
    if (row !== anchor) container.insertBefore(row, anchor);
    anchor = row.nextElementSibling;
  }
  if (!preview && count > limit) {
    if (more.parentNode !== container) container.append(more);
  } else more.remove();
  if (!count) container.innerHTML = '<p class="sub">暂无记录，试试「全部」。</p>';
}
let summaryKey = "", displayedStats = "";
function cellState(a) {
  return !a.cli && a.depth && a.status === "完成" && a.replyIndex >= 0 ? "已回传" : a.status;
}
// Project only the current playback instant, including the children of a folded
// branch. Opening the directory is the only reason to materialize these rows.
function directoryItems() {
  const items = [];
  const current = rows.find(row => row.id === id);
  for (const a of agents.values()) {
    const cluster = groups.get(a.cluster);
    const row = cluster?.row || current;
    const add = node => {
      const runtime = node.cli || node.runtime || row?.runtime || "codex";
      const label = name(node.path);
      const state = cellState(node) || "未知";
      items.push({
        id:node.path, label,
        status:cursor === null && row?.stale && ["运行中","等待确认"].includes(state) ? "待同步" : state,
        group:(cluster ? cluster.letter + " · " : "") + harnessName(runtime),
      });
    };
    add(a);
    a.concealed?.forEach(add);
  }
  return items;
}
function revealNode(path) {
  if (!graph?.representative.has(path)) return;
  $("chooser").hidden = true;
  if (small() && !board.dataset.fold) toggle(true);
  locate(path, true);
  if (glideState) glideState.tip = path;
  else if (agents.has(path)) tips.show(path);
}
const attention = { awaiting: [], returned: [] };
for (const key of Object.keys(attention)) {
  $(key).onclick = () => {
    const paths = attention[key];
    if (!paths.length) return;
    const path = paths[(paths.indexOf(focusId) + 1) % paths.length];
    revealNode(path);
  };
}
function stateSummary() {
  const byState = new Map(), waiting = [], returned = [];
  const current = !overview() && rows.find(row => row.id === id);
  function count(node, stale) {
    if (!stale && node.status === "等待确认") waiting.push(node.path);
    if (node.replyIndex >= 0) returned.push(node);
  }
  for (const agent of agents.values()) {
    const state = agent.status || "未知";
    if (!byState.has(state)) byState.set(state, []);
    byState.get(state).push(agent.path);
    const stale = cursor === null && (current || groups.get(agent.cluster)?.row)?.stale;
    count(agent, stale);
    if (agent.concealed) for (const hidden of agent.concealed) count(hidden, stale);
  }
  attention.awaiting = waiting;
  attention.returned = returned.sort((a,b) => b.replyIndex - a.replyIndex).map(a => a.path);
  $("dispatch").hidden = !agents.size;
  for (const [key, paths] of Object.entries(attention)) {
    const button = $(key), count = button.querySelector("b");
    if (count.textContent === String(paths.length)) continue;
    count.textContent = paths.length;
    button.disabled = !paths.length;
    if (!scrubbing && paths.length) reveal(count, 3);
  }
  const key = JSON.stringify([...byState]);
  if (key === summaryKey) return;
  summaryKey = key;
  const rank = ["等待确认", "失败", "中断", "待同步", "运行中", "已请求", "静默", "已返回", "完成"];
  $("signals").replaceChildren(
    ...[...byState]
      .sort(([a], [b]) => rank.indexOf(a) - rank.indexOf(b))
      .map(([state, paths]) => {
        const button = document.createElement("button");
        button.textContent = paths.length + " " + state;
        button.style.setProperty("--c", stateColors[state] || "#7d8497");
        button.title = "定位下一个" + state + "的节点";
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
  const startLabel = r
    ? source(r) +
      (r.origin || window.demo ? "  /  " + machine(r) : "") +
      "  /  " +
      date(r.start) +
      "  /  " +
      (cursor === null ? "当前进度" : "历史回放")
    : "";
  if ($("start").textContent !== startLabel) $("start").textContent = startLabel;
  $("source").hidden = !!(r?.origin || window.demo);
  $("empty").hidden = !!nodes.length;
  const emptyLabel = r
    ? "正在载入任务…"
    : syncInfo?.mode === "server" && syncInfo.state !== "已同步"
      ? syncInfo.state === "连接中" ? "正在读取服务器快照…" : syncInfo.state
      : board.dataset.hosted || syncInfo?.mode === "server"
        ? "等待执行设备上报…"
        : macHost
          ? "暂无会话，按 ⌘K 选择对话"
          : "暂无会话，点击左上角选择对话";
  if ($("empty").textContent !== emptyLabel) $("empty").textContent = emptyLabel;
  layout();
  spotlight.refresh();
  tips.refresh();
  stateSummary();
  trail.refresh();
  bookmark.schedule();
  if (overview()) updateGroups();
  let cliCount = 0;
  for (const node of agents.values()) if (node.cli) cliCount++;
  const stats = [
    [agents.size - cliCount, "Agent", cyan],
    ...(cliCount ? [[cliCount, "CLI", purple]] : []),
    [before(total.通信, endIndex), "通信", mint],
    [before(total.工具, endIndex), "工具", gold],
  ]
    .map(
      ([n, k, c]) =>
        '<span><i style="--c:' + c + '"></i><b>' + n + "</b> " + k + "</span>",
    )
    .join("");
  if (stats !== displayedStats) {
    $("stats").innerHTML = stats;
    displayedStats = stats;
  }
  feed();
  timeline();
  review.sync();
  toolbar.refresh(r);
}
function seek(v) {
  if (v !== null) spotlight.follow(false);
  const restoring = v === null && pending;
  review.endTrace();
  pendingSeek = null;
  packets = [];
  if (v === null && pending) {
    acceptSnapshot(pending);
    refreshList();
    pending = null;
  }
  cursor = v;
  activityTip.clear();
  playing = false;
  scrubbing = v !== null;
  selected = null;
  update();
  scrubbing = false;
  if (restoring) operations.refresh();
}
$("play").onclick = () => {
  if (review.station) return;
  spotlight.follow(false);
  review.endTrace();
  if (!events.length) return;
  if (!playing && (cursor === null || cursor >= events.length - 1)) {
    activityTip.clear();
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
// Follow the display clock instead of quantizing every replay step to a
// 45ms polling tick. Keep fractional timing without skipping slow frames.
function advancePlayback(ts) {
  if (!playing) return;
  const delay = cursor === events.length - 1 ? 1350 : 900 / speed;
  if (ts - lastStep < delay) return;
  lastStep = ts - lastStep >= 2 * delay ? ts : lastStep + delay;
  if (cursor >= events.length - 1) playing = false;
  else {
    cursor++;
    animateEvents([events[cursor]]);
  }
  update();
}
$("tick").oninput = (e) => {
  stopGlide();
  const now = performance.now();
  if (nodes.length >= 100 && now - lastDragInput < dragPauseMs) {
    clearTimeout(restoreFeed);
    restoreFeed = setTimeout(finishDrag, dragPauseMs);
  }
  lastDragInput = now;
  pendingSeek = +e.target.value;
  playing = false;
  invalidate();
  $("head").style.left =
    (100 * pendingSeek) / Math.max(1, events.length - 1) + "%";
};
$("tick").onchange = finishDrag;
on($("tick"), "pointercancel", finishDrag);
on($("tick"), "blur", finishDrag);
$("live").onclick = () => {
  spotlight.follow(false);
  if (cursor === null && events.length) {
    cursor = events.length - 1;
    playing = false;
    timeline();
  } else {
    seek(null);
    reveal(cv);
  }
};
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
  $("tools").setAttribute("aria-pressed", String(showTools));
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
const macHost = /RelayCombMac/.test(navigator.userAgent);
if (macHost) {
  document.documentElement.classList.add("mac-host");
  board.classList.add("mac-host");
  board.querySelector(".actions").prepend($("status"));
}
if (window !== parent || macHost || /RelayComb(Pad|Phone)/.test(navigator.userAgent)) $("pop").hidden = true;

$("center").onclick = () => homeView();
const cv = $("space");
const trail = installTrail();
const bookmark = installBookmark();
on(cv, "pointerup", () => trail.edge());
const activityTip = installActivityTip();
const tips = installTips(cv);
const review = installReview();
const toolbar = installToolbar();
const spotlight = installSpotlight();
const nodeNavigator = makeNodeNavigator({
  root:$("nodeDirectory"), getItems:directoryItems, select:revealNode, signal,
});
on($("locate"), "click", () => {
  tips.close();
  activityTip.clear();
  $("chooser").hidden = true;
  nodeNavigator.open();
});
// A 2D context may be discarded under memory pressure on mobile. Leave the
// model and the camera intact, and rebuild raster assets only after recovery.
function releaseSurfaces() {
  shellCache.clear();
  iconCache.clear();
  hits = [];
}
on(cv, "contextlost", () => {
  surfaceLost = true;
  suspend();
  releaseSurfaces();
});
on(cv, "contextrestored", () => {
  surfaceLost = false;
  if (playing) lastStep = performance.now();
  invalidate();
});
signal.addEventListener("abort", releaseSurfaces, {once:true});
cv.onwheel = (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey || drag) return;
  spotlight.follow(false);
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
  spotlight.follow(false);
  stopGlide();
  scope.activeElement?.blur();
  cv.setPointerCapture(e.pointerId);
  drag = [e.clientX, e.clientY, dx, dy, e.pointerId, hit(e)?.path];
  invalidate();
  dragged = false;
  $("chooser").hidden = true;
  cv.style.cursor = "grabbing";
};
function dragTo(e) {
  if (e.pointerId !== drag[4]) return;
  const x = e.clientX - drag[0], y = e.clientY - drag[1];
  if (Math.hypot(x, y) > 3) dragged = true;
  if (dragged) panTo(drag[2] + x, drag[3] + y);
}
cv.onpointermove = (e) => {
  if (drag) return dragTo(e);
  if (e.pointerType === "touch") return;
  const h = hit(e);
  cv.style.cursor = h ? "pointer" : "grab";
  tips.preview(h?.hex ? h.path : "");
};
cv.onpointercancel = cv.onlostpointercapture = (e) => {
  if (e.pointerId === drag?.[4]) {
    drag = null;
    dragged = false;
    invalidate();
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
  // A seek or poll can rebuild the branch before its first paint.
  // Anchor to the pending frame in that case, never pan to NaN.
  const x = ox + (branch.px ?? branch.fromX), y = oy + (branch.py ?? branch.fromY);
  centerOn(path);
  panTo(x - ox - branch.x, y - oy - branch.y);
  update();
}
cv.onpointerup = (e) => {
  if (!drag || e.pointerId !== drag[4]) return;
  // A fast swipe can end between the last dispatched move and the next frame.
  dragTo(e);
  drag = null;
  invalidate();
  cv.style.cursor = "grab";
  if (dragged) {
    dragged = false;
    return;
  }
  review.endTrace();
  let h = hit(e);
  if (h?.group) {
    selectGroup(h.group);
    return;
  }
  if (overview() && h?.path)
    currentGroup = agents.get(h.path)?.cluster || currentGroup;
  if (h?.fold && agents.has(h.path)) return foldBranch(h.path);
  if (h?.hex) {
    if (e.pointerType === "pen") spotlight.show(h.path);
    return tips.show(h.path);
  }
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
    const hadActivity = !$("activityTip").hidden;
    activityTip.clear();
    tips.dismiss();
    if (hadTip || hadActivity || spotlight.escape()) return;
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
const observer = new ResizeObserver(entries => {
  if (width !== board.clientWidth || height !== board.clientHeight ||
      (macHost && canvasTop !== board.offsetTop)) return resize();
  for (const {target, contentRect} of entries) {
    if (target !== $("scrub") || !contentRect.width) continue;
    const w = Math.round(contentRect.width);
    if (w !== scrubWidth) {
      scrubWidth = w;
      timeline();
    }
  }
});
observer.observe(board);
observer.observe($("scrub"));
function refreshMotion() {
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
}
on(motionPreference, "change", refreshMotion);
window.flowEnergySaving = (enabled) => {
  energySaving = enabled === true;
  refreshMotion();
  return energySaving;
};
on(board, "maplayout", () => {
  if (board.clientWidth !== width || board.clientHeight !== height) return resize();
  if (!drag) glide(camera);
});
installConsole();
for (const [key,[title]] of harnessCatalog) {
  if (!$("runtime").querySelector('option[value="'+key+'"]')) $("runtime").add(new Option(title,key));
}
const budgets = installUsage();
const operations = installOperations();
switchMode(false);
window.flowShowMode = (mode) => {
  if (overview() !== (mode === "overview"))
    $(mode === "overview" ? "swarm" : "single").click();
};
invalidate();
/*CHECK*/
on(window, "pagehide", (e) => {
  if (!e.persisted) {
    lifecycle.abort();
    observer.disconnect();
  }
});
return { start, choose };
