// Route the synthetic HTTPS origin exclusively to the disposable loopback hub.
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const asset = name => fs.readFileSync("android/app/src/main/assets/" + name, "utf8");
const setup = "(" + asset("viewer.js") + ")(" + JSON.stringify(asset("viewer.css")) + ")";
const {chromium} = require("playwright");
const [port, script] = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const origin = "https://relay.example.org";
const timeout = setTimeout(() => process.exit(2), 35000);
(async () => {
  const browser = await chromium.launch({executablePath: process.argv[2]});
  try {
    const context = await browser.newContext({viewport: {width: 360, height: 740}});
    const page = await context.newPage();
    const paths = [];
    const redirects = [];
    await context.route("**/*", async route => {
      const req = route.request(), u = new URL(req.url());
      if (u.origin !== origin) return route.fulfill({body:"<main>Other site</main>",contentType:"text/html"});
      paths.push(u.pathname);
      const headers = {...await req.allHeaders(), host:u.host, "accept-encoding":"identity"};
      for (const key of Object.keys(headers)) if (key.startsWith(":")) delete headers[key];
      const result = await new Promise((resolve,reject) => {
        const relay = http.request({hostname:"127.0.0.1", port, path:u.pathname + u.search,
          method:req.method(),headers}, res => {
          const chunks = [];
          res.on("data",d=>chunks.push(d));
          res.on("end",()=>resolve({status:res.statusCode,
            headers:Object.fromEntries(Object.entries(res.headers).map(([k,v])=>[k,String(v)])),
            body:Buffer.concat(chunks)}));
        });
        relay.on("error",reject);
        relay.end(req.postDataBuffer());
      });
      // Chromium follows 303s outside Playwright's route hook. Check the target and
      // keep the redirect local to this fixture, including the Set-Cookie header.
      if (result.status === 303) {
        redirects.push([u.pathname, result.headers.location]);
        return route.fulfill({...result, status:204});
      }
      return route.fulfill(result);
    });
    await page.goto("https://other.invalid/");
    assert.equal(await page.evaluate(script), false);
    await page.goto(origin + "/");
    assert.equal(await page.evaluate(setup), null);
    assert.equal(await page.evaluate(script), true);
    assert.equal(await page.evaluate(script), false);
    await page.waitForFunction(() => /[0-9]{6}/.test(document.querySelector("#pairNote").textContent));
    assert.equal(await page.inputValue("#pin"), "");
    const digits = await page.locator("#pairNote").textContent();
    process.stdout.write(digits.match(/[0-9]{6}/)[0] + "\n");
    await page.waitForURL(origin + "/view/");
    await page.waitForSelector("main[data-hosted] #space");
    assert.equal(paths.filter(p=>p==="/pair/claim").length, 1);
    assert.equal(await page.evaluate(script), false);
    assert.equal((await page.context().cookies()).filter(c=>c.secure && c.httpOnly).length, 1);
    await page.close();
    // A new viewer goes directly to the authenticated route. No pairing code is replayed.
    const reopened = await context.newPage();
    reopened.setDefaultTimeout(4500);
    await reopened.goto(origin + "/view/");
    await reopened.waitForSelector("main[data-hosted] #space");
    assert.equal(await reopened.evaluate(setup), "light");
    await reopened.evaluate(() => window.relaycombInsets(35, 24, true));
    await reopened.click("#barMore");
    assert.ok(await reopened.getByText("切换服务器", {exact:true}).isVisible());
    assert.ok(await reopened.getByText("查看应用更新", {exact:true}).isVisible());
    await reopened.evaluate(() => window.relaycombInsets(35, 24, false));
    assert.ok(!await reopened.getByText("查看应用更新", {exact:true}).isVisible());
    await Promise.all([reopened.waitForResponse(origin + "/logout"),
      reopened.click('form[action="/logout"] button')]);
    assert.equal((await context.cookies()).length, 0);
    await reopened.evaluate(() => fetch("/view/").then(r => r.status));
    assert.deepEqual(redirects, [["/logout","/"], ["/view/","/"]]);
    await reopened.goto(origin + "/");
    assert.equal(await reopened.evaluate(setup), null);
    assert.equal(paths.filter(p=>p==="/pair/claim").length, 1);
  } finally {
    await browser.close();
    clearTimeout(timeout);
  }
})().catch(e=>{ console.error(e.message);process.exitCode=1; });
