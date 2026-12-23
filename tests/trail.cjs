// Same-origin synthetic dashboard. No user data, device or network required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {chromium} = require("playwright");
const demo = fs.readFileSync("Demo.html","utf8").replace("/*CHECK*/", `
  lastDemo = Infinity;
  window.mapCheck = {
    ready: () => !!rev && !busy && agents.size > 0,
    task: () => choose(rows[0].id),
    state: () => ({focusId, cursor, dx, dy, overview:overview()}),
    select: () => {seek(events.length-2);locate("/root/search_ui/keyboard");},
    offer() {
      seek(null);
      centerOn("/root");
      panTo(-2000,100);
      const arrivals = events.filter(e => e.kind === "回传");
      trail.offer(arrivals);
      trail.refresh();
      return arrivals.length;
    },
    checkFeed() {
      toggle(false);
      panel = "全部";
      const feedRows = () => [...$("feed").querySelectorAll("details")];
      seek(5);
      const before = feedRows();
      if (!before.length) throw Error("empty feed");
      before[0].querySelector("summary").click();
      seek(events.length-1);
      const after = feedRows();
      const reused = after.find(r => before.includes(r));
      if (!reused || reused.open || reused.querySelector("pre").textContent) throw Error("row reuse");
      const i = events.indexOf(reused.event);
      reused.querySelector("button").click();
      if (cursor !== i) throw Error("recycled cursor");
      toggle(true);
    }
  };`);
(async () => {
  const browser = await chromium.launch({executablePath:process.argv[2] || process.env.CHROME});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, userAgent:"Android WebView",
      isMobile:true, hasTouch:true, reducedMotion:"reduce"});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    let session = "test-a";
    await page.route("**/*", r => r.fulfill({contentType:"text/html",
      body:demo.replace("<main>", '<main data-resume="'+session+'">')}));
    page.setDefaultTimeout(5000);
    await page.goto("https://example.test/");
    const ready = () => page.waitForFunction(() => window.mapCheck?.ready());
    await ready();
    await page.evaluate(() => mapCheck.task());
    await ready();
    await page.evaluate(() => {mapCheck.checkFeed();mapCheck.select();});
    const before = await page.evaluate(() => mapCheck.state());
    assert.equal(before.focusId,"/root/search_ui/keyboard");
    assert.equal(await page.locator("#trailCrumbs button").count(),3);
    await page.waitForTimeout(750);
    const bookmark = await page.evaluate(() => localStorage.getItem("relaycomb.map.v1"));
    assert.ok(bookmark && !bookmark.includes("root") && !bookmark.includes("键盘"));
    await page.reload();
    await ready();
    const after = await page.evaluate(() => mapCheck.state());
    assert.equal(after.cursor, before.cursor);
    assert.equal(after.focusId, before.focusId);
    assert.equal(after.overview,false);
    const box = await page.locator("#locate").boundingBox();
    const x = box.x + box.width/2, y = box.y + box.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.waitForSelector("#trailHint");
    await page.mouse.move(x,y-38);
    await page.mouse.up();
    assert.equal((await page.evaluate(() => mapCheck.state())).focusId,"/root/search_ui");
    assert.equal(await page.locator("#nodeDirectory dialog[open]").count(),0);
    assert.ok(await page.evaluate(() => mapCheck.offer()) > 0);
    await page.click("#trailReturn");
    await page.click("#trailUndo");
    assert.equal((await page.evaluate(() => mapCheck.state())).dx,-2000);
    await page.click("#locate");
    await page.waitForSelector("#nodeDirectory dialog[open]");
    session = "test-b";
    await page.reload();
    await ready();
    assert.equal((await page.evaluate(() => mapCheck.state())).cursor,null);
    assert.deepEqual(errors,[]);
    console.log("PASS recycled rows, private bookmark, lineage, hold, grouped return, undo, search");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
