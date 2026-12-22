const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
let energySaving = false;
const reduced = {get matches() {return energySaving || motionPreference.matches;}};
let rack = true;
try {
  rack = localStorage.getItem("relaycomb.porcelain") !== "flat";
} catch {}

function applyFinish() {
  body.classList.toggle("rack", rack);
  $("finish").textContent = rack ? "瓷白" : "夜色";
  $("finish").title = rack ? "切换到夜色主题" : "切换到瓷白主题";
  $("finish").setAttribute("aria-pressed", String(rack));
  resize();
}
function installConsole() {
  $("finish").onclick = () => {
    rack = !rack;
    try {
      localStorage.setItem("relaycomb.porcelain", rack ? "rack" : "flat");
    } catch {}
    applyFinish();
    toolbar.refresh(rows.find(r => r.id === id));
    reveal(cv);
  };
  const step = (n) => {
    if (events.length)
      seek(
        Math.max(
          0,
          Math.min(events.length - 1, (cursor ?? events.length - 1) + n),
        ),
      );
  };
  $("stepBack").onclick = () => step(-1);
  $("stepNext").onclick = () => step(1);
  on(window, "keydown", (e) => {
    if (review.station || e.target !== document.body || e.altKey || e.metaKey || e.ctrlKey)
      return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      step(e.key === "ArrowRight" ? 1 : -1);
    }
    if (e.key === "Home") {
      e.preventDefault();
      homeView();
    }
  });
  applyFinish();
}
let motion = 0,
  packets = [],
  graph,
  folded = new Set(),
  lastDemo = -2000,
  demoIndex = 0;
function animateEvents(batch, since) {
  const burst = batch.slice(-48);
  activityTip.offer(burst, since);
  if (reduced.matches) return;
  burst.forEach((e, i) =>
    packets.push({ e, start: motion + i * Math.min(75, 450 / burst.length) }),
  );
  packets = packets.slice(-96);
}
let layoutTime = 0,
  scrubbing = false,
  snapLayout = false,
  layoutUntil = 0;
