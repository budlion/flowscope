// CHROME=/path/to/chrome node tests/device-probe-test.cjs [Demo.html]
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright");

function generate(directory) {
  const demo = process.argv[2] || "Demo.html";
  const output = path.join(directory, "probe.html");
  const build = input => execFileSync(process.execPath,
    [path.join(__dirname, "device-probe.cjs"), input, output], {stdio:"pipe"});
  const sample = fs.readFileSync(demo, "utf8");
  const copy = path.join(directory, "copy.html");
  fs.writeFileSync(copy, sample + "<script>alert(1)</script>");
  assert.throws(() => build(copy), /Demo.html/);
  assert.ok(!fs.existsSync(output));
  // Even a demo bootstrap with arbitrary code must be entirely discarded.
  fs.writeFileSync(copy, sample.replace("window.demo=true;", "window.demo=true;alert('untrusted');"));
  build(copy);
  const clean = fs.readFileSync(output, "utf8");
  assert.ok(!clean.includes("alert('untrusted')") && !clean.includes("const fixture="));
  fs.unlinkSync(output);
  build(demo);
  assert.equal(fs.readFileSync(output, "utf8"), clean);
  assert.throws(() => build(demo), /EEXIST/);
  return pathToFileURL(output).href;
}

async function check(browser, url, width, height) {
  const page = await browser.newPage({viewport:{width,height}, hasTouch:true, isMobile:true,
    deviceScaleFactor:2, offline:true, reducedMotion:"no-preference"});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => {if (m.type() === "error") errors.push(m.text());});
  page.on("request", r => {if (r.url() !== url && !r.url().startsWith("data:")) errors.push(r.url());});
  await page.addInitScript(() => {
    window.storageReads = 0;
    for (const key of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(window, key, {configurable:true, get() {window.storageReads++; return null;}});
    }
  });
  await page.goto(url);
  const panel = page.locator("#deviceProbe");
  const status = () => page.innerText("#probeStatus");
  const state = () => panel.getAttribute("data-state");
  const run = () => page.tap("#probeRun");
  const checkBounds = async () => {
    for (const selector of ["#deviceProbe","#probeRounds","#probeRun"]) {
      const b = await page.locator(selector).boundingBox();
      assert.ok(b && b.x>=0 && b.y>=0 && b.x+b.width<=width && b.y+b.height<=height, selector);
      if (selector !== "#deviceProbe") assert.ok(b.height>=44, selector);
    }
    assert.ok(await panel.evaluate(el => el.scrollWidth<=el.clientWidth));
  };
  await page.waitForSelector('#deviceProbe[data-state="ready"]');
  await checkBounds();
  assert.equal(await page.locator("#stats b").first().textContent(), "512");
  assert.equal(await page.inputValue("#probeRounds"), "5");
  await page.selectOption("#probeRounds","100");
  await run();
  assert.equal(await state(), "running");
  assert.ok(await page.isDisabled("#probeRounds"));
  await run();
  assert.equal(await state(), "invalid");
  assert.match(await status(), /已停止.*不完整/);
  await run();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {value:true, configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(await state(), "invalid");
  assert.match(await status(), /隐藏.*不完整/);

  await page.selectOption("#probeRounds","1");
  await page.evaluate(() => {
    window.positions = new Set();
    const tick = document.querySelector("#tick");
    tick.addEventListener("input", () => window.positions.add(tick.value));
  });
  await run();
  assert.ok(await page.isHidden("#probeResults"));
  await page.waitForSelector('#deviceProbe:not([data-state="running"])');
  assert.equal(await state(), "complete", await status());
  assert.ok(await page.evaluate(() => window.positions.size>10));
  assert.match(await page.innerText("#speed"), /8/);
  const end = await page.inputValue("#tick");
  assert.ok(+end>512 && +end<640);
  await page.waitForTimeout(300);
  assert.equal(await page.inputValue("#tick"), end);
  assert.ok(parseFloat(await page.innerText("#probeElapsed"))>=6);
  const rows = await page.locator("#probeRows tr").evaluateAll(lines =>
    lines.map(line => [...line.cells].map(cell => cell.textContent)));
  assert.deepEqual(rows.map(row => row[0]), ["平移","拖动","回放"]);
  for (const row of rows) {
    const [count,p95,slow,slower] = row.slice(1).map(Number);
    assert.ok(count>=10 && p95>0 && count>=slow && slow>=slower && slower>=0, row);
  }
  await checkBounds();
  if (width === 320) {
    // Browser callbacks without advancing playback must not look like success.
    await page.evaluate(() => {document.querySelector("#play").disabled = true;});
    await run();
    await page.waitForSelector('#deviceProbe:not([data-state="running"])');
    assert.equal(await state(), "invalid");
    assert.match(await status(), /回放.*不足.*不完整/);
  }
  assert.equal(await page.evaluate(() => window.storageReads), 0);
  assert.deepEqual(errors, []);
  console.log(width+"×"+height, "offline, stop, hidden, restart, playback, rAF", JSON.stringify(rows));
  await page.close();
}

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "relaycomb-probe-"));
  try {
    const url = generate(directory);
    const browser = await chromium.launch({executablePath:process.env.CHROME});
    try {
      console.log("Chromium", browser.version(), "mobile emulation, DPR 2");
      await check(browser, url, 320, 568);
      await check(browser, url, 820, 1180);
    } finally { await browser.close(); }
  } finally { fs.rmSync(directory, {recursive:true, force:true}); }
})().catch(e => {console.error(e); process.exitCode = 1;});
