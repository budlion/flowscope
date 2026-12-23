// node tests/device-probe.cjs Demo.html /tmp/probe.html
// A standalone synthetic board for Safari. No Playwright or server required.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");

const panel = `
<style>
#deviceProbe {
  position:fixed; z-index:20; inset:8px 0 auto; margin:auto; width:min(392px, 96vw);
  max-height:calc(100dvh - 16px); overflow:auto; background:#fff; color:#173c35;
  border:1px solid #cdded7; border-radius:16px; padding:10px 12px; box-shadow:0 4px 16px #173c351f;
  font-size:14px; line-height:1.5; font-variant-numeric:tabular-nums;
}
#deviceProbe div {display:flex; gap:8px; align-items:center; justify-content:space-between}
#deviceProbe button, #deviceProbe select {
  min-width:0; min-height:44px; padding:6px 10px; flex:1; border:1px solid #6c9187;
  font-size:16px; color:#173c35; background:#fff; border-radius:10px; margin:6px 0;
}
#deviceProbe button {background:#126853; color:#fff}
#deviceProbe [disabled] {opacity:.65}
#deviceProbe :focus-visible {outline:3px solid #145ab2}
#deviceProbe table {width:100%; font-size:13px; text-align:right; border-collapse:collapse}
#deviceProbe th:first-child {text-align:left}
#deviceProbe th, #deviceProbe td {padding:3px 0; border-bottom:1px solid #dde9e4}
#deviceProbe p {margin:6px 0 0; font-size:13px}
#deviceProbe[data-state="invalid"] #probeStatus {color:#98330f}
</style>
<section id="deviceProbe" aria-label="大图流畅度测试" data-state="loading">
  <div><b>512 个模拟节点</b><span id="probeElapsed">0 秒</span></div>
  <div>
    <select id="probeRounds" aria-label="测试时长">
      <option value="1">快测 · 6 秒</option>
      <option value="5" selected>约 30 秒</option>
      <option value="100">约 10 分钟</option>
    </select>
    <button id="probeRun" disabled>开始测试</button>
  </div>
  <span id="probeStatus" role="status">请在支持 JavaScript 的浏览器中打开</span>
  <section id="probeResults" aria-label="测量结果" hidden>
    <table aria-label="各阶段动画回调间隔，单位毫秒">
      <thead><tr><th>阶段</th><th>样本</th><th>p95</th><th>&gt;33</th><th>&gt;50</th></tr></thead>
      <tbody id="probeRows"></tbody>
    </table>
    <p>rAF 回调间隔（毫秒）。末两列为超时次数。屏幕实际显示帧率需另测。</p>
    <p id="probeScreen"></p>
  </section>
</section>`;

