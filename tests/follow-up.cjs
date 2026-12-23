// node tests/follow-up.cjs <chrome> <Porcelain.html>
const assert = require("node:assert/strict"), fs = require("node:fs");
const { chromium } = require("playwright");

assert.ok(process.argv[2] && process.argv[3], "usage: node tests/follow-up.cjs <chrome> <Porcelain.html>");
const demo = fs.readFileSync(process.argv[3], "utf8");
assert.ok(demo.includes("window.demo=true") && demo.includes("/*CHECK*/"));

const pageData = demo.replace("/*CHECK*/", () => `
  lastDemo = Infinity;
  window.hiveQA = {
    get ready() { return !!rev && !busy && !!graph && !glideState; },
    get count() { return agents.size; },
    get reduced() { return reduced.matches; },
  };
`);

const ACTIONS = new Set(["修复", "排查", "优化", "开发", "更新", "核验", "构建", "部署"]);
const TOPICS = new Set([
  "移动端", "桌面端", "网页", "界面", "交互", "多 Agent 协作", "调用追踪", "额度与成本",
  "数据同步", "访问控制", "网络连接", "服务端", "数据存储", "配置", "性能", "兼容性",
  "文档", "测试", "版本发布", "代码质量",
]);
const BRIEF_ROLES = new Set(["未指定", "设计", "开发", "测试", "审查", "汇报", "发布"]);
const BRIEF_TOOLS = new Set(["未指定", "Codex", "Claude Code", "Antigravity", "命令行工具"]);

const ready = (p, n) => p.waitForFunction(n => window.hiveQA?.ready && hiveQA.count === n, n);
const settled = (p, sel) => p.waitForFunction(s => {
  const el = document.querySelector(s);
  return !!el && !el.hidden && (!el.matches("dialog") || el.open) && !el.getAnimations().length;
}, sel);

const inView = (p, sel, hit = false) => p.locator(sel).evaluate((el, hit) => {
  const r = el.getBoundingClientRect(), s = getComputedStyle(el);
  const ok = r.width > 0 && r.height > 0 && s.visibility !== "hidden" && +s.opacity > 0 &&
    r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 &&
    el.scrollWidth <= el.clientWidth + 2;
  return ok && (!hit || el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)));
}, hit);

async function checkNoOverflow(p, rootSel, label) {
  const issues = await p.locator(rootSel).evaluate(root => {
    const out = [], box = root.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1 || box.top < -1 || box.bottom > innerHeight + 1)
      out.push(`container out of viewport: ${Math.round(box.left)},${Math.round(box.top)}..${Math.round(box.right)},${Math.round(box.bottom)}`);
    if (root.scrollWidth > root.clientWidth + 2)
      out.push(`container horizontal overflow: ${root.scrollWidth} > ${root.clientWidth}`);
    for (const btn of root.querySelectorAll("button")) {
      if (btn.hidden || btn.closest("[hidden]")) continue;
      const s = getComputedStyle(btn);
      if (s.display === "none" || s.visibility === "hidden") continue;
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) { out.push(`zero-size button: ${btn.id || btn.textContent.trim()}`); continue; }
      const name = btn.id || btn.className || btn.textContent.trim().slice(0, 20);
      if (r.left < Math.max(-1, box.left - 1) || r.right > Math.min(innerWidth + 1, box.right + 1))
        out.push(`button clipped horizontally (${name}): ${Math.round(r.left)}..${Math.round(r.right)}`);
      if (!btn.classList.contains("batchTarget") && !btn.classList.contains("cut") && btn.scrollWidth > btn.clientWidth + 2)
        out.push(`button text overflow (${name}): ${btn.scrollWidth} > ${btn.clientWidth}`);
    }
    return out;
  });
  assert.deepEqual(issues, [], `${label} layout issues: ${issues.join("; ")}`);
}

