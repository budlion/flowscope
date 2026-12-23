// Real viewer, synthetic playback. CHROME=/path/to/chrome node tests/navigator.cjs Demo.html
const assert = require("node:assert/strict");
const {withBoard} = require("./fluidity.cjs");

withBoard(process.argv[2] || "Demo.html", 512, async page => {
  await page.emulateMedia({reducedMotion:"reduce"});
  const open=()=>page.locator("#locate").click();
  const entries=page.locator(".rc-nav-item");
  const search=page.locator(".rc-nav-search");
  const state=()=>page.evaluate(()=>navProbe.snapshot());
  if(await page.locator("#dock").isVisible()) {
    await page.locator("#barMore").click();
    await page.locator("#toggle").click();
  }
  for (const [width,height] of [[320,568],[844,390],[820,1180],[1280,820]]) {
    await page.setViewportSize({width,height});
    await open();
    await search.waitFor();
    assert.equal(await entries.count(),30);
    assert.equal(await search.evaluate(el=>document.activeElement===el),true);
    const fit=await page.locator(".rc-nav-dialog").evaluate(d=>{
      const list=d.querySelector(".rc-nav-list"), rect=d.getBoundingClientRect();
      const touch=[...d.querySelectorAll("button,input")].filter(el=>el.offsetWidth);
      return [rect.left>=0 && rect.right<=innerWidth && rect.bottom<=innerHeight && rect.top>=0,
        list.clientHeight>=44 && d.querySelector(".rc-nav-filters").clientHeight>=44, list.scrollWidth<=list.clientWidth+1,
        touch.every(el=>el.getBoundingClientRect().height>=43.5)];
    });
    assert.deepEqual(fit,[true,true,true,true],"navigation bounds "+width);
    await page.getByRole("button",{name:"下一页", exact:true}).click();
    assert.equal(await entries.first().getAttribute("data-node-id"),"/root/worker30");
    await page.keyboard.press("Escape");
    assert.equal(await entries.count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"locate");
  }
  await open();
  await page.locator('.rc-nav-chip[data-status="等待确认"]').click();
  assert.equal(await entries.count(),1);
  await page.locator(".rc-nav-reset").click();
  await search.fill("Codex 511");
  assert.equal(await entries.count(),1);
  await search.press("Enter");
  assert.equal((await state()).focus,"/root/worker511");

  await page.evaluate(()=>navProbe.fold());
  await open();
  await search.fill("开发 15");
  await search.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal((await state()).focus,"/root/worker15");
  await open();
  await search.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const focused=()=>page.evaluate(()=>document.activeElement.dataset.nodeId);
  assert.equal(await focused(),"/root/worker1");
  await page.evaluate(()=>navProbe.reorder());
  await page.waitForFunction(()=>document.querySelector(".rc-nav-page-info").textContent.includes("18 / 18"));
  assert.equal(await focused(),"/root/worker1");
  await page.evaluate(()=>navProbe.seek(0));
  await page.waitForFunction(()=>document.querySelectorAll(".rc-nav-item").length===1);
  assert.equal(await entries.first().getAttribute("data-node-id"),"/root");
  await page.keyboard.press("Escape");
  const before=await state();
  await page.evaluate(()=>{
    document.getElementById("space").dispatchEvent(new Event("contextlost"));
    navProbe.invalidate();
  });
  const lost=await state();
  assert.ok(lost.lost && !lost.scheduled && !lost.tiles && !lost.hits);
  await page.evaluate(()=>document.getElementById("space").dispatchEvent(new Event("contextrestored")));
  await page.waitForFunction(()=>navProbe.snapshot().tiles && navProbe.snapshot().hits);
  const restored=await state();
  for(const k of ["cursor","focus","dx","dy"])assert.equal(restored[k],before[k],k);
  await open();
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:false})));
  assert.equal(await page.locator(".rc-nav-dialog").count(),0);
  assert.equal((await state()).scheduled,false);
  console.log("PASS bounded directory, focus, folded nodes, replay isolation, simulated surface loss and disposal");
}).catch(e=>{console.error(e);process.exitCode=1;});
