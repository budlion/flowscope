const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let rack = true;
try {
  rack = localStorage.getItem("flowscope.porcelain") !== "flat";
} catch {}

function applyFinish() {
  document.body.classList.toggle("rack", rack);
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
  window.addEventListener("keydown", (e) => {
    if (e.target !== document.body || e.altKey || e.metaKey || e.ctrlKey)
      return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      step(e.key === "ArrowRight" ? 1 : -1);
    }
    if (e.key === "Home") {
      e.preventDefault();
      centerOn("/root");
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
let snapLayout = false,
  layoutUntil = 0;
function layout() {
  snapLayout = cursor !== null && !playing;
  const previous = agents;
  graph = projectGraph(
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
    a.fromX = old?.px != null ? old.px + shiftX : a.x;
    a.fromY = old?.py != null ? old.py + shiftY : a.y;
    a.since = motion;
    if (!snapLayout && (a.fromX !== a.x || a.fromY !== a.y))
      layoutUntil = motion + 370;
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
      new Option("定位 Agent", ""),
      ...paths.map((p) => new Option(p, p)),
    );
  picker.value = "";
  camera();
}
function locate(path) {
  if (!path) return;
  for (const p of folded) if (path.startsWith(p + "/")) folded.delete(p);
  focusId = path;
  selected = null;
  panel = "全部";
  update();
  if (agents.has(path)) centerOn(path);
}
function route(a, b) {
  if (graph.hive) {
    const dx = b.px - a.px,
      dy = b.py - a.py,
      len = Math.hypot(dx, dy) || 1;
    const nx = dx / len,
      ny = dy / len,
      offset = len > 270 ? 17 : 10;
    const x = a.px + nx * 88 - ny * offset,
      y = a.py + ny * 88 + nx * offset;
    const u = b.px - nx * 88 - ny * offset,
      v = b.py - ny * 88 + nx * offset;
    const bend = len > 270 ? Math.min(185, len * 0.36) : 0;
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
      x = a.px + side * 88;
    return [x, a.py, x + side * 64, a.py, x + side * 64, b.py, x, b.py];
  }
  const x = a.px + sign * 88,
    u = b.px - sign * 88,
    y = a.py + sign * 10,
    v = b.py + sign * 10;
  if (Math.abs(a.depth - b.depth) > 1) {
    const lane = -sign * (graph.h / 2 - 28),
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
function hex(x, y, r) {
  const c = ctx;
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
function drawCell(a, t, hot) {
  const col = ["失败", "中断"].includes(a.status)
    ? pink
    : [mint, purple, cyan, gold][a.depth % 4];
  const c = ctx,
    x = a.px,
    y = a.py;
  const main = rack ? "#243d37" : "#eef6ff",
    sub = rack ? "#40594f" : "#bad0e7";
  c.save();
  const density = cv.width / width;
  const align = (v, o) => Math.round((o + v) * density) / density - o;
  c.translate(align(x, ox), align(y, oy));
  const highlight =
    hot ||
    hover === a.path ||
    focusId === a.path ||
    (selected && [selected.src, selected.dst].includes(a.path));
  if (highlight) {
    hex(0, 0, 109);
    c.fillStyle = col + "22";
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = 2.5;
    c.stroke();
  }
  c.shadowColor = rack ? "#44371c40" : "#0009";
  c.shadowBlur = 15;
  c.shadowOffsetY = 8;
  hex(0, 4, 102);
  c.fillStyle = rack ? "#ccc6b6" : "#081021";
  c.fill();
  c.shadowColor = "transparent";
  const g = c.createLinearGradient(-40, -80, 40, 100);
  g.addColorStop(0, rack ? "#fffefa" : "#2b405d");
  g.addColorStop(1, rack ? "#efece1" : "#142239");
  hex(0, 0, 102);
  c.fillStyle = g;
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = rack ? "white" : "#627697";
  c.stroke();
  hex(0, 0, 94);
  c.fillStyle = col + (a.depth ? "0b" : "20");
  c.fill();
  c.strokeStyle = col + (a.depth ? "54" : "a8");
  c.lineWidth = 1.6;
  c.stroke();
  const running = a.status === "运行中";
  if (running && !reduced.matches) {
    const phase = (t / 1900 + a.depth * 0.2) % 1;
    c.globalAlpha = 1 - phase;
    dot(0, -48, 17 + phase * 16, col + "70");
    c.globalAlpha = 1;
  }
  jewel(0, -48, 16, col);
  c.textAlign = "center";
  function label(str, x, y, size, weight, ink, max) {
    c.font =
      weight + " " + size + "px -apple-system, BlinkMacSystemFont, sans-serif";
    c.fillStyle = ink;
    let s = String(str).slice(0, 96);
    if (c.measureText(s).width > max) {
      while (s.length && c.measureText(s + "…").width > max) s = s.slice(0, -1);
      s += "…";
    }
    c.fillText(s, x, y);
  }
  label(name(a.path), 0, -3, 20, 700, main, 148);
  const pct = a.usage?.limit
    ? " · " +
      Math.min(100, Math.round((a.usage.context / a.usage.limit) * 100)) +
      "%"
    : "";
  label(a.status + pct, 0, 21, 16, 600, sub, 140);
  const tool = showTools && a.tool;
  label(
    tool ? tool.text : a.nick || a.model || a.path,
    0,
    46,
    15,
    550,
    sub,
    117,
  );
  if (a.children.length || a.hidden) {
    dot(0, 74, 14, rack ? "#fffefa" : "#101d31");
    c.lineWidth = 1;
    c.strokeStyle = col + "70";
    c.stroke();
    label(
      a.hidden ? "+" + a.hidden : "−",
      0,
      a.hidden ? 78 : 80,
      a.hidden ? 11 : 20,
      600,
      rack ? col : "#fff",
      26,
    );
  }
  c.restore();
  hits.push({ x, y, w: 177, h: 204, path: a.path, hex: true });
  if (tool) hits.push({ x, y: y + 41, w: 120, h: 21, e: tool });
  if (a.children.length || a.hidden)
    hits.push({ x, y: y + 74, w: 32, h: 32, path: a.path, fold: true });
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
        : 1 - Math.pow(1 - Math.min(1, (t - a.since) / 360), 3);
    a.px = a.fromX + (a.x - a.fromX) * f;
    a.py = a.fromY + (a.y - a.fromY) * f;
  }
  const hot = new Set();
  for (const { a, b, e, tree, count } of edges) {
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
      hex(b.px, b.py, 105 + k * 21);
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
