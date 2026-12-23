// Observations are bounded to reported rows. Completion and human acceptance are distinct.
const workKinds = {build:"开发",design:"设计",research:"研究",review:"审查",test:"测试",release:"发布",other:"其他"};
// Compare independent observations without using releases, artifacts or CI as proof of a build.
function deliveryChecks(o){
  const a=o.automation, c=a?.checks||{}, g=o.github||{}, w=a?.actions||{};
  const counted=x=>x.total>0?(x.passed===x.total?"success":"failure"):"unknown";
  const sources={
    CI:[g.ci,c.ci], 测试:[counted(o),w.tests,c.tests??counted(c)],
    构建:[w.build,c.build], 部署:[g.deployment,c.deployment]
  };
  const missing=[], failed=[], pending=[], conflicts=[];
  for(const [title,values] of Object.entries(sources)){
    const states=new Set(values.filter(v=>v&&v!=="unknown"));
    if(!states.size)missing.push(title);
    if(states.has("failure"))failed.push(title);
    if(states.has("pending"))pending.push(title);
    if(states.has("success")&&states.has("failure"))conflicts.push(title);
  }
  if(o.total!=null&&c.total!=null&&(c.passed!==o.passed||c.total!==o.total))conflicts.push("测试数");
  if(!(c.artifacts>0||w.artifacts>0))missing.push("产物");
  if(o.dirty==null)missing.push("工作树状态");
  if(a&&a.unmerged==null)missing.push("合并状态");
  const issue=({missing:"尚未找到报告",invalid:"报告格式或内容无效",task:"报告任务不匹配",revision:"报告提交不匹配"})[a?.report];
  const uncertain=[c,g,w].some(fields=>Object.values(fields).includes("unknown"))||w.artifacts===null;
  return {missing,failed,pending,conflicts,issue,uncertain};
}

