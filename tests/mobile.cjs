// Optional integration check. Run with Playwright and an installed Chromium.
// All credentials, endpoints and logs are generated inside a temporary directory.
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { join, resolve } = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const root = fs.mkdtempSync(join(require("node:os").tmpdir(), "relaycomb-view-"));
const env = (side) => ({...process.env, HOME:root, RELAYCOMB_RUNTIME:"all", RELAYCOMB_SSH:"",
  RELAYCOMB_CONFIG_DIR:join(root,side), CODEX_HOME:join(root,"logs"), CLAUDE_CONFIG_DIR:join(root,"unused")});
const run = (side,...args) => execFileSync("python3",["-I","-B","src/relaycomb.py",...args],{env:env(side),stdio:"pipe"});
const processes = [];
async function start(side, script, ...args) {
  const p = spawn("python3",["-I","-B",script,...args], {env:env(side)});
  processes.push(p);
  const [line] = await Promise.race([once(p.stdout,"data"),once(p,"exit").then(()=>{throw Error("Startup failed")})]);
  return line.toString().trim().split(" ").pop();
}
async function test() {
  const logs = join(env("viewer").CODEX_HOME,"sessions");
  fs.mkdirSync(logs,{recursive:true});
  const items = [
    ["session_meta",{id:"demo",cwd:"/example"}],
    ["task_started",{turn_id:"turn"}],
    ["message",{role:"user",content:[{text:"Synthetic sample"}]}],
    ["function_call",{name:"synthetic"}],
  ];
  fs.writeFileSync(join(logs,"rollout-test.jsonl"),items.map(([type,fields],i)=>JSON.stringify({
    type:i===0?type:i===1?"event_msg":"response_item",timestamp:"2026-02-02T11:11:00Z",payload:{type,...fields}
  })).join("\n")+"\n");
  const port = execFileSync("python3",["-c","import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])"]).toString().trim();
  run("hub","server","init","--device","demo","--port",port);
  run("hub","server","pairing-owner","--web-origin","https://example.invalid");
  const dir=env("hub").RELAYCOMB_CONFIG_DIR;
  const owner=JSON.parse(fs.readFileSync(join(dir,fs.readdirSync(dir).find(n=>n.startsWith("owner-"))))).managementKey;
  const origin = await start("hub","src/relaycomb.py","server","serve","--port",port,"--allow-renaming");
  run("writer","configure",join(root,"hub","reporter-demo.json"),"--url",origin);
  run("writer","report","--once");
  const local = await start("viewer","src/monitor.py","--native");
  const browser = await chromium.launch({executablePath:process.argv[2],headless:true});
  const admin = async (action,body={})=>{
    const res=await fetch(origin+"/v1/pair/"+action,{method:"POST",headers:{
      Authorization:"Bearer "+owner,"Content-Type":"application/json"
    },body:JSON.stringify(body)});
    assert.equal(res.status,200);return res.json();
  };
  const errors=[];
  try {
    const page = async (url, options={viewport:{width:390,height:844},isMobile:true,hasTouch:true}) => {
      const p=await browser.newPage(options);
      p.setDefaultTimeout(8000);
      p.on("pageerror",e=>{errors.push(e.message); console.warn(e.message)});
      await p.goto(url); return p;
    };
    const a=await page(local);
    const title = async (p,value) => {
      try {await p.waitForFunction(t=>document.getElementById("heading")?.textContent===t,value)}
      catch {throw Error("Expected "+value+", got "+await p.innerText("#heading")+" / "+await p.innerText("#renameResult"))}
    };
    const rename = async (p,value) => {
      await p.tap("#renameTask"); await p.fill("#newTitle",value);
      await p.tap("#renameSave"); await title(p,value);
    };
    await title(a,"Synthetic sample");
    await rename(a,"本机名称");
    await a.reload(); await title(a,"本机名称");
    await a.tap("#barMore"); await a.tap("#serverSettings"); await a.fill("#serverHost","127.0.0.1"); await a.tap("#serverAdvanced summary"); await a.fill("#serverPort",port);
    const reader=join(root,"hub","reader.json");
    await a.setInputFiles("#serverFile",reader);
    await a.waitForFunction(()=>document.querySelector("#serverKey").value.length===43);
    await a.fill("#serverHost","changed.invalid");
    assert.equal(await a.inputValue("#serverKey"),"");
    await a.fill("#serverHost","127.0.0.1");
    await a.setInputFiles("#serverFile",reader);
    await a.waitForFunction(()=>document.querySelector("#serverKey").value.length===43);
    await a.tap("#serverSave");
    await a.waitForFunction(()=>document.querySelector("#heading").textContent.startsWith("Codex ·"));
    const original=await a.innerText("#heading");
    // This synthetic snapshot has a single agent at the center of the overview.
    const openTip = async (p, method) => {
      await p[method]("#space");
      await p.waitForSelector("#agentTip:not([hidden])");
      assert.match(await p.innerText("#agentTip"),/主控协调/);
      assert.equal(await p.isVisible("#dock"),false);
      const box=await p.locator("#agentTip").boundingBox();
      const {width,height}=p.viewportSize();
      assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=width+1 && box.y+box.height<=height+1,
        "Agent tip must fit the viewport");
    };
    const inspect = async (p, method) => {
      await p[method]("#tipInspect");
      await p.waitForSelector("#dock");
      assert.match(await p.innerText("#context"),/主控协调/);
      await p.waitForSelector("#agentTip",{state:"hidden"});
    };
    const desktop=await page(origin,{viewport:{width:1024,height:768}});
    await desktop.setInputFiles("#file",reader);
    await desktop.waitForSelector("#clusterTabs button");
    await openTip(desktop,"hover");
    await desktop.hover("#tipInspect");
    await desktop.keyboard.press("Escape");
    await desktop.waitForSelector("#agentTip",{state:"hidden"});
    await openTip(desktop,"hover");
    await inspect(desktop,"click");
    await desktop.close();

    const guest=await page(origin);
    const {code}=await admin("create");
    await guest.fill("#pin",code);
    await guest.tap("#pair button");
    await guest.waitForFunction(()=>document.querySelector("#pairNote").textContent.includes("核对"));
    const {check}=await admin("watch",{code});
    assert.ok((await guest.innerText("#pairNote")).includes(check));
    await admin("approve",{code,check});
    await guest.waitForSelector("#clusterTabs button");
    await guest.tap("#barMore")
    await guest.tap("#barMode")
    await guest.waitForFunction(()=>document.querySelector("#navBack").title==="返回总览")
    assert(!await guest.isVisible("#renameTask"), "paired viewer is read-only")
    await guest.tap("#navBack")
    await guest.waitForSelector("#clusterTabs button")
    await guest.tap("#barMore")
    await guest.keyboard.press("Escape")
    assert.equal(await guest.isVisible("#barMenu"),false)
    const devices=await admin("devices");
    assert.equal(devices.devices.length,1);
    await admin("revoke",{id:devices.devices[0].id});
    await guest.reload(); await guest.waitForSelector("#pair");
    await guest.close();
    const b=await page(origin);
    await b.setInputFiles("#file",reader);
    await b.waitForSelector("#clusterTabs button");
    await openTip(b,"tap");
    await b.tap("#space",{position:{x:20,y:b.viewportSize().height/2}});
    await b.waitForSelector("#agentTip",{state:"hidden"});
    await openTip(b,"tap");
    await inspect(b,"tap");
    await b.tap("#barMore"); await b.tap("#toggle");
    await b.waitForSelector("#dock",{state:"hidden"});
    // The fade belongs to the backdrop. Masking the header would clip its menu.
    const toolbarStyle = () => b.evaluate(() => {
      const bar = document.getElementById("toolbar");
      const backdrop = getComputedStyle(bar,"::before");
      return [backdrop.backdropFilter, backdrop.maskImage, backdrop.pointerEvents, getComputedStyle(bar).maskImage];
    });
    const frost = await toolbarStyle();
    assert.match(frost[0], /blur\(/);
    assert.match(frost[1], /linear-gradient/);
    assert.deepEqual(frost.slice(2), ["none","none"]);
    const media = await b.context().newCDPSession(b);
    for (const [name,value] of [["prefers-reduced-transparency","reduce"],["prefers-contrast","more"]]) {
      await media.send("Emulation.setEmulatedMedia", {features:[{name,value}]});
      assert.deepEqual(await toolbarStyle(), ["none","none","none","none"]);
    }
    await media.send("Emulation.setEmulatedMedia", {features:[]});
    await media.detach();
    assert.deepEqual(await toolbarStyle(), frost);
    for (const [width,height] of [[320,568],[375,667],[390,844],[844,390],[768,1024],[1024,768],[1194,834]]) {
      await b.setViewportSize({width,height});
      await b.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      const issues=await b.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const fit=s=>rect(s).left>=-1 && rect(s).right<=innerWidth+1 && rect(s).bottom<=innerHeight+1;
        const errors=["#navBack","#barMore","#recapOpen","#live","#play","#task","#now",".actions","#clusterTabs"].filter(s=>!fit(s));
        if(rect("#task").right > rect("#barActions").left || rect("#navBack").right > rect("#task").left) errors.push("toolbar overlap");
        if(rect("#recapOpen").width<44 || rect("#barMore").width<44) errors.push("small action");
        if(rect("#clusterTabs").right>rect(".actions").left+1) errors.push("cluster overlap");
        const play=rect("#play");
        if (!document.elementFromPoint(play.x+12,play.y+12)?.closest("#play")) errors.push("blocked player");
        if(rect("#scrub").width<32) errors.push("timeline");
        return errors;
      });
      assert.deepEqual(issues,[],width+"px "+issues);
      if (process.env.RELAYCOMB_TEST_OUTPUT && [390,768].includes(width))
        await b.screenshot({path:join(process.env.RELAYCOMB_TEST_OUTPUT,width+".png")});
    }
    await b.setViewportSize({width:390,height:844});
    await b.tap("#task"); await b.tap("#tasks .pencil"); await b.fill("#newTitle","跨设备同步");
    await b.tap("#renameSave"); await title(a,"跨设备同步");
    await b.tap("#tasks .openTask"); await title(b,"跨设备同步");
    await b.tap("#stepBack");
    await rename(a,"回放中改名"); await title(b,"回放中改名");
    await b.tap("#renameTask"); await b.tap("#restoreName"); await title(a,original);
    await b.bringToFront();
    await b.waitForFunction(()=>document.querySelector("#sourceIcon img")?.naturalWidth>0);
    assert.equal(await b.locator(".joinBanner.show").count(),0);
    const addAgent = number => {
      const child = [
        {type:"session_meta",payload:{type:"session_meta",id:"child"+number,
          source:{subagent:{thread_spawn:{parent_thread_id:"demo",agent_path:"/root/person"+number, agent_role:"worker"}}}}},
        {type:"event_msg",payload:{type:"task_started",root_turn_id:"turn",turn_id:"sub"+number}},
      ];
      fs.writeFileSync(join(logs,"rollout-child"+number+".jsonl"),child.map(evt=>JSON.stringify({
        timestamp:"2026-02-02T11:11:0"+number+"Z",...evt})).join("\n")+"\n");
      run("writer","report","--once");
    };
    addAgent(1);
    await b.waitForSelector(".joinBanner.show");
    assert.match(await b.innerText(".joinWho"),/通用执行/);
    assert.match(await b.innerText("#start"),/历史回放/);
    if (process.env.RELAYCOMB_TEST_OUTPUT)
      await b.screenshot({path:join(process.env.RELAYCOMB_TEST_OUTPUT,"join.png")});
    await b.tap(".joinOpen");
    await b.waitForFunction(()=>document.querySelector("#start").textContent.includes("当前进度"));
    addAgent(2);
    await b.tap(".joinBanner.show .joinClose");
    assert.equal(await b.locator(".joinBanner.show").count(),0);
    // Changing only the canvas appearance must update the native bar immediately.
    const native = await browser.newPage({userAgent:"RelayCombMac"});
    await native.addInitScript(() => {
      window.webkit = {messageHandlers:{flowMode:{postMessage(value) {
        if (typeof value === "object") window.barModel = value;
      }}}};
    });
    await native.goto(require("node:url").pathToFileURL(resolve("Demo.html")).href);
    await native.waitForFunction(() => window.barModel?.darkCanvas === false);
    assert.equal(await native.locator("#toolbar").isVisible(), false);
    // The native window covers a variable portion of the canvas. The
    // interaction plane must stay below it, including on fullscreen return.
    for (const inset of [52,0,38,52]) {
      const geometry = await native.evaluate(async top => {
        document.documentElement.style.setProperty("--mac-top", top + "px");
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const cv = document.getElementById("space");
        await Promise.all(cv.getAnimations().map(animation => animation.finished));
        const board = document.querySelector("main").getBoundingClientRect();
        const surface = cv.getBoundingClientRect();
        return [board.top, innerHeight - board.bottom, surface.top, surface.height - innerHeight,
          Math.abs(cv.height / innerHeight - cv.width / innerWidth) < 0.01];
      }, inset);
      assert.deepEqual(geometry, [inset,0,0,0,true]);
      await native.evaluate(() => document.getElementById("task").click());
      const chooser = await native.locator("#chooser").boundingBox();
      assert.ok(chooser && chooser.y >= inset);
      await native.keyboard.press("Escape");
      assert.equal(await native.locator("#chooser").isVisible(), false);
    }
    for (const dark of [true,false]) {
      assert.equal(await native.evaluate(() => {
        document.getElementById("finish").click();
        return window.barModel.darkCanvas;
      }), dark);
    }
    await native.close();
    assert.deepEqual(errors,[]);
    console.log("Hover and touch agent tips, mobile viewports, connection, local and shared names, replay and reset OK");
  } finally {await browser.close()}
}
test().catch(e=>{console.error(e.stack.split("Call log")[0]);process.exitCode=1}).finally(()=>{
  for(const proc of processes) proc.kill();
  fs.rmSync(root,{recursive:true,force:true});
});
