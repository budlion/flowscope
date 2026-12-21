// The dial is a readout of context usage. It does not change agent settings.
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let rack = true;
try {
  rack = localStorage.getItem("flowscope.finish") !== "flat";
} catch {}
const angles = new Map();
function applyFinish() {
  document.body.classList.toggle("rack", rack);
  $("finish").textContent = rack ? "拟物" : "经典";
  $("finish").title = rack ? "切换到经典主题" : "切换到拟物主题";
  $("finish").setAttribute("aria-pressed", String(rack));
  resize();
}
function installConsole() {
  $("finish").onclick = () => {
    rack = !rack;
    try {
      localStorage.setItem("flowscope.finish", rack ? "rack" : "flat");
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
      fit();
    }
  });
  applyFinish();
}
function renderDial(c, a, t, pct) {
  const radius = a.isMain ? 56 : 39;
  const col = a.color;
  const selectedNode = focusId === a.id || hover === a.id;
  const tau = Math.PI * 2;
  const circle = (r, fill) => {
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.fillStyle = fill;
    c.fill();
  };
  const metal = (...colors) => {
    const g = c.createLinearGradient(-24, -54, 20, 54);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  };
  const arc = (r, start, end, w, color) => {
    c.beginPath();
    c.arc(0, 0, r, start, end);
    c.strokeStyle = color;
    c.lineWidth = w;
    c.stroke();
  };
  c.save();
  c.translate(a.x, a.y);
  c.scale(radius / 56, radius / 56);
  c.shadowOffsetY = 6;
  c.shadowBlur = 10;
  c.shadowColor = "#000d";
  circle(60, metal("#08090a", "#232526", "#676a69"));
  c.shadowOffsetY = 0;
  c.shadowBlur = 0;
  circle(58, "#0a0c0e");
  circle(54, metal("#363a3b", "#1a1c1d"));
  const start = Math.PI * 0.75,
    range = 1.5 * Math.PI;
  const prev = angles.get(a.id) ?? pct ?? 0;
  const value = reduced.matches
    ? (pct ?? 0)
    : prev + ((pct ?? 0) - prev) * 0.32;
  angles.set(a.id, value);
  for (let i = 0; i <= 40; i++) {
    const p = start + (range * i) / 40;
    const lit = pct !== null && i <= value * 40;
    arc(52, p - 0.018, p + 0.018, i % 5 ? 4 : 8, lit ? col : "#6a7172");
  }
  if (selectedNode) {
    c.shadowBlur = 10;
    c.shadowColor = col;
    arc(59, 0, tau, 2, col);
    c.shadowBlur = 0;
  }
  c.shadowColor = "#000";
  c.shadowBlur = 6;
  c.shadowOffsetY = 3;
  circle(44, "#0a0d0c");
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;
  const alloy =
    c.createConicGradient?.(-1.2, 0, 0) ??
    c.createLinearGradient(-32, -32, 32, 32);
  [
    "#e6e6de",
    "#979a98",
    "#535756",
    "#a9aead",
    "#f7f7ee",
    "#7f8383",
    "#505453",
    "#e6e6de",
  ].forEach((v, i) => alloy.addColorStop(i / 7, v));
  circle(42, alloy);
  for (let i = 0; i < 80; i++)
    arc(40, (i * tau) / 80, (i * tau) / 80 + 0.026, 4, "#141615a6");
  circle(37, metal("#f7f7ef", "#686d6e", "#c8c9c2"));
  circle(35, alloy);
  for (let r = 25; r < 35; r += 1.4) arc(r, 0, tau, 0.5, "#0002");
  circle(25, metal("#464c50", "#fff"));
  circle(23, metal("#141619", "#353a3d"));
  if (pct !== null) {
    c.save();
    c.rotate(start + range * value);
    c.strokeStyle = "#161919";
    c.lineWidth = 5;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(28, 0);
    c.lineTo(39, 0);
    c.stroke();
    c.strokeStyle = col;
    c.lineWidth = 2.5;
    c.stroke();
    c.restore();
  }
  const live = a.status === "运行中";
  const light = live && !reduced.matches ? 0.76 + 0.22 * Math.sin(3 * t) : 1;
  c.fillStyle = col;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.shadowColor = col;
  c.shadowBlur = 6 * light;
  c.font = "bold 15px Menlo, monospace";
  c.fillText(pct === null ? "—" : Math.round(pct * 100) + "%", 0, 0);
  c.translate(0, 51);
  circle(5, "#080b0a");
  c.globalAlpha = light;
  circle(3.2, col);
  c.restore();
}
function cable(c, from, to) {
  if (!from || !to) return;
  const p = computeControlPoints(from.x, from.y, to.x, to.y);
  if (!p) return;
  c.save();
  c.beginPath();
  c.moveTo(from.x, from.y);
  c.bezierCurveTo(p.cp1x, p.cp1y, p.cp2x, p.cp2y, to.x, to.y);
  c.shadowColor = "#000a";
  c.shadowBlur = 3;
  c.shadowOffsetY = 3;
  c.lineWidth = 6;
  c.strokeStyle = "#080a0b";
  c.stroke();
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;
  c.strokeStyle = "#33383a";
  c.lineWidth = 4;
  c.stroke();
  c.restore();
}
