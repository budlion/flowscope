// node tests/mobile-alerts.cjs — exercise the real operations controller with local synthetic rows.
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");
const {workSummary} = require("../ui/insights.js");

function element(tag) {
  return {
    tag, children:[], dataset:{}, classList:{toggle(){}},
    close(){this.open=false;}, showModal(){this.open=true;},
    replaceChildren(...items){this.children=items;},
    append(...items){this.children.push(...items);},
    contains(){return false;}, after(){}, setAttribute(){}, querySelectorAll(){return [];}
  };
}
const elements=new Map();
const $=id=>{
  if(!elements.has(id))elements.set(id,element(id));
  return elements.get(id);
};
const rows=["alpha","beta"].map(key=>({
  id:"sync.fixture."+key,title:key,active:true,origin:"server",device:"fixture",runtime:"codex"
}));
const groups=new Map(rows.map((row,i)=>["g"+i,{key:"g"+i,row}]));
const writes=[],located=[];
const controller=new AbortController();
let shared=true,items=[];
const env={
  $,groups,rows,window:{},busy:false,id:"@all:",currentGroup:"g1",rev:1,cursor:null,events:[],
  nodes:[...groups.keys()].map(key=>({cluster:key,path:key+"/root/review",state:"运行中"})),
  overview:()=>env.id.startsWith("@all:"),review:{},scope:{createElement:element},
  interval(){},on(){},async poll(){},signal:controller.signal,tips:{close(){}}, syncInfo:{state:"已同步"},
  board:{dataset:{hosted:true}},budgets:{low:()=>[]},source:r=>r.runtime,
  locate:path=>located.push(path),seek:pos=>env.cursor=pos,
  choose:key=>{env.id=key;env.rev=0;env.nodes=[];},
  workSummary,AbortController,setTimeout,clearTimeout,
  fetch:async (path,opts)=>{
    if(opts.method==="POST"){
      assert.equal(path,"continuity");
      const action=JSON.parse(opts.body);
      writes.push(action);
      items=[{...action,stamp:Date.now()}];
    }
    return {ok:true,json:async()=>({shared,items})};
  }
};
const operations=vm.runInNewContext(["delivery","history","ledger","operations"].map(name=>
  readFileSync(join(__dirname,"../ui/"+name+".js"),"utf8")).join("\n")+
  "\ninstallOperations()",env);
const nextTurn=()=>new Promise(resolve=>setImmediate(resolve));
const button=()=> $("opContent").children.find(item=>item.className==="opLine");
(async()=>{
  assert.equal(operations.signalInfo().noticeTarget,null);
  env.nodes[0].state="失败";
  env.rev++;
  const first=operations.signalInfo();
  assert.equal(first.attentionCount,1);
  assert.equal(first.noticeTarget.taskID,rows[0].id);
  env.nodes[1].state="中断";
  env.rev++;
  const next=operations.signalInfo();
  assert.equal(next.noticeTarget.taskID,rows[1].id);
  assert.equal(next.noticeTarget.node,"/root/review");
  assert.equal(next.attentionCount,2);
  assert.equal(operations.signalInfo().noticeTarget,next.noticeTarget);
  env.cursor=0;
  assert.equal(operations.signalInfo().live,false);
  env.cursor=null;
  assert.equal(operations.signalInfo().noticeTarget,null);
  env.focusId="g1/root/review";
  shared=false;
  env.window.flowOperationsOpen("continuity");
  await nextTurn();
  assert.equal(button(),undefined);
  shared=true;
  env.window.flowOperationsOpen("continuity");
  await nextTurn();
  assert.deepEqual(writes,[]);
  await button().onclick();
  assert.deepEqual(writes,[{id:rows[1].id,node:"/root/review",position:-1}]);
  // Continue on the Mac after the fresh task snapshot arrives.
  const resume=$("opContent").children.filter(item=>item.className==="opLine").at(-1);
  resume.onclick();
  assert.equal(env.id,rows[1].id);
  assert.deepEqual(located,[]);
  env.nodes=[{path:"/root/review",state:"中断"}];
  env.rev++;
  operations.refresh();
  assert.deepEqual(located,["/root/review"]);
  assert.equal(await env.window.flowFocusNotice(rows[0].id,"/root/review"),true);
  assert.equal(env.id,rows[0].id);
  env.nodes=[{path:"/root/review",state:"失败"}];
  env.rev++;
  operations.refresh();
  assert.equal(located.length,2);
  env.busy=true;
  setTimeout(()=>{env.busy=false;},10);
  env.poll=async()=>{env.nodes.push({path:"/root/new",state:"失败"});env.rev++;};
  await env.window.flowFocusNotice(rows[0].id,"/root/new");
  assert.equal(located.at(-1),"/root/new");
  env.poll=async()=>{};
  await env.window.flowFocusNotice(rows[0].id,"/root/gone");
  assert.match($("opStatus").textContent,/不可用/);
  rows[1].stale=true;
  assert.equal(await env.window.flowFocusNotice(rows[1].id,"/root/review"),false);
  assert.equal(await env.window.flowFocusNotice("sync.fixture.unknown","/root"),false);
  assert.equal(env.id,rows[0].id);
  assert.equal(located.length,3);
  controller.abort();
  assert.equal(env.window.flowFocusNotice,undefined);
  console.log("PASS isolated overview alerts, node focus, explicit Mac handoff and stale targets");
})().catch(err=>{console.error(err);process.exitCode=1;});
