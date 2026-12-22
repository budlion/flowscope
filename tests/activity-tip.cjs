// Run after rebuilding Demo.html. Only synthetic conversations are read.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");
const demo = fs.readFileSync("Demo.html", "utf8").replace("/*CHECK*/", `
  lastDemo = Infinity;
  window.testTip = {
    ready: () => !!rev && !busy && agents.size > 0,
    root: () => groups.get(currentGroup).root,
    cell: () => {
      const node = testTip.root();
      return { x: ox+node.px, y: oy+node.py, name:name(node.path) };
    },
    async push(items, stale = false) {
      const root = testTip.root();
      const sample = {rows:rows.map(r=>({...r,stale})), nodes,
        clusters:[...groups.values()], rev:rev+1,
        events:events.concat(items.map(([kind,text],i)=>({
          kind,text,src:root.path,dst:"",cluster:root.cluster,
          time:new Date(Date.parse(events.at(-1).time)+1000*(i+1)).toISOString()
        })))};
      localRead = async () => ({ok:true,json:async()=>sample});
      await poll();
      paint(motion);
    },
    incoming: async () => {
      const root=testTip.root(), child=root.children[0];
      const reply={src:child.path,dst:root.path,cluster:root.cluster,
        time:"2026-12-23T08:30:00",kind:"回传",text:"已检查三个入口"};
      const tool={...reply,src:root.path,dst:"",kind:"工具",text:"Read"};
      localRead=async()=>({ok:true,json:async()=>({rows,nodes,clusters:[...groups.values()],
        rev:rev+1,events:[...events,reply,tool]})});
      await poll();
      paint(motion);
      return name(child.path);
    },
    inspect: () => tips.show(testTip.root().path),
    rewind: () => seek(0),
    replay: () => {
      const i = events.findIndex(e=>e.kind==="派工");
      seek(i-1);
      $("play").click();
      advancePlayback(lastStep+901);
      $("play").click();
      layoutTime+=350;
      paint(motion);
      return [name(events[i].dst),events[i].text];
    },
    revoke: async () => {
      localRead=async()=>({ok:true,json:async()=>({rows:[],nodes:[],events:[],clusters:[],
        rev:rev+1,sync:{mode:"server",state:"查看权限失效"}})});
      await poll();
    }
  };
`);
(async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.argv[2]});
  const errors = [];
  try {
    for (const [width,height] of [[1280,800],[390,844],[320,568],[844,390],[1024,768]]) {
      const touch = width < 1200;
      const reduce = touch && width !== 390;
      const page = await browser.newPage({viewport:{width,height},hasTouch:touch,
        reducedMotion:reduce?"reduce":"no-preference"});
      page.on("pageerror",err=>errors.push(err.message));
      page.setDefaultTimeout(6000);
      await page.setContent(demo);
      await page.waitForFunction(()=>window.testTip?.ready() && testTip.cell().x>0);
      const push = (...items)=>page.evaluate(items=>testTip.push(items),items);
      const tip = page.locator("#activityTip");
      const text = ()=>page.textContent("#activityText");
      const hidden = async () => {
        assert.ok(await tip.isHidden());
        assert.equal(await text(),"");
      };
      await hidden();
      await push(["工具","secret"],["进展","正文未同步"],["回传","子任务完成"]);
      await hidden();
      const before = await page.evaluate(()=>testTip.cell());
      await push(["进展","旧消息"],["进展","摘要 · 检查键盘导航"],["工具","output"]);
      assert.equal(await text(),"检查键盘导航");
      assert.match(await tip.innerText(),/进展摘要/);
      assert.deepEqual(await page.evaluate(()=>testTip.cell()),before);
      const box = await tip.boundingBox();
      assert.ok(box.x>=0 && box.x+box.width<=width && box.y>=0 && box.y+box.height<=height);
      assert.ok(before.x<box.x || before.x>box.x+box.width || before.y<box.y || before.y>box.y+box.height);
      assert.equal(await tip.evaluate(el=>getComputedStyle(el).pointerEvents),"none");
      if (reduce) assert.equal(await tip.evaluate(el=>el.getAnimations({subtree:true}).length),0);
      else assert.ok(await tip.evaluate(el=>el.getAnimations().length>0));
      if (touch) {
        await page.touchscreen.tap(before.x,before.y);
      } else {
        await push(["消息","被合并"],["工具","hidden"]);
        await push(["消息","<b>最后一条</b>"],["工具","output"]);
        await page.waitForFunction(()=>document.querySelector("#activityText").textContent==="<b>最后一条</b>");
        assert.equal(await tip.locator("#activityText b").count(),0);
        await page.mouse.move(before.x,before.y);
      }
      await page.waitForSelector("#agentTip:not([hidden])");
      await hidden();
      if (!touch) assert.match(await page.textContent("#tipMessage"),/最后一条/);
      await push(["进展","不能覆盖手动浮层"]);
      await hidden();
      await page.keyboard.press("Escape");
      await page.waitForSelector("#agentTip",{state:"hidden"});
      if (!touch) {
        await push(["进展","正在检查入口"]);
        assert.equal(await text(),"正在检查入口");
        const sender=await page.evaluate(()=>testTip.incoming());
        await page.waitForFunction(()=>document.querySelector("#activityText").textContent==="已检查三个入口");
        assert.ok((await page.textContent("#activityName")).endsWith(sender));
        assert.equal(await page.locator("#activityTip:not([hidden])").count(),1);
        await page.evaluate(()=>testTip.inspect());
        await hidden();
        assert.ok((await page.textContent("#tipMessage")).includes("来自 "+sender+" · 已检查三个入口"));
        await page.keyboard.press("Escape");
        await page.waitForSelector("#agentTip",{state:"hidden"});
        const [who,what]=await page.evaluate(()=>testTip.replay());
        assert.ok((await page.textContent("#activityName")).endsWith(who));
        assert.equal(await text(),what);
        await page.evaluate(()=>testTip.rewind());
        await hidden();
        await page.evaluate(()=>document.querySelector("#live").click());
        await push(["消息","等待淡出"]);
        await page.waitForFunction(()=>document.querySelector("#activityTip").getAnimations()
          .some(a=>a.effect.getKeyframes().at(-1).opacity==="0"));
        await tip.waitFor({state:"hidden"});
        await hidden();
      }
      await push(["进展","一个可见的改动"]);
      assert.equal(await text(),"一个可见的改动");
      await page.evaluate(()=>testTip.push([],true));
      await hidden();
      await push(["进展","等待断开"]);
      assert.equal(await text(),"等待断开");
      await page.evaluate(()=>testTip.revoke());
      await hidden();
      await page.close();
    }
    assert.deepEqual(errors,[]);
    console.log("Activity captions passed on desktop, tablet and phone");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
