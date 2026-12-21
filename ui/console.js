const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let rack = true;
try {
  rack = localStorage.getItem("flowscope.porcelain") !== "flat";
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
      localStorage.setItem("flowscope.porcelain", rack ? "rack" : "flat");
    } catch {}
    applyFinish();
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
    if (e.target !== document.body || e.altKey || e.metaKey || e.ctrlKey)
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
function animateEvents(batch) {
  if (reduced.matches) return;
  const burst = batch.slice(-48);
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
  snapLayout = scrubbing;
  const previous = agents;
  const offline = rows.find((row) => row.id === id)?.stale;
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
    const stale = a.cluster ? groups.get(a.cluster)?.row.stale : offline;
    if (cursor === null && stale && a.status === "运行中") a.status = "待同步";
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
      new Option(width < 651 ? "定位" : "定位 Agent", ""),
      ...paths.map((p) => new Option(prettyPath(p), p)),
    );
  picker.value = "";
  camera();
}
function locate(path) {
  if (!path) return;
  for (const p of folded) if (path.startsWith(p + "/")) folded.delete(p);
  if (overview()) currentGroup = path.split("/")[0];
  focusId = path;
  selected = null;
  panel = "全部";
  update();
  if (agents.has(path)) glide(() => centerOn(path));
}
function route(a, b) {
  if (a.packed || graph.hive) {
    const dx = b.px - a.px,
      dy = b.py - a.py,
      len = Math.hypot(dx, dy) || 1;
    const nx = dx / len,
      ny = dy / len,
      offset = len > 224 ? 17 : 10;
    const x = a.px + nx * 71 - ny * offset,
      y = a.py + ny * 71 + nx * offset;
    const u = b.px - nx * 71 - ny * offset,
      v = b.py - ny * 71 + nx * offset;
    const bend = len > 224 ? Math.min(185, len * 0.36) : 0;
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
      x = a.px + side * 71;
    return [x, a.py, x + side * 64, a.py, x + side * 64, b.py, x, b.py];
  }
  const x = a.px + sign * 71,
    u = b.px - sign * 71,
    y = a.py + sign * 10,
    v = b.py + sign * 10;
  if (Math.abs(a.depth - b.depth) > 1) {
    const lane = (a.bandY || 0) - sign * ((a.bandH || graph.h) / 2 - 28),
      l = x + sign * 58,
      r = u - sign * 58;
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
  if (p.length > 8) {
    const section = Math.min(2, Math.floor(t * 3));
    return point(p.slice(section * 6, section * 6 + 8), t * 3 - section);
  }
  return [
    bezierPoint(t, p[0], p[2], p[4], p[6]),
    bezierPoint(t, p[1], p[3], p[5], p[7]),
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
function jewel(x, y, r, col) {
  const g = ctx.createRadialGradient(x - r * 0.32, y - r * 0.45, 1, x, y, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.32, col + "90");
  g.addColorStop(0.82, col);
  g.addColorStop(1, col + "ac");
  ctx.save();
  ctx.shadowColor = col + "65";
  ctx.shadowBlur = r * 0.42;
  ctx.shadowOffsetY = r * 0.28;
  dot(x, y, r, g);
  ctx.restore();
  dot(x - r * 0.29, y - r * 0.43, r * 0.17, "#ffffffed");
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
  const key = col + root + rack;
  let pic = shellCache.get(key);
  if (pic) return pic;
  pic = document.createElement("canvas");
  pic.width = 184 * d;
  pic.height = 212 * d;
  const c = pic.getContext("2d");
  c.setTransform(d, 0, 0, d, 92 * d, 106 * d);
  c.shadowColor = rack ? "#44371c42" : "#0009";
  c.shadowBlur = 8 * d;
  c.shadowOffsetY = 5 * d;
  hex(0, 3, 82, c);
  c.fillStyle = rack ? "#ccc6b6" : "#081021";
  c.fill();
  c.shadowColor = "transparent";
  const g = c.createLinearGradient(-32, -68, 32, 80);
  g.addColorStop(0, rack ? "#fffefa" : "#2b405d");
  g.addColorStop(1, rack ? "#eeeade" : "#142239");
  hex(0, 0, 82, c);
  c.fillStyle = g;
  c.fill();
  c.lineWidth = 1.6;
  c.strokeStyle = rack ? "white" : "#627697";
  c.stroke();
  hex(0, 0, 76, c);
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
  const key = c.font + "|" + max + "|" + str;
  if (labelCache.has(key)) return labelCache.get(key);
  let s = String(str).slice(0, 96);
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
function drawCell(a, t, hot) {
  const col = [mint, purple, cyan, gold][a.depth % 4],
    light = stateColors[a.status] || "#889293";
  const c = ctx,
    x = a.px,
    y = a.py;
  const main = rack ? "#1e3831" : "#eef6ff",
    sub = rack ? "#486158" : "#bad0e7";
  c.save();
  const density = cv.width / width;
  const align = (v, o) => Math.round((o + v) * density) / density - o;
  c.translate(align(x, ox), align(y, oy));
  if (
    hot ||
    hover === a.path ||
    focusId === a.path ||
    (selected && [selected.src, selected.dst].includes(a.path))
  ) {
    hex(0, 0, 87);
    c.fillStyle = col + "22";
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = 2;
    c.stroke();
  }
  c.drawImage(porcelain(col, !a.depth, density), -92, -106, 184, 212);
  c.textAlign = "center";
  function label(str, y, size, weight, ink, max) {
    c.font =
      weight + " " + size + "px -apple-system,BlinkMacSystemFont,sans-serif";
    c.fillStyle = ink;
    const text = shortLabel(c, str, max);
    if (y === 16 || y === 36 || y === -23) {
      changingText(a.path + "|" + y, text, (line, off) =>
        c.fillText(line, 0, y + off),
      );
    } else c.fillText(text, 0, y);
  }
  if (a.status === "运行中" && !reduced.matches) {
    const phase = (t / 1650 + a.depth * 0.2) % 1;
    c.globalAlpha = 1 - phase;
    dot(0, -48, 12 + phase * 10, light + "70");
    c.globalAlpha = 1;
  }
  jewel(0, -48, 10.5, light);
  c.lineWidth = 2;
  c.strokeStyle = "#fff";
  c.beginPath();
  if (a.status === "完成") {
    c.moveTo(-4, -48);
    c.lineTo(-1, -45);
    c.lineTo(5, -51);
  }
  if (a.status === "失败" || a.status === "中断") {
    c.moveTo(-3, -51);
    c.lineTo(3, -45);
    c.moveTo(-3, -45);
    c.lineTo(3, -51);
  }
  c.stroke();
  label(
    roleOf(a),
    -23,
    11,
    600,
    rack ? ["#146e5d", "#765298", "#276f94", "#996124"][a.depth % 4] : sub,
    94,
  );
  label(name(a.path), -3, 16, 700, main, 121);
  const pct = a.usage?.limit
    ? " · " +
      Math.min(100, Math.round((a.usage.context / a.usage.limit) * 100)) +
      "%"
    : "";
  label(
    a.status + pct,
    16,
    13,
    600,
    rack && a.status === "失败" ? "#b33b54" : sub,
    116,
  );
  const tool = showTools && a.tool;
  const info = tool ? tool.text : a.nick || a.model || "";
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
function paint(t) {
  const c = ctx,
    d = cv.width / width;
  c.setTransform(d, 0, 0, cv.height / height, 0, 0);
  c.clearRect(0, 0, width, height);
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
  const hot = new Set();
  for (const { a, b, e, tree, count } of edges) {
    if (Math.hypot(b.px - a.px, b.py - a.py) < 142) continue;
    if (a.packed || graph.hive || Math.abs(a.depth - b.depth) <= 1) {
      const pad = graph.hive || a.packed ? 210 : 170;
      if (
        Math.max(a.px, b.px) + ox < -pad ||
        Math.min(a.px, b.px) + ox > width + pad ||
        Math.max(a.py, b.py) + oy < -pad ||
        Math.min(a.py, b.py) + oy > height + pad
      )
        continue;
    }
    const p = route(a, b),
      col = e ? color(e) : rack ? "#93a29c" : "#74869d";
    const lit =
      (e && selected === e) || (focusId && [a.path, b.path].includes(focusId));
    c.globalAlpha = lit ? 1 : focusId ? 0.18 : tree ? 0.74 : 0.58;
    c.beginPath();
    c.moveTo(...p.slice(0, 2));
    for (let j = 2; j < p.length; j += 6) c.bezierCurveTo(...p.slice(j, j + 6));
    c.strokeStyle = col;
    c.lineWidth = lit ? 3 : 2;
    if (!tree) c.setLineDash([4, 5]);
    c.stroke();
    c.setLineDash([]);
    if (e) {
      const [x, y] = point(p, 0.64),
        [u, v] = point(p, 0.63);
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(y - v, x - u));
      c.beginPath();
      c.moveTo(-5, -5);
      c.lineTo(2, 0);
      c.lineTo(-5, 5);
      c.stroke();
      c.restore();
      const [mx, my] = point(p, 0.38);
      if (count > 1) {
        dot(mx, my, 10, rack ? "#fffcf5" : "#162132");
        c.textAlign = "center";
        c.font = "600 11px sans-serif";
        c.fillStyle = col;
        c.fillText(count, mx, my + 4);
        c.textAlign = "left";
      }
      hits.push({ x: mx, y: my, w: 25, h: 25, e });
    }
    c.globalAlpha = 1;
  }
  packets = packets.filter((p) => t - p.start < 1300);
  for (const { e, start } of packets) {
    const a = graph.representative.get(e.src),
      b = graph.representative.get(e.dst) || a;
    if (!a || t < start || reduced.matches) continue;
    const f = (t - start) / 1300,
      col = color(e);
    hot.add((f < 0.55 ? a : b).path);
    if (a !== b && f < 0.78) {
      const p = route(a, b);
      for (let i = 14; i >= 0; i--) {
        const k = f / 0.78 - i * 0.012;
        if (k < 0) continue;
        const [x, y] = point(p, k);
        if (i) dot(x, y, 6 - i * 0.32, col + "78");
        else jewel(x, y, 9, col);
      }
    } else {
      const k = a === b ? f : (f - 0.78) / 0.22;
      c.globalAlpha = 1 - k;
      c.lineWidth = 3;
      c.strokeStyle = col;
      c.beginPath();
      hex(b.px, b.py, 85 + k * 17);
      c.stroke();
      c.globalAlpha = 1;
    }
  }
  for (const a of agents.values()) {
    if (
      Math.abs(ox + a.px - width / 2) > width / 2 + 125 ||
      Math.abs(oy + a.py - height / 2) > height / 2 + 125
    )
      continue;
    drawCell(a, t, hot.has(a.path));
  }
}