function workSummary(tasks, now) {
  const alerts=[], offline=new Set();
  let active=0, done=0;
  for(const t of tasks){
    const r=t.row, evidence=r.ops||{};
    const add=(rank,title,reason,path="")=>alerts.push({rank,title,reason,path,id:r.id,task:r.title});
    if(t.stale || r.stale){
      if(!offline.has(r.device)){
        offline.add(r.device);
        add(2,"上报已中断",r.deviceLabel||"正在等候新的服务器快照");
      }
      continue;
    }
    const byPath=new Map();
    for(const e of t.events) {
      let a=byPath.get(e.src);
      if(!a){a={};byPath.set(e.src,a);}
      if(e.kind==="等待确认") a.waiting=(a.waiting||0)+1;
      if(e.kind==="已确认") a.waiting=Math.max(0,(a.waiting||0)-1);
      if(["完成","中断","失败"].includes(e.kind)) a.waiting=0;
      if(e.kind==="派工" && e.dst) a.waitingFor=e.dst;
      if(e.kind==="回传" && e.dst && byPath.get(e.dst)?.waitingFor===e.src) byPath.get(e.dst).waitingFor="";
    }
    let waiting=false;
    const streak=new Map(), seen=new Set();
    for(const n of t.nodes) {
      const d=byPath.get(n.path);
      if(n.state==="运行中"||n.state==="已请求")active++;
      if(n.state==="完成"||n.state==="已返回")done++;
      seen.add(n.path.slice((n.cluster||"").length));
      if(n.state==="等待确认" || (d?.waiting && r.active && n.state==="运行中")){
        waiting=true;add(0,"等待确认",n.nick,n.path);
      }
      if(n.state==="失败"||n.state==="中断")add(1,n.state,n.nick,n.path);
      if(n.state==="运行中"||n.state==="已请求"){
        const lag=now-Date.parse(n.last);
        if(lag>=300000)add(2,n.state==="已请求"||d?.waitingFor?"尚未收到回传":"长时间没有更新",
          n.nick+" · "+Math.floor(lag/60000)+" 分钟，仅供排查",n.path);
      }
      if(n.role?.startsWith("cli:")||n.role?.startsWith("cli-linked:")){
        const key=n.path.slice(0,n.path.lastIndexOf("/"))+"|"+n.role.split(":")[1];
        const list=streak.get(key)||[];
        list.push(n);streak.set(key,list);
      }
    }
    for(const [state,paths] of Object.entries(r.signals||{})){
      for(const path of paths) {
        if(seen.has(path) && state!=="等待确认")continue;
        if(state==="等待确认"){
          if(t.nodes.some(n=>n.path===(n.cluster||"")+path &&
              (n.state===state||byPath.get(n.path)?.waiting)))continue;
          waiting=true;
        }
        alerts.push({rank:state==="等待确认"?0:1,title:state,reason:"打开任务查看节点",id:r.id,task:r.title,node:path});
      }
    }
    for(const list of streak.values()){
      list.sort((a,b)=>Date.parse(b.start)-Date.parse(a.start));
      if(!t.partial && !r.truncated && list.length>=5 && list.slice(0,5).every(n=>n.state==="失败"))
        add(0,"同一工具最近 5 次调用均失败",list[0].nick,list[0].path);
    }
    if(!waiting && evidence.waiting===true)add(0,"等待确认","任务负责人标记");
    if(evidence.conflicts>0)add(1,"工作树存在重叠改动",evidence.conflicts+" 个文件 · 未判断内容冲突");
    if(evidence.automation){
      const checks=deliveryChecks(evidence), unmerged=evidence.automation.unmerged;
      if(unmerged>0)add(1,"合并冲突未解决",unmerged+" 个文件");
      if(evidence.dirty==null)add(2,"工作树待核验","工作树状态缺失");
      if(checks.issue)add(2,checks.issue,"请核对任务键、提交和报告来源");
      if(checks.conflicts.length)add(1,"交付记录不一致",checks.conflicts.join("、"));
      if(checks.failed.length)add(1,"交付检查失败",checks.failed.join("、"));
      if(!r.active && evidence.dirty===false && unmerged===0 && !evidence.conflicts && !checks.issue && !checks.uncertain &&
         !checks.failed.length && !checks.pending.length && !checks.conflicts.length && !checks.missing.length &&
         !["accepted","rejected"].includes(evidence.outcome))add(3,"等待验收","已记录的检查均通过，请人工复核");
    }else{
      if(evidence.github?.ci==="failure"||evidence.github?.deployment==="failure")add(1,"交付检查失败","查看当前提交的流水线或部署");
      if(evidence.passed>0 && evidence.passed===evidence.total && evidence.github?.ci==="success" &&
         !r.active && !["accepted","rejected"].includes(evidence.outcome)){
        if(evidence.dirty===false)add(3,"等待验收","已记录的测试和 CI 均通过");
        else if(evidence.dirty==null)add(2,"工作树待核验","缺少工作树状态，暂不能判断是否可验收");
      }
    }
  }
  return {active,done,alerts:alerts.sort((a,b)=>a.rank-b.rank)};
}
function workInsights(rows, kind, period, now, currency, project="") {
  const groups=new Map(), units=new Map(), buckets=new Map();
  const step=period<=86400000?3600000:86400000;
  const starts=Array.from({length:Math.ceil(period/step)},(_,i)=>now-period+i*step);
  let cost=0, costs=0;
  for(const r of rows){
    const e=r.ops||{}, end=Date.parse(r.last), start=Date.parse(r.start);
    if(!Number.isFinite(end)||end>now||end<now-period || (project && r.project!==project) ||
        (kind && e.category!==kind))continue;
    let g=groups.get(r.runtime);
    if(!g){
      g={tool:r.runtime,all:0,accepted:0,decided:0,duration:0,timed:0,cost:0,priced:0};
      groups.set(r.runtime,g);
    }
    g.all++;
    if(e.outcome==="accepted"||e.outcome==="rejected"){
      g.decided++;
      if(e.outcome==="accepted")g.accepted++;
      if(!r.active && !r.stale && end>=start){g.duration+=end-start;g.timed++;}
    }
    if(Number.isFinite(e.cost) && e.currency===currency){
      cost+=e.cost;costs++;g.cost+=e.cost;g.priced++;
      const bucket=starts[Math.min(starts.length-1,Math.floor((end-(now-period))/step))];
      buckets.set(bucket,(buckets.get(bucket)||0)+e.cost);
      units.set(r.project,(units.get(r.project)||0)+e.cost);
    }
  }
  const entries=[...groups.values()].sort((a,b)=>b.all-a.all);
  const ranked=entries.filter(g=>g.decided>=3).sort((a,b)=>b.accepted/b.decided-a.accepted/a.decided || b.decided-a.decided);
  return {entries,cost,costs,units,buckets,starts,ranked};
}
function overlapTime(nodes) {
  const points=[];
  for(const n of nodes){
    if(!["完成","已返回","中断","失败"].includes(n.state) || !n.path.includes("/root/"))continue;
    const start=Date.parse(n.start),end=Date.parse(n.last);
    if(end>start)points.push([start,1],[end,-1]);
  }
  let count=0,prev=0,shared=0;
  for(const [t,d] of points.sort((a,b)=>a[0]-b[0])){
    if(count>=2)shared+=t-prev;
    count+=d;prev=t;
  }
  return shared;
}
if(typeof module!=="undefined" && module.exports)module.exports={workSummary,workInsights,overlapTime,deliveryChecks};
