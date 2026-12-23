// node tests/return-navigation.cjs <chrome> <Porcelain.html>
const assert = require("node:assert/strict"), fs = require("node:fs");
const { performance } = require("node:perf_hooks"), { chromium } = require("playwright");
assert.ok(process.argv[2] && process.argv[3], "usage: node tests/return-navigation.cjs <chrome> <Porcelain.html>");
const demo = fs.readFileSync(process.argv[3], "utf8");
assert.ok(demo.includes("window.demo=true") && demo.includes("/*CHECK*/"));
const pageData = demo.replace("/*CHECK*/", () => `
  lastDemo = Infinity;
  window.hiveQA = {
    get ready() { return !!rev && !busy && !!graph && !glideState; },
    get count() { return agents.size; },
    get focus() { return focusId; },
    get reduced() { return reduced.matches; },
    select: choose,
    gap() { const a = agents.get(focusId); return $("agentTip").getBoundingClientRect().top - oy - a.py - cellRadius(a, false); },
    reply() { animateEvents([events.findLast(e => e.kind === "回传")]); invalidate(); },
  };
`);
const ROLES = { "/root/worker3": "交互设计", "/root/worker17": "样式设计", "/root/worker4": "前端开发" };
const WAIT_19 = new Set(["/root/worker3", "/root/worker17"]);
const ready = (p, n) => p.waitForFunction(n => window.hiveQA?.ready && hiveQA.count === n, n);
const counts = async (p, w, r) => assert.deepEqual(await p.locator("#dispatch b").allTextContents(), [String(w), String(r)]);
const inView = (p, sel, hit = false) => p.locator(sel).evaluate((el, hit) => {
  const r = el.getBoundingClientRect(), s = getComputedStyle(el);
  const ok = r.width > 0 && r.height > 0 && s.visibility !== "hidden" && +s.opacity > 0 &&
    r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 2;
  return ok && (!hit || el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)));
}, hit);

async function checkEdgeBubble(p) {
  await p.evaluate(() => hiveQA.reply());
  await p.waitForSelector("#activityTip");
  await p.waitForFunction(() => document.querySelector("#activityIcon img")?.naturalWidth > 0 && !document.querySelector("#activityTip").getAnimations().length);
  assert.ok(await inView(p, "#activityTip"), "#activityTip overflowed or hidden");
  const { name, text } = await p.evaluate(() => ({ name: document.getElementById("activityName").textContent.trim(), text: document.getElementById("activityText").textContent.trim() }));
  assert.ok(name.includes(ROLES["/root/worker4"]) && text.length > 0);
}

async function jump(p, timings, key, act, expectWait = true) {
  const start = performance.now();
  await act();
  await p.waitForFunction(() => hiveQA.ready && !document.getElementById("agentTip").hidden && !document.querySelector("#agentTip").getAnimations().length);
  const ms = +(performance.now() - start).toFixed(1);
  assert.ok(Number.isFinite(ms) && ms >= 0);
  timings[key] = ms;
  assert.ok(await inView(p, "#agentTip"), "#agentTip overflowed");
  assert.ok(await p.isHidden("#activityTip"), "#activityTip should hide");
  assert.ok(await inView(p, "#awaiting", true), "#awaiting not reachable");
  const info = await p.evaluate(() => ({
    focus: hiveQA.focus, name: document.getElementById("tipName").textContent.trim(), state: document.getElementById("tipState").textContent.trim(),
  }));
  assert.ok(info.name.length > 0, "missing role in #tipName");
  if (ROLES[info.focus]) assert.ok(info.name.includes(ROLES[info.focus]), `role mismatch: ${info.name}`);
  if (expectWait) assert.ok(info.state.includes("等待确认"), `state mismatch: ${info.state}`);
  return info.focus;
}

