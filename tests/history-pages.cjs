// Exercise the real controller against synthetic responses, with no browser or network.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const source=["delivery","history","insights","ledger","operations"].map(file=>
  fs.readFileSync(path.join(__dirname,"../ui/"+file+".js"),"utf8")).join("\n");
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const first="history?limit=50", cursor="A".repeat(31)+"B";
const now=Date.now()-3000;
const sample=i=>({key:i.toString(16).padStart(32,"0"),project:"f".repeat(32),runtime:"codex",
  calls:2,last:now-i*1000,ops:{cost:1,currency:"USD"}});
const page=(samples,nextCursor)=>({days:30,limitPerDevice:512,samples,nextCursor});
const reply=(json,status=200)=>({ok:status===200,status,json:async()=>json});
const batch=Array.from({length:50},(_,i)=>sample(i+1));
const flat=node=>[node,...node.children.flatMap(flat)];
const words=node=>flat(node).map(item=>item.textContent||"").join(" ");

function fixture(sync=true){
  const scope={createElement:element}, elements={}, requests=[], responses=[];
  function element(tag){
    return {
      tag,tagName:tag.toUpperCase(),children:[],dataset:{},style:{},attributes:{},scrollTop:0,
      append(...children){this.children.push(...children);},add(){},
      replaceChildren(){this.children=[];},setAttribute(k,v){this.attributes[k]=v;},
      getAttribute(k){return this.attributes[k];},querySelector(){return null;},querySelectorAll(){return flat(this);},
      contains(node){return flat(this).includes(node);},focus(){scope.activeElement=this;},
      close(){this.open=false;},showModal(){this.open=true;},classList:{toggle(){}}
    };
  }
  const $=key=>elements[key]??=element(key);
  const row={id:"sync.fixture.one",runtime:"codex",title:"Example",project:"Example",
    start:new Date(now-1000).toISOString(),last:new Date(now).toISOString(),ops:{cost:3,currency:"USD"}};
  const env={
    $,scope,window:{},signal:new AbortController().signal,AbortController,setTimeout,clearTimeout,
    on(){},interval(){},tips:{close(){}},review:{},cursor:null,events:[],nodes:[],id:row.id,rows:[row],
    overview:()=>false,source:x=>x.runtime,usageAmount:x=>String(x.value)+" units",
    harnessName:key=>key,Option:function(){},board:{dataset:{settings:true}},syncInfo:sync?{state:"已同步"}:null,
    async fetch(url,opts){requests.push({url,opts});return responses.shift();}
  };
  const controller=vm.runInNewContext(source+"\ninstallOperations()",env);
  const content=$("opContent");
  const find=key=>flat(content).find(n=>n.dataset.paging===key);
  const press=key=>{
    const action=find(key);
    assert.ok(action,key);
    action.focus();
    return action.onclick();
  };
  return {open:env.window.flowOperationsOpen,controller,requests,responses,find,press,scope,
    content,text:()=>words(content),status:$("opStatus"),summary:()=>flat(content).find(n=>n.className==="opCompare")};
}