function layout() {
  invalidate();
  snapLayout = scrubbing;
  const previous = agents;
  const current = rows.find((row) => row.id === id);
  graph = overview()
    ? swarmGraph()
    : projectGraph(
        nodes,
        events,
        cursor === null,
        folded,
        historyIndex,
        endIndex,
      );
  agents = graph.visible;
  edges = graph.edges;
  const root = agents.get("/root");
  const large = !overview() && !!(root || agents.values().next().value)?.dense;
  board.classList.toggle("largeHive", large);
  // A partial outer ring changes its bounding box after every addition.
  // Anchor the detailed canvas to the root and keep overview boxes centered.
  if (large && root) {
    const {x, y} = root;
    for (const a of agents.values()) {
      a.x -= x;
      a.y -= y;
    }
  }
  // Keep an explicitly located or folded node stationary during a relayout.
  const anchor = agents.get(anchorPath),
    prior = previous.get(anchorPath);
  const shiftX = anchor && prior?.px != null ? anchor.x - prior.px : 0;
  const shiftY = anchor && prior?.py != null ? anchor.y - prior.py : 0;
  for (const a of agents.values()) {
    const old = previous.get(a.path);
    const parent = previous.get(a.parentPath);
    const emerging = !snapLayout && !old && parent?.px != null;
    const distance = emerging
      ? Math.hypot(parent.px + shiftX - a.x, parent.py + shiftY - a.y)
      : 0;
    const step = distance ? Math.min(1, 18 / distance) : 0;
    a.fromX =
      old?.px != null
        ? old.px + shiftX
        : emerging
          ? a.x + (parent.px + shiftX - a.x) * step
          : a.x;
    a.fromY =
      old?.py != null
        ? old.py + shiftY
        : emerging
          ? a.y + (parent.py + shiftY - a.y) * step
          : a.y;
    if (
      old &&
      old.x === a.x &&
      old.y === a.y &&
      old.since != null &&
      !shiftX &&
      !shiftY &&
      !snapLayout
    ) {
      a.since = old.since;
      a.fromX = old.fromX;
      a.fromY = old.fromY;
    } else a.since = layoutTime;
    if (snapLayout) {
      a.fromX = a.x;
      a.fromY = a.y;
    }
    if (!snapLayout && (a.fromX !== a.x || a.fromY !== a.y))
      layoutUntil = Math.max(layoutUntil, a.since + 300);
    const row = a.cluster ? groups.get(a.cluster)?.row : current;
    if (a.cli && a.parentPath) a.invoker = callerLabel(a.parentPath, row);
    const stale = row?.stale;
    if (cursor === null && stale && (a.status === "运行中" || a.status === "等待确认")) a.status = "待同步";
    if (
      !window.demo &&
      cursor === null &&
      a.status === "运行中" &&
      Date.now() - Date.parse(a.last) > 300000
    )
      a.status = "静默";
  }
  const picker = $("locate"),
    paths = [...graph.representative.keys()];
  if (
    picker.length !== paths.length + 1 ||
    paths.some((p, i) => picker.options[i + 1]?.value !== p)
  )
    picker.replaceChildren(
      new Option(width < 651 ? "定位" : "定位节点", ""),
      ...paths.map((p) => new Option(prettyPath(p), p)),
    );
  picker.value = "";
  camera();
}
function locate(path) {
  spotlight.follow(false);
  review.endTrace();
  if (!path) return;
  for (const p of folded) if (path.startsWith(p + "/")) folded.delete(p);
  if (overview()) currentGroup = path.split("/")[0];
  focusId = path;
  selected = null;
  panel = "全部";
  update();
  if (agents.has(path)) glide(() => centerOn(path));
}
// Coordinates on the corners of a point-up hexagonal grid, in half pitches
// horizontally and half pitches / sqrt(3) vertically. Every corner meets
// three gutters. Prefer the right side on ties so opposite paths can diverge.
function hiveSeam(q, r) {
  const tx = 2 * q + r, ty = 3 * r;
  const d = ([x, y]) => 3 * (x - tx) ** 2 + (y - ty) ** 2;
  const side = ([x, y]) => tx * y - ty * x;
  const best = (list) => list.reduce((a, b) =>
    d(b) < d(a) || (d(b) === d(a) && side(b) > side(a)) ? b : a);
  let v = best([[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]]);
  const path = [v];
  while (d(v) > 4) {
    const [x, y] = v;
    const s = ((y % 3) + 3) % 3 === 1 ? 1 : -1;
    const next = best([[x + 1, y + s], [x - 1, y + s], [x, y - 2 * s]]);
    if (d(next) >= d(v)) return null;
    path.push(next);
    v = next;
  }
  return path;
}
function gutterRoute(a, b, compact) {
  const q = b.hiveQ - a.hiveQ, r = b.hiveR - a.hiveR;
  if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) < 2) return null;
  const seam = hiveSeam(q, r);
  if (!seam) return null;
  const unit = 94 * (compact ? 0.6 : 1), inset = compact ? 42 : 70;
  // The first and last segments end under the rim. Interpolate the layout
  // displacement while a new agent settles, without changing the grid.
  const dx = b.px - a.px - (2 * q + r) * unit;
  const dy = b.py - a.py - r * Math.sqrt(3) * unit;
  const corners = seam.map(([x, y], i) => {
    const f = (i + 1) / (seam.length + 1);
    return [a.px + x * unit + f * dx, a.py + y * unit / Math.sqrt(3) + f * dy];
  });
  function rim(n, [x, y]) {
    const scale = inset / (Math.hypot(x - n.px, y - n.py) || 1);
    return [n.px + (x - n.px) * scale, n.py + (y - n.py) * scale];
  }
  const start = rim(a, corners[0]), end = rim(b, corners.at(-1));
  // Round turns inside the gutters, leaving the cell faces unobstructed.
  const path = [...start];
  for (let i = 0; i < corners.length; i++) {
    const [x, y] = corners[i], next = corners[i + 1];
    const [u, v] = next ? [(x + next[0]) / 2, (y + next[1]) / 2] : end;
    path.push(x + (path.at(-2) - x) * 0.24, y + (path.at(-1) - y) * 0.24,
              x + (u - x) * 0.24, y + (v - y) * 0.24, u, v);
  }
  return path;
}
function route(a, b) {
  const inset = overview() ? 43 : 71, far = overview() ? 135 : 224;
  if (a.dense && a.cluster === b.cluster) {
    const path = gutterRoute(a, b, overview());
    if (path) return path;
  }
  if (a.packed || graph.hive) {
    const dx = b.px - a.px,
      dy = b.py - a.py,
      len = Math.hypot(dx, dy) || 1;
    const nx = dx / len,
      ny = dy / len,
      offset = len > far ? 15 : overview() ? 6 : 10;
    const x = a.px + nx * inset - ny * offset,
      y = a.py + ny * inset + nx * offset;
    const u = b.px - nx * inset - ny * offset,
      v = b.py - ny * inset + nx * offset;
    const bend = len > far ? Math.min(185, len * 0.36) : 0;
    return [
      x,
      y,
      x + dx * 0.12 - ny * bend,
      y + dy * 0.12 + nx * bend,
      u - dx * 0.12 - ny * bend,
      v - dy * 0.12 + nx * bend,
      u,
      v,
    ];
  }
  const sign = Math.sign(b.px - a.px);
  if (!sign) {
    const side = a.py < b.py ? 1 : -1,
      x = a.px + side * inset;
    return [x, a.py, x + side * 64, a.py, x + side * 64, b.py, x, b.py];
  }
  const x = a.px + sign * inset,
    u = b.px - sign * inset,
    y = a.py + sign * 10,
    v = b.py + sign * 10;
  if (Math.abs(a.depth - b.depth) > 1) {
    const lane = (a.bandY || 0) - sign * ((a.bandH || graph.h) / 2 - (overview() ? 17 : 28)),
      l = x + sign * (overview() ? 32 : 58),
      r = u - sign * (overview() ? 32 : 58);
    return [
      x,
      y,
      l,
      y,
      l,
      y,
      l,
      lane,
      l,
      lane,
      r,
      lane,
      r,
      lane,
      r,
      v,
      r,
      v,
      u,
      v,
    ];
  }
  return [x, y, (x + u) / 2, y, (x + u) / 2, v, u, v];
}
function point(p, t) {
  const segments = (p.length - 2) / 6;
  const section = Math.min(segments - 1, Math.floor(t * segments)), i = section * 6;
  t = t * segments - section;
  return [
    bezierPoint(t, p[i], p[i + 2], p[i + 4], p[i + 6]),
    bezierPoint(t, p[i + 1], p[i + 3], p[i + 5], p[i + 7]),
  ];
}
function dot(x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}
function hex(x, y, r, c = ctx) {
  c.beginPath();
  c.moveTo(x + (r * Math.sqrt(3)) / 4, y - 0.75 * r);
  for (let i = 1; i <= 6; i++) {
    const theta = (i * Math.PI) / 3 - Math.PI / 2;
    c.arcTo(
      x + Math.cos(theta) * r,
      y + Math.sin(theta) * r,
      x + Math.cos(theta + Math.PI / 3) * r,
      y + Math.sin(theta + Math.PI / 3) * r,
      r * 0.115,
    );
  }
  c.closePath();
}
// A short wash of colour travels along the existing path. The gradient
// tapers to transparent at both ends, even on a very short hive link.
function flowStroke(path, {phase: progress, ink, strength}, muted) {
  const mid = 0.5 - 0.5 * Math.cos(progress * Math.PI);
  const left = Math.max(0, mid - 0.32), right = Math.min(1, mid + 0.22);
  const first = point(path, left), last = point(path, right);
  if (Math.hypot(last[0] - first[0], last[1] - first[1]) < 2) return;
  const wash = ctx.createLinearGradient(...first, ...last);
  wash.addColorStop(0, ink + "00");
  wash.addColorStop(0.42, ink);
  wash.addColorStop(0.61, rack ? "#fbfff5" : "#dcfffb");
  wash.addColorStop(0.72, ink);
  wash.addColorStop(1, ink + "00");
  ctx.save();
  ctx.globalAlpha = strength * (muted ? 0.22 : 0.9);
  ctx.strokeStyle = wash;
  ctx.lineWidth = overview() ? 2.25 : 2.75;
  ctx.lineCap = "butt";
  ctx.beginPath();
  ctx.moveTo(...first);
  const steps = path.length === 8 ? 12 : 32;
  for (let n = 1; n <= steps; n++)
    ctx.lineTo(...point(path, left + (right - left) * n / steps));
  ctx.stroke();
  ctx.restore();
}

