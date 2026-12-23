// node tests/ops-browser.cjs /path/to/chromium
// Intercept every HTTP request. Neither branch reads a real account or server.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname,"..",file),"utf8");
const origin = "https://relaycomb.invalid";
const id = "sync.fixture.example0";
const now = Date.now()-3000;
const stamp = offset => new Date(now + offset).toISOString();
const resources = {diskFreeBytes:10*2**30,diskTotalBytes:80*2**30,cacheBytes:2**30,
  cpuCount:4,load1:0.21,memoryBytes:8*2**30,availableMemoryBytes:2**30};
const rows = Array.from({length:7}, (_,i)=>({
  id:"sync.fixture.example"+i,runtime:i<3?"codex":"claude",active:i===0,project:i===6?"Other":"Example",
  start:stamp(-60000),last:stamp(0),title:"Example <sample> "+i,origin:"server",count:1,
  device:"fixture",deviceLabel:"Fixture Mac",seen:Math.floor(now/1000),
  ops:{category:"build",cost:1,currency:i===6?"CNY":"USD",outcome:i===4?"rejected":"accepted",
    commit:"abcdef012345",dirty:i===0,conflicts:0,passed:12,total:12,cleaned:true,captured:Math.floor(now/1000),resources,
    github:{ci:"success",pr:7,deployment:"pending",release:null}}
}));
rows[0].ops.automation={at:Math.floor(now/1000),binding:"active",unmerged:1,report:"matched",
  checks:{passed:11,total:12,build:"failure",deployment:"pending",artifacts:2},
  actions:{tests:"success",build:"success",artifacts:1,partial:true}};
rows[1].ops.automation={at:Math.floor(now/1000),binding:"selected",unmerged:0,report:"revision",checks:{},
  actions:{artifacts:null,partial:false}};
