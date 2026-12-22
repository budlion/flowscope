const assert = require("node:assert/strict");
const {workSummary,workInsights,overlapTime}=require("../ui/insights.js");
const now=Date.parse("2026-12-01T07:00:00Z"), start=new Date(now-10000).toISOString(),last=new Date(now).toISOString();
const row={id:"r",title:"Example",active:true,runtime:"codex",project:"demo",start,last};
const root={state:"运行中",path:"/root",last,nick:"主控"};
const parts=Array.from({length:5},(_,i)=>({state:"失败",path:"/root/q"+i,role:"cli:claude",start,last,nick:"Claude"}));
const task={row,nodes:[root,...parts],events:[{kind:"等待确认",src:"/root"}]};
const summary=workSummary([task],now);
assert.equal(summary.active,1);
assert.equal(summary.alerts.length,7);
assert(summary.alerts.some(a=>a.title.includes("连续")));
task.events.push({kind:"已确认",src:"/root"});
assert.equal(workSummary([task],now).alerts.length,6);
assert.equal(workSummary([{...task,stale:true}],now).alerts.length,1);
assert.equal(workSummary([{row,nodes:[root],events:[]}],now+360000).alerts[0].title,"长时间没有更新");
assert.equal(overlapTime(parts),10000);
const records=Array.from({length:7},(_,i)=>({...row,active:false,runtime:i<3?"codex":"claude",
 ops:{category:"build",cost:2,currency:i===6?"CNY":"USD",outcome:i===5?"rejected":i===6?"unknown":"accepted"}}));
const m=workInsights(records,"build",86400000,now,"USD");
for(const days of [1,7,30]){
  const period=days*86400000;
  const items=[-1,0,1,period/2,period,period+1].map(age=>({...records[0],last:new Date(now-age).toISOString()}));
  const result=workInsights(items,"",period,now,"USD");
  assert.equal(result.cost,8);
  assert.equal(result.starts.reduce((total,t)=>total+(result.buckets.get(t)||0),0),result.cost);
  assert.equal(result.starts.length,days===1?24:days);
}
const attention=(row,nodes=[],events=[])=>workSummary([{row,nodes,events}],now).alerts;
const ok={passed:1,total:1,github:{ci:"success"}};
for(const [dirty,expected] of [[null,"工作树待核验"],[undefined,"工作树待核验"],[true,undefined],[false,"等待验收"]]){
  assert.equal(attention({...row,active:false,ops:{...ok,dirty}})[0]?.title,expected);
}
const indexed={...row,signals:{"失败":["/root/q0"]}};
assert.equal(attention(indexed)[0].node,"/root/q0");
assert.equal(attention(indexed,[parts[0]]).length,1);
assert.equal(attention(row,[root],["等待确认","等待确认","已确认"].map(kind=>({src:root.path,kind})))[0].title,"等待确认");
assert.equal(m.cost,12);
assert.equal(m.ranked[0].tool,"codex");
assert.equal(m.ranked[1].decided,3);
assert.equal(m.ranked[1].duration,30000);
assert.equal(workInsights(records,"build",86400000,now,"CNY").cost,2);
assert.equal(workInsights(records,"test",86400000,now,"CNY").costs,0);
assert.equal(workInsights(records,"",86400000,now,"USD","elsewhere").entries.length,0);
console.log("Attention, offline state, explicit acceptance, sample size, overlapping intervals and currency isolation OK");
