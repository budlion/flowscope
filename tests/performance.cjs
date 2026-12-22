// Use a fresh monitor process and browser context per sample. No real account data.
// node tests/performance.cjs /path/to/chrome [path/to/baseline] [path/to/candidate]
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const assert = require("node:assert/strict");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "relaycomb-perf-"));
const dirs = process.argv.slice(3);
if (!dirs.length) dirs.push(process.cwd());
const runs = +(process.env.RELAYCOMB_RUNS || 5);
const env = {...process.env, HOME:home, CODEX_HOME:path.join(home,"codex"),
  CLAUDE_CONFIG_DIR:path.join(home,"claude"), RELAYCOMB_CONFIG_DIR:path.join(home,"conf"),
  RELAYCOMB_SSH:"", RELAYCOMB_RUNTIME:"all"};
const dir = path.join(env.CODEX_HOME, "sessions");
function samples() {
  fs.mkdirSync(dir,{recursive:true});
  for (let s=0; s<10; s++) {
    const lines = [];
    const add = (ms,type,event,payload={}) => lines.push(JSON.stringify({
      timestamp:new Date(Date.UTC(2026,0,1) + s*1000000 + ms).toISOString(), type, payload:{type:event,...payload}
    }));
    add(0,"session_meta","session_meta",{id:"sample"+s,cwd:"/example/project"+s});
    for (let i=0;i<32;i++) {
      const t=i*10000;
      add(t,"event_msg","task_started",{turn_id:"job"+i});
      add(t+1,"response_item","message",{role:"user",content:[{text:"Example "+s+" / "+i}]});
      for(let n=0;n<120;n++) add(t+2+n,"response_item","function_call",{name:"example"});
      add(t+200,"event_msg","task_complete");
    }
    fs.writeFileSync(path.join(dir,"rollout-"+s+".jsonl"),lines.join("\n")+"\n");
  }
}
async function trial(browser, root, check) {
  const context = await browser.newContext({viewport:{width:1280,height:820},deviceScaleFactor:2});
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(6500);
  const cdp=await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics=async()=>Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m=>[m.name,m.value]));
  await page.addInitScript(()=>{
    const ctx=CanvasRenderingContext2D.prototype;
    window.stats={draws:0,reads:0,cls:0};
    const draw=ctx.drawImage;
    ctx.drawImage=function(...args){
      if(this.canvas.id==="space"&&!stats.first) stats.first=performance.now();
      return draw.apply(this,args);
    };
    const clear=ctx.clearRect;
    ctx.clearRect=function(...args){
      if(this.canvas.id==="space") stats.draws++;
      return clear.apply(this,args);
    };
    const get=window.fetch;
    window.fetch=(url,options)=>{
      if(String(url).startsWith("?")) stats.reads++;
      if (String(url) === "?sample9_job30")
        options?.signal?.addEventListener("abort",()=>stats.superseded=true,{once:true});
      return get(url,options);
    };
    for (const type of ["largest-contentful-paint","layout-shift"]) {
      new PerformanceObserver(l=>l.getEntries().forEach(e=>{
        if(type==="largest-contentful-paint") stats.lcp=e.startTime;
        else if(!e.hadRecentInput) stats.cls+=e.value;
      })).observe({type,buffered:true});
    }
  });
  const begin=performance.now();
  const p=spawn("python3",["-I","-B",path.resolve(root,"src/monitor.py"),"--native"],{env});
  const exit=once(p,"exit");
  try {
    const addr=await Promise.race([once(p.stdout,"data").then(([b])=>b.toString().trim()),
      exit.then(()=>{throw Error("monitor did not start")})]);
    const urlMs=performance.now()-begin;
    assert.match(addr,/^http:\/\/127\.0\.0\.1:\d+\//);
    await page.goto(addr);
    await page.waitForFunction(()=>stats.first && document.querySelector("#heading").textContent==="Example 9 / 31");
    const startup=await page.evaluate(()=>({
      firstDrawAt:performance.timeOrigin+stats.first,canvasMs:stats.first,reads:stats.reads,hiddenRows:document.querySelectorAll(".taskItem").length,
      ttfb:performance.getEntriesByType("navigation")[0].responseStart
    }));
    const totalMs=startup.firstDrawAt-(performance.timeOrigin+begin);
    delete startup.firstDrawAt;
    assert.ok(totalMs>=urlMs);
    await page.waitForTimeout(300);
    const timings=await page.evaluate(()=>({cls:stats.cls,lcp:stats.lcp,
      fcp:performance.getEntriesByName("first-contentful-paint")[0]?.startTime}));
    if(check) { assert.equal(startup.reads,1); assert.equal(startup.hiddenRows,0); }
    const {nodes}=await cdp.send("Accessibility.getFullAXTree");
    const buttons=nodes.filter(n=>!n.ignored && n.role.value==="button");
    assert.ok(buttons.length && buttons.some(n=>n.name?.value));
    const before=await metrics();
    const result=await page.evaluate(async()=>{
      const $=id=>document.getElementById(id);
      const tick=$("tick");
      for(let i=0;i<96;i++){
        tick.value=i; tick.dispatchEvent(new Event("input"));tick.dispatchEvent(new Event("change"));
      }
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return +tick.value;
    });
    assert.equal(result,95);
    const after=await metrics();
    await page.waitForTimeout(480);
    const paints=await page.evaluate(()=>stats.draws);
    await page.waitForTimeout(1250);
    const idleDraws=await page.evaluate(()=>stats.draws)-paints;
    if(check) assert.equal(idleDraws,0);
    const chooserMs=await page.evaluate(()=>{
      const t=performance.now();document.querySelector("#task").click();
      document.querySelector("#tasks").getBoundingClientRect();
      return performance.now()-t;
    });
    const opens=page.locator(".openTask");
    await opens.nth(1).waitFor({state:"visible"});
    assert.equal(await opens.first().innerText().then(t=>t.includes("Example 9 / 31")),true);
    if(check) assert.equal(await opens.count(),40);
    await opens.last().focus();
    assert.ok(await opens.count()>=80);
    await page.fill("#search","Example 3 / 22");
    await page.waitForFunction(()=>document.querySelectorAll(".openTask").length===1);
    await page.fill("#search","");
    await page.waitForFunction(()=>document.querySelectorAll(".openTask").length>=3);
    // Block a task switch on the network, then immediately select a different task.
    await page.route("**/*?sample9_job30",async route=>{
      await new Promise(r=>setTimeout(r,400));
      await route.continue().catch(()=>{});
    });
    const delayed=page.waitForRequest("**/*?sample9_job30");
    await page.evaluate(()=>document.querySelectorAll(".openTask")[1].click());
    await delayed;
    await page.waitForTimeout(20);
    await page.evaluate(()=>{
      document.querySelector("#task").click();
      window.changeAt=performance.now();document.querySelectorAll(".openTask")[2].click();
    });
    await page.waitForFunction(()=>document.querySelector("#heading").textContent==="Example 9 / 29" &&
      document.querySelector("#empty").hidden && !!document.querySelector("#tick").max);
    const switchMs=await page.evaluate(()=>performance.now()-changeAt);
    await page.waitForTimeout(430);
    assert.equal(await page.locator("#heading").textContent(),"Example 9 / 29");
    if(check) assert.equal(await page.evaluate(()=>stats.superseded),true);
    assert.deepEqual(errors,[]);
    return {urlMs,...startup,totalMs,...timings,
      layouts:after.LayoutCount-before.LayoutCount,scriptMs:1000*(after.ScriptDuration-before.ScriptDuration),
      idleDraws,chooserMs,switchMs};
  } finally {
    p.stdin.end();
    await context.close();
    await exit;
  }
}
(async()=>{
  samples();
  const browser=await chromium.launch({executablePath:process.argv[2]});
  try {
    console.log("Chromium",browser.version(), "1280x820 DPR 2, 320 tasks");
    const groups=dirs.map(()=>[]);
    for(let r=0;r<runs;r++) {
      const order=[...dirs.keys()]; if(r%2) order.reverse();
      for(const i of order) {
        const sample=await trial(browser,dirs[i],i===dirs.length-1 && !process.env.RELAYCOMB_BASELINE);
        groups[i].push(sample);
        console.log("sample",i,JSON.stringify(sample));
      }
    }
    groups.forEach((samples,i)=>{
      const summary={};
      for(const key of Object.keys(samples[0])) {
        const sorted=samples.map(s=>s[key]).sort((a,b)=>a-b);
        summary[key]=[sorted[Math.floor(sorted.length/2)],sorted.at(-1)];
      }
      console.log("median/max",i,JSON.stringify(summary));
    });
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message.split("Call log")[0]);process.exitCode=1})
  .finally(()=>fs.rmSync(home,{recursive:true,force:true}));