// Bursts on the same link share a single accent. Keep the strongest one
// instead of stacking translucent strokes into an opaque line.
function activityAt(t) {
  const accents = new Map(), links = new Map();
  packets = packets.filter(p => t - p.start < 1300);
  if (reduced.matches) return {accents, links};
  function accent(node, amount, ink, phase) {
    if (amount > (accents.get(node)?.amount || 0)) accents.set(node, { amount, ink, phase });
  }
  for (const {e, start} of packets) {
    const a = graph.representative.get(e.src);
    if (!a || t <= start) continue;
    const b = graph.representative.get(e.dst) || a;
    const f = (t - start) / 1300, ink = color(e);
    // A local action only tints the existing inner bevel, at a fixed radius.
    if (a === b) {
      accent(a, 0.58 * Math.sin(Math.PI * f) ** 2, ink, f);
      continue;
    }
    if (f < 0.46) accent(a, 0.38 * Math.sin(Math.PI * f / 0.46) ** 2, ink, f / 0.46);
    if (f > 0.54) accent(b, 0.48 * Math.sin(Math.PI * (f - 0.54) / 0.46) ** 2, ink, (f - 0.54) / 0.46);
    const phase = (f - 0.06) / 0.82;
    if (phase <= 0 || phase >= 1) continue;
    const strength = Math.sin(Math.PI * phase);
    let targets = links.get(a);
    if (!targets) links.set(a, targets = new Map());
    if (strength > (targets.get(b)?.strength || 0))
      targets.set(b, { phase, ink, strength });
  }
  return {accents, links};
}
// Geometry stays fixed in CSS pixels at all viewport sizes and screen densities.
const shellCache = new Map();
let lastDensity = 0;
function porcelain(col, root, density) {
  const d = Math.ceil(density * 2) / 2;
  if (lastDensity !== d) {
    shellCache.clear();
    lastDensity = d;
  }
  const radius = overview() ? overviewRadius : 82;
  const key = col + root + rack + radius;
  let pic = shellCache.get(key);
  if (pic) return pic;
  pic = document.createElement("canvas");
  pic.width = (radius + 10) * 2 * d;
  pic.height = (radius + 24) * 2 * d;
  const c = pic.getContext("2d");
  c.setTransform(d, 0, 0, d, pic.width / 2, pic.height / 2);
  c.shadowColor = rack ? "#44371c42" : "#0009";
  c.shadowBlur = 8 * d;
  c.shadowOffsetY = 5 * d;
  hex(0, overview() ? 2 : 3, radius, c);
  c.fillStyle = rack ? "#ccc6b6" : "#081021";
  c.fill();
  c.shadowColor = "transparent";
  const g = c.createLinearGradient(-32, -68, 32, 80);
  g.addColorStop(0, rack ? "#fffefa" : "#2b405d");
  g.addColorStop(1, rack ? "#eeeade" : "#142239");
  hex(0, 0, radius, c);
  c.fillStyle = g;
  c.fill();
  c.lineWidth = 1.6;
  c.strokeStyle = rack ? "white" : "#627697";
  c.stroke();
  hex(0, 0, radius - (overview() ? 4 : 6), c);
  c.fillStyle = col + (root ? "1f" : "09");
  c.fill();
  c.strokeStyle = col + (root ? "b8" : "70");
  c.lineWidth = 1.25;
  c.stroke();
  shellCache.set(key, pic);
  return pic;
}
const roleNames = new Map([
  ["explorer", "探索"],
  ["worker", "执行"],
  ["reviewer", "审查"],
  ["general-purpose", "通用"],
  ["default", "通用"],
]);
function roleOf(a) {
  if (a?.cli) return a.linked ? "CLI · 子会话" : "CLI 调用";
  return (
    roleNames.get(a?.role) ||
    a?.role ||
    (a?.path?.endsWith("/root")
      ? "主控"
      : a?.depth > 1
        ? "下级 Agent"
        : "子 Agent")
  );
}
const labelCache = new Map();
function shortLabel(c, str, max) {
  let s = String(str).slice(0, 96);
  const key = c.font + "|" + max + "|" + s;
  if (labelCache.has(key)) return labelCache.get(key);
  if (c.measureText(s).width > max) {
    let lo = 0,
      hi = s.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (c.measureText(s.slice(0, mid) + "…").width <= max) lo = mid;
      else hi = mid - 1;
    }
    s = s.slice(0, lo) + "…";
  }
  if (labelCache.size >= 512) labelCache.clear();
  labelCache.set(key, s);
  return s;
}
// Only retain the two most recent values of visible lines. The playback clock
// freezes their opacity mid-transition when the user pauses.
const textFrames = new Map();
let textUntil = 0;
function changingText(key, value, draw) {
  const canMove =
    !reduced.matches && !snapLayout && (cursor === null || playing);
  let line = textFrames.get(key);
  if (!line || line.value !== value || snapLayout || reduced.matches) {
    const duration = cursor === null ? 240 : Math.min(240, 760 / speed);
    const previous = canMove && line ? line.value : null;
    if (textFrames.size >= 768) textFrames.clear();
    line = { value, previous, since: motion, duration };
    textFrames.set(key, line);
    if (previous !== null) textUntil = Math.max(textUntil, motion + duration);
  }
  const progress = Math.min(
    1,
    Math.max(0, (motion - line.since) / line.duration),
  );
  if (line.previous === null || progress >= 1) {
    line.previous = null;
    draw(value, 0);
    return;
  }
  const alpha = ctx.globalAlpha;
  const out = Math.max(0, 1 - progress * 2.25);
  const into = Math.max(0, Math.min(1, (progress - 0.32) / 0.68));
  if (out) {
    ctx.globalAlpha = alpha * out;
    draw(line.previous, -3 * (1 - out));
  }
  if (into) {
    ctx.globalAlpha = alpha * (1 - (1 - into) ** 2);
    draw(value, 3 * (1 - into));
  }
  ctx.globalAlpha = alpha;
}
// Inset status icons stay legible without colour. Only the running glyph
// moves, driven by the same clock as the replay (no per-agent timers).
const badgeColors = new Map([
  ["运行中", ["#239279", "#0c745f"]], ["完成", ["#3d8fbe", "#246c9d"]],
  ["失败", ["#dd5475", "#bd3353"]], ["中断", ["#b67735", "#9c4d25"]],
  ["等待确认", ["#d78722", "#aa5d0b"]],
  ["静默", ["#778194", "#5b687d"]], ["待同步", ["#aa7843", "#875525"]],
]);
function drawStatus(status, t, compact) {
  const r = compact ? 8.5 : 12, c = ctx;
  const colors = badgeColors.get(status) || badgeColors.get("静默");
  c.save();
  c.translate(0, compact ? -25 : -50);
  const rim = c.createLinearGradient(0, -r, 0, r);
  rim.addColorStop(0, rack ? "#233c3828" : "#060e2180");
  rim.addColorStop(1, rack ? "#ffffffbb" : "#ffffff38");
  dot(0, 0, r + 1.25, rim);
  const fill = c.createLinearGradient(0, -r, 0, r);
  fill.addColorStop(0, colors[0]);
  fill.addColorStop(1, colors[1]);
  dot(0, 0, r, fill);
  c.lineCap = c.lineJoin = "round";
  c.lineWidth = compact ? 1.8 : 2.4;
  c.strokeStyle = "#fff";
  c.beginPath();
  const move = (x, y) => c.moveTo(x * r, y * r);
  const line = (x, y) => c.lineTo(x * r, y * r);
  switch (status) {
    case "运行中":
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * 0.39;
        const wave = reduced.matches ? 0 : 0.09 * Math.sin(t * Math.PI / 1050 + i * 2.1);
        const h = [0.24, 0.45, 0.30][i] + wave;
        move(x, -h);
        line(x, h);
      }
      break;
    case "等待确认":
      move(0, -0.48); line(0, 0.04);
      move(0, 0.46); line(0, 0.48);
      break;
    case "完成":
      move(-0.46, 0); line(-0.11, 0.33); line(0.49, -0.32);
      break;
    case "失败":
      move(-0.34, -0.34); line(0.34, 0.34);
      move(-0.34, 0.34); line(0.34, -0.34);
      break;
    case "中断":
      move(-0.21, -0.32); line(-0.21, 0.32);
      move(0.21, -0.32); line(0.21, 0.32);
      break;
    case "待同步":
      c.lineWidth = compact ? 1.35 : 1.8;
      c.arc(0, 0, r * 0.58, 0, Math.PI * 2);
      move(0, -0.32); line(0, 0); line(0.22, 0.13);
      break;
    default:
      for (const x of [-0.42, 0, 0.42]) dot(x * r, 0, r * 0.115, "#fff");
      c.beginPath();
  }
  c.stroke();
  c.restore();
}
function hiddenTool(event) {
  return event?.kind === "工具" && event.text === "工具调用 · 已隐藏详情";
}
// A restrained terminal key for invoked tools. Unlike an agent status
// glyph, it never pulses: a request does not prove a process is running.
function drawTerminal(col, compact) {
  const c = ctx;
  c.save();
  c.translate(0, compact ? -23 : -48);
  const w = compact ? 11 : 16, h = compact ? 8 : 11;
  const fill = c.createLinearGradient(0, -h, 0, h);
  fill.addColorStop(0, col);
  fill.addColorStop(1, rack ? "#243340" : "#182139");
  c.beginPath();
  c.roundRect(-w, -h, 2*w, 2*h, compact ? 4 : 6);
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = "#ffffff96";
  c.lineWidth = 1;
  c.stroke();
  c.lineCap = c.lineJoin = "round";
  c.beginPath();
  c.moveTo(-w * .48, -h * .39);
  c.lineTo(-w * .18, 0);
  c.lineTo(-w * .48, h * .39);
  c.moveTo(w * .04, h * .39);
  c.lineTo(w * .46, h * .39);
  c.lineWidth = compact ? 1.6 : 2;
  c.strokeStyle = "#fff";
  c.stroke();
  c.restore();
}
function drawCell(a, t, accent) {
  const col = a.cli ? harnessTint(a.cli) : [mint, purple, cyan, gold][a.depth % 4];
  const c = ctx,
    x = a.px,
    y = a.py;
  const main = rack ? "#1e3831" : "#eef6ff",
    sub = rack ? "#486158" : "#bad0e7";
  c.save();
  const compact = overview(), radius = compact ? overviewRadius : 82;
  const density = cv.width / width;
  const align = (v, o) => Math.round((o + v) * density) / density - o;
  c.translate(align(x, ox), align(y, oy));
  if (
    spotlight.target === a.path ||
    hover === a.path ||
    focusId === a.path ||
    (selected && [selected.src, selected.dst].includes(a.path))
  ) {
    hex(0, 0, radius + (compact ? 3 : 5));
    c.fillStyle = col + "22";
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = 2;
    c.stroke();
  }
  const w = radius + 10, h = radius + 24;
  c.drawImage(porcelain(col, !a.depth, density), -w, -h, w * 2, h * 2);
  if (accent) {
    c.save();
    c.globalAlpha *= accent.amount;
    hex(0, 0, radius - (compact ? 4 : 6));
    // Follow the inner bevel once, then retire the highlight with the event.
    // Neither the outline nor the hit target grows as the light moves.
    const cx = radius * (2.4 * accent.phase - 1.2);
    const glint = c.createLinearGradient(cx - radius, -20, cx + radius, 20);
    glint.addColorStop(0, accent.ink + "36");
    glint.addColorStop(0.4, accent.ink);
    glint.addColorStop(0.51, "#ffffff");
    glint.addColorStop(0.62, accent.ink);
    glint.addColorStop(1, accent.ink + "36");
    c.strokeStyle = glint;
    c.lineWidth = compact ? 2 : 2.75;
    c.stroke();
    c.clip();
    c.fillStyle = glint;
    c.globalAlpha *= rack ? 0.16 : 0.24;
    c.fillRect(-radius, -radius, 2 * radius, 2 * radius);
    c.restore();
  }
  c.textAlign = "center";
  function label(str, y, size, weight, ink, max) {
    c.font =
      weight + " " + size + "px -apple-system,BlinkMacSystemFont,sans-serif";
    c.fillStyle = ink;
    const text = shortLabel(c, str, max);
    if (compact || y === 16 || y === 36 || y === -23) {
      changingText(a.path + "|" + y, text, (line, off) =>
        c.fillText(line, 0, y + off),
      );
    } else c.fillText(text, 0, y);
  }
  const work = !a.cli && (a.work || (a.metadataOnly || a.omitted) &&
    (showTools && a.calls ? "工具 " + a.calls + " 次" : a.metadataOnly ? "仅元数据" : "暂无摘要"));
  if (a.cli) drawTerminal(col, compact);
  else changingText(a.path + "|badge", a.status, status => drawStatus(status, t, compact));
  const statusInk = a.status === "失败" ? (rack ? "#b33b54" : "#ff95ac")
    : a.status === "等待确认" ? (rack ? "#98540b" : "#ffd68e")
    : a.cli && a.status === "已返回" ? (rack ? "#146e5d" : "#89deca")
    : a.cli && a.status === "已请求" ? (rack ? "#935b22" : "#ffcb83") : sub;
  if (compact) {
    const state = a.status + (a.hidden ? " +" + a.hidden : "");
    if (work) {
      label(name(a.path), -2, 12.5, 650, main, 73);
      label(work, 12, 10.5, 500, sub, 72);
      label(state, 26, 10, 600, statusInk, 54);
    } else {
      label(name(a.path), 2, a.cli ? 11 : 13, 650, main, 74);
      label(state, 19, 11, 550, statusInk, 69);
    }
    c.restore();
    hits.push({ x, y, w: 86, h: radius * 2, path: a.path, hex: true });
    return;
  }
  label(
    roleOf(a),
    -23,
    11,
    600,
    rack ? a.cli ? col : ["#146e5d", "#765298", "#276f94", "#996124"][a.depth % 4] : sub,
    94,
  );
  label(name(a.path), -3, a.cli ? 14 : 16, 700, main, 121);
  const pct = a.usage?.limit
    ? " · 上下文 " +
      Math.min(100, Math.round((a.usage.context / a.usage.limit) * 100)) +
      "%"
    : "";
  label(
    a.status + pct,
    16,
    pct ? 12 : 13,
    600,
    statusInk,
    116,
  );
  const tool = showTools && !a.cli && a.tool;
  const info = a.cli
    ? a.invoker ? "来自 " + (a.invoker==="Claude Code"?"Claude":a.invoker) : "CLI 调用"
    : work ? work
    : tool ? hiddenTool(tool) ? "工具调用 " + a.calls + " 次" : tool.text
    : a.model || (a.runtime ? source(a) : "");
  label(info, 36, 12, 500, sub, 99);
  if (a.children.length || a.hidden) {
    dot(0, 58, 11.5, rack ? "#fffefa" : "#101d31");
    c.strokeStyle = col + "80";
    c.lineWidth = 1;
    c.stroke();
    label(
      a.hidden ? "+" + a.hidden : "−",
      a.hidden ? 61 : 63,
      a.hidden ? 10 : 17,
      600,
      rack ? col : "#fff",
      22,
    );
  }
  c.restore();
  hits.push({ x, y, w: 142, h: 164, path: a.path, hex: true });
  if (tool) hits.push({ x, y: y + 32, w: 102, h: 18, e: tool });
  if (a.children.length || a.hidden)
    hits.push({ x, y: y + 58, w: 27, h: 27, path: a.path, fold: true });
}
let visibleRunning = false;
function paint(t) {
  visibleRunning = false;
  const c = ctx,
    d = cv.width / width;
  const sy = cv.height / (height + canvasTop);
  c.setTransform(d, 0, 0, sy, 0, canvasTop * sy);
  c.clearRect(0, -canvasTop, width, height + canvasTop);
  hits = [];
  if (!graph) return;
  c.translate(ox, oy);
  c.lineCap = "round";
  for (const a of agents.values()) {
    const f =
      reduced.matches || snapLayout
        ? 1
        : 1 - Math.pow(1 - Math.min(1, (layoutTime - a.since) / 290), 3);
    a.px = a.fromX + (a.x - a.fromX) * f;
    a.py = a.fromY + (a.y - a.fromY) * f;
  }
  if (overview()) paintGroups();
  const {accents, links} = activityAt(t);
  const hot = hover || focusId;
  // Focus on a busy coordinator should highlight the exchanges in its
  // tooltip, not every historical link that shares the same few corridors.
  const lane = agents.get(hot)?.children.length > 6 ? historyIndex.paths.get(hot)?.通信 : null;
  const cutoff = lane ? lane[before(lane, endIndex) - 3] : undefined;
  for (const edge of edges) {
    const { a, b, e, tree, count } = edge;
    const distance = Math.hypot(b.px - a.px, b.py - a.py);
    if (distance < (overview() ? 86 : 142)) continue;
    if (a.packed || graph.hive || Math.abs(a.depth - b.depth) <= 1) {
      const pad = graph.hive || a.packed ? 210 : 170;
      if (
        Math.max(a.px, b.px) + ox < -pad ||
        Math.min(a.px, b.px) + ox > width + pad ||
        Math.max(a.py, b.py) + oy < -pad - canvasTop ||
        Math.min(a.py, b.py) + oy > height + pad
      )
        continue;
    }
    const signal = links.get(a)?.get(b);
    const distant = a.dense && distance > (overview() ? 135 : 224);
    const relevant = !distant || cutoff === undefined || edge.latest >= cutoff;
    const lit = spotlight.active
      ? spotlight.includes(a.path) && spotlight.includes(b.path)
      : (e && selected === e) || (relevant && hot && (a.path === hot || b.path === hot));
    // In a large fan the remote spokes share gutters. Reveal the route on
    // demand, keeping idle ownership visible at the immediate neighbours.
    if (distant && !lit && !signal && (!e || hot || spotlight.active)) continue;
    const settled = a.x === a.px && a.y === a.py && b.x === b.px && b.y === b.py;
    const p = distant && settled ? (edge.track ??= route(a, b)) : route(a, b);
    const col = e ? color(e) : rack ? "#93a29c" : "#74869d";
    const faint = (spotlight.active || hot) && !lit;
    c.globalAlpha = lit ? 1 : faint ? 0.18 : distant ? (signal ? 0.64 : 0.12) : tree ? 0.74 : 0.58;
    c.beginPath();
    c.moveTo(...p.slice(0, 2));
    for (let j = 2; j < p.length; j += 6) c.bezierCurveTo(...p.slice(j, j + 6));
    c.strokeStyle = col;
    c.lineWidth = lit ? 3 : distant ? 1.3 : 2;
    if (!tree) c.setLineDash([4, 5]);
    c.stroke();
    c.setLineDash([]);
    if (signal) flowStroke(p, signal, faint);
    if (e && (!distant || lit || signal)) {
      const tight = overview() && distance < 150;
      const arrow = tight ? 0.56 : 0.76;
      const [x, y] = point(p, arrow),
        [u, v] = point(p, arrow - 0.01);
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(y - v, x - u));
      c.beginPath();
      const head = tight ? 3.5 : 5;
      c.moveTo(-head, -head);
      c.lineTo(2, 0);
      c.lineTo(-head, head);
      c.stroke();
      c.restore();
      const [mx, my] = point(p, tight ? 0.5 : 0.30);
      if (count > 1 && !tight) {
        c.globalAlpha = faint ? 0.28 : 1;
        dot(mx, my, count < 100 ? 9 : 11.5, rack ? "#fffcf5" : "#162132");
        c.strokeStyle = col + "55";
        c.lineWidth = 1;
        c.stroke();
        c.textAlign = "center";
        c.font = "600 11px -apple-system,sans-serif";
        c.fillStyle = rack ? "#37554e" : "#e7f4ff";
        c.fillText(count > 99 ? "99+" : count, mx, my + 3.7);
        c.textAlign = "left";
      }
      hits.push({ x: mx, y: my, w: 25, h: 25, e });
    }
    c.globalAlpha = 1;
  }
  for (const a of agents.values()) {
    if (
      Math.abs(ox + a.px - width / 2) > width / 2 + 125 ||
      oy + a.py < -125 - canvasTop || oy + a.py > height + 125
    )
      continue;
    if (a.status === "运行中") visibleRunning = true;
    c.globalAlpha = spotlight.opacity(a.path) * (review.dim(a) ? 0.42 : 1);
    drawCell(a, t, accents.get(a));
    c.globalAlpha = 1;
  }
  tips.place();
  activityTip.place();
}
