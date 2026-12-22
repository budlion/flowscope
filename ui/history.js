// Only closed, unambiguous pairs contribute to measured durations.
function handoffAnalysis(events) {
  const open=new Map(), intervals=[], waits=new Map(), blocked=[], failures=[], attempts=new Map();
  let uncertain=0, last=-Infinity;
  for(let i=0;i<events.length;i++){
    const e=events[i], t=Date.parse(e.time), k=e.kind;
    if(!Number.isFinite(t)||t<last){uncertain++;continue;}
    last=t;
    if(["失败","中断","调用失败","调用中断"].includes(k))failures.push({e,i,t});
    if(k==="等待确认"){
      const state=waits.get(e.src)||{start:t,count:0};
      state.count++;waits.set(e.src,state);
    }
    if(["已确认","失败","中断","完成"].includes(k)&&waits.has(e.src)){
      const state=waits.get(e.src);
      if(k!=="已确认"||--state.count===0){blocked.push([state.start,t]);waits.delete(e.src);}
    }
    const begin=k==="调用"||k==="派工", core=k==="派工"||k==="回传";
    if(!e.src||!e.dst||e.src===e.dst||(!begin&&!["返回","调用失败","调用中断","回传"].includes(k)))continue;
    const a=begin?e.src:e.dst,b=begin?e.dst:e.src,key=JSON.stringify([a,b,core]);
    if(begin){
      if(open.has(key)){open.get(key).count++;open.get(key).overlap=true;}
      else open.set(key,{a,b,i,start:t,count:1});
    }else{
      const entry=open.get(key);
      if(!entry){uncertain++;continue;}
      if(--entry.count===0)open.delete(key);
      if(entry.overlap){uncertain++;continue;}
      intervals.push({...entry,end:t,ms:t-entry.start});
      const list=attempts.get(key)||[];
      list.push(k);attempts.set(key,list);
    }
  }
  // Longest enclosing path, with distinct nesting. Parallel calls never add wall time.
  const sorted=intervals.sort((x,y)=>x.start-y.start||y.end-x.end||x.i-y.i);
  const parents=new Map();
  let longest=null;
  for(const span of sorted){
    const parent=parents.get(span.a);
    if(parent&&span.end<=parent.end&&parent.depth<64&&!parent.ambiguous){
      span.parent=parent;span.depth=parent.depth+1;
    }else span.depth=1;
    const prev=parents.get(span.b);
    if(prev&&prev.end>span.start){
      span.ambiguous=true;
      span.until=Math.max(prev.until||prev.end,span.end);
    }else if(prev?.until>span.start){
      span.ambiguous=true;span.until=Math.max(prev.until,span.end);
    }
    parents.set(span.b,span);
    span.root=span.parent?.root||span;
    if(!longest||span.root.ms>longest.root.ms||
       (span.root.ms===longest.root.ms&&(span.depth>longest.depth||
        (span.depth===longest.depth&&span.ms>longest.ms))))longest=span;
  }
  const critical=[];
  for(let cursor=longest;cursor;cursor=cursor.parent)
    critical.unshift({a:cursor.a,b:cursor.b,ms:cursor.ms,i:cursor.i});
  let until=-Infinity,waiting=0;
  for(const [a,b] of blocked.sort((x,y)=>x[0]-y[0])){
    waiting+=Math.max(0,b-Math.max(a,until));until=Math.max(until,b);
  }
  const repeated=[...attempts.values()].reduce((n,list)=>n+Math.max(0,list.length-1),0);
  const first=failures[0];
  const origins=first?sorted.filter(s=>s.b===first.e.src&&s.start<=first.t&&s.end>=first.t):[];
  return {critical,waiting,unresolved:waits.size,uncertain:uncertain+open.size,first,
    caller:origins.length===1?origins[0].a:"",repeated,closed:intervals.length};
}

function mergeHistory(rows, history) {
  const aliases=new Map(), current=new Map(rows.map(r=>[r.id,r])), seen=new Set(), archived=[];
  if(!Array.isArray(history?.samples))return rows;
  for(const sample of history.samples){
    const project=current.get(sample?.live)?.project;
    if(project)aliases.set(sample.project,project);
  }
  for(const item of history.samples){
    if(!item||!Number.isFinite(item.last)||Math.abs(item.last)>8.64e15||
      typeof item.key!=="string"||typeof item.project!=="string"||typeof item.runtime!=="string"||
      !/^[a-f0-9]{32}$/.test(item.key)||!/^[a-f0-9]{32}$/.test(item.project)||
      current.has(item.live)||seen.has(item.key))continue;
    seen.add(item.key);
    archived.push({id:"past."+item.key,archived:true,active:item.active,failed:item.failed,
      truncated:item.partial,runtime:item.runtime,ops:item.ops||{},title:"历史任务 · "+item.key.slice(0,6),
      project:aliases.get(item.project)||"归档项目 "+item.project.slice(0,8),
      last:new Date(item.last).toISOString(),start:Number.isFinite(item.start)&&Math.abs(item.start)<=8.64e15?
        new Date(item.start).toISOString():""});
  }
  return rows.concat(archived);
}
function compareWindows(rows,now,days,unit,project="",category=""){
  const summary=()=>({total:0,failed:0,partial:0,accepted:0,decided:0,cost:0,priced:0,elapsed:[]});
  const recent=summary(),prior=summary(), tools=new Map(),width=days*86400000;
  for(const r of rows){
    const o=r.ops||{},end=Date.parse(r.last),age=now-end;
    if(!Number.isFinite(end)||age<0||age>=2*width||project&&r.project!==project||category&&o.category!==category)continue;
    const group=age<width?recent:prior;
    group.total++;
    if(r.failed||r.signals?.["失败"]?.length||r.signals?.["中断"]?.length)group.failed++;
    if(r.truncated||r.stale||o.partialCost)group.partial++;
    const priced=unit===o.currency&&Number.isFinite(o.cost);
    if(priced){group.cost+=o.cost;group.priced++;}
    const elapsed=end-Date.parse(r.start);
    const timed=!r.active&&!r.stale&&elapsed>=0;
    if(timed)group.elapsed.push(elapsed);
    if(!["accepted","rejected"].includes(o.outcome))continue;
    group.decided++;group.accepted+=Number(o.outcome==="accepted");
    if(!category||r.stale||r.active||r.truncated)continue;
    const tool=tools.get(r.runtime)||{name:r.runtime,accepted:0,decided:0,prices:[],elapsed:[]};
    tool.decided++;tool.accepted+=Number(o.outcome==="accepted");
    if(priced&&!o.partialCost)tool.prices.push(o.cost);
    if(timed)tool.elapsed.push(elapsed);
    tools.set(r.runtime,tool);
  }
  const median=numbers=>{
    if(!numbers.length)return null;
    const ns=[...numbers].sort((a,b)=>a-b),mid=Math.floor(ns.length/2);
    return ns.length%2?ns[mid]:(ns[mid-1]+ns[mid])/2;
  };
  for(const summary of [recent,prior])summary.median=median(summary.elapsed);
  const ranked=[...tools.values()].filter(t=>t.decided>=3)
    .map(t=>({...t,rate:t.accepted/t.decided,price:t.prices.length===t.decided?median(t.prices):null,
      duration:t.elapsed.length===t.decided?median(t.elapsed):null}))
    .sort((a,b)=>b.rate-a.rate||b.decided-a.decided);
  return {recent,prior,ranked};
}

if(typeof module!=="undefined"&&module.exports)module.exports={handoffAnalysis,compareWindows,mergeHistory};