function snapshot(key) {
  const all=key.startsWith("@all:"), cluster=all?"fixture":"";
  const root=cluster+"/root";
  const nodes=[{cluster,path:root,nick:"Example Agent",role:"主控",state:"运行中",
    start:stamp(-60000),last:stamp(0),tools:0,model:""}];
  const events=["启动","进展","等待确认"].map((kind,i)=>({
    cluster,kind,src:root,dst:"",text:kind,time:stamp(-2000+1000*i)
  }));
  return {rows,nodes,events,clusters:all?[{id,key:cluster}]:[],rev:11,sync:{state:"已同步",mode:"server"}};
}
async function scenario(browser, hosted, width, height) {
  const mobile = width < 700;
  const p = await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,
    reducedMotion:"reduce",serviceWorkers:"block"});
  const errors=[], reads=[], writes=[];
  let items=[],shared=true,delayRead=false;
  p.setDefaultTimeout(4500);
  p.on("pageerror",err=>errors.push(err.message));
  p.on("console",msg=>{if(msg.type()==="error")errors.push(msg.text());});
  const home = hosted ? read("src/index.html").replace("<main>",'<main data-hosted="true">') : read("Demo.html");
  await p.route("**/*", async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin===origin && url.pathname==="/view/"){
      if(!url.search) return route.fulfill({contentType:"text/html;charset=utf-8",body:home});
      if(hosted) return route.fulfill({json:snapshot(decodeURIComponent(url.search.slice(1)))});
    }
    if(hosted && url.origin===origin && req.headers()["x-relaycomb"]==="operations") {
      if(url.pathname==="/view/history" && req.method()==="GET"){
        assert.equal(url.searchParams.get("limit"),"50");
        const cursor = url.searchParams.get("cursor");
        if(cursor){
          assert.equal(cursor, "C".repeat(32));
          return route.fulfill({json:{days:30,limitPerDevice:512,nextCursor:null,samples:[
            {key:"a".repeat(32),project:"b".repeat(32),runtime:"claude",last:now-9*86400000,ops:{cost:4,currency:"USD"}}
          ]}});
        }
        return route.fulfill({json:{days:30,limitPerDevice:512,nextCursor:"C".repeat(32),samples:[
          {key:"a".repeat(32),project:"b".repeat(32),runtime:"claude",last:now-9*86400000,ops:{cost:4,currency:"USD"}},
          {key:"c".repeat(32),project:"b".repeat(32),runtime:"codex",last:now,live:id,ops:{cost:99,currency:"USD"}}
        ]}});
      }
      if(url.pathname==="/view/operations" && req.method()==="GET"){
        reads.push(req.method());
        if(delayRead){
          // Cached actions must not swallow a handoff during the next refresh.
          delayRead=false;
          await new Promise(resolve=>setTimeout(resolve,400));
        }
        return route.fulfill({json:{shared,items}});
      }
      if(url.pathname==="/view/continuity" && req.method()==="POST") {
        const action=req.postDataJSON();
        writes.push(action);
        const previous=items[0] || {id,position:-1,node:"",watch:false,seen:now,stamp:now};
        const saved={...previous,...action};
        if(action.position>=0) saved.position=Date.parse(snapshot(id).events[action.position].time);
        items=action.forget?[]:[saved];
        return route.fulfill({json:{shared:true,items}});
      }
    }
    errors.push(req.method()+" "+url.pathname);
    return route.abort();
  });
  try {
    await p.goto(origin+"/view/");
    await p.waitForSelector("#clusterTabs button");
    const click = selector=>mobile?p.tap(selector):p.click(selector);
    const tab = name=>click('#opTabs [data-tab="'+name+'"]');
    const content=()=>p.innerText("#opContent");
    const fit=async name=>{
      const issues=await p.evaluate(()=>{
        const bad=[];
        for(const el of document.querySelectorAll("#operations,#opContent,#opTabs,.opLine,.opChips,.opOptions,.opChart")){
          const r=el.getBoundingClientRect();
          if(el.scrollWidth>el.clientWidth+1 || r.x<-1 || r.right>innerWidth+1)bad.push(el.id||el.className);
        }
        const box=document.getElementById("operations").getBoundingClientRect();
        if(box.y<-1||box.bottom>innerHeight+1)bad.push("height");
        return bad;
      });
      assert.deepEqual(issues,[],name+" on "+width);
    };
    await click("#barMore");
    await click("#opOpen");
    await p.waitForSelector("#operations[open]");
    await fit("attention");
    assert.match(await content(),hosted?/等待确认/:/失败/);
    await tab("insights");
    await fit("insights");
    if(hosted){
      await p.waitForFunction(()=>document.querySelector("#opContent").innerText.includes("保留 30 天"));
      assert.equal(await p.locator(".opBudget input").count(),0);
      await tab("history");
      const more=p.getByRole("button",{name:"加载更多",exact:true});
      await more.waitFor({state:"visible"});
      assert.equal(await p.locator(".opCompare").count(),0);
      await fit("partial");
      await more.focus();
      await p.keyboard.press("Enter");
      await p.waitForSelector(".opCompare");
      assert.equal(await p.evaluate(()=>document.activeElement.dataset.paging),"status");
      await tab("insights");
      await p.fill(".opBudget input","1");
      await click(".opBudget button");
      assert.match(await content(),/已达预算/);
      await tab("attention");
      assert.match(await content(),/本月已达预算/);
      await tab("insights");
      await p.fill(".opBudget input","");
      await click(".opBudget button");
      assert.match(await content(),/未设预算/);
    }
    const options=async (name,value)=>p.selectOption('#opContent select[aria-label="'+name+'"]',value);
    await options("时间范围","30");
    await options("任务类型","build");
    if(hosted){
      assert.equal(await p.locator(".opChart span").count(),30);
      assert.match(await content(),/优先考虑/);
      assert.match(await content(),/US\$6\.00/);
      await options("计价单位","CNY");
      assert.match(await content(),/¥1\.00/);
      await options("项目","Example");
      assert.match(await content(),/暂无金额记录/);
      await options("任务类型","design");
      assert.match(await content(),/没有匹配/);
    }
    await fit("filters");
    await tab("history");
    await p.waitForSelector(".opCompare");
    if(hosted){
      await p.waitForFunction(()=>document.querySelector("#opContent").innerText.includes("保留 30 天"));
      const summary=await p.innerText(".opCompare");
      assert.match(summary,/US\$4\.00/);
      assert.match(summary,/US\$6\.00/);
      assert(!summary.includes("99.00"));
    }
    assert.match(await content(),/关键路径/);
    await fit("history");
    if(process.env.RELAYCOMB_TEST_OUTPUT)
      await p.screenshot({path:path.join(process.env.RELAYCOMB_TEST_OUTPUT,"history-"+hosted+"-"+width+".png")});
    await tab("delivery");
    assert.match(await content(),hosted?/12\/12/:/交付记录/);
    if(hosted){
      for(const label of ["目录匹配","报告 测试数 11/12","GitHub 构建 通过","GitHub 产物 ≥ 1 个","报告 产物 2 个",
        "合并冲突","记录不一致","报告提交不匹配","缺少证据"]){
        assert((await content()).includes(label),label);
      }
    }
    await fit("delivery");
    await tab("devices");
    assert.match(await content(),hosted?/10\.0 GB/:/上报来源/);
    await fit("devices");
    await tab("continuity");
    await fit("continuity");
    if (hosted) {
      const choose=text=>p.locator("#opContent button").filter({hasText:text}).first().click();
      await choose("共享关注");
      await p.waitForSelector(".opForget");
      assert.deepEqual(writes[0],{id,watch:true});
      await choose("合并共享标记到本机");
      await choose("继续");
      await p.waitForFunction(()=>!document.querySelector("main").classList.contains("overview") &&
        document.querySelector("#heading").textContent==="Example <sample> 0");
      await click("#stepBack");
      delayRead=true;
      assert.equal(await p.evaluate(()=>window.flowOperationsOpen("continuity")),true);
      await choose("交接当前进度");
      await p.waitForFunction(()=>document.querySelector("#opContent").innerText.includes("回放位置"));
      assert.deepEqual(writes.at(-1),{id,position:1,node:"/root",at:stamp(-1000)});
      await click("#opClose");
      await click("#live");
      await p.evaluate(()=>window.flowOperationsOpen("continuity"));
      await choose("继续");
      await p.waitForFunction(()=>document.querySelector("#tick").value==="1");
      // A bookmark outside the event window must exit replay and tell the viewer.
      items[0].position=now-86400000;
      await p.evaluate(()=>window.flowOperationsOpen("continuity"));
      await choose("继续");
      await p.waitForFunction(()=>document.querySelector("#live").classList.contains("on") &&
        document.querySelector("#opStatus").textContent.includes("保留范围") &&
        document.querySelector(".opForget:enabled"));
      await choose("移除共享标记");
      await p.waitForSelector(".opForget",{state:"detached"});
      assert.deepEqual(writes.at(-1),{id,forget:true});
      assert.ok(reads.length>=2);
      shared=false;
      await p.evaluate(()=>window.flowOperationsOpen("continuity"));
      await p.waitForFunction(()=>document.querySelector("#opContent").innerText.includes("接力未启用"));
      assert.equal(await p.locator("#opContent button").count(),0);
      assert.equal(writes.length,3);
    } else {
      assert.match(await content(),/接力未启用/);
      assert.deepEqual(writes,[]);
    }
    await click("#opClose");
    assert.ok(await p.evaluate(key=>window.flowFocusTask(key),hosted?id:"demo"));
    await p.waitForSelector("main:not(.overview)");
    await p.waitForFunction(()=>document.querySelector("#heading").textContent.length>0);
    assert.deepEqual(errors,[]);
    console.log((hosted?"Hosted fixture":"Offline demo")+" "+width+"×"+height+" operations OK");
  } catch(error) {
    console.error({hosted,width,height,errors,reads,writes});
    throw error;
  } finally {await p.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[2],headless:true});
  try{
    for(const [width,height] of [[1194,834],[320,568],[844,390]])
      for(const hosted of [false,true])await scenario(browser,hosted,width,height);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
