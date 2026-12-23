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
const sweepMs = 560;
function animateEvents(batch, since) {
  const burst = batch.slice(-48);
  activityTip.offer(burst, since);
  if (reduced.matches || !burst.length) return;
  // Keep every event in history. In a rapid burst only the newest route
  // gets a moving highlight, even when a batch straddles two polls.
  const recent = packets.filter(p => motion - p.start <= 180);
  const weight = recent.reduce((n,p) => n + (p.weight || 1), burst.length);
  if (weight > 4) {
    const e = burst.findLast(e => e.dst && e.src !== e.dst) || burst.at(-1);
    packets = [{e, start:motion, weight}];
  } else {
    for (const e of burst) packets.push({e, start:motion});
  }
}
let locatePaths = [], locateLabels = [];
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
    a.runtime ||= row?.runtime || "codex";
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
  const picker = $("locate"), paths = [...graph.representative.keys()];
  // A seek may visit hundreds of agents without changing the picker. Compare
  // paths in JS and keep the common prefix when crossing dispatch boundaries.
  let keep = 0;
  const labels = paths.map(prettyPath);
  while (keep < paths.length && paths[keep] === locatePaths[keep] &&
         labels[keep] === locateLabels[keep]) keep++;
  if (!picker.length) picker.add(new Option(width < 651 ? "定位" : "定位节点", ""));
  if (keep !== locatePaths.length) picker.length = keep + 1;
  if (keep < paths.length) picker.append(...paths.slice(keep).map((p, i) => new Option(labels[keep+i], p)));
  locatePaths = paths;
  locateLabels = labels;
  if (picker.selectedIndex !== 0) picker.selectedIndex = 0;
  camera();
}
function locate(path, withTip = false) {
  spotlight.follow(false);
  review.endTrace();
  if (!path) return;
  for (const p of folded) if (path.startsWith(p + "/")) folded.delete(p);
  if (overview()) currentGroup = path.split("/")[0];
  focusId = path;
  selected = null;
  panel = "全部";
  update();
  if (agents.has(path)) glide(() => {
    centerOn(path);
    // Leave room below the selected cell for the pinned reading surface.
    if (withTip && width < 800 && height >= 500) {
      dy = Math.min(0, Math.max(200 - height/2, -height * .21));
      camera();
    }
  });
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
// A cell never resizes as its state, siblings or selection change. Keep the
// same pitch for both tiers, including a worker that has children of its own.
function cellRadius(a, compact) {
  return a.depth || a.cli ? (compact ? 38 : 60) : (compact ? overviewRadius : 82);
}
function gutterRoute(a, b, compact) {
  const q = b.hiveQ - a.hiveQ, r = b.hiveR - a.hiveR;
  if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) < 2) return null;
  const seam = hiveSeam(q, r);
  if (!seam) return null;
  const unit = 94 * (compact ? 0.6 : 1);
  // The first and last segments end under the rim. Interpolate the layout
  // displacement while a new agent settles, without changing the grid.
  const dx = b.px - a.px - (2 * q + r) * unit;
  const dy = b.py - a.py - r * Math.sqrt(3) * unit;
  const corners = seam.map(([x, y], i) => {
    const f = (i + 1) / (seam.length + 1);
    return [a.px + x * unit + f * dx, a.py + y * unit / Math.sqrt(3) + f * dy];
  });
  function rim(n, [x, y]) {
    const inset = cellRadius(n, compact) * 0.84;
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
  const inset = cellRadius(a, overview()) * .85, end = cellRadius(b, overview()) * .85;
  const far = overview() ? 135 : 224;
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
    const u = b.px - nx * end - ny * offset,
      v = b.py - ny * end + nx * offset;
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
      x = a.px + side * inset, u = b.px + side * end;
    return [x, a.py, x + side * 64, a.py, u + side * 64, b.py, u, b.py];
  }
  const x = a.px + sign * inset,
    u = b.px - sign * end,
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
  packets = packets.filter(p => t - p.start < sweepMs);
  if (reduced.matches) return {accents, links};
  function accent(node, amount, ink, phase) {
    if (amount > (accents.get(node)?.amount || 0)) accents.set(node, { amount, ink, phase });
  }
  for (const {e, start} of packets) {
    const a = graph.representative.get(e.src);
    if (!a || t <= start) continue;
    const b = graph.representative.get(e.dst) || a;
    const f = (t - start) / sweepMs, ink = color(e);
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
// Three glazes, each as [light, night]: pearl for members, teal for the
// coordinator and amber cream for a cell that waits on the user. Columns are
// face top, face bottom, foot, shadow, hairline, lit rim, shaded rim, sheen.
const glazes = {
  plain: [
    ["#fcfcf9", "#eeefe9", "#d3d6ce", "#27383a3d", "#1c2f3326", "#ffffffff", "#1c2f3324", "#ffffffa6"],
    ["#2d3c4e", "#1a2531", "#0b1118", "#00000099", "#00000073", "#ffffff33", "#00000057", "#ffffff12"],
  ],
  root: [
    ["#1b9a87", "#06665a", "#04453d", "#06403a61", "#04453d80", "#ffffff85", "#0000003d", "#ffffff26"],
    ["#1b9a87", "#06665a", "#032e29", "#000000a6", "#00000073", "#ffffff57", "#00000047", "#ffffff14"],
  ],
  wait: [
    ["#fff6dc", "#f8dfa6", "#d6b36c", "#6b4a0f4d", "#9a6a1440", "#ffffffff", "#9a5f0a38", "#ffffff99"],
    ["#f6e2b4", "#e0bb6e", "#8a6a2c", "#000000a6", "#00000073", "#ffffff8c", "#6b42054d", "#ffffff33"],
  ],
};
// Name and secondary text on each glaze, as [light, night].
const cellInks = {
  plain: [["#192d31", "#4a5f5e"], ["#edf7fc", "#b7cbdb"]],
  root: [["#ffffff", "#e6f8f4"], ["#ffffff", "#e6f8f4"]],
  wait: [["#3f2a06", "#75480a"], ["#3a2605", "#6b4208"]],
};
// The shell is painted once per glaze, theme and size. Light falls from the
// top: a 2px lit rim, an etched inner ring and a short shadow under the foot.
const shellCache = new Map();
const iconCache = new Map();
function densityBucket(density) {
  const d = Math.ceil(density * 2) / 2;
  if (lastDensity !== d) {
    shellCache.clear();
    iconCache.clear();
    lastDensity = d;
  }
  return d;
}
let lastDensity = 0;
function porcelain(kind, density, radius, pressed) {
  const d = densityBucket(density);
  const compact = overview();
  const key = kind + rack + radius + pressed;
  let pic = shellCache.get(key);
  if (pic) return pic;
  const [top, bottom, foot, shadow, hairline, lit, shade, sheen] =
    (glazes[kind] || glazes.plain)[rack ? 0 : 1];
  const fade = (ink) => ink.slice(0, 7) + "00";
  pic = document.createElement("canvas");
  pic.width = (radius + 10) * 2 * d;
  pic.height = (radius + 24) * 2 * d;
  const c = pic.getContext("2d");
  c.setTransform(d, 0, 0, d, pic.width / 2, pic.height / 2);
  c.shadowColor = shadow;
  c.shadowBlur = (pressed ? 1 : compact ? 5 : 7) * d;
  c.shadowOffsetY = (pressed ? 0 : compact ? 2 : 3) * d;
  hex(0, compact ? 1.5 : 2, radius, c);
  c.fillStyle = foot;
  c.fill();
  c.shadowColor = "transparent";
  const face = c.createLinearGradient(0, -radius, 0, radius);
  face.addColorStop(0, top);
  face.addColorStop(1, bottom);
  hex(0, 0, radius, c);
  c.fillStyle = face;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = hairline;
  c.stroke();
  c.save();
  c.clip();
  const glow = c.createRadialGradient(
    -radius * 0.25, -radius * 0.7, 0, -radius * 0.25, -radius * 0.7, radius * 1.1);
  glow.addColorStop(0, sheen);
  glow.addColorStop(1, fade(sheen));
  c.fillStyle = glow;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);
  // The clip keeps the inner half of a 4px stroke, leaving a 2px rim.
  const rim = c.createLinearGradient(0, -radius, 0, radius);
  rim.addColorStop(0, lit);
  rim.addColorStop(0.5, fade(lit));
  rim.addColorStop(0.5, fade(shade));
  rim.addColorStop(1, shade);
  c.strokeStyle = rim;
  c.lineWidth = 4;
  c.stroke();
  c.restore();
  const inner = radius - (compact ? 4 : 6);
  c.lineWidth = 1;
  c.globalAlpha = 0.7;
  hex(0, 1, inner, c);
  c.strokeStyle = lit;
  c.stroke();
  c.globalAlpha = 1;
  hex(0, 0, inner, c);
  c.strokeStyle = shade;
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
    const duration = cursor === null ? 170 : Math.min(170, 760 / speed);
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
const widthCache = new Map();
function labelWidth(c, text) {
  const key = c.font + "|" + text;
  let w = widthCache.get(key);
  if (w === undefined) {
    if (widthCache.size >= 512) widthCache.clear();
    widthCache.set(key, (w = c.measureText(text).width));
  }
  return w;
}
// Status ink on a pearl or slate cell. Teal is reserved for an observed
// return, amber for a request to the user and brick red for a failure.
function statusTone(status) {
  switch (status) {
    case "失败": return rack ? "#a83f2b" : "#ff9f8a";
    case "等待确认": return rack ? "#8a4c06" : "#ffd68e";
    case "已回传":
    case "已返回": return rack ? "#0f6b5c" : "#86dccb";
    case "已请求": return rack ? "#8a5620" : "#ffcb83";
    default: return rack ? "#4a5f5e" : "#b7cbdb";
  }
}
// A small mark resting on the text baseline at the caller's origin. Every
// shape stays legible without colour. Only the running wave moves, on the
// replay clock and scaled by `energy`. drawCell passes the strength of a
// passing event, so an idle running cell stays still.
function drawStatus(status, t, compact, energy = 1, ink = statusTone(status)) {
  const c = ctx, wait = status === "等待确认";
  const s = (compact ? 3.6 : 4.6) * (wait ? 1.12 : 1);
  c.save();
  c.translate(0, compact ? -3.8 : -4.7);
  c.lineCap = c.lineJoin = "round";
  c.lineWidth = wait ? s * 0.3 : compact ? 1.35 : 1.6;
  c.strokeStyle = c.fillStyle = ink;
  c.beginPath();
  const move = (x, y) => c.moveTo(x * s, y * s);
  const line = (x, y) => c.lineTo(x * s, y * s);
  switch (status) {
    case "运行中": {
      const swell = reduced.matches ? 0 : energy * Math.sin(t * Math.PI / 700);
      const k = (0.68 + 0.36 * swell) * s;
      move(-1, 0);
      c.bezierCurveTo(-0.62 * s, -k, -0.38 * s, -k, 0, 0);
      c.bezierCurveTo(0.38 * s, k, 0.62 * s, k, s, 0);
      break;
    }
    case "等待确认":
      // A raised palm: four fingers, a thumb and a filled heel.
      for (const [x, tip] of [[-0.6, -0.62], [-0.2, -0.95], [0.2, -0.88], [0.6, -0.55]]) {
        move(x, tip);
        line(x, 0.25);
      }
      move(-0.62, 0.62); line(-1.02, 0.12);
      c.stroke();
      c.beginPath();
      move(-0.76, 0.1); line(0.76, 0.1); line(0.76, 0.4);
      c.quadraticCurveTo(0.76 * s, s, 0, s);
      c.quadraticCurveTo(-0.76 * s, s, -0.76 * s, 0.4 * s);
      c.closePath();
      c.fill();
      c.beginPath();
      break;
    case "完成":
    case "已回传":
    case "已返回":
      move(-0.95, 0.05); line(-0.3, 0.7); line(0.95, -0.7);
      break;
    case "已请求":
      move(-0.95, 0); line(0.95, 0);
      move(0.3, -0.62); line(0.95, 0); line(0.3, 0.62);
      break;
    case "失败":
      move(0, -0.95); line(0, 0.15);
      c.stroke();
      dot(0, 0.82 * s, c.lineWidth * 0.62, ink);
      c.beginPath();
      break;
    case "中断":
      move(-0.42, -0.75); line(-0.42, 0.75);
      move(0.42, -0.75); line(0.42, 0.75);
      break;
    case "待同步":
      c.lineWidth = compact ? 1.1 : 1.3;
      c.arc(0, 0, s * 0.92, 0, Math.PI * 2);
      move(0, -0.5); line(0, 0); line(0.38, 0.24);
      break;
    default:
      for (const x of [-0.7, 0, 0.7]) dot(x * s, 0, s * 0.17, ink);
      c.beginPath();
  }
  c.stroke();
  c.restore();
}
// Draw the same embedded mark as the inspector. The neutral backing keeps
// dark monochrome art legible on all three glazes, including night mode.
function drawRuntime(runtime, x, y, size) {
  // Rasterize SVG masks, gradients and the white backing once per tool
  // and pixel size. A missing or unknown tool must never grow the cache.
  const key = harnessCatalog.has(runtime) ? runtime : "custom";
  const pixels = Math.ceil(size * densityBucket(cv.width / width));
  let sizes = iconCache.get(key);
  if (!sizes) iconCache.set(key, sizes = new Map());
  let tile = sizes.get(pixels);
  if (!tile) {
    const img = appImage(key);
    if (img && !img.complete) return;
    tile = document.createElement("canvas");
    tile.width = tile.height = pixels;
    const c = tile.getContext("2d");
    c.setTransform(pixels/size, 0, 0, pixels/size, pixels/2, pixels/2);
    paintMark(c, img?.naturalWidth ? img : null, key, size);
    sizes.set(pixels, tile);
  }
  ctx.drawImage(tile, x - size/2, y - size/2, size, size);
}
function paintMark(c, img, runtime, size) {
  c.beginPath();
  c.roundRect(-size/2, -size/2, size, size, size*.29);
  c.fillStyle = img ? "#fff" : harnessTint(runtime);
  c.fill();
  c.strokeStyle = "#11272717";
  c.lineWidth = 0.7;
  c.stroke();
  if (img) {
    const w = Math.round(size * .77);
    c.drawImage(img, -w/2, -w/2, w, w);
  } else {
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.font = "650 " + size*.46 + "px -apple-system,sans-serif";
    c.fillText(runtimeMark(runtime) || runtime[0].toUpperCase(), 0, size*.16);
  }
}
function hiddenTool(event) {
  return event?.kind === "工具" && event.text === "工具调用 · 已隐藏详情";
}
function drawCell(a, t, accent) {
  const c = ctx,
    x = a.px,
    y = a.py;
  const root = !a.depth && !a.cli;
  // A request to the user takes the amber glaze on any cell, the root included.
  const kind = a.status === "等待确认" ? "wait" : root ? "root" : "plain";
  const [main, sub] = cellInks[kind][rack ? 0 : 1];
  // A single contrasting outline marks selection across runtimes.
  const col = rack ? "#147f6f" : "#8fe0d0";
  c.save();
  const compact = overview(), radius = cellRadius(a, compact);
  const pressed = !dragged && drag?.[5] === a.path;
  const density = cv.width / width;
  const align = (v, o) => Math.round((o + v) * density) / density - o;
  c.translate(align(x, ox), align(y, oy));
  if (
    pressed || spotlight.target === a.path ||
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
  c.drawImage(porcelain(kind, density, radius, pressed), -w, -h, w * 2, h * 2);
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
  function label(str, y, size, weight, ink, max, dx = 0) {
    c.font =
      weight + " " + size + "px -apple-system,BlinkMacSystemFont,sans-serif";
    c.fillStyle = ink;
    const text = shortLabel(c, str, max);
    if (compact || y < 40) {
      changingText(a.path + "|" + y, text, (line, off) =>
        c.fillText(line, dx, y + off),
      );
    } else c.fillText(text, dx, y);
  }
  const branch = !!(a.children.length || a.hidden);
  const tool = !compact && showTools && !a.cli && a.tool;
  const extra = branch || tool;
  const symbol = compact ? (root ? 22 : 17) : root ? 36 : 26;
  drawRuntime(a.runtime, 0, compact ? (root ? -21 : -16) : root ? -37 : extra ? -29 : -24, symbol);
  // A finished agent reads as returned only when the hand-back was observed.
  const shown = cellState(a);
  const tone = (status) =>
    kind === "plain" ? statusTone(status)
      : kind === "root" && status === "失败" ? "#ffe1d8" : sub;
  // The running wave swells with an event passing through this cell.
  const energy = accent && a.status === "运行中" ? Math.min(1, accent.amount * 2) : 0;
  // The mark and its text are centred as one group and fade separately.
  function stateLine(str, y, size, weight, max) {
    const mark = compact ? 11 : 14, gap = compact ? 3 : 4;
    c.font =
      weight + " " + size + "px -apple-system,BlinkMacSystemFont,sans-serif";
    const half = labelWidth(c, shortLabel(c, str, max)) / 2;
    changingText(a.path + "|badge", shown, (status, off) => {
      c.save();
      c.translate(-half - gap / 2, y + off);
      drawStatus(status, t, compact, energy, tone(status));
      c.restore();
    });
    label(str, y, size, weight, tone(shown), max, mark / 2);
  }
  if (compact) {
    const more = a.hidden ? " +" + a.hidden : "";
    label(name(a.path), 6, root ? 13 : 11.5, 650, main, root ? 76 : 56);
    stateLine(shown + more, 20, root ? 11 : 10, 550, root ? 62 : 42);
    c.restore();
    hits.push({ x, y, w: Math.round(Math.sqrt(3)*radius), h: radius * 2, path: a.path, hex: true });
    return;
  }
  const lineY = root ? 20 : extra ? 16 : 26;
  label(name(a.path), lineY - 20, root ? 17 : 14, 670, main, root ? 121 : 90);
  stateLine(shown, lineY, root ? 13 : 12, 600, root ? 112 : 78);
  if (tool) label(hiddenTool(tool) ? "工具调用 " + a.calls + " 次" : tool.text, 36, 11, 500, sub, root ? 99 : 68);
  const foldY = root ? 59 : tool ? 55 : 39;
  if (branch) {
    dot(0, foldY, 11.5, rack ? "#ffffff" : "#101d31");
    c.strokeStyle = rack ? "#1c2f3340" : "#ffffff47";
    c.lineWidth = 1;
    c.stroke();
    label(
      a.hidden ? "+" + a.hidden : "−",
      foldY + (a.hidden ? 3 : 5),
      a.hidden ? 10 : 17,
      600,
      rack ? "#1f4a45" : "#fff",
      22,
    );
  }
  c.restore();
  hits.push({ x, y, w: Math.round(Math.sqrt(3)*radius), h: radius * 2, path: a.path, hex: true });
  if (tool) hits.push({ x, y: y + 32, w: root ? 102 : 82, h: 18, e: tool });
  if (branch)
    hits.push({ x, y: y + foldY, w: 42, h: 32, path: a.path, fold: true });
}
// A seek creates fresh edges, although the settled hive corridors are often
// identical. Keep only geometry in canvas coordinates, never agents or events.
const corridors = new Map();
function traceCurve(target, p) {
  target.moveTo(p[0], p[1]);
  for (let j = 2; j < p.length; j += 6)
    target.bezierCurveTo(p[j], p[j+1], p[j+2], p[j+3], p[j+4], p[j+5]);
}
function settledCorridor(a, b, compact, edge) {
  // A live edge may be drawn for hundreds of frames. Memoize just its lookup
  // key, not a second Path2D reference that could outlive cache eviction.
  const q = b.hiveQ-a.hiveQ, r = b.hiveR-a.hiveR;
  const ra = cellRadius(a, compact), rb = cellRadius(b, compact);
  let memo = edge?.corridorKey;
  if (!memo || memo.x !== a.px || memo.y !== a.py || memo.u !== b.px || memo.v !== b.py ||
      memo.q !== q || memo.r !== r || memo.ra !== ra || memo.rb !== rb || memo.compact !== compact) {
    memo = {x:a.px, y:a.py, u:b.px, v:b.py, q, r, ra, rb, compact,
      key:[a.px, a.py, b.px, b.py, q, r, ra, rb, compact].join(",")};
    if (edge) edge.corridorKey = memo;
  }
  const {key} = memo;
  let value = corridors.get(key);
  if (value) return value;
  const points = route(a, b);
  const path = new Path2D();
  traceCurve(path, points);
  value = {points, path};
  // Long diagonals can contain hundreds of segments. Keep a hard ceiling
  // on both retained curves and their individual complexity.
  if (points.length <= 386) {
    // A 512-node replay may keep both an outward path and a return per child.
    if (corridors.size >= 1024) corridors.delete(corridors.keys().next().value);
    corridors.set(key, value);
  }
  return value;
}
function paint(t) {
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
  const compact = overview();
  if (compact) paintGroups();
  const {accents, links} = activityAt(t);
  const hot = hover || focusId;
  // Focus on a busy coordinator should highlight the exchanges in its
  // tooltip, not every historical link that shares the same few corridors.
  const lane = agents.get(hot)?.children.length > 6 ? historyIndex.paths.get(hot)?.通信 : null;
  const cutoff = lane ? lane[before(lane, endIndex) - 3] : undefined;
  for (const edge of edges) {
    const { a, b, e, tree, count } = edge;
    const dx = b.px - a.px, dy = b.py - a.py, dist2 = dx * dx + dy * dy;
    if (dist2 < (compact ? 86 * 86 : 142 * 142)) continue;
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
    const distant = a.dense && dist2 > (compact ? 135 * 135 : 224 * 224);
    const relevant = !distant || cutoff === undefined || edge.latest >= cutoff;
    const lit = spotlight.active
      ? spotlight.includes(a.path) && spotlight.includes(b.path)
      : (e && selected === e) || (relevant && hot && (a.path === hot || b.path === hot));
    // In a large fan the remote spokes share gutters. Reveal the route on
    // demand, keeping idle ownership visible at the immediate neighbours.
    if (distant && !lit && !signal && (!e || hot || spotlight.active)) continue;
    const settled = a.x === a.px && a.y === a.py && b.x === b.px && b.y === b.py;
    const corridor = distant && settled && a.cluster === b.cluster &&
      Number.isFinite(a.hiveQ) && Number.isFinite(b.hiveQ)
      ? settledCorridor(a, b, compact, edge) : null;
    const p = corridor ? corridor.points : route(a, b);
    const col = e ? color(e) : rack ? "#93a29c" : "#74869d";
    const faint = (spotlight.active || hot) && !lit;
    c.globalAlpha = lit ? 1 : faint ? 0.18 : distant ? (signal ? 0.64 : 0.12) : tree ? 0.74 : 0.58;
    c.strokeStyle = col;
    c.lineWidth = lit ? 3 : distant ? 1.3 : 2;
    if (!tree) c.setLineDash([4, 5]);
    if (corridor) c.stroke(corridor.path);
    else {
      c.beginPath();
      traceCurve(c, p);
      c.stroke();
    }
    if (!tree) c.setLineDash([]);
    if (signal) flowStroke(p, signal, faint);
    if (e && (!distant || lit || signal)) {
      const tight = compact && dist2 < 150 * 150;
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
    c.globalAlpha = spotlight.opacity(a.path) * (review.dim(a) ? 0.42 : 1);
    drawCell(a, t, accents.get(a));
    c.globalAlpha = 1;
  }
  tips.place();
  activityTip.place();
}
