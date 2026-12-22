// Optional integration check with the offline fixture and an installed Chromium.
// No real server, user sessions, device configuration or credentials are read.
const {chromium} = require("playwright");
const {readFileSync} = require("node:fs");
const {resolve} = require("node:path");
const {pathToFileURL} = require("node:url");
const assert = require("node:assert/strict");
const demo = resolve(__dirname, "../Demo.html");
const url = pathToFileURL(demo).href;
const errors = [];
async function exercise(browser) {
  const open = async (width,height,options={}) => {
    const p = await browser.newPage({viewport:{width,height}, hasTouch:true, reducedMotion:"reduce", ...options});
    p.setDefaultTimeout(5000);
    p.on("pageerror", e => errors.push(e.message));
    await p.goto(url);
    await p.waitForSelector("#clusterTabs button");
    return p;
  };
  for(const [w,h] of [[320,568],[390,844],[844,390],[1024,768],[1194,834]]) {
    const p=await open(w,h,{isMobile:true});
    const tap = sel=>p.locator(sel).first().tap();
    const inside = async sel => {
      const box = await p.locator(sel).first().boundingBox();
      assert.ok(box && box.x>=-1 && box.y>=-1 && box.x+box.width<=w+1 && box.y+box.height<=h+1, sel+" at "+w);
    };
    await inside("#recapOpen");
    await tap("#recapOpen");
    await inside("#recap");
    const surface = await p.locator("#recap").evaluate(el => {
      const s=getComputedStyle(el);
      return [s.backdropFilter, s.backgroundColor];
    });
    assert.match(surface[0], /blur/);
    assert.match(surface[1], /^rgba/);
    assert.match(await p.innerText("#recapBody"), /2 个任务有变化/);
    assert.match(await p.locator(".reviewJump").first().innerText(), /失败/);
    await tap(".reviewExpand");
    assert.ok(await p.locator(".reviewStep").count()>=2);
    await tap(".watchStar");
    await tap("#watchTab");
    assert.equal(await p.locator('.watchStar[aria-pressed="true"]').count(),1);
    await tap("#changesTab");
    await tap(".reviewJump");
    await inside("#traceBar");
    assert.match(await p.innerText("#traceEvent"), /失败/);
    await tap("#traceBack");
    assert.doesNotMatch(await p.innerText("#traceEvent"), /失败/);
    await tap("#traceNext");
    await tap("#traceLive");
    assert.equal(await p.isVisible("#traceBar"),false);
    await tap("#recapOpen");
    await tap("#deliveryTab");
    await inside("#recap");
    assert.ok(await p.locator(".deliveryRow").count()>=3);
    assert.ok(await p.locator(".deliverySeen:disabled").count()>0);
    const seen=".deliverySeen:enabled";
    await tap(seen);
    assert.equal(await p.locator(seen).first().getAttribute("aria-pressed"),"true");
    await p.locator(".deliveryLabel").first().selectOption("测试");
    await tap(".deliveryReturn:enabled");
    assert.match(await p.innerText("#traceEvent"),/回传/);
    await tap("#traceLive");await tap("#recapOpen");
    await tap("#recapMark");
    assert.equal(await p.locator(".reviewJump").count(),0);
    await p.selectOption("#recapRange","15");
    assert.equal(await p.locator(".reviewJump").count(),2);
    await tap("#stationStart");
    await inside("#stationExit");
    assert.equal(await p.isVisible("footer"),false);
    assert.match(await p.innerText("#stationFoot"), /异常/);
    await tap("#stationFoot");
    await tap("#stationLock");
    await p.waitForFunction(()=>document.querySelector("#stationLock").getAttribute("aria-pressed")==="true");
    await tap("#stationExit");
    await p.waitForSelector("#clusterTabs button");
    assert.equal(await p.isVisible("footer"),true);
    await p.reload();
    await p.waitForSelector("#clusterTabs button");
    await tap("#recapOpen");await tap("#deliveryTab");
    assert.equal(await p.locator(".deliveryLabel").first().inputValue(),"测试");
    assert.equal(await p.locator(seen).first().getAttribute("aria-pressed"),"true");
    const stored=await p.evaluate(()=>JSON.stringify(localStorage));
    assert.doesNotMatch(stored,/\/root|音频预览|接口联调|agent-|Test ·|执行工具/);
    await p.close();
  }
  const p=await open(1024,720,{userAgent:"RelayCombPad"});
  await p.click("#recapOpen");
  assert.equal(await p.isVisible("#stationStart"),false);
  await p.evaluate(()=>window.flowStation(true));
  assert.equal(await p.isVisible("#stationExit"),false);
  assert.equal(await p.isVisible("footer"),false);
  await p.evaluate(()=>window.flowStation(false));
  assert.equal(await p.isVisible("footer"),true);
  await p.close();

  // A second fixture exercises late delivery, disconnected states and revocation.
  const live = await browser.newPage({viewport:{width:1200,height:760}});
  live.on("pageerror",e=>errors.push(e.message));
  live.setDefaultTimeout(4000);
  const probe = `
    window.probe = {
      snapshot:()=>({rows, nodes, events, sync:{state:"已同步",mode:"server"}, clusters:[...groups.values()].map(({key,row,partial}) =>
        ({key,id:row.id,partial})), rev:rev+1}),
      accept:async packet=>{
        window.demo=false;
        localRead=async()=>({ok:true,status:200,json:async()=>packet});
        await poll()
      },
      fail:async()=>{ localRead=async()=>({ok:false,status:503}); await poll() },
      unchanged:async()=>{ localRead=async()=>({ok:true,status:304}); await poll() },
      clear:()=>{ document.dispatchEvent(new Event("visibilitychange")) },
      paused:()=>cursor!==null,
      removeLockedTask:async()=>{
        localRead=async key=>({ok:true,status:200,json:async()=>key.startsWith("@all:")
          ? (await window.demoRead("@all:")).json()
          : ({rows:rows.filter(row=>row.id!==key),nodes:[],events:[],rev:rev+1})});
        await poll();
      },
    }
  `;
  await live.setContent(readFileSync(demo,"utf8").replace("/*CHECK*/",probe));
  await live.waitForSelector("#clusterTabs button");
  await live.click("#recapOpen"); await live.click("#watchTab");
  await live.locator(".watchStar").first().click(); await live.click("#recapClose");
  await live.evaluate(async()=>{
    const d=probe.snapshot();
    await probe.accept(d);
    await probe.fail();
  });
  await live.click("#recapOpen");
  assert.match(await live.innerText("#recapContext"),/上次快照/);
  assert.equal(await live.isDisabled("#recapMark"),true);
  await live.click("#recapClose");
  await live.evaluate(async()=>{
    probe.clear();
    await probe.unchanged();
    const d=probe.snapshot(), group=d.clusters[0].key;
    const old=d.events.find(e=>e.cluster===group);
    d.events=[...d.events,{...old,kind:"中断",dst:"",time:d.events.at(-2).time}].sort((a,b)=>a.time.localeCompare(b.time));
    await probe.accept(d);
  });
  assert.match(await live.innerText("#watchNotice"),/中断/);
  await live.click("#watchNotice");
  await live.selectOption("#recapRange","240");
  await live.click("#deliveryTab");
  await live.locator(".deliveryAssign:enabled").first().click();
  assert.equal(await live.evaluate(()=>probe.paused()), true);
  await live.evaluate(()=>probe.accept({rows:[],events:[],nodes:[],clusters:[],rev:15,sync:{state:"查看权限失效"}}));
  assert.equal(await live.isVisible("#traceBar"),false);
  assert.equal(await live.isVisible("#watchNotice"),false);
  assert.equal(await live.evaluate(()=>probe.paused()),false);
  await live.evaluate(async()=>{
    const d=await (await window.demoRead("@all:")).json();
    await probe.accept(d);
    window.flowStation(true);
  });
  await live.click("#stationLock");
  await live.waitForFunction(()=>document.querySelector("#stationLock").getAttribute("aria-pressed")==="true");
  await live.evaluate(()=>probe.removeLockedTask());
  await live.waitForFunction(()=>document.querySelector("main").classList.contains("overview"));
  await live.close();
  // A live refresh must not rewind the chooser. A move to server-only or
  // revocation must discard the old source, even during paused local replay.
  const picker = await browser.newPage({viewport:{width:1200,height:760}});
  picker.setDefaultTimeout(5000);
  picker.on("pageerror", e=>errors.push(e.message));
  await picker.setContent(readFileSync(demo,"utf8").replace("/*CHECK*/",probe));
  await picker.waitForSelector("#clusterTabs button");
  await picker.click("#task");
  await picker.locator(".openTask").filter({hasText:"全局搜索"}).click();
  await picker.waitForFunction(()=>document.querySelector("#heading").textContent.includes("全局搜索"));
  await picker.evaluate(async()=>{
    const d=probe.snapshot();
    d.sync.mode="hybrid";
    d.rows=d.rows.concat(Array.from({length:96},(_,i)=>({...d.rows[1],id:"extra"+i,title:"Shared "+i})));
    await probe.accept(d);
    document.querySelector("#task").click();
    const buttons=document.querySelectorAll(".openTask");
    buttons[buttons.length-1].focus();
  });
  const position = () => picker.evaluate(()=>[document.querySelector("#chooser").scrollTop,
    document.activeElement.innerText,document.querySelectorAll(".openTask").length]);
  const before=await position();
  assert.ok(before[0]>0 && before[2]>=80);
  await picker.evaluate(()=>probe.accept({...probe.snapshot(),sync:{mode:"hybrid",state:"已同步"}}));
  assert.deepEqual(await position(),before);
  await picker.evaluate(async()=>{
    document.querySelector("#task").click();
    document.querySelector("#stepBack").click();
    if (!probe.paused()) throw Error("expected paused hybrid replay");
    const d=probe.snapshot();
    await probe.accept({...d,rows:d.rows.filter(r=>r.origin==="local"),sync:{mode:"hybrid",state:"查看权限失效"}});
  });
  assert.equal(await picker.evaluate(()=>probe.paused()),false);
  assert.equal(await picker.locator(".openTask").count(),0);
  await picker.evaluate(async()=>{
    document.querySelector("#stepBack").click();
    if (!probe.paused()) throw Error("expected second paused replay");
    await probe.accept({rows:[],nodes:[],events:[],rev:99,sync:{mode:"server",state:"连接中"}});
  });
  assert.equal(await picker.evaluate(()=>probe.paused()),false);
  assert.equal(await picker.innerText("#empty"),"正在读取服务器快照…");
  assert.equal(await picker.innerText("#heading"),"");
  await picker.close();
  assert.deepEqual(errors,[]);
  console.log("Review, markers, watches, evidence, trace, revocation and station controls passed at five sizes");
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2],headless:true});
  try{ await exercise(browser); }finally{ await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
