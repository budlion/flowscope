// Run with Node alone or pass Chromium to check the isolated DOM fixture.
// No network, account configuration or real sessions are used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("ui/usage.js","utf8");
const {usageLimits,usageAmount,usageRows} = new Function(source +
  ";return {usageLimits,usageAmount,usageRows}")();
const now = 1789000000;
const limits = usageLimits({"%":12,USD:2,CNY:8});
const item = {provider:"codex",asOf:now,unit:"%",remaining:12};
const row = extra => usageRows([{...item,...extra}],limits,now)[0];
assert.ok(row({}).low);
assert.equal(row({remaining:13}).low,false);
assert.equal(row({remaining:0}).value,0);
assert.equal(row({remaining:0,unit:"USD"}).low,true);
assert.equal(row({remaining:8,unit:"CNY"}).low,true);
for (const remaining of [false,null,undefined,NaN,"0",Infinity,-1,101]) {
  assert.equal(row({remaining}).low,false);
  assert.equal(usageAmount(row({remaining})),"—");
}
for (const stale of [{asOf:now-900},{resetAt:now}]) {
  assert.equal(row(stale).stale,true);
  assert.equal(row(stale).value,null);
  assert.equal(row(stale).low,false);
}
assert.equal(usageAmount(row({unit:"USD",remaining:.0001})),"< US$0.01");
assert.equal(usageAmount(row({unit:"CNY",remaining:0})),"¥0.00");
assert.equal(usageAmount(row({asOf:undefined})),"—");
assert.deepEqual(usageLimits({"%":130,CNY:-1,USD:null}),usageLimits());
assert.deepEqual(usageRows([null,{}, {unit:"EUR"}],limits,now),[]);
console.log("Usage currencies, thresholds, expiry, missing balances and precision OK");

async function checkUI(executablePath) {
  const {chromium}=require("playwright");
  const browser=await chromium.launch({executablePath});
  try {
    const page=await browser.newPage({viewport:{width:320,height:568},hasTouch:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(3500);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const css=["console","review","toolbar","glass","usage"].map(f=>fs.readFileSync("ui/"+f+".css","utf8")).join("\n");
    const graph=fs.readFileSync("ui/graph.js","utf8");
    const template=fs.readFileSync("ui/page.html","utf8").split("<script>")[0]
      .replace("<!--REVIEW-->",fs.readFileSync("ui/review.html","utf8"))
      .replace("/*CONSOLE_CSS*/",()=>css);
    await page.setContent(template + `<script>
      ${graph}
      ${source}
      const scope=document, board=document.querySelector('main'), $=s=>scope.getElementById(s);
      const lifetime=new AbortController(),signal=lifetime.signal,interval=()=>{};
      const runtimeIcon=()=>"",tips={close(){}},reveal=()=>{},on=(el,e,fn)=>el.addEventListener(e,fn,{signal});
      board.dataset.settings="true";
      window.pulls=[];
      window.fetch=(url,opts)=>new Promise(resolve=>{
        pulls.push([url,opts.headers]);window.finishPull=()=>resolve({ok:true,json:async()=>({items:[{provider:"codex",unit:"%",remaining:8,asOf:Date.now()/1000}]})});
      });
      window.budgets=installUsage();
    </script>`);
    const snapshot={usage:[{...item,asOf:Date.now()/1000,source:"<untrusted>",label:"5 小时",deviceLabel:"Office"}]};
    const send = data=>page.evaluate(value=>budgets.update(value),data);
    await send(snapshot);
    assert.equal(await page.isVisible("#usageNotice"),true);
    await page.click("#usageNotice");
    assert.match(await page.innerText("#usageList"),/12%/);
    assert.match(await page.innerText("#usageList"),/<untrusted>/);
    assert.equal(await page.locator("#usageList untrusted").count(),0);
    await page.click("#usageSettings summary");
    await page.fill("#usagePercent","8");
    await page.click("#usageForm button");
    assert.equal(await page.locator(".usageLow").count(),0);
    assert.ok(await page.evaluate(()=>document.getElementById("usagePanel").scrollWidth<=document.getElementById("usagePanel").clientWidth));
    await page.click("#usageClose");
    await send(snapshot);
    assert.equal(await page.isVisible("#usageNotice"),false);
    await send({usage:[{...snapshot.usage[0], remaining:2}]});
    assert.equal(await page.isVisible("#usageNotice"),true);
    await page.click("#usageNotice");
    await page.click("#usageClose");
    await send({usage:[{...snapshot.usage[0],remaining:1}]});
    assert.equal(await page.isVisible("#usageNotice"),false);
    await send({});
    assert.deepEqual(await page.evaluate(()=>pulls),[]);
    await send(null);
    await page.waitForFunction(()=>pulls.length===1);
    assert.deepEqual(await page.evaluate(()=>pulls[0]),["usage",{"X-RelayComb":"usage"}]);
    await send(snapshot);
    await page.evaluate(()=>{finishPull();document.getElementById("recap").showModal()});
    await page.click("#usageRecap");
    assert.match(await page.innerText("#usageList"),/12%/);
    await send({...snapshot,state:"查看权限失效"});
    assert.doesNotMatch(await page.innerText("#usageList"),/12%|Office/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(()=>!document.getElementById("usagePanel").open);
    assert.equal(await page.isVisible("#recap"),true);
    await page.evaluate(()=>lifetime.abort());
    assert.deepEqual(errors,[]);
    console.log("Isolated mobile account sheet, dismissal, stale local reads, revocation and no local fallback OK");
  } finally {await browser.close()}
}
if (process.argv[2]) checkUI(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});
