const assert=require("node:assert/strict");
const {handoffAnalysis,compareWindows,mergeHistory}=require("../ui/history.js");
const now=Date.parse("2026-03-20T00:00:00Z"),day=86400000;
const event=(i,kind,src,dst="")=>({time:new Date(now+i*1000).toISOString(),kind,src,dst});
const trace=[
  event(0,"调用","root","cli"),event(1,"派工","cli","review"),event(2,"调用","root","test"),
  event(3,"等待确认","review"),event(4,"等待确认","review"),event(5,"等待确认","test"),
  event(6,"已确认","review"),event(7,"已确认","review"),event(8,"已确认","test"),
  event(9,"调用失败","test","root"),event(10,"回传","review","cli"),event(11,"返回","cli","root")
];
const report=handoffAnalysis(trace);
assert.equal(report.waiting,5000);
assert.equal(report.first.i,9);
assert.equal(report.caller,"root");
assert.deepEqual(report.critical.map(x=>x.ms),[11000,9000]);
assert.equal(report.closed,3);
assert.equal(handoffAnalysis(trace.slice(0,7)).unresolved,2);
const ambiguous=[event(0,"派工","r","a"),event(1,"派工","r","a"),event(2,"回传","a","r"),event(3,"回传","a","r")];
assert.equal(handoffAnalysis(ambiguous).closed,0);
assert.equal(handoffAnalysis(ambiguous).uncertain,2);
assert.equal(handoffAnalysis([event(2,"派工","r","a"),event(1,"回传","a","r")]).closed,0);
const record=(id,runtime,n,outcome)=>({id,runtime,project:"One",active:false,
  start:new Date(now-n*day-7000).toISOString(),last:new Date(now-n*day).toISOString(),
  ops:{cost:2,currency:"USD",category:"test",outcome}});
const rows=Array.from({length:6},(_,i)=>record(String(i),i<3?"codex":"claude",i*2,i===4?"rejected":"accepted"));
const item={key:"a".repeat(32),project:"b".repeat(32),runtime:"codex",last:now-7*day,live:"0"};
const older={...item,key:"f".repeat(32),live:null};
const merged=mergeHistory(rows,{samples:[item,older,older]});
assert.equal(merged.length,7);
assert.equal(merged.at(-1).project,"One");
const {recent,prior,ranked}=compareWindows(merged,now,7,"USD","One","test");
assert.equal(recent.total,4);
assert.equal(prior.total,2);
assert.equal(recent.median,7000);
assert.equal(ranked[0].name,"codex");
assert.equal(ranked[1].price,2);
assert.equal(compareWindows(merged,now,7,"CNY").prior.priced,0);
assert.equal(compareWindows(rows,now,7,"USD").ranked.length,0);
assert.equal(compareWindows(merged,now,7,"USD").prior.total,3);
console.log("Non-overlapping waits, closed handoff chains, source deduplication and period comparison OK");