function validWhitelistSummary(text) {
  if (!text) return false;
  const parts = text.split(" · ");
  if (ACTIONS.has(parts[0])) parts.shift();
  if (parts.length > 1) return false;
  const topics = parts.length ? parts[0].split("、") : [];
  return topics.length <= 2 && new Set(topics).size === topics.length && topics.every(t => TOPICS.has(t));
}

async function runScenario(browser, { name, viewport, hasTouch = false, reducedMotion = "no-preference" }) {
  const p = await browser.newPage({ viewport, offline: true, hasTouch, deviceScaleFactor: 2, reducedMotion });
  p.setDefaultTimeout(4500);
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  try {
    await p.setContent(pageData);
    await ready(p, 7);
    if (reducedMotion === "reduce") assert.equal(await p.evaluate(() => hiveQA.reduced), true, `${name}: reducedMotion`);

    // 1. Focus #space, Enter to open root tip, click #tipBatch
    await p.focus("#space");
    await p.keyboard.press("Enter");
    await settled(p, "#agentTip");
    await checkNoOverflow(p, "#agentTip", `${name} #agentTip`);
    assert.ok(await inView(p, "#tipBatch", true), `${name}: #tipBatch not visible/reachable`);
    await p.click("#tipBatch");

    // 2. Verify 6 candidates, only 3 default checked pending, no manual mark buttons
    await settled(p, "#batchSheet");
    await checkNoOverflow(p, "#batchSheet", `${name} #batchSheet draft`);
    const rows = p.locator("#batchSheet .batchRow");
    assert.equal(await rows.count(), 6, `${name}: expected 6 batch candidates`);
    assert.equal(await p.locator("#batchSheet .batchManual").count(), 0, `${name}: manual mark buttons should be removed`);
    const aligned = await rows.evaluateAll(list => list.every(row => {
      const pick = row.querySelector(".batchPick").getBoundingClientRect();
      const locate = row.querySelector(".batchLocate").getBoundingClientRect();
      return Math.abs((pick.top + pick.bottom - locate.top - locate.bottom) / 2) <= 1;
    }));
    assert.ok(aligned, `${name}: each locate button must stay beside its checkbox`);
    const initial = await rows.evaluateAll(list => list.map(r => ({
      checked: !!r.querySelector('input[type="checkbox"]')?.checked,
      state: r.querySelector(".batchState")?.textContent || "",
    })));
    const defaultChecked = initial.filter(i => i.checked);
    assert.equal(defaultChecked.length, 3, `${name}: expected 3 default checked pending candidates`);
    assert.ok(defaultChecked.every(i => !i.state.includes("已见回传")), `${name}: default checked should be pending`);

    // 3. Toggle a checkbox and lock the batch
    const toggleIdx = initial.findIndex(i => !i.checked);
    assert.ok(toggleIdx >= 0, `${name}: expected an unchecked candidate to toggle`);
    await rows.nth(toggleIdx).locator('input[type="checkbox"]').click();
    const lockBtn = p.locator("#batchSheet .batchPrimary");
    assert.ok((await lockBtn.textContent()).includes("4"), `${name}: lock count should update to 4`);
    await lockBtn.click();
    await p.waitForSelector("#batchSheet .batchDrop");
    await checkNoOverflow(p, "#batchSheet", `${name} #batchSheet locked`);
    await p.click("#batchSheet .batchClose");
    await p.waitForFunction(() => !document.querySelector("#batchSheet[open]"));

    // 4. Verify #batchProgress visible within viewport, reopen, cancel, check hidden
    assert.ok(await inView(p, "#batchProgress", true), `${name}: #batchProgress not in view`);
    assert.ok((await p.textContent("#batchProgress")).includes("/4"), `${name}: #batchProgress total mismatch`);
    await p.click("#batchProgress");
    await settled(p, "#batchSheet");
    await checkNoOverflow(p, "#batchSheet", `${name} #batchSheet reopened`);
    await p.click("#batchSheet .batchDrop");
    await p.waitForFunction(() => document.getElementById("batchProgress")?.hidden === true);
    assert.equal(await p.locator("#batchSheet[open]").count(), 0, `${name}: #batchSheet should close on cancel`);
    assert.ok(await p.isHidden("#batchProgress"), `${name}: #batchProgress should hide after cancel`);

    // 5. Open #recapOpen -> #deliveryTab -> #briefOpen and verify whitelist/preview
    assert.ok(await inView(p, "#recapOpen", true), `${name}: #recapOpen not in view`);
    await p.click("#recapOpen");
    await settled(p, "#recap");
    await checkNoOverflow(p, "#recap", `${name} #recap`);
    await p.click("#deliveryTab");
    await p.waitForSelector("#briefOpen:not([hidden]):not([disabled])");
    assert.ok(await inView(p, "#briefOpen", true), `${name}: #briefOpen not in view`);
    await p.click("#briefOpen");
    await settled(p, "#brief");
    await checkNoOverflow(p, "#brief", `${name} #brief`);

    const briefBoxes = p.locator('#brief .briefRow input[type="checkbox"]');
    assert.ok((await briefBoxes.count()) >= 1, `${name}: expected brief evidence candidates`);
    const summaries = await p.locator("#brief .briefSummary").allTextContents();
    for (const s of summaries) assert.ok(validWhitelistSummary(s.trim()), `${name}: non-whitelisted summary "${s}"`);
    await briefBoxes.first().click();
    const preview = await p.locator("#brief .briefPreview").inputValue();
    assert.ok(preview.includes("决策简报 · 本地草稿"), `${name}: missing brief header`);
    assert.ok(preview.includes("仅引用上报端固定词表摘要，不含原文或命令"), `${name}: missing brief whitelist note`);
    assert.ok(!preview.includes("/root/"), `${name}: raw path leaked into brief preview`);

    const extractBtn = p.locator("#brief .briefAction", { hasText: "提取为本地模板" });
    if (await extractBtn.isDisabled()) {
      await p.locator("#brief .briefSection").last().locator('input[type="checkbox"]').click();
    }
    await extractBtn.click();
    await p.waitForSelector("#brief .briefTemplate");
    await checkNoOverflow(p, "#brief", `${name} #brief template`);
    const tplCheck = await p.locator("#brief .briefTemplate").first().evaluate(el => ({
      freeInputs: el.querySelectorAll('input:not([type="checkbox"]),textarea').length,
      selects: [...el.querySelectorAll("select")].map(s => ({ label: s.getAttribute("aria-label"), val: s.value })),
    }));
    assert.equal(tplCheck.freeInputs, 0, `${name}: template must not allow free-text inputs`);
    for (const s of tplCheck.selects) {
      if (s.label === "角色") assert.ok(BRIEF_ROLES.has(s.val), `${name}: invalid role ${s.val}`);
      if (s.label === "工具") assert.ok(BRIEF_TOOLS.has(s.val), `${name}: invalid tool ${s.val}`);
    }

    await p.click("#brief .briefClose");
    await p.waitForFunction(() => !document.querySelector("#brief[open]"));
    await p.click("#recapClose");
    await p.waitForFunction(() => !document.querySelector("#recap[open]"));
    assert.deepEqual(errors, [], `${name}: page errors`);
  } finally {
    await p.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.argv[2] });
  try {
    await runScenario(browser, { name: "desktop-1170x815", viewport: { width: 1170, height: 815 } });
    await runScenario(browser, { name: "phone-390x844", viewport: { width: 390, height: 844 }, hasTouch: true });
    await runScenario(browser, { name: "phone-320x568-reduced", viewport: { width: 320, height: 568 }, hasTouch: true, reducedMotion: "reduce" });
    console.log(JSON.stringify({ passed: true, scenarios: 3 }));
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
