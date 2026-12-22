// One cumulative total per task. Allocations explain that total and never add to it.
function monthLedger(rows, now, currency, project="", category="", offset=0) {
  const date=new Date(now);
  const start=+new Date(date.getFullYear(),date.getMonth()+offset,1);
  const end=+new Date(date.getFullYear(),date.getMonth()+offset+1,1);
  const tools=new Map(), tasks=[], days=new Set(), seen=new Set();
  let amount=0, missing=0, partial=0;
  function allocate(key,value) { tools.set(key,(tools.get(key)||0)+value); }
  for(const row of rows) {
    const stamp=Date.parse(row.last), ops=row.ops||{};
    if(!Number.isFinite(stamp)||stamp<start||stamp>=end||stamp>now||
        (project && row.project!==project)||(category && ops.category!==category))continue;
    const key=JSON.stringify([row.device,row.id,row.start]);
    if(seen.has(key))continue;
    seen.add(key);
    if(!Number.isFinite(ops.cost)||ops.cost<0){missing++;continue;}
    if(ops.currency!==currency)continue;
    amount+=ops.cost;
    if(ops.partialCost)partial++;
    days.add(new Date(stamp).getDate());
    tasks.push(row);
    let left=ops.cost;
    for(const [index,value] of Object.entries(ops.agents||{})){
      if(!Number.isFinite(value)||value<0||value>left+.000001)continue;
      allocate(ops.providers?.[index]||"unassigned",Math.min(left,value));
      left=Math.max(0,left-value);
    }
    if(left>.000001)allocate("unassigned",left);
  }
  // Do not extrapolate from one early sample, partial costs or a prior month.
  const projection=offset===0 && days.size>=3 && !partial && !missing && now>start
    ? amount*(end-start)/(now-start) : null;
  return {amount,start,end,missing,partial,projection,tools,tasks:tasks.sort((a,b)=>b.ops.cost-a.ops.cost)};
}

function monthlyBudgetStatus(ledger,limit) {
  if(!Number.isFinite(limit)||limit<=0)return "";
  if(ledger.amount>=limit)return "已达预算";
  if(ledger.projection!==null&&ledger.projection>limit)return "预计超支";
  if(ledger.amount>=.8*limit)return "已用八成以上";
  return "";
}

function installLedger({make,content,line,note,heading,select,render,go,show}) {
  let offset=0;
  const cache=new Map();
  const scopeKey=(unit,project,category)=>"flowscope.budget.1."+deliveryKey([!!window.demo,unit,project,category]);
  function read(key){
    if(cache.has(key))return cache.get(key);
    try{return Number(localStorage.getItem(key))||0;}catch{return 0;}
  }
  function warnings(rows) {
    const entries=[];
    for(const unit of ["USD","CNY"]){
      const limit=read(scopeKey(unit,"",""));
      if(!limit)continue;
      const book=monthLedger(rows,window.demo?Math.max(...rows.map(r=>Date.parse(r.last)||0)):Date.now(),unit);
      const flag=monthlyBudgetStatus(book,limit);
      if(flag)entries.push(()=>line("本月"+flag,"所有项目 · "+unit,usageAmount({unit,value:book.amount})+" ›",
        ()=>{offset=0;show(unit);},"warn"));
    }
    return entries;
  }
  function draw(rows,now,unit,project,category) {
    const book=monthLedger(rows,now,unit,project,category,offset);
    const money=value=>usageAmount({unit,value});
    const key=scopeKey(unit,project,category),limit=read(key);
    const flag=monthlyBudgetStatus(book,limit);
    const title=new Date(book.start).toLocaleDateString("zh-CN",{year:"numeric",month:"long"});
    heading("月度账本 · "+title);
    const form=make("form","opBudget");
    const input=make("input");
    input.type="number";input.min="0";input.max="1000000000";input.step=".01";
    input.inputMode="decimal";input.placeholder=unit+" 月预算";
    input.setAttribute("aria-label",unit+" 月预算，留空清除");
    input.value=limit||"";
    const save=make("button","opAction","保存");
    form.append(select("账单月份",[[0,"本月"],[-1,"上月"],[-2,"前月"]],offset,s=>offset=Number(s)),input,save);
    form.onsubmit=e=>{
      e.preventDefault();
      const n=input.valueAsNumber||0;cache.set(key,n);
      try{if(n)localStorage.setItem(key,String(n));else localStorage.removeItem(key);}catch{}
      render();
    };
    content.append(form);
    line(book.tasks.length?money(book.amount):"暂无金额记录",
      [book.tasks.length+" 项有金额",book.partial+" 项不完整",book.missing+" 项未知"].join(" · "),
      limit?(flag||"预算 "+money(limit)):"未设预算",null,flag?"warn":"");
    if(limit){
      const gauge=make("progress","opGauge");
      gauge.max=limit;gauge.value=Math.min(limit,book.amount);
      gauge.setAttribute("aria-label","预算使用比例");
      content.append(gauge);
      note("预算 "+money(limit)+" · "+(book.amount>limit?"超出 ":"剩余 ")+money(Math.abs(limit-book.amount)));
    }
    if(!offset)note(book.projection===null?"至少 3 个消费日且样本金额完整后才估算月末消费。":
      "按本月已过时间线性估算，月末约 "+money(book.projection)+"。实际费用可能变化。");
    for(const [tool,amount] of [...book.tools].sort((a,b)=>b[1]-a[1]))
      line(tool==="unassigned"?"未标明工具":harnessName(tool),"已计入任务合计",money(amount));
    for(const r of book.tasks.slice(0,5))
      line(r.title,r.ops.partialCost?"仅部分节点有费用":r.project,money(r.ops.cost)+(r.archived?"":" ›"),r.archived?null:()=>go(r));
    note("按任务最后活动月统计可用样本。预算按筛选范围和币种保存，留空清除。原生或私密窗口可能只在本次会话有效。");
  }
  return {draw,warnings,configured:()=>["USD","CNY"].some(u=>read(scopeKey(u,"",""))>0)};
}
if(typeof module!=="undefined" && module.exports)module.exports={monthLedger,monthlyBudgetStatus};
