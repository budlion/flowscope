// CHROME=/path/to/chrome node tests/fluidity.cjs [Demo.html] [7|19|100|256|512]
// Compare like-for-like runs. Timing is diagnostic, not a fixed refresh-rate gate.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");

// Inserted into the offline board's test hook, without changing the bundle on disk.
function install(size) {
  const wasOverview = overview();
  id = fixture.rows[0].id;
  switchMode(wasOverview);
  lastDemo = Infinity; // Drive deterministic synthetic arrivals instead of the demo carousel.
  const at = i => new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
  const workers = Array.from({length:size}, (_, i) => ({
    path:i ? "/root/worker" + i : "/root", nick:i ? "开发 " + i : "主控",
    role:i ? "子 Agent" : "主控", state:"运行中", model:"Codex", start:at(i), tools:0,
  }));
  const log = workers.map(({path}, i) => ({
    src:"/root", dst:i ? path : "", time:at(i), kind:i ? "派工" : "启动", text:"验证布局",
  }));
  // One worker waits while the others alternate messages and directed returns.
  log.push({src:workers.at(-1).path, dst:"", time:at(size), kind:"等待确认", text:"确认键盘方案"});
  const firstExchange = log.length;
  function append(n) {
    for (let i=0; i<n; i++) {
      const j = log.length - firstExchange, peer = workers[1 + Math.floor(j/2) % (size-2)].path;
      log.push({src:j%2 ? peer : "/root", dst:j%2 ? "/root" : peer,
        time:at(log.length), kind:j%4 === 1 ? "回传" : "消息", text:"检查键盘操作 " + j});
    }
  }
  append(64);
  window.demoRead = async () => ({ok:true, json:async () => {
    const last = log.at(-1).time;
    return {rows:[{...fixture.rows[0], count:size, last}], rev:rev+1,
      nodes:workers.map(n => ({...n,last})), events:log.slice()};
  }});

  const draw = paint, stroke = flowStroke, originalSeek = seek;
  const seeks = [];
  seek = value => {
    const start = performance.now();
    originalSeek(value);
    seeks.push(performance.now() - start);
  };
  let paints = [], signals = 0;
  flowStroke = (...args) => { signals++; return stroke(...args); };
  paint = t => {
    const start = performance.now(), before = signals;
    draw(t);
    paints.push({ms:performance.now()-start, time:document.timeline.currentTime,
      signal:signals>before, motion:t, cursor, dx});
  };

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const frameTime = () => new Promise(requestAnimationFrame);
  function percentile(values, p) {
    values.sort((a,b) => a-b);
    return +values[Math.ceil(values.length*p)-1].toFixed(2);
  }
  // Timestamps are browser animation ticks. drawGap measures real paint calls.
  // paintMs excludes deferred rasterization and physical display presentation.
  async function sample(ms, step, intervals = []) {
    const start = await frameTime();
    paints = [];
    let prev = start;
    do {
      await step(prev-start);
      const now = await frameTime();
      intervals.push(now-prev);
      prev = now;
    } while (prev-start < ms);
    if (paints.length < 2) throw Error("No sustained drawing");
    const gaps = paints.slice(1).map((p,i) => p.time-paints[i].time);
    return {frames:intervals.length, rafMedian:percentile(intervals,.5), rafP95:percentile(intervals,.95),
      over33:intervals.filter(v => v>33).length, over50:intervals.filter(v => v>50).length,
      draws:paints.length, drawGapP95:percentile(gaps,.95), drawOver33:gaps.filter(v=>v>33).length,
      paintMsP95:percentile(paints.map(p=>p.ms),.95),
      signalTicks:new Set(paints.filter(p=>p.signal).map(p=>p.motion)).size};
  }
  window.ready = () => rev && !busy && graph?.hive && agents.size === size && rack;
  window.navProbe = {
    snapshot:()=>({focus:focusId, scheduled:frameHandle!==null, lost:surfaceLost,
      tiles:shellCache.size+iconCache.size, hits:hits.length, cursor, dx, dy}),
    seek, invalidate,
    fold:()=>{folded.add("/root");update();},
    reorder:()=>{
      const map = agents;
      agents = new Map([...map].reverse());
      nodeNavigator.refresh();
    },
  };
  window.measure = async (soak = false) => {
    await document.fonts.ready;
    // Rewind the synthetic source between rounds. Otherwise ordinary history
    // growth looks like retained heap, and each round has more work to do.
    if (log.length > firstExchange+64) {
      log.length = firstExchange+64;
      seek(null);
      panTo(0, 0);
      await poll();
      if (events.length !== log.length) throw Error("Fixture rewind failed");
    }
    await sleep(500);
    if (document.querySelectorAll("canvas").length !== 1) throw Error("Expected a single canvas");
    const ticks = soak ? {live:[], replay:[], pan:[], scrub:[]} : {};
    let bursts = 0;
    const live = await sample(2000, async elapsed => {
      if (bursts<3 && elapsed >= bursts*650) {
        append(24);
        bursts++;
        await poll();
      }
    }, ticks.live);
    if (events.length !== firstExchange+64+72) throw Error("Missing live batch");
    seek(firstExchange-1);
    for (let i=0; i<3 && speed!==8; i++) $("speed").click();
    if (speed!==8) throw Error("Replay speed did not reach 8x");
    $("play").click();
    await sleep(280); // The player waits 900/speed ms before the first event.
    const first = cursor;
    const replay = await sample(2000, () => {}, ticks.replay);
    replay.steps = cursor - first;
    $("play").click();
    const pan = await sample(1200, elapsed => {
      const x = 145*Math.sin(elapsed/180);
      cv.dispatchEvent(new WheelEvent("wheel", {deltaX:dx-x, cancelable:true}));
    }, ticks.pan);
    pan.span = Math.round(Math.max(...paints.map(p=>p.dx)) - Math.min(...paints.map(p=>p.dx)));
    const tick = $("tick");
    seeks.length = 0;
    const scrub = await sample(1200, elapsed => {
      tick.value = firstExchange + Math.round(60*(1-Math.cos(elapsed/180)));
      tick.dispatchEvent(new Event("input"));
    }, ticks.scrub);
    scrub.positions = new Set(paints.map(p=>p.cursor)).size;
    scrub.seekMsP95 = percentile(seeks, .95);
    tick.dispatchEvent(new Event("change"));
    if (cursor !== +tick.value) throw Error("Final seek lost");
    if (restoreFeed !== null || feedState.preview) throw Error("Preview survived release");
    seeks.length = 0;
    await sleep(500);
    paints = [];
    await sleep(1000);
    if (frameHandle !== null) throw Error("Idle canvas still scheduling frames");
    return {live, replay, pan, scrub, idleDraws:paints.length, ...(soak && {ticks})};
  };
  window.checkCleanup = async () => {
    if (!hiveLayoutCache.length) throw Error("No cached layout to release");
    invalidate();
    if (frameHandle === null) throw Error("No pending frame to cancel");
    window.dispatchEvent(new PageTransitionEvent("pagehide", {persisted:false}));
    await frameTime();
    return {aborted:signal.aborted, scheduled:frameHandle!==null, draws:paints.length,
      layouts:hiveLayoutCache.length, routes:corridors.size};
  };
  window.checkInspector = async () => {
    const tick = $("tick"), feed = $("feed");
    const move = value => {
      tick.value = value;
      tick.dispatchEvent(new Event("input"));
    };
    toggle(false);
    seek(firstExchange+22);
    const retained = feed.querySelectorAll("details")[3];
    if (!retained) throw Error("No feed history");
    retained.open = true;
    seek(firstExchange+21);
    if (!retained.isConnected || !retained.open) throw Error("Lost expanded row");
    if (size >= 100) {
      move(firstExchange+22);
      move(firstExchange+20);
      await frameTime();
      const preview = [...feed.querySelectorAll("details")];
      if (preview.length !== 3 || preview.some((row,i) => row.event !== events[firstExchange+20-i]))
        throw Error("Dense preview retained a future event");
      tick.dispatchEvent(new Event("change"));
      if (feed.querySelectorAll("details").length !== 24 || restoreFeed !== null)
        throw Error("Slider release failed to restore history");
      move(firstExchange+16);
      move(firstExchange+15);
      tick.dispatchEvent(new Event("pointercancel"));
      if (cursor !== firstExchange+15 || feedState.preview || restoreFeed !== null)
        throw Error("Pointer cancellation lost the final position");
      move(firstExchange+18);
      move(firstExchange+17);
      await sleep(260);
      if (feed.querySelectorAll("details").length !== 24 || restoreFeed !== null ||
          feed.querySelector("details")?.event !== events[firstExchange+17])
        throw Error("Missing change event left an incomplete inspector");
    }
    toggle(true);
    if (feed.childElementCount || $("context").textContent) throw Error("Closed inspector kept content");
    const picker = $("locate");
    seek(0);
    if (directoryItems().length !== 1 || directoryItems()[0].id !== "/root")
      throw Error("Directory retained future workers or lost root");
    seek(firstExchange+21);
    if (directoryItems().length !== size || directoryItems().at(-1).id !== workers.at(-1).path ||
        picker !== $("locate") || $("nodeDirectory").querySelectorAll("button").length > 40)
      throw Error("Directory lost worker or materialized unbounded DOM on seek");
    for (let i=0;i<32;i++) move(firstExchange + 90 - i);
    await frameTime();
    move(firstExchange+4);
    tick.dispatchEvent(new Event("change"));
    if (feed.childElementCount || cursor !== firstExchange+4) throw Error("Hidden panel kept stale results");
    toggle(false);
    const rendered = [...feed.querySelectorAll("details")];
    if (rendered[0]?.event !== events[cursor] ||
        rendered.some(row => events.indexOf(row.event) > cursor))
      throw Error("Inspector reopened at wrong position");
  };
  window.checkReduced = async () => {
    if (!reduced.matches) throw Error("Reduced motion inactive");
    const previous = events.length;
    paints = [];
    seek(null);
    append(24);
    await poll();
    await sleep(400);
    if (events.length !== previous+24 || !paints.length) throw Error("Reduced-motion update lost");
    const updates = paints.length;
    await sleep(600);
    return {signalDraws:paints.filter(p=>p.signal).length, idleDraws:paints.length-updates};
  };
}

