const assert=require("node:assert/strict");
const {monthLedger,monthlyBudgetStatus}=require("../ui/ledger.js");
const now=+new Date(2026,2,10,12);
function bill(day,fields={}) {
  return {id:String(day),project:"one",last:new Date(2026,2,day).toISOString(),
    ops:{cost:10,currency:"USD",category:"build",agents:{"1":7,"2":2},providers:{"1":"codex","2":"claude"},...fields}};
}
const rows=[bill(1),bill(1),bill(2),bill(3),bill(0),bill(11),bill(4,{currency:"CNY"})];
const current=monthLedger(rows,now,"USD");
assert.equal(current.amount,30);
assert.equal(current.tools.get("claude"),6);
assert.equal(current.tools.get("unassigned"),3);
assert.equal([...current.tools.values()].reduce((a,b)=>a+b),30);
assert.equal(monthLedger(rows,now,"USD","","",-1).amount,10);
assert.equal(monthLedger(rows,now,"USD","two").amount,0);
assert.equal(monthLedger(rows,now,"USD","","design").amount,0);
assert.equal(monthLedger(rows,now,"CNY").amount,10);
assert.equal(monthLedger([...rows,bill(9,{partialCost:true})],now,"USD").projection,null);
assert.equal(monthLedger([...rows,bill(9,{cost:null})],now,"USD").projection,null);
assert.equal(monthlyBudgetStatus(current,25),"已达预算");
assert.equal(monthlyBudgetStatus(current,75),"预计超支");
assert.equal(monthlyBudgetStatus(current,200),"");
console.log("Ledger month boundaries, unique task totals, cost sources and forecast gates OK");