// Serialized into the board's CHECK hook. Only this fixed function becomes
// code. The CLI paths, browser URL and original demo payload are never copied.
function installProbe() {
  const count = 512;
  const at = i => new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
  const workers = Array.from({length:count}, (_, i) => ({
    path:i ? "/root/worker" + i : "/root", nick:i ? "开发 " + i : "主控",
    role:i ? "子 Agent" : "主控", state:"运行中", model:"Codex", start:at(i), tools:0,
  }));
  const log = workers.map(({path}, i) => ({
    src:"/root", dst:i ? path : "", time:at(i), kind:i ? "派工" : "启动", text:"检查布局",
  }));
  for (let i=0; i<128; i++) {
    const peer = workers[1 + Math.floor(i/2)].path;
    log.push({src:i%2 ? peer : "/root", dst:i%2 ? "/root" : peer, time:at(log.length),
      kind:i%2 ? "回传" : "消息", text:"核对结果 " + i});
  }
  const last = log.at(-1).time;
  const row = {id, project:"RelayComb", title:"大图流畅度测试", cwd:"demo", runtime:"codex",
    count, start:at(0), last, active:true};
  window.demoRead = async () => ({ok:true, json:async () => ({
    rows:[row], nodes:workers.map(n => ({...n,last})), events:log, rev:1,
  })});
  lastDemo = Infinity;

  const probe = $("deviceProbe"), button = $("probeRun"), rounds = $("probeRounds");
  const status = $("probeStatus"), elapsed = $("probeElapsed"), tick = $("tick");
  const names = ["平移", "拖动", "回放"];
  const ready = () => rev && !busy && graph?.hive && agents.size === count && events.length === log.length;
  let run = null;
  const draw = paint;
  paint = t => {
    draw(t);
    // A ticking browser alone cannot establish that the graph actually moved.
    if (!run) return;
    const value = run.phase === 0 ? dx : cursor;
    run.min = Math.min(run.min, value);
    run.max = Math.max(run.max, value);
  };

  function showResults(samples) {
    const body = $("probeRows");
    body.replaceChildren();
    samples.forEach((values, i) => {
      values.sort((a,b) => a-b);
      const line = body.insertRow();
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = names[i];
      line.append(label);
      const p95 = values.length ? values[Math.ceil(.95*values.length)-1].toFixed(1) : "—";
      for (const v of [values.length, p95, values.filter(x=>x>33).length, values.filter(x=>x>50).length])
        line.insertCell().textContent = v;
    });
    $("probeScreen").textContent = width + " × " + height + " · DPR " + devicePixelRatio +
      (reduced.matches ? " · 已减少动态效果" : "");
    $("probeResults").hidden = false;
  }

  function stop(reason) {
    if (!run) return;
    const {handle, start, samples} = run;
    run = null;
    cancelAnimationFrame(handle);
    elapsed.textContent = ((performance.now()-start)/1000).toFixed(1) + " 秒";
    probe.dataset.state = reason ? "invalid" : "complete";
    status.textContent = reason ? reason + "，结果不完整" : "已完成";
    button.textContent = "重新测试";
    rounds.disabled = false;
    showResults(samples);
    tick.dispatchEvent(new Event("change"));
    if (playing) $("play").click();
    panTo(0, 0);
  }

  function beginPhase(r, ts) {
    r.phase = r.step % names.length;
    r.since = r.prev = ts;
    r.frames = 0;
    r.min = Infinity;
    r.max = -Infinity;
    status.textContent = names[r.phase] + " · 第 " + (1 + Math.floor(r.step/3)) + " / " + r.rounds + " 轮";
    panTo(0, 0);
    seek(count - 1); // All workers are present throughout every phase.
    if (r.phase === 2) $("play").click();
  }

  function sample(ts) {
    const r = run;
    if (!r) return;
    if (document.hidden) return stop("页面已隐藏");
    if (!ready()) return stop("大图未就绪");
    if (r.step === -1) {
      r.step = 0;
      beginPhase(r, ts);
    } else {
      r.samples[r.phase].push(ts - r.prev);
      r.prev = ts;
      r.frames++;
    }
    const ms = ts - r.since;
    if (ms >= 2000) {
      if (r.phase === 1) {
        tick.dispatchEvent(new Event("change"));
        if (cursor !== +tick.value) return stop("拖动位置未同步");
      }
      if (r.frames < 10 || r.max - r.min < [100, 30, 2][r.phase])
        return stop(names[r.phase] + "样本或画面变化不足");
      if (++r.step === 3*r.rounds) return stop();
      beginPhase(r, ts);
    } else if (r.phase === 0) {
      // Same camera path as a pointer drag. No synthetic pointer capture on Safari.
      panTo(140*Math.sin(ms/210), 70*Math.sin(ms/170));
    } else if (r.phase === 1) {
      tick.value = count + Math.round(63*(1-Math.cos(ms/210)));
      tick.dispatchEvent(new Event("input"));
    }
    const seconds = Math.floor((ts-r.start)/1000);
    if (seconds > r.seconds) {
      r.seconds = seconds;
      elapsed.textContent = seconds + " 秒";
    }
    r.handle = requestAnimationFrame(sample);
  }

  on(document, "visibilitychange", () => { if (document.hidden) stop("页面已隐藏"); });
  on(window, "pagehide", () => stop("页面已离开"));
  on(window, "error", () => stop("运行出错"));
  on(window, "unhandledrejection", () => stop("运行出错"));
  on(window, "keydown", e => {
    if (e.target === document.body) e.stopImmediatePropagation();
  }, {capture:true});
  on(button, "click", () => {
    if (run) return stop("已停止");
    if (document.hidden || !ready()) return;
    $("probeResults").hidden = true;
    probe.dataset.state = "running";
    button.textContent = "停止测试";
    rounds.disabled = true;
    elapsed.textContent = "0 秒";
    run = {step:-1, rounds:+rounds.value, start:performance.now(), seconds:0, samples:[[],[],[]]};
    for (let i=0; speed !== 8 && i<3; i++) $("speed").click();
    if (speed !== 8) return stop("无法启动 8 倍速回放");
    run.handle = requestAnimationFrame(sample);
  });
  requestAnimationFrame(() => {
    if (!ready()) {
      probe.dataset.state = "invalid";
      status.textContent = "未载入模拟大图，请重新打开";
      return;
    }
    seek(count - 1);
    probe.dataset.state = "ready";
    status.textContent = "请保持前台，自动平移、拖动时间轴并回放";
    button.disabled = false;
  });
}

function generate(input, output) {
  // The trusted viewer build and generated demo must match. Discard the whole
  // demo bootstrap, including any fixture values, before inserting the probe.
  const demo = fs.readFileSync(input, "utf8");
  const source = fs.readFileSync(path.join(__dirname, "../src/index.html"), "utf8");
  const boot = "/*BOOT*/ startLocal()";
  const charset = '<meta charset="utf-8">';
  const hooks = [boot, charset, "/*CHECK*/", "<main>", "<script>", "</script>"];
  const [before, after] = source.split(boot);
  if (hooks.some(hook => source.split(hook).length !== 2) ||
      !demo.startsWith(before+"window.demo=true;") || !demo.endsWith(after))
    throw Error("请使用当前版本生成的离线 Demo.html");
  const html = source.replace(boot, 'window.demo=true;primary=mountBoard("probe");primary.start()')
    .replace("/*CHECK*/", () => `(${installProbe})();`)
    .replace("<main>", () => panel + "<main inert>")
    // Scope the viewer to an empty, private store even when served from an existing origin.
    .replace("<script>", "<script>\n(() => {\nconst localStorage = {getItem(){return null},setItem(){},removeItem(){}};\n")
    .replace("</script>", "\n})();\n</script>");
  const script = html.split("<script>")[1].split("</script>")[0];
  const hash = createHash("sha256").update(script.replace(/\r\n?/g,"\n")).digest("base64");
  const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; " +
    "style-src 'unsafe-inline'; script-src 'sha256-" + hash + "'";
  const page = html.replace(charset, () =>
    `${charset}<meta http-equiv="Content-Security-Policy" content="${policy}">`);
  fs.writeFileSync(output, page, {flag:"wx"});
}

if (process.argv.length !== 4) throw Error("用法：node tests/device-probe.cjs Demo.html /tmp/probe.html");
generate(process.argv[2], process.argv[3]);
