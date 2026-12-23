// The actual Android WebView assets against the bundled, offline dashboard.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {chromium} = require("playwright");
const asset = name => fs.readFileSync("android/app/src/main/assets/" + name, "utf8");
const setup = "(" + asset("viewer.js") + ")(" + JSON.stringify(asset("viewer.css")) + ")";
(async () => {
  const browser = await chromium.launch({executablePath:process.argv[2] || process.env.CHROME});
  try {
    const page = await browser.newPage({isMobile:true, hasTouch:true, reducedMotion:"reduce"});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(4500);
    await page.setContent("<main>Login</main>");
    assert.equal(await page.evaluate(setup), null);
    await page.evaluate(() => {window.flowSetFold = () => {};});
    assert.equal(await page.evaluate(setup), false);
    await page.goto("about:blank");
    await page.setContent(fs.readFileSync("Demo.html","utf8"));
    await page.waitForSelector("main #space");
    assert.equal(await page.evaluate(setup), "light");
    assert.equal(await page.evaluate(setup), "light");
    assert.equal(await page.getByText("切换服务器", {exact:true}).count(), 1);
    const book = {axis:"vertical",x:379,width:22};
    const table = {axis:"horizontal",y:340,height:14};
    for (const [width,height,top,bottom,fold] of [
      [934,704,40,24], [360,780,36,24], [320,720,30,24], [412,862,34,48],
      [780,820,36,24,book], [810,760,40,24,table], [885,390,28,24], [800,760,32,24],
      [961,704,40,24], [1100,704,40,24], [1200,880,32,24]
    ]) {
      await page.setViewportSize({width,height});
      await page.evaluate(([top,bottom,fold]) => {
        window.flowSetFold(fold ?? null);
        window.relaycombInsets(top,bottom,false);
      }, [top,bottom,fold]);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)))));
      const boxes = await page.evaluate(() => {
        const result = {};
        for (const selector of ["#space","#navBack","#task","#barMore","#dispatch","footer","#live","#scrub","#speed","#modes"]) {
          const node = document.querySelector(selector);
          const {left,top,right,bottom,width,height} = node.getBoundingClientRect();
          if (width) result[selector] = {left,top,right,bottom,width,height};
        }
        return result;
      });
      const detail = JSON.stringify({width,boxes});
      const canvas = boxes["#space"], foot = boxes.footer, live = boxes["#live"];
      assert.ok(canvas.top === 0 && canvas.bottom >= height - 1, detail);
      assert.ok(foot.bottom <= height-bottom+1 && live.height >= 44 && live.right <= foot.right-4, detail);
      assert.ok(boxes["#speed"].right <= live.left && boxes["#scrub"].width >= 30, detail);
      for (const key of ["#navBack","#task","#barMore","#dispatch","#modes"]) {
        const b = boxes[key];
        if (!b) continue;
        assert.ok(b.top >= top-1 && b.right <= width+1 && b.left >= -1, detail);
        if (fold === book) assert.ok(b.right <= book.x || b.left >= book.x+book.width, detail);
      }
      const queue = boxes["#dispatch"];
      if (queue) for (const b of [boxes["#task"],boxes["#modes"],boxes["#barMore"]]) {
        if (b) assert.ok(queue.bottom <= b.top || queue.top >= b.bottom ||
          queue.right <= b.left || queue.left >= b.right, detail);
      }
      await page.click("#barMore");
      const menu = await page.locator("#barMenu").boundingBox();
      assert.ok(menu && menu.y >= top && menu.y+menu.height <= (fold === table ? table.y : height-bottom)+1, detail);
      await page.click("#barMore");
    }
    await page.click("#barMore");
    await page.click("#finish");
    assert.equal(await page.evaluate(setup), "dark");
    for (const paused of [true,false]) {
      await page.click("#live");
      const state = await page.locator("#live").evaluate(el => ({
        text:el.textContent, radius:parseFloat(getComputedStyle(el).borderRadius),
        fits:el.scrollWidth <= el.clientWidth+1
      }));
      assert.ok(state.radius >= 22 && state.fits, JSON.stringify(state));
      assert.equal(state.text, paused ? "返回演示" : "暂停演示");
    }
    assert.deepEqual(errors, []);
    console.log("PASS Android edge-to-edge viewer, safe controls, menu, themes and playback");
  } finally {
    await browser.close();
  }
})().catch(e => {console.error(e); process.exitCode=1;});