(async()=>{
  const view=fixture();
  const live={...sample(51),live:"sync.fixture.one",ops:{cost:900,currency:"USD"}};
  view.responses.push(reply(page(batch,cursor)),reply({},503),reply(page([batch[49],live,sample(52)],null)));
  view.open("history");await flush();
  assert.equal(view.requests.length,1);
  assert.equal(view.requests[0].url,first);
  assert.equal(view.requests[0].opts.headers["X-RelayComb"],"operations");
  assert.equal(view.requests[0].opts.redirect,"error");
  assert.equal(view.requests[0].opts.cache,"no-store");
  assert.match(view.text(),/已加载 50 项/);
  assert.equal(view.summary(),undefined);
  view.open("insights");
  assert.doesNotMatch(view.text(),/月度账本 ·|优先考虑/);
  assert.match(view.text(),/已加载样本消费/);
  const filter=flat(view.content).find(item=>item.getAttribute("aria-label")==="时间范围");
  filter.focus();filter.value="30";filter.onchange();
  assert.equal(view.scope.activeElement.getAttribute("aria-label"),"时间范围");
  assert.notEqual(view.scope.activeElement,filter);
  view.open("history");
  const pending=view.press("more");
  assert.equal(view.find("more").attributes["aria-disabled"],"true");
  view.press("more");await pending;
  assert.equal(view.requests.length,2);
  assert.match(view.text(),/上次加载/);
  assert.equal(view.scope.activeElement,view.find("more"));
  await view.press("more");
  assert.deepEqual(view.requests.slice(1).map(r=>r.url),Array(2).fill(first+"&cursor="+cursor));
  assert.equal(view.find("more"),undefined);
  assert.equal(view.scope.activeElement,view.find("status"));
  assert.match(view.status.textContent,/已加载 52 项/);
  assert.match(words(view.summary()),/54 units/); // 51 archived costs + one live task, no double counting.
  assert.match(view.text(),/历史记录 · 51–52/);
  view.press("-1");
  assert.match(view.text(),/历史记录 · 1–50/);
  assert.equal(view.scope.activeElement,view.find("range"));
  view.press("1");
  assert.equal(view.requests.length,3);
  view.open("insights");
  assert.match(view.text(),/月度账本 ·/);

  const filtered=fixture();
  filtered.responses.push(reply(page([],cursor)),reply(page([sample(1)],cursor)),reply({},401));
  filtered.open("history");await flush();
  assert.match(filtered.text(),/加载更多/); // A runtime filter can empty an intermediate page.
  await filtered.press("more");
  assert.match(filtered.text(),/重试/); // Reject cursor cycles.
  assert.equal(filtered.summary(),undefined);
  await filtered.press("more");
  assert.equal(filtered.requests.length,3);
  assert.doesNotMatch(filtered.text(),/已加载 0 项/);

  const legacy=fixture();
  legacy.responses.push(reply({},404),reply({days:30,samples:batch.concat(sample(51))}));
  legacy.open("history");await flush();
  assert.deepEqual(legacy.requests.map(r=>r.url),[first,"history"]);
  assert.match(legacy.text(),/已加载 51 项/);
  assert.ok(legacy.summary());
  assert.equal(legacy.find("more"),undefined);

  const invalid=fixture();
  invalid.responses.push(reply(page([],cursor+"&other=1")),reply(page(batch.concat(sample(51)),null)));
  invalid.open("history");await flush();await invalid.press("more");
  assert.deepEqual(invalid.requests.map(r=>r.url),[first,first]);
  assert.equal(invalid.summary(),undefined);

  const changed=fixture();
  changed.responses.push(reply(page(batch,cursor)),reply({...page([],null),days:1}),reply(page([],null)));
  changed.open("history");await flush();await changed.press("more");
  assert.doesNotMatch(changed.text(),/已加载 50 项/);
  assert.equal(changed.summary(),undefined);
  await changed.press("more");
  assert.equal(changed.requests.at(-1).url,first);
  assert.ok(changed.summary());

  const disabled=fixture();
  disabled.responses.push(reply({},404),reply({},404));
  disabled.open("history");await flush();
  assert.match(disabled.text(),/服务器未开启/);
  assert.match(words(disabled.summary()),/3 units/);

  const stale=fixture();
  let finish;
  stale.responses.push(new Promise(resolve=>finish=resolve),reply(page([],null)));
  stale.open("history");stale.controller.reset();
  assert.equal(stale.requests[0].opts.signal.aborted,true);
  stale.open("history");finish(reply(page(batch,cursor)));await flush();
  assert.match(stale.text(),/已加载 0 项/);
  assert.equal(stale.find("more"),undefined);

  const local=fixture(false);
  local.open("history");await flush();
  assert.equal(local.requests.length,0);
  assert.match(words(local.summary()),/3 units/);

  const all=fixture();
  all.responses.push(reply(page(batch,cursor)),reply(page([sample(51)],"c".repeat(32))),
    reply(page([live,sample(52)],null)));
  all.open("history");await flush();
  assert.equal(all.requests.length,1);
  await all.press("all");
  assert.equal(all.requests.length,3);
  assert.match(all.text(),/已加载 52 项/);
  assert.match(all.text(),/历史记录 · 1–50/);
  assert.equal(all.find("all"),undefined);
  assert.ok(all.summary());
  assert.equal(all.scope.activeElement,all.find("status"));

  const stop=fixture();
  let late;
  stop.responses.push(reply(page(batch,cursor)),new Promise(resolve=>late=resolve),
    reply(page([live],null)));
  stop.open("history");await flush();
  const loading=stop.press("all");
  assert.match(stop.text(),/停止读取/);
  stop.press("all");
  assert.equal(stop.requests.at(-1).opts.signal.aborted,true);
  late(reply(page([sample(77)],null)));await loading;
  assert.match(stop.text(),/已加载 50 项/);
  assert.equal(stop.summary(),undefined);
  await stop.press("more");
  assert.match(stop.text(),/打开任务/);
  assert.doesNotMatch(stop.text(),/00004d/);
  assert.equal(stop.requests.at(-1).url,first+"&cursor="+cursor);
  console.log("PASS history paging, deduplication, focus, stale reads, partial metrics, fallback and offline comparison");
})().catch(err=>{console.error(err);process.exitCode=1;});
