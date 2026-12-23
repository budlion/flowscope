// Exercise the shipped demo with synthetic viewport coordinates. No device
// model, network, server or private session data is needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {chromium} = require("playwright");
const demo = fs.readFileSync("Demo.html","utf8").replace("/*CHECK*/", `
  lastDemo = Infinity;
  window.mapTest = {
    ready: () => !!rev && !busy && agents.size > 0,
    pin() { const path=groups.get(currentGroup).root.path; locate(path,true); },
    position() {
      const a = agents.get(anchorPath);
      return {path:anchorPath, x:ox+a.x, y:oy+a.y, radius:cellRadius(a,overview()),
        id, cursor, group:currentGroup, pan:[dx,dy]};
    },
  };`);
(async()=>{
  const browser = await chromium.launch({executablePath:process.argv[2] || process.env.CHROME});
  try {
    const page = await browser.newPage({viewport:{width:390,height:830},isMobile:true,
      hasTouch:true, reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.setContent(demo);
    await page.waitForFunction(()=>window.mapTest?.ready());
    await page.evaluate(()=>{
      window.originalMap=document.querySelector("#space");
      const tick=document.getElementById("tick");
      tick.value=Math.floor(+tick.max*.8);
      tick.dispatchEvent(new Event("input"));
    });
    const settle = () => page.evaluate(()=>new Promise(resolve=>
      requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
    await settle();
    await page.evaluate(()=>mapTest.pin());
    await settle();
    const state=()=>page.evaluate(()=>mapTest.position());
    const initial=await state();
    assert.ok(initial.path && initial.cursor !== null);
    const book={axis:"vertical",x:379,y:0,width:22,height:820};
    const table={axis:"horizontal",x:0,y:348,width:810,height:14};
    async function posture(width,height,fold,expected) {
      await page.setViewportSize({width,height});
      await page.evaluate(f=>window.flowSetFold(f),fold);
      await settle();
      assert.equal(await page.evaluate(()=>document.querySelector("main").dataset.fold||""),expected);
      assert.ok(await page.evaluate(()=>originalMap===document.querySelector("#space")));
      const rect=await page.locator("#space").boundingBox();
      assert.deepEqual(rect,{x:0,y:0,width,height});
      const now=await state();
      for (const k of ["path","group","id","cursor","radius"]) assert.equal(now[k],initial[k],k);
      if (expected==="book") {
        assert.ok(now.x+now.radius < fold.x || now.x-now.radius > fold.x+fold.width);
        for (const selector of ["footer","#barActions","#task","#dispatch",".actions","#clusterTabs"]) {
          const box=await page.locator(selector).boundingBox();
          if(box) assert.ok(box.x+box.width<=fold.x || box.x>=fold.x+fold.width,selector);
        }
      }
      if (expected==="table") {
        assert.ok(now.y+now.radius < fold.y);
        for(const selector of ["footer","#dock"])
          assert.ok((await page.locator(selector).boundingBox()).y >= fold.y+fold.height,selector);
      }
      const live=await page.locator("#live").boundingBox();
      assert.ok(live.x+live.width<=width+1);
    }
    for (let i=0;i<3;i++) {
      await posture(780,820,book,"book");
      assert.equal(await page.isVisible("#dock"),false);
      if (!i) {
        await page.tap("#locate");
        const rect=await page.locator(".rc-nav-dialog").boundingBox();
        assert.ok(rect.x>=401, JSON.stringify(rect));
        await page.keyboard.press("Escape");
      }
      await posture(810,706,table,"table");
      await posture(924,790,null,"");
      assert.equal(await page.isVisible("#dock"),false);
      await posture(320,750,null,"");
    }
    await posture(780,820,{...book,width:0},"book");
    await posture(780,820,{...book,width:-2},"");
    await posture(780,820,{...book,x:820},"");
    await posture(780,820,null,"");
    await page.mouse.move(120,350);await page.mouse.down();await page.mouse.move(178,371);
    assert.equal(await page.locator("main.mapPan").count(),1);
    await page.mouse.up();
    assert.equal(await page.locator("main.mapPan").count(),0);
    assert.notDeepEqual((await state()).pan,initial.pan);
    assert.deepEqual(errors,[]);
    console.log("PASS cover, book, tabletop, flat, multi-window, invalid geometry, pan, focus, size and replay continuity");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