async function openBoard(browser, viewport, hasTouch = false) {
  const p = await browser.newPage({ viewport, offline: true, hasTouch, deviceScaleFactor: 2 });
  p.setDefaultTimeout(4500);
  const errors = []; p.on("pageerror", e => errors.push(e.message));
  await p.setContent(pageData); await ready(p, 7); await counts(p, 1, 3);
  return { p, errors };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.argv[2] });
  const timings = {};
  try {
    // 1. Desktop: 7-node edge bubble, 19-node 2-waiting, rapid clicks, keyboard, dark+grayscale+reduced-motion
    const { p, errors } = await openBoard(browser, { width: 1280, height: 820 });
    await checkEdgeBubble(p);
    assert.equal(await jump(p, timings, "desktop7WaitMs", () => p.click("#awaiting")), "/root/worker3");
    await p.evaluate(() => hiveQA.select("demo"));
    await ready(p, 19); await counts(p, 2, 6);
    const seen = [];
    for (let i = 0; i < 3; i++) seen.push(await jump(p, timings, `desktop19Wait${i + 1}Ms`, () => p.click("#awaiting")));
    assert.deepEqual(new Set(seen.slice(0, 2)), WAIT_19); assert.equal(seen[2], seen[0]);
    assert.ok(WAIT_19.has(await jump(p, timings, "rapidAwaitMs", async () => { await p.click("#awaiting"); await p.click("#awaiting"); await p.click("#awaiting"); })));
    await jump(p, timings, "rapidReturnMs", async () => { await p.click("#returned"); await p.click("#returned"); }, false);
    await p.focus("#awaiting");
    assert.equal(await p.evaluate(() => document.activeElement.id), "awaiting");
    assert.ok(WAIT_19.has(await jump(p, timings, "keyEnterMs", () => p.keyboard.press("Enter"))));
    await p.keyboard.press("Escape"); await p.locator("#agentTip").waitFor({state:"hidden",timeout:1800});
    await p.focus("#awaiting");
    assert.ok(WAIT_19.has(await jump(p, timings, "keySpaceMs", () => p.keyboard.press("Space"))));
    await p.focus("#stateToggle"); await p.keyboard.press("Enter");
    assert.ok(await inView(p, "#signals button:first-child", true));
    await p.keyboard.press("Escape"); assert.ok(await p.isHidden("#statePanel"));
    assert.equal(await p.evaluate(() => document.activeElement.id), "stateToggle");
    await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await p.evaluate(() => { document.documentElement.style.filter = "grayscale(1)"; });
    assert.equal(await p.evaluate(() => hiveQA.reduced), true);
    const darkSeen = [];
    for (let i = 0; i < 2; i++) darkSeen.push(await jump(p, timings, `darkGrayReduced${i + 1}Ms`, () => p.click("#awaiting")));
    assert.deepEqual(new Set(darkSeen), WAIT_19); assert.deepEqual(errors, []); await p.close();
    // 2. Narrow touch: 390x844, 7-node edge bubble + 19-node 2-waiting taps
    const { p: m, errors: mErrors } = await openBoard(browser, { width: 390, height: 844 }, true);
    await checkEdgeBubble(m);
    assert.equal(await jump(m, timings, "touch7WaitMs", () => m.locator("#awaiting").tap()), "/root/worker3");
    assert.ok(await m.evaluate(() => hiveQA.gap() >= 6), "pinned tip covers selection");
    await m.evaluate(() => hiveQA.select("demo"));
    await ready(m, 19); await counts(m, 2, 6);
    const touchSeen = [];
    for (let i = 0; i < 2; i++) {
      touchSeen.push(await jump(m, timings, `touch19Wait${i + 1}Ms`, () => m.locator("#awaiting").tap()));
      assert.ok(await m.evaluate(() => hiveQA.gap() >= 6), "pinned tip covers selection");
    }
    assert.deepEqual(new Set(touchSeen), WAIT_19); assert.deepEqual(mErrors, []); await m.close();
    console.log(JSON.stringify({ passed: true, timings }));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
