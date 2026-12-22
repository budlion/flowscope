// python3 -B ui/demo.py --porcelain /tmp/porcelain.html
// node tests/porcelain.cjs "$CHROME" /tmp/porcelain.html
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const demo = fs.readFileSync(process.argv[3], "utf8");
assert.ok(demo.includes("window.demo=true"));
const pageData = demo.replace("/*CHECK*/", `
  lastDemo = Infinity;
  window.hiveQA = {
    get ready() { return !!rev && !busy && !!graph && !glideState; },
    get count() { return agents.size; },
    get focus() { return focusId; },
    select: choose, seek, toggle,
    resumeAndFold() {
      seek(null);
      foldBranch("/root");
      return Number.isFinite(ox) && Number.isFinite(oy);
    },
    sizes(n) {
      tips.close();
      const data = fixture.data.demo;
      nodes = data.nodes.slice(0,n);
      const paths = new Set(nodes.map(a=>a.path));
      events = data.events.filter(e=>paths.has(e.src) && (!e.dst || paths.has(e.dst)));
      focusId = "";
      folded.clear();
      update();
      centerOn("/root");
      layoutTime += 500;
      paint(motion);
      return hits.filter(h=>h.hex).map(h=>[h.path,h.w,h.h]);
    },
    gap() {
      const a=agents.get(focusId);
      return $("agentTip").getBoundingClientRect().top - oy - a.py - cellRadius(a,false);
    },
    reply() {
      const reply = events.findLast(e => e.kind === "回传");
      animateEvents([reply]);
      invalidate();
    },
    burst() {
      const burst = events.filter(e=>e.kind==="回传");
      animateEvents(burst);
      invalidate();
      return packets.length;
    }
  };
`);
(async()=>{
  const browser = await chromium.launch({executablePath:process.argv[2]});
  try {
    for (const [width,height] of [[1280,984],[965,680],[844,390],[390,844],[320,568]]) {
      const p = await browser.newPage({viewport:{width,height},offline:true,
        hasTouch:width<900,deviceScaleFactor:2});
      p.setDefaultTimeout(4500);
      const failures = [];
      p.on("pageerror",e=>failures.push(e.message));
      const screenshot = async label=>{
        if (process.env.RELAYCOMB_TEST_OUTPUT)
          await p.screenshot({path:path.join(process.env.RELAYCOMB_TEST_OUTPUT,label+width+".png"),scale:"css"});
      };
      const counts = async (waiting,returned) => assert.deepEqual(
        await p.locator("#dispatch b").allTextContents(),[String(waiting),String(returned)]);
      const ready = n=>p.waitForFunction(n=>window.hiveQA?.ready&&hiveQA.count===n,n);
      const visible = async id=>assert.ok(await p.locator(id).evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.width>0 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
          el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }),id+" isn't reachable at "+width);
      const jump = async id=>{
        await visible(id);
        await p.click(id);
        await p.waitForFunction(()=>hiveQA.ready&&!document.getElementById("agentTip").hidden);
        await p.waitForFunction(()=>!document.querySelector("#agentTip").getAnimations().length);
        await visible("#play");
        assert.ok(await p.isHidden("#activityTip"));
        await visible("#awaiting");
        return p.evaluate(()=>hiveQA.focus);
      };
      await p.setContent(pageData);
      await ready(7);
      await counts(1,3);
      await p.evaluate(()=>hiveQA.toggle(true));
      await ready(7);
      await visible("#stateToggle");
      await p.click("#stateToggle");
      await visible("#signals button:first-child");
      await p.keyboard.press("Escape");
      assert.ok(await p.isHidden("#statePanel"));
      assert.equal(await p.evaluate(()=>document.activeElement.id),"stateToggle");
      await p.mouse.click(6,150);
      await screenshot("Start");
      await p.evaluate(()=>hiveQA.reply());
      await p.waitForSelector("#activityTip");
      await p.waitForFunction(()=>document.querySelector("#activityIcon img")?.naturalWidth>0);
      await p.waitForFunction(()=>!document.querySelector("#activityTip").getAnimations().length);
      await screenshot("Return");
      assert.equal(await jump("#awaiting"),"/root/worker3");
      if (width<=390) assert.ok(await p.evaluate(()=>hiveQA.gap()>=6),"pinned note covers selection");
      await p.evaluate(()=>hiveQA.seek(0));
      await counts(0,0);
      assert.ok(await p.locator("#returned").isDisabled());
      assert.ok(await p.evaluate(()=>hiveQA.resumeAndFold()),"camera lost before first paint");
      await ready(1);
      await counts(1,3);
      assert.equal(await jump("#returned"),"/root/worker4");
      await p.evaluate(()=>hiveQA.select("demo"));
      await ready(19);
      await counts(2,6);
      await p.evaluate(()=>document.querySelector("#finish").click());
      await p.waitForFunction(()=>!document.querySelector("canvas").getAnimations().length);
      await screenshot("Dense");
      assert.equal(await p.evaluate(()=>hiveQA.burst()),1);
      const a=await jump("#awaiting");
      await screenshot("Pinned");
      const b=await jump("#awaiting");
      assert.deepEqual(new Set([a,b]),new Set(["/root/worker3","/root/worker17"]));
      assert.equal(await jump("#awaiting"),a);
      if (width===1280) {
        for (const n of [1,4,10,0]) {
          const sizes = await p.evaluate(n=>hiveQA.sizes(n),n);
          assert.equal(sizes.length,n);
          for (const [path,w,h] of sizes)
            assert.deepEqual([w,h],path==="/root"?[142,164]:[104,120]);
        }
        assert.ok(await p.isHidden("#dispatch"));
      }
      assert.deepEqual(failures,[]);
      console.log("Handoffs, folded navigation and replay passed at",width,height);
      await p.close();
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