async function withBoard(file, count, check) {
  assert.ok([7, 19, 100, 256, 512].includes(count));
  const demo = fs.readFileSync(file, "utf8");
  assert.ok(demo.includes("window.demo=true") && demo.includes("/*CHECK*/"));
  const browser = await chromium.launch({executablePath:process.env.CHROME});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:820},deviceScaleFactor:2,
      reducedMotion:"no-preference", offline:true});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(6000);
    console.log("Chromium", browser.version(), "1280x820 DPR 2", count, "agents, timings in ms");
    await page.setContent(demo.replace("/*CHECK*/", () => `(${install})(${count});`));
    await page.waitForFunction(() => window.ready?.());
    await check(page);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

function checkRound(result) {
  assert.ok(result.live.signalTicks > 1 && result.replay.signalTicks > 1);
  assert.ok(result.replay.steps > 1 && result.pan.span > 200 && result.scrub.positions > 2);
  assert.equal(result.idleDraws, 0);
}

module.exports = {withBoard, checkRound};
if (require.main === module) {
  withBoard(process.argv[2] || "Demo.html", Number(process.argv[3] || 19), async page => {
    const result = await page.evaluate(() => measure());
    await page.evaluate(() => checkInspector());
    await page.emulateMedia({reducedMotion:"reduce"});
    result.reduced = await page.evaluate(() => checkReduced());
    console.log(JSON.stringify(result));
    checkRound(result);
    assert.deepEqual(result.reduced, {signalDraws:0, idleDraws:0});
  }).catch(err => { console.error(err); process.exitCode = 1; });
}
